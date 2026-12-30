// The service judges finished tasks with its own small copy of the rules (src/tasks.js), so it has to
// agree with the website's: on every sample account, for every kind of task.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidates, goalProgress } from "../../web/recommender.js";
import { isQuestPart } from "../../web/points.js";
import { LOG_PAGES } from "../src/game-tasks.js";
import { finishedTasks, listedTasks } from "../src/tasks.js";

const json = (f) => JSON.parse(readFileSync(new URL(`../../web/samples/${f}`, import.meta.url), "utf8"));
const samples = json("index.json").accounts.map((a) => [a.id, json(`${a.id}.json`)]);
const everything = { content: { minigames: true, wilderness: true, clues: true } };

function everyGoal(snap) {
  const goals = [];
  const add = (g) => goals.push({ id: `g${goals.length}`, ...g });
  for (const s of Object.keys(snap.skills).filter((s) => s !== "overall")) { add({ type: "skill", skill: s, level: 70 }); add({ type: "xp", skill: s, xp: 25e6 }); }
  for (const q of snap.quests) if (!isQuestPart(q.name)) add({ type: "quest", quest: q.name });
  for (const region of Object.keys(snap.diaries)) for (const tier of ["easy", "medium", "hard", "elite"]) add({ type: "diary", region, tier });
  for (const t of snap.combatAchievements.tasks) { add({ type: "catask", task: t.id }); add({ type: "cabundle", monster: t.monster, tier: t.tier }); }
  for (const tier of Object.keys(snap.combatAchievements.thresholds)) add({ type: "ca", tier });
  for (const [page, p] of Object.entries(snap.collectionLog.pages)) {
    add({ type: "clog", page });
    for (const i of p.items) add({ type: "item", item: i.name });
  }
  return goals;
}

test("tasks: the service and the website agree on what is done", () => {
  let done = 0, open = 0;
  for (const [id, snap] of samples) {
    for (const g of everyGoal(snap)) {
      const here = finishedTasks(listedTasks({ goalPts: { [g.id]: 10 } }, [g]), snap).size > 0;
      assert.equal(here, goalProgress(g, snap).done, `${id}: ${JSON.stringify(g)}`);
      here ? done++ : open++;
    }
  }
  assert.ok(done > 500 && open > 500, `${done} done, ${open} open`);
});

test("tasks: nothing the website suggests counts as finished yet", () => {
  for (const [id, snap] of samples) {
    const all = candidates(snap, [], everything);
    // Items that share a name with one already logged read as logged (they're noted as old progress).
    const owned = new Set(Object.values(snap.collectionLog.pages).flatMap((p) => p.items).filter((i) => i.quantity > 0).map((i) => i.name));
    const tiers = { All: all.map((c) => ({ id: c.id, pts: c.pts, goal: c.meta?.family ? { type: "family", items: c.meta.items.filter((n) => !owned.has(n)) } : null })) };
    assert.ok(all.length > 20);
    assert.deepEqual([...finishedTasks(listedTasks({ tiers }, []), snap).keys()], [], id);
  }
});

test("tasks: Recipe for Disaster pays as the whole quest, never for its parts", () => {
  const whole = "Recipe for Disaster", part = "Recipe for Disaster - Evil Dave";
  const quests = [whole, part].map((name) => ({ name, state: "FINISHED" }));
  // As a list saved before the parts were worth nothing has them: a card, a route step and a goal.
  const picks = { tiers: { Quick: [{ id: `quest:${part}`, pts: 25 }, { id: `quest:${whole}`, pts: 100 }] }, route: { steps: [{ key: `quest:${part}`, pts: 25 }] }, goalPts: { g: 25 } };
  assert.deepEqual([...finishedTasks(listedTasks(picks, [{ id: "g", type: "quest", quest: part }]), { quests })], [[`quest:${whole}`, 100]]);
});

test("tasks: a piece of a family, a pet and a pet goal count as the item logged", () => {
  // Two pieces of one set and a pet, by their real ids.
  const [red, blue] = LOG_PAGES["Barrows Chests"], pup = LOG_PAGES["All Pets"][0];
  const profile = { collectionLog: { obtained: 300, items: { [red]: 1 }, pages: { P: { items: [{ id: red, name: "Red hat", quantity: 0 }, { id: blue, name: "Blue hat", quantity: 0 }, { id: pup, name: "Pup", quantity: 1 }] } } } };
  const picks = { goalPts: { g: 100 }, tiers: { Quick: [
    { id: "clogfam:P:hat", pts: 10, goal: { type: "family", items: ["Red hat", "Blue hat"] } }, { id: `pet:${pup}`, pts: 90 },
    { id: "clogrank:Iron", pts: 50 }, { id: "clogrank:Steel", pts: 75 }, { id: "goal:g", pts: 100 }, { id: "quest:cape", pts: 0 }] } };
  assert.deepEqual([...finishedTasks(listedTasks(picks, [{ id: "g", type: "pet", pet: "Pup" }]), profile)],
    [[`clog:${red}`, 10], [`clog:${pup}`, 100], ["clogrank:Iron", 50]]);
});
