// The hiscores' All-time points (src/alltime.js), rule by rule. Runs without the service; the
// uploads themselves are in api.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POINTS, taskPoints } from "../../web/points.js";
import { allTime as total, finishedEver } from "../src/alltime.js";
import { COMBAT_TASKS } from "../src/game-tasks.js";
import { finishedTasks, listedTasks } from "../src/tasks.js";
import { OUT, questLengthsModule } from "../scripts/build-quest-lengths.mjs";

const json = (f) => JSON.parse(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"));
const reqs = json("data/quest-reqs.json").quests;
const allTime = (profile, paid) => total(finishedEver(profile), paid);
const idsOf = (tier) => Object.values(COMBAT_TASKS[tier]).flat();
const done = (...names) => ({ quests: names.map((name) => ({ name, state: "FINISHED" })) });

test("all-time: the service's quest lengths match web/data/quest-reqs.json", () => {
  assert.equal(readFileSync(OUT, "utf8").replaceAll("\r\n", "\n"), questLengthsModule(), "run: node sync/scripts/build-quest-lengths.mjs");
});

test("all-time: quests and miniquests by length, finished ones only, each once", () => {
  for (const [name, q] of Object.entries(reqs)) {
    if (name.startsWith("Recipe for Disaster - ")) continue;
    assert.deepEqual(allTime(done(name)), { pts: taskPoints(`quest:${name}`, { questLength: q.length }), tasks: 1 }, name);
  }
  assert.deepEqual(allTime(done("A Quest Added Tomorrow", "constructor")), { pts: 0, tasks: 0 }, "not a quest the game has (yet)");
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
  const [easy, hard] = ["Easy", "Hard"].map(idsOf), [master] = idsOf("Master"), [elite] = idsOf("Elite");
  const tasks = [{ id: easy[0], tier: "Grandmaster", done: true }, { id: easy[0], tier: "Easy", done: true }, { id: master, done: true }, { id: elite, done: false }, { id: 999_999, tier: "Elite", done: true }];
  assert.deepEqual(allTime({ combatAchievements: { tasks } }), { pts: 5 + 75, tasks: 2 }, "each once, at the tier the game gives it, and only the game's");
  const thresholds = { Easy: 41, Medium: 161, Hard: 0 };
  const finished = (ids, needs = thresholds) => allTime({ combatAchievements: { points: 9999, thresholds: needs, tasks: ids.map((id) => ({ id, done: true })) } });
  assert.equal(finished(easy.slice(1)).tasks, easy.length - 1, "one point short of Easy, whatever the profile says its points are");
  assert.equal(finished(easy).tasks, easy.length + 1);
  const all = [...easy, ...idsOf("Medium"), ...hard];
  assert.equal(finished(all).tasks, all.length + 2, "a threshold of 0 isn't known yet");
  assert.equal(finished(easy.slice(0, 5), { Easy: 1, Medium: 1, Hard: 1 }).tasks, 5, "a threshold that is far too low isn't believed");
  assert.deepEqual(allTime({ collectionLog: { obtained: 299 } }), { pts: 25, tasks: 1 });
  assert.deepEqual(allTime({ collectionLog: { obtained: 500 } }), { pts: 25 + 50 + 75, tasks: 3 });
});

test("all-time: levels, XP and single log items, pets and pages from before joining don't count", () => {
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

test("all-time: TaskMaster's tasks are added, and one in both counts once at the higher points", () => {
  const id = idsOf("Easy")[0], ca = `ca:${id}`;
  const p = { ...done("Dragon Slayer I"), diaries: { Desert: { easy: true } }, combatAchievements: { tasks: [{ id, done: true }] }, collectionLog: { obtained: 100 } };
  const alone = allTime(p);
  assert.equal(alone.tasks, 4);
  const overlap = [...finishedEver(p)];
  assert.deepEqual(overlap.map((t) => t[0]), ["quest:Dragon Slayer I", ca, "diary:Desert:easy", "clogrank:Bronze"], "the keys tasks.js uses");
  assert.deepEqual(allTime(p, overlap), alone, "all four in both: nothing added");
  const others = [["lvl:slayer:85", 40], ["xp:slayer:50000000", 150], ["clog:5", 25], ["clogpage:Zulrah", 30], ["cabundle:Zulrah|Easy", 5]];
  assert.deepEqual(allTime(p, [...overlap, ...others]), { pts: alone.pts + 250, tasks: 9 });
  assert.deepEqual(allTime(p, [[ca, 1], ["diary:Desert:easy", 60]]), { pts: alone.pts + 50, tasks: 4 }, "the higher of the two, either way");
  assert.deepEqual(allTime(p, [["quest:X", 0], [ca, 0]]), alone, "noted without points: not TaskMaster's");
  // Paid once, no longer shown by the profile (a threshold moved, say): still counted.
  assert.deepEqual(allTime({}, [["catier:Easy", 25], ["ca:9", 40]]), { pts: 65, tasks: 2 });
});

test("all-time: the keys are the ones TaskMaster's tasks are noted under", () => {
  for (const { id } of json("samples/index.json").accounts) {
    const p = json(`samples/${id}.json`);
    const ever = finishedEver(p);
    const picks = { tiers: { Mix: [...ever].map(([key, pts]) => ({ id: key, pts })) } };
    assert.deepEqual(finishedTasks(listedTasks(picks, []), p), ever, id);
  }
});

test("all-time: never below Points, whatever was paid", () => {
  const p = json("samples/main.json");
  const ever = [...finishedEver(p)];
  for (let n = 1; n < 40; n++) {
    const paid = [...ever.filter((_, i) => (i * n) % 7 < 3).map(([k, v]) => [k, v + ((n * 13) % 50) - 20]), ["lvl:slayer:85", n]].filter((t) => t[1] > 0);
    const all = allTime(p, paid);
    assert.ok(all.pts >= paid.reduce((a, t) => a + t[1], 0) && all.tasks >= paid.length);
    assert.ok(all.pts >= allTime(p).pts);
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
