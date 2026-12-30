// Whether a task is done is decided in three places: the website, the upload service and the plugin. They
// must agree, or the panel drops a suggestion the website still shows, or the hiscores don't pay for it.
// tests/fixtures/done-cases.json is one list of cases for all of them. This runs it on the website and the
// service. The plugin's own tests don't read it yet; its ids and rank table are compared here as text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLOG_RANKS } from "../web/knowledge-base.js";
import { goalProgress } from "../web/recommender.js";
import { progressOf } from "../sync/src/progress.js";
import { isDone } from "../sync/src/tasks.js";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const { profile, done, notDone } = JSON.parse(read("tests/fixtures/done-cases.json"));
const java = (name) => read(`plugin/src/main/java/com/osrstaskmaster/${name}.java`);
const kindOf = (key) => key.slice(0, key.indexOf(":"));

/** The website judges goals, not keys: the same task as a goal. Null for log ranks, which can't be one. */
function goalFor(key) {
  const [kind, a, b] = key.split(":");
  switch (kind) {
    case "lvl": return { type: "skill", skill: a, level: Number(b) };
    case "xp": return { type: "xp", skill: a, xp: Number(b) };
    case "quest": return { type: "quest", quest: a };
    case "diary": return { type: "diary", region: a, tier: b };
    case "ca": return { type: "catask", task: Number(a) };
    case "cabundle": return { type: "cabundle", monster: a.split("|")[0], tier: a.split("|")[1] };
    case "catier": return { type: "ca", tier: a };
    case "clog": return { type: "item", item: Object.values(profile.collectionLog.pages).flatMap((p) => p.items).find((i) => i.id === Number(a)).name };
    case "clogpage": return { type: "clog", page: a };
    default: return null;
  }
}

test("done rules: the website and the service agree on every case", () => {
  const progress = progressOf(profile);
  for (const [keys, want] of [[done, true], [notDone, false]]) for (const key of keys) {
    assert.equal(isDone(key, progress), want, `service: ${key}`);
    const goal = goalFor(key);
    if (goal) assert.equal(goalProgress(goal, profile).done, want, `website: ${key}`);
  }
});

test("done rules: nothing is done in an empty profile", () => {
  for (const key of [...done, ...notDone]) assert.equal(isDone(key, progressOf({})), false, key);
});

test("done rules: every kind of task the plugin judges has a case each way", () => {
  // A route step ("skill:") is the XP rule under another name, and a pet is the log item rule.
  const kinds = [...java("PickProgress").matchAll(/^\t{4}case "(\w+)":/gm)].map((m) => m[1]).filter((k) => k !== "skill" && k !== "pet");
  assert.deepEqual([...new Set(done.map(kindOf))].sort(), kinds.toSorted());
  assert.deepEqual([...new Set(notDone.map(kindOf))].sort(), kinds.toSorted());
});

test("done rules: the plugin's collection log ranks are the website's", () => {
  const list = (name) => java("ClogRanks").match(new RegExp(`${name} = \\{([^}]+)\\}`))[1].split(",").map((s) => s.trim().replace(/"/g, ""));
  assert.deepEqual(list("NAMES"), CLOG_RANKS.map((r) => r.name));
  assert.deepEqual(list("ITEMS").map(Number), CLOG_RANKS.map((r) => r.items));
});
