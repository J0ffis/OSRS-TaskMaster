// What a task pays is the service's own business (src/worth.js): the points sent with it, and tasks the
// game doesn't have, change nothing. Also which uploads can't be right (src/plausible.js), and that reading
// the stored profile in the database gives the same answers as reading an uploaded one (src/progress.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidates, setDropRates, setQuestReqs, stepPoints, xpForLevel } from "../../web/recommender.js";
import { POINTS } from "../../web/points.js";
import { COMBAT_TASKS, LOG_PAGES } from "../src/game-tasks.js";
import { implausible } from "../src/plausible.js";
import { finishedTasks, listedTasks } from "../src/tasks.js";
import { taskWorth } from "../src/worth.js";
import { gameTasksModule, OUT } from "../scripts/build-game-tasks.mjs";
import { player, scratch, sql, api, profile } from "./helpers.mjs";

const json = (f) => JSON.parse(readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8"));
setDropRates(json("data/drop-rates.json"));
setQuestReqs(json("data/quest-reqs.json"));
const samples = json("samples/index.json").accounts.map((a) => json(`samples/${a.id}.json`));
const everything = { content: { minigames: true, wilderness: true, clues: true } };

test("worth: the service's list of tasks matches the game names", () => {
  assert.equal(readFileSync(OUT, "utf8").replaceAll("\r\n", "\n"), gameTasksModule(), "run: node sync/scripts/build-game-tasks.mjs");
});

test("worth: everything the website suggests pays exactly what the website shows", () => {
  let n = 0;
  for (const snap of samples) {
    for (const c of candidates(snap, [], everything)) {
      if (c.id.startsWith("clogfam:")) continue; // paid per piece, below
      assert.equal(taskWorth(c.id.replace(/^pet:/, "clog:"), c.pts), c.pts, c.id);
      n++;
    }
    for (const q of snap.quests) assert.equal(taskWorth(`quest:${q.name}`), stepPoints(`quest:${q.name}`), q.name);
  }
  assert.ok(n > 500, `${n} suggestions`);
});

test("worth: points sent with a task are ignored, except a log item's up to the most one pays", () => {
  const [item] = LOG_PAGES.Zulrah.filter((id) => !LOG_PAGES["All Pets"].includes(id));
  for (const sent of [0, 1, 500]) {
    assert.equal(taskWorth("quest:Cook's Assistant", sent), POINTS.quest["Very Short"]);
    assert.equal(taskWorth("diary:Desert:elite", sent), 120);
    assert.equal(taskWorth(`clog:${LOG_PAGES["All Pets"][0]}`, sent), POINTS.pet);
  }
  assert.deepEqual([0, 10, 25, 75, 500].map((sent) => taskWorth(`clog:${item}`, sent)), [0, 10, 25, 75, 75]);
});

test("worth: a task the game doesn't have pays nothing, nor a real one written another way", () => {
  const task = COMBAT_TASKS.Easy.Barrows[0], item = LOG_PAGES.Zulrah[0];
  for (const key of ["quest:Made up", "quest:constructor", "quest:cape", "quest:Recipe for Disaster - Evil Dave", "quest: Cook's Assistant", "quest:cook's assistant",
    "diary:Atlantis:elite", "diary:Desert:toString", "diary:Desert:Elite", "ca:999999", `ca:0${task}`, `ca: ${task}`, `ca:${task}.0`, "ca:", "cabundle:Barrows|Nightmare", "cabundle:Nobody|Easy", "cabundle:constructor|Easy", "cabundle:Barrows|constructor",
    "catier:Legend", "catier:constructor", "clog:1", `clog:0${item}`, `clog:${item} `, "clog:unknown", "clogpage:Made up", "clogpage:constructor", "clogrank:Wood",
    "lvl:attack:98", "lvl:attack:100", "lvl:attack:0", "lvl:attack:099", "lvl:attack:9.9", "lvl:cheating:99", "lvl:overall:99", "lvl:constructor:99", "xp:attack:1", "xp:attack:25e6", "xp:overall:25000000", "xp:attack:constructor",
    "goal:x", "custom", ""]) assert.equal(taskWorth(key, 500), 0, key);
});

test("worth: a made-up list finishes only what the game has, at our points", () => {
  const real = LOG_PAGES["Barrows Chests"][0];
  const snap = { quests: ["Made up", "Cook's Assistant"].map((name) => ({ name, state: "FINISHED" })), diaries: { Atlantis: { easy: true } },
    combatAchievements: { points: 9999, thresholds: { Easy: 1 }, tasks: [{ id: 999_999, monster: "Me", tier: "Grandmaster", done: true }] },
    collectionLog: { pages: { Mine: { items: [{ id: 77_777, name: "Gem", quantity: 1 }, { id: real, name: "Gem", quantity: 1 }] } }, items: { 77_777: 1 } } };
  const picks = { tiers: { Quick: ["quest:Made up", "quest:Cook's Assistant", "diary:Atlantis:easy", "ca:999999", "cabundle:Me|Grandmaster", "catier:Easy", "clogpage:Mine", "clog:77777"].map((id) => ({ id, pts: 500 })) }, goalPts: { g: 500 } };
  assert.deepEqual([...finishedTasks(listedTasks(picks, [{ id: "g", type: "item", item: "Gem" }]), snap)], [["quest:Cook's Assistant", 10], [`clog:${real}`, 75]]);
});

test("plausible: every sample account's skills are, at every level's edges", () => {
  for (const snap of samples) assert.equal(implausible(snap.skills, snap.skills), null);
  for (let level = 1; level <= 99; level++) {
    const at = (l, xp) => implausible({ attack: { level: l, xp } }, null);
    assert.equal(at(level, xpForLevel(level)), null, `${level}`);
    if (level > 1) assert.equal(at(level, xpForLevel(level) - 1), "level", `${level}, 1 XP short`);
    if (level < 99) assert.equal(at(level, xpForLevel(level + 1)), "level", `${level}, with the XP of the next`);
  }
});

test("plausible: less XP than last time, impossible figures, and nothing to go on", () => {
  const a = (level, xp) => ({ attack: { level, xp } });
  assert.equal(implausible(a(50, 101_333), a(50, 101_334)), "xp-down");
  assert.equal(implausible(a(50, 101_334), a(50, 101_334)), null);
  assert.equal(implausible(a(99, 200e6), null), null);
  for (const odd of [a(99, 200e6 + 1), a(100, 14e6), a(0, 0), a(1.5, 90), a(1, -1), a(1, NaN)]) assert.equal(implausible(odd, null), "level", JSON.stringify(odd));
  for (const none of [undefined, null, {}, "x", { attack: null }, { attack: { level: 5 } }, { cheating: { level: 1, xp: 1e9 } }, { overall: { level: 2000, xp: 1e9 } }]) {
    assert.equal(implausible(none, a(50, 101_333)), null);
    assert.equal(implausible(a(50, 101_333), none), null);
  }
});

/** A player who joined, with this list saved; `put` uploads (as if the last upload was long ago) and gives the reply's hiscore part. */
async function joinedPlayer(tiers, first) {
  const p = await player();
  const put = async (extra) => {
    sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${p.id}'`);
    const r = await api("PUT", "/v1/profile", { key: p.key, body: { profile: profile(p.name, extra), hiscore: true, account: p.name } });
    assert.equal(r.status, 200, r.text);
    return r.data.hiscore;
  };
  await put(first);
  assert.equal((await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: { tiers: { Mix: tiers } } })).status, 200);
  const everOf = () => sql(`SELECT pts, tasks FROM hiscore_alltime WHERE id = '${p.id}'`)[0];
  return { p, put, everOf };
}

