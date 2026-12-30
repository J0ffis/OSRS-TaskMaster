// What tasks are worth (web/points.js), on the cards and goals.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidates, setQuestReqs, stepPoints } from "../web/recommender.js";
import { CA_TIER_POINTS } from "../web/knowledge-base.js";
import { MAX_TASK_POINTS } from "../sync/src/tasks.js";

const json = (f) => JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), "utf8"));
setQuestReqs(json("data/quest-reqs.json"));
const everything = { content: { minigames: true, wilderness: true, clues: true } };
const samples = json("samples/index.json").accounts.map((a) => json(`samples/${a.id}.json`));

test("points: every suggestion is worth a whole number the service accepts", () => {
  for (const snap of samples) {
    for (const c of candidates(snap, [], everything)) {
      const none = ["quest:cape", "ca:points", "clog:unknown"].includes(c.id) || c.id.startsWith("quest:Recipe for Disaster - ");
      assert.ok(Number.isInteger(c.pts) && (none ? c.pts === 0 : c.pts > 0) && c.pts <= MAX_TASK_POINTS, `${c.id}: ${c.pts}`);
    }
  }
});

test("points: a level is worth the same however close it is", () => {
  const snap = structuredClone(samples[0]);
  const card = () => candidates(snap, [], everything).find((c) => c.id.startsWith("lvl:"));
  const before = card();
  const skill = before.id.split(":")[1];
  const target = Number(before.id.split(":")[2]);
  snap.skills[skill].level = target - 1;
  const after = candidates(structuredClone(snap), [], everything).find((c) => c.id === before.id);
  assert.equal(after?.pts ?? before.pts, before.pts);
});

test("points: a goal is worth what its suggestion is; made-up steps are worth nothing", () => {
  const snap = samples[0];
  const all = candidates(snap, [], everything);
  const pick = (prefix) => all.find((c) => c.id.startsWith(prefix));
  const quest = pick("quest:"), log = pick("clogpage:"), item = all.find((c) => /^clog:\d/.test(c.id));
  const skill = Object.keys(snap.skills).find((s) => snap.skills[s].level < 98);
  const odd = [96, 97, 98].find((l) => l > snap.skills[skill].level && !all.some((c) => c.id === `lvl:${skill}:${l}`));
  const goals = [
    { id: "q", type: "quest", quest: quest.meta.quest }, { id: "l", type: "clog", page: log.meta.page }, { id: "i", type: "item", item: item.meta.item },
    { id: "s99", type: "skill", skill, level: 99 }, { id: "odd", type: "skill", skill, level: odd },
    { id: "xp", type: "xp", skill, xp: 19_999_999 }, { id: "c", type: "custom", text: "Anything" },
  ];
  const got = Object.fromEntries(candidates(snap, goals, everything).filter((c) => c.category === "goals").map((c) => [c.goal.id, c.pts]));
  assert.deepEqual(got, { q: quest.pts, l: log.pts, i: item.pts, s99: 150, odd: 0, xp: 0, c: 0 });
});

test("points: Recipe for Disaster is worth points as the whole quest, not for its parts", () => {
  const snap = structuredClone(samples[0]);
  for (const q of snap.quests) if (q.name.startsWith("Recipe for Disaster")) q.state = "IN_PROGRESS";
  const got = Object.fromEntries(candidates(snap, [], everything).filter((c) => c.id.startsWith("quest:Recipe for Disaster")).map((c) => [c.id, c.pts]));
  assert.equal(got["quest:Recipe for Disaster"], 100);
  const parts = Object.keys(got).filter((id) => id !== "quest:Recipe for Disaster");
  assert.equal(parts.length, 10, "still suggested");
  for (const id of parts) {
    assert.equal(got[id], 0, id);
    assert.equal(stepPoints(id), 0, "nor on a route");
  }
});

test("points: route steps pay for quests and diaries only", () => {
  assert.ok(stepPoints("quest:Dragon Slayer II") > 0);
  assert.equal(stepPoints("diary:Ardougne:elite"), 120);
  assert.equal(stepPoints("skill:slayer:3258594"), 0);
  assert.equal(stepPoints("qp"), 0);
});

test("points: combat achievement suggestions and goals also carry the game's own points", () => {
  const snap = samples[0];
  const left = snap.combatAchievements.tasks.filter((t) => !t.done);
  const worth = (tasks) => tasks.reduce((n, t) => n + CA_TIER_POINTS[t.tier], 0);
  const all = candidates(snap, [], { ...everything, categories: new Set(["combat"]) });
  const single = all.filter((c) => c.id.startsWith("ca:")), bundles = all.filter((c) => c.id.startsWith("cabundle:"));
  assert.ok(single.length && bundles.length);
  for (const c of single) assert.equal(c.caPts, worth(left.filter((t) => t.id === c.meta.task)), c.id);
  for (const c of bundles) {
    const tasks = left.filter((t) => t.monster === c.meta.monster && t.tier === c.meta.tier);
    assert.equal(c.caPts, worth(tasks), c.id);
    assert.ok(c.why.includes(`${tasks.length} ${c.meta.tier} tasks left`), c.why.join("; "));
  }
  for (const c of all) assert.ok(!c.why.some((w) => /worth|more points/.test(w)), `${c.id}: the lines don't say "points" without whose`);

  const { monster, tier } = bundles[0].meta, task = single[0].meta.task;
  const goals = [{ id: "a", type: "catask", task, name: "x", tier: single[0].meta.tier }, { id: "b", type: "cabundle", monster, tier },
    { id: "c", type: "caboss", monster, tier }, { id: "d", type: "ca", tier: "Grandmaster" }, { id: "e", type: "custom", text: "x" }];
  const pts = Object.fromEntries(candidates(snap, goals, { ...everything, categories: new Set(["goals"]) }).map((c) => [c.goal.id, c.caPts]));
  assert.equal(pts.a, single[0].caPts, "the same as the suggestion");
  assert.equal(pts.b, bundles[0].caPts);
  assert.ok(pts.c >= pts.b, "and any easier tasks there");
  assert.deepEqual([pts.d, pts.e], [0, 0]);
});
