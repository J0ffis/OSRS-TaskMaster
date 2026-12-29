// The hiscores' All-time points (src/alltime.js), rule by rule. Runs without the service; the
// uploads themselves are in api.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POINTS, taskPoints } from "../../web/points.js";
import { allTime } from "../src/alltime.js";
import { OUT, questLengthsModule } from "../scripts/build-quest-lengths.mjs";

const json = (f) => JSON.parse(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"));
const reqs = json("data/quest-reqs.json").quests;
const done = (...names) => ({ quests: names.map((name) => ({ name, state: "FINISHED" })) });

test("all-time: the service's quest lengths match web/data/quest-reqs.json", () => {
  assert.equal(readFileSync(OUT, "utf8").replaceAll("\r\n", "\n"), questLengthsModule(), "run: node sync/scripts/build-quest-lengths.mjs");
});

test("all-time: quests and miniquests by length, finished ones only, each once", () => {
  for (const [name, q] of Object.entries(reqs)) {
    if (name.startsWith("Recipe for Disaster - ")) continue;
    assert.deepEqual(allTime(done(name)), { pts: taskPoints(`quest:${name}`, { questLength: q.length }), tasks: 1 }, name);
  }
  assert.deepEqual(allTime(done("A Quest Added Tomorrow", "constructor")), { pts: 2 * POINTS.questUnknown, tasks: 2 });
  assert.equal(allTime(done("Cook's Assistant", "Cook's Assistant")).tasks, 1);
  assert.deepEqual(allTime({ quests: [{ name: "Cook's Assistant", state: "IN_PROGRESS" }, { name: "Dragon Slayer I", state: "NOT_STARTED" }] }), { pts: 0, tasks: 0 });
});

test("all-time: Recipe for Disaster counts once, as the whole quest", () => {
  const parts = Object.keys(reqs).filter((n) => n.startsWith("Recipe for Disaster - "));
  assert.equal(parts.length, 10);
  assert.deepEqual(allTime(done("Recipe for Disaster", ...parts)), { pts: 100, tasks: 1 });
  assert.deepEqual(allTime(done(...parts)), { pts: 0, tasks: 0 }, "parts alone don't count");
});

test("all-time: diary tiers, combat tasks, combat reward tiers and collection log ranks", () => {
  assert.deepEqual(allTime({ diaries: { Desert: { easy: true, medium: true, hard: false, elite: "yes" }, Falador: { elite: true } } }), { pts: 10 + 25 + 120, tasks: 3 });
  const tasks = [{ id: 1, tier: "Easy", done: true }, { id: 1, tier: "Easy", done: true }, { id: 2, tier: "Master", done: true }, { id: 3, tier: "Elite", done: false }, { id: 4, tier: "toString", done: true }];
  assert.deepEqual(allTime({ combatAchievements: { tasks } }), { pts: 5 + 75, tasks: 2 });
  const thresholds = { Easy: 41, Medium: 161, Hard: 0 };
  assert.deepEqual(allTime({ combatAchievements: { points: 40, thresholds } }), { pts: 0, tasks: 0 });
  assert.deepEqual(allTime({ combatAchievements: { points: 161, thresholds } }), { pts: 25 + 50, tasks: 2 }, "a threshold of 0 isn't known yet");
  assert.deepEqual(allTime({ collectionLog: { obtained: 299 } }), { pts: 25, tasks: 1 });
  assert.deepEqual(allTime({ collectionLog: { obtained: 500 } }), { pts: 25 + 50 + 75, tasks: 3 });
});

test("all-time: levels, XP and single log items, pets and pages don't count", () => {
  const items = [{ id: 1, name: "Pet snakeling", quantity: 1 }];
  assert.deepEqual(allTime({ skills: { Attack: { level: 99, xp: 200e6 } }, collectionLog: { items: { 1: 1 }, pages: { Zulrah: { items } } } }), { pts: 0, tasks: 0 });
});

test("all-time: a missing or odd section counts as 0 and leaves the rest", () => {
  const good = { collectionLog: { obtained: 100 } };
  for (const odd of [undefined, null, 5, "x", {}, [null, 3], { tasks: 5, thresholds: null }]) {
    assert.deepEqual(allTime({ ...good, quests: odd, diaries: odd, combatAchievements: odd }), { pts: 25, tasks: 1 }, JSON.stringify(odd));
    assert.deepEqual(allTime({ ...done("Dragon Slayer II"), collectionLog: odd }).tasks, 1);
  }
});

test("all-time: every sample account adds up from the website's own points", () => {
  for (const { id } of json("samples/index.json").accounts) {
    const p = json(`samples/${id}.json`);
    const worth = [
      ...p.quests.filter((q) => q.state === "FINISHED" && !q.name.startsWith("Recipe for Disaster - ")).map((q) => taskPoints(`quest:${q.name}`, { questLength: reqs[q.name]?.length })),
      ...Object.entries(p.diaries).flatMap(([r, tiers]) => Object.keys(tiers).filter((t) => tiers[t] === true).map((t) => taskPoints(`diary:${r}:${t}`))),
      ...p.combatAchievements.tasks.filter((t) => t.done).map((t) => taskPoints(`ca:${t.id}`, { caTier: t.tier })),
      ...Object.entries(p.combatAchievements.thresholds).filter(([, need]) => need > 0 && p.combatAchievements.points >= need).map(([t]) => taskPoints(`catier:${t}`)),
      ...[["Bronze", 100], ["Iron", 300], ["Steel", 500], ["Black", 700]].filter(([, n]) => p.collectionLog.obtained >= n).map(([r]) => taskPoints(`clogrank:${r}`)),
    ];
    assert.deepEqual(allTime(p), { pts: worth.reduce((a, b) => a + b, 0), tasks: worth.length }, id);
  }
});