const combatTask = (id, done) => ({ id, name: "x", monster: "x", tier: "Easy", done });

test("hiscores: every kind of task is judged against the stored profile, and invented ones pay nothing", scratch, async () => {
  const boss = "Barrows", easy = COMBAT_TASKS.Easy[boss], page = Object.entries(LOG_PAGES).find(([, ids]) => ids.length < 6);
  // Most of what was logged before, so the service can tell what is new.
  const had = Object.fromEntries(Object.values(LOG_PAGES).flat().filter((id) => ![...LOG_PAGES.Zulrah, ...page[1]].includes(id)).slice(0, 60).map((id) => [id, 1]));
  const ids = [`lvl:magic:50`, `quest:Animal Magnetism`, "diary:Desert:easy", `ca:${easy[0]}`, `cabundle:${boss}|Easy`, `clog:${LOG_PAGES.Zulrah[0]}`, `clogpage:${page[0]}`, "clogrank:Bronze", "quest:Made up", "ca:999999"];
  const before = {
    skills: { magic: { level: 40, xp: 37_224 } }, quests: [{ name: "Animal Magnetism", state: "IN_PROGRESS" }, null, "odd"], diaries: { Desert: { easy: false } },
    combatAchievements: { tasks: [...easy.map((id) => combatTask(id, false)), 5] }, collectionLog: { obtained: 99, items: had, pages: { Odd: 5, None: null, Zulrah: { items: [{ id: LOG_PAGES.Zulrah[0], name: "x", quantity: 0 }, "odd"] } } },
  };
  const after = {
    skills: { magic: { level: 50, xp: 101_333 } }, quests: ["Animal Magnetism", "Made up"].map((name) => ({ name, state: "FINISHED" })), diaries: { Desert: { easy: true } },
    combatAchievements: { tasks: [...easy, 999_999].map((id) => combatTask(id, true)) }, collectionLog: { obtained: 100, items: { ...had, ...Object.fromEntries(page[1].map((id) => [id, 1])) }, pages: { Zulrah: { items: [{ id: LOG_PAGES.Zulrah[0], name: "x", quantity: 1 }] } } },
  };
  const list = ids.map((id) => ({ id, title: id, pts: 500 }));
  const one = await joinedPlayer(list, before);
  const worth = ids.map((id) => taskWorth(id, 500));
  assert.deepEqual(worth.slice(-2), [0, 0]);
  const got = await one.put(after);
  assert.deepEqual([got.pts, got.tasks], [worth.reduce((a, b) => a + b, 0), 8]);

  // Already done in the stored profile: noted, never paid. Joined after it was done.
  const two = await joinedPlayer(list, after);
  const none = await two.put(after);
  assert.deepEqual([none.pts, none.tasks], [0, 0]);
  assert.equal(sql(`SELECT COUNT(*) AS n FROM hiscore_tasks WHERE id = '${two.p.id}' AND pts = 0`)[0].n, 8);
});

