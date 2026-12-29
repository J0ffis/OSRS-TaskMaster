// Dragging steps of the route planner into a new order: where a step may go, what a saved order does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { planRoute, moveRange, reorderKeys, xpForLevel } from "../web/recommender.js";
import { loadDropRates, fullAccount } from "./test-account.mjs";

loadDropRates();
const clone = (x) => JSON.parse(JSON.stringify(x));
const goals = [{ id: "a", type: "quest", quest: "Song of the Elves" }];
// An account that has to train Smithing to reach Song of the Elves.
const needsSmithing = () => {
  const s = clone(fullAccount());
  s.skills.smithing = { level: 50, xp: xpForLevel(50) };
  for (const q of s.quests) if (q.name === "Song of the Elves") q.state = "NOT_STARTED";
  return s;
};
const at = (plan, key) => plan.steps.findIndex((s) => s.key === key);
// Every step comes after everything it needs.
const valid = (plan) => plan.steps.every((s, i) => s.needs.every((k) => at(plan, k) >= 0 && at(plan, k) < i));

test("route order: a step lists what it needs, and the suggested order respects it", () => {
  const plan = planRoute(needsSmithing(), goals);
  assert.ok(plan.steps.length > 3);
  assert.ok(valid(plan));
  assert.equal(plan.custom, false);
  assert.deepEqual(plan.suggestedOrder, plan.steps.map((s) => s.key));
});

test("route order: a quest can't go above its Smithing training, and the training can't go below the quest", () => {
  const plan = planRoute(needsSmithing(), goals);
  const quest = at(plan, "quest:Song of the Elves");
  const smith = plan.steps.findIndex((s) => /^skill:smithing:/.test(s.key));
  assert.ok(smith >= 0 && smith < quest, "the account has to train Smithing first");
  assert.ok(plan.steps[quest].needs.length > 0);
  // The quest (last step) may not go earlier than something it needs, whatever that is.
  const q = moveRange(plan.steps, quest);
  assert.ok(q.lo > smith, "not above the Smithing step");
  assert.equal(q.after && typeof q.after, "string", "and it says which step holds it back");
  assert.deepEqual(reorderKeys(plan.steps, quest, 0), reorderKeys(plan.steps, quest, q.lo), "dropped too high: held at the nearest place it can go");
  // Smithing can't go below the quest.
  const s = moveRange(plan.steps, smith);
  assert.ok(s.hi < quest, "not below the quest that needs it");
  assert.ok(s.before);
  assert.ok(valid(planRoute(needsSmithing(), goals, { order: reorderKeys(plan.steps, smith, plan.steps.length - 1) })));
});

test("route order: a custom order is followed where it can be, and never breaks a requirement", () => {
  const snap = fullAccount();
  const g = [{ id: "a", type: "quest", quest: "Dragon Slayer II" }];
  const base = planRoute(snap, g);
  // Reversing everything asks for the impossible: the result is still valid.
  const reversed = planRoute(snap, g, { order: base.steps.map((s) => s.key).reverse() });
  assert.ok(valid(reversed));
  assert.equal(reversed.steps.length, base.steps.length, "no step is lost");
  assert.equal(reversed.custom, true);
  // One legal move shows up exactly where it was put.
  let moved = null;
  for (let i = 0; i < base.steps.length && !moved; i++) {
    const r = moveRange(base.steps, i);
    if (r.hi > i) moved = { i, to: r.hi };
  }
  assert.ok(moved, "some step can go later");
  const keys = reorderKeys(base.steps, moved.i, moved.to);
  const plan = planRoute(snap, g, { order: keys });
  assert.deepEqual(plan.steps.map((s) => s.key), keys);
  assert.equal(plan.custom, true);
  assert.deepEqual(plan.suggestedOrder, base.suggestedOrder, "the suggested order is still reported");
  // Training time doesn't depend on the order here, only quest XP can change it.
  assert.equal(plan.total.timed + plan.total.untimed, base.total.timed + base.total.untimed);
});

test("route order: a saved order that has gone stale is harmless", () => {
  const snap = needsSmithing();
  const base = planRoute(snap, goals);
  const stale = ["quest:Not A Real Quest", "skill:smithing:1", ...base.steps.map((s) => s.key).reverse(), "quest:Not A Real Quest"];
  const plan = planRoute(snap, goals, { order: stale });
  assert.ok(valid(plan));
  assert.equal(plan.steps.length, base.steps.length);
  // The same order as suggested, or an empty one: not a custom order.
  assert.equal(planRoute(snap, goals, { order: base.suggestedOrder }).custom, false);
  assert.equal(planRoute(snap, goals, { order: [] }).custom, false);
  // A step the saved order doesn't know (a goal added later) stays after the step before it.
  const some = base.steps.map((s) => s.key);
  const partial = planRoute(snap, goals, { order: some.slice(0, -1) });
  assert.deepEqual(partial.steps.map((s) => s.key), some);
});

test("route order: moving a quest after the training it would have helped says so, and that step's time goes up", () => {
  // A low-level account on Dragon Slayer II: many quests on the way give XP towards later training.
  const snap = clone(fullAccount());
  for (const k of Object.keys(snap.skills)) if (k !== "overall") snap.skills[k] = { level: 20, xp: xpForLevel(20) };
  for (const q of snap.quests) q.state = "NOT_STARTED";
  snap.questPoints = 0;
  const g = [{ id: "a", type: "quest", quest: "Dragon Slayer II" }];
  const base = planRoute(snap, g);
  let found = 0;
  for (const [i, s] of base.steps.entries()) {
    const m = /(?:XP from|comes from) (.+?) earlier/.exec(s.note ?? "");
    if (!s.key.startsWith("skill:") || !m) continue;
    const q = base.steps.findIndex((x) => x.key === "quest:" + m[1].split(", ")[0]);
    if (q < 0 || moveRange(base.steps, q).hi < i) continue; // the training needs that quest first: can't move it
    const plan = planRoute(snap, g, { order: reorderKeys(base.steps, q, i) });
    const now = plan.steps.find((x) => x.key === s.key);
    assert.ok(valid(plan));
    assert.equal(plan.custom, true);
    assert.ok(now.late?.includes(m[1].split(", ")[0]), "the training says which quest's XP it lost");
    assert.ok((now.hours?.high ?? 0) >= (s.hours?.high ?? 0), "less XP counted, so not less time");
    // Moving it back restores everything.
    const back = planRoute(snap, g, { order: base.steps.map((x) => x.key) });
    assert.equal(back.custom, false);
    assert.equal(back.steps.find((x) => x.key === s.key).late, undefined);
    found++;
    if (found >= 3) break;
  }
  assert.ok(found > 0, "this account has quests that can be moved after the training they help");
});
