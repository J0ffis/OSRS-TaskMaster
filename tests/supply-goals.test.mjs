// Supply goals (item 4C): "keep N in your bank" and "gather N more", from the opt-in bank counts
// (snap.supplies, owner only), and what those counts do to an Ironman's supplies steps.

import { test } from "node:test";
import assert from "node:assert/strict";
import { goalProgress, goalTitle, fixSupplyBases, supplyHeld, supplyAsOf, planRoute, ironSupplies, candidates } from "../web/recommender.js";
import { loadDropRates, sampleAccount } from "./test-account.mjs";

loadDropRates();
const clone = (x) => JSON.parse(JSON.stringify(x));
const withSupplies = (counts, asOf = Date.now() - 3 * 86_400_000) => {
  const s = clone(sampleAccount());
  s.supplies = { asOf, counts };
  return s;
};

test("supply goals: titles say keep or gather, and potions are in doses", () => {
  assert.equal(goalTitle({ type: "supply", item: "Shark", qty: 120, mode: "maintain" }), "Keep 120 Shark in your bank");
  assert.equal(goalTitle({ type: "supply", item: "Magic logs", qty: 12, mode: "obtain" }), "Gather 12 more Magic logs");
  assert.equal(goalTitle({ type: "supply", item: "Prayer potion", qty: 40, mode: "maintain" }), "Keep 40 doses of Prayer potion in your bank");
  assert.equal(goalTitle({ type: "supply", item: "Prayer potion", qty: 40, mode: "obtain" }), "Gather 40 more doses of Prayer potion");
});

test("supply goals: keep N is met while the last bank visit saw N, and stays in the list", () => {
  const g = { id: "a", type: "supply", item: "Shark", qty: 100, mode: "maintain" };
  const low = goalProgress(g, withSupplies({ Shark: 40 }));
  assert.equal(low.done, false);
  assert.equal(low.progress, 0.4);
  assert.match(low.label, /^40\/100, as of last bank visit, 3 days ago$/);
  const met = goalProgress(g, withSupplies({ Shark: 130 }));
  assert.equal(met.done, true);
  assert.ok(met.ongoing, "a standing target is not dropped when met");
  assert.equal(goalProgress(g, withSupplies({})).progress, 0, "not in the counts means none held");
});

test("supply goals: gather N more counts from the baseline and finishes", () => {
  const g = { id: "a", type: "supply", item: "Magic logs", qty: 12, mode: "obtain", base: 5 };
  const p = goalProgress(g, withSupplies({ "Magic logs": 9 }));
  assert.equal(p.done, false);
  assert.equal(p.progress, 4 / 12);
  assert.match(p.label, /^4\/12 more \(9 held, as of last bank visit/);
  const done = goalProgress(g, withSupplies({ "Magic logs": 17 }));
  assert.equal(done.done, true);
  assert.equal(done.ongoing, undefined, "a finished gather goal leaves the list");
  assert.equal(goalProgress(g, withSupplies({ "Magic logs": 2 })).progress, 0, "spending below the baseline isn't negative");
});

test("supply goals: with no counts they're ticked by hand, and a pending baseline waits for the next visit", () => {
  const snap = sampleAccount();
  const g = { id: "a", type: "supply", item: "Shark", qty: 100, mode: "maintain", done: false };
  const p = goalProgress(g, snap);
  assert.equal(p.manual, true);
  assert.equal(p.done, false);
  assert.equal(goalProgress({ ...g, done: true }, snap).done, true);
  const wait = goalProgress({ id: "b", type: "supply", item: "Shark", qty: 10, mode: "obtain", base: null }, withSupplies({ Shark: 7 }));
  assert.equal(wait.done, false);
  assert.match(wait.label, /^counting from your next bank visit \(7 now/);
});

test("supply goals: fixSupplyBases fills a pending baseline once, and keeps it when the counts go away", () => {
  const goals = [
    { id: "a", type: "supply", item: "Shark", qty: 10, mode: "obtain", base: null },
    { id: "b", type: "supply", item: "Shark", qty: 10, mode: "maintain" },
    { id: "c", type: "supply", item: "Lobster", qty: 10, mode: "obtain", base: 3 },
  ];
  assert.equal(fixSupplyBases(goals, withSupplies({ Shark: 7 })), true);
  assert.equal(goals[0].base, 7);
  assert.equal(goals[1].base, undefined, "keep goals have no baseline");
  assert.equal(goals[2].base, 3, "an existing baseline stays while counts exist");
  assert.equal(fixSupplyBases(goals, withSupplies({ Shark: 9 })), false, "fixed once");
  assert.equal(fixSupplyBases(goals, sampleAccount()), false, "no counts for a moment: the baselines stay");
  assert.deepEqual(goals.map((g) => g.base ?? null), [7, null, 3]);
  // The counts come back with 5 more gathered: the goal measures from the original baseline.
  assert.equal(fixSupplyBases(goals, withSupplies({ Shark: 12, Lobster: 4 })), false);
  assert.equal(goalProgress(goals[0], withSupplies({ Shark: 12 })).progress, 0.5, "12 held - 7 baseline = 5 of 10");
  assert.equal(goalProgress(goals[0], withSupplies({ Shark: 17 })).done, true);
});

test("supply counts: held amounts and the 'as of' text", () => {
  assert.equal(supplyHeld(sampleAccount(), "Shark"), null);
  assert.equal(supplyHeld(withSupplies({ Shark: 4 }), "Shark"), 4);
  assert.equal(supplyHeld(withSupplies({ Shark: 4 }), "Lobster"), 0);
  assert.equal(supplyAsOf(sampleAccount()), "as of last bank visit");
});

test("supplies on a route: what the bank holds shortens or removes an Ironman's supplies step", () => {
  const snap = (counts) => {
    const s = clone(sampleAccount());
    s.player = { ...s.player, accountType: "Ironman" };
    for (const q of s.quests) q.state = "NOT_STARTED";
    for (const sk of Object.values(s.skills)) { sk.level = Math.min(sk.level, 40); sk.xp = Math.min(sk.xp, 37224); }
    s.questPoints = 0;
    if (counts) s.supplies = { asOf: Date.now(), counts };
    return s;
  };
  const goals = [{ id: "q", type: "quest", quest: "Desert Treasure I" }];
  const step = (plan) => plan.steps.find((x) => x.key === "iron:quest:Desert Treasure I");
  assert.equal(step(planRoute(snap(), goals)).items.length, 3, "no counts: all three items");
  const some = step(planRoute(snap({ "Magic logs": 12, "Steel bar": 2 }), goals));
  assert.deepEqual(some.items.map((i) => i.item), ["Steel bar", "Molten glass"], "the logs are held in full");
  assert.match(some.note, /you hold 2, as of last bank visit/);
  const all = planRoute(snap({ "Magic logs": 12, "Steel bar": 6, "Molten glass": 6 }), goals);
  assert.equal(step(all), undefined, "everything held: no supplies step");
  assert.equal(all.steps.some((x) => x.key.startsWith("skill:woodcutting:")), false, "and no Woodcutting training for the logs");
  assert.equal(ironSupplies("Desert Treasure I", snap({ "Magic logs": 3 }))[0].held, 3);
});

test("supply goals: they become goal cards like any other goal", () => {
  const snap = withSupplies({ Shark: 40 });
  const goals = [{ id: "g", type: "supply", item: "Shark", qty: 100, mode: "maintain" }];
  const card = candidates(snap, goals).find((c) => c.id === "goal:g");
  assert.ok(card, "a card for the goal");
  assert.match(card.title, /Keep 100 Shark in your bank/);
  assert.match(card.detail, /40\/100/);
});