test("hiscores: an upload that can't be right is accepted and flagged, and changes no points", scratch, async () => {
  const magic = (level, xp, ...done) => ({ skills: { magic: { level, xp } }, quests: ["Animal Magnetism", "A Kingdom Divided"].map((name) => ({ name, state: done.includes(name) ? "FINISHED" : "NOT_STARTED" })) });
  const { p, put, everOf } = await joinedPlayer([{ id: "quest:Animal Magnetism", title: "a", pts: 25 }, { id: "quest:A Kingdom Divided", title: "b", pts: 50 }], magic(50, 110_000));
  const flags = () => sql(`SELECT reason, n FROM upload_flags WHERE id = '${p.id}'`)[0];
  assert.equal((await put(magic(50, 110_000, "Animal Magnetism"))).pts, 25);
  assert.equal(flags(), undefined);
  const ever = everOf();

  const down = await put(magic(50, 105_000, "Animal Magnetism", "A Kingdom Divided"));
  assert.deepEqual([down.pts, down.tasks, down.listed], [25, 1, true]);
  assert.match(down.note, /lower than in your last upload/);
  assert.deepEqual(everOf(), ever);
  assert.deepEqual(flags(), { reason: "xp-down", n: 1 });
  assert.equal((await api("GET", `/v1/profile/${p.id}`)).data.profile.skills.magic.xp, 105_000, "the profile itself is the new one");

  assert.match((await put(magic(99, 105_000))).note, /didn't match its XP/);
  assert.deepEqual(flags(), { reason: "level", n: 2 });

  // The next good one counts as usual: a rollback only costs what it was uploaded with.
  const next = await put(magic(50, 106_000, "Animal Magnetism", "A Kingdom Divided"));
  assert.equal(next.note, null);
  assert.equal(everOf().pts, 75);
  assert.deepEqual(flags(), { reason: "level", n: 2 });
  assert.equal((await api("DELETE", "/v1/profile", { key: p.key })).status, 200);
  assert.equal(flags(), undefined, "Delete my uploaded data removes the flag too");
});
