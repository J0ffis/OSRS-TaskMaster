// web/clean-profile.js: bad parts of a profile are dropped, everything the plugin sends is kept, and the
// website opens a profile whatever was wrong with it.

import { html } from "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanProfile } from "../web/clean-profile.js";
import { damaged, toText } from "./damaged-profiles.mjs";
import { SAMPLE_IDS, fullAccount, loadDropRates, sampleAccount } from "./test-account.mjs";

const { state } = await import("../web/ui/state.js");
const { load, local } = await import("../web/ui/data.js");
const { renderTabs } = await import("../web/ui/account.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const copy = (v) => JSON.parse(JSON.stringify(v));
loadDropRates();

/** Every field the plugin can send, on top of a sample account. */
const everything = () => ({
  ...sampleAccount("main"),
  player: { name: "Zezima", combatLevel: 126, accountType: "Normal", league: { name: "Demonic Pacts League", xpMultiplier: 5, points: 5200, regions: ["Karamja"] } },
  slayer: {
    points: 1450, streak: 612, tasksDone: 9, masterId: 8, finished: [{ at: 1, name: "Hellhounds", size: 120 }],
    task: { name: "Zulrah", boss: true, remaining: 3, initial: 9, location: "Zul-Andra", wilderness: false },
    storage: { unlocked: true, raw: 5, masterId: 8, bossId: 0, name: "Dust devils", amount: 200 },
  },
  pace: { bosses: { Zulrah: { perHour: 21.5, kills: 40, day: "2026-12-01" } }, slayer: { Hellhounds: { perHour: 300, kills: 120, day: "2026-12-01" } } },
  supplies: { asOf: 5, counts: { "Prayer potion(4)": 12 } },
  leagueTrophies: [{ league: "Shattered Relics", tier: "dragon" }],
});

test("clean profile: everything the plugin sends is kept as it is", () => {
  for (const p of [everything(), fullAccount(), ...SAMPLE_IDS.map(sampleAccount)]) assert.deepEqual(cleanProfile(copy(p)), copy(p));
  // Odd values of the right kind stay, so the page can say they can't be right (profileIssues).
  const odd = { player: { name: "a" }, skills: { attack: { level: 150, xp: -4 } }, killCounts: { Zulrah: 1.5 }, questPoints: -1 };
  assert.deepEqual(cleanProfile(copy(odd)), odd);
});

test("clean profile: it knows every field name the plugin writes", () => {
  const dir = join(root, "plugin", "src", "main", "java", "com", "osrstaskmaster");
  const known = readFileSync(join(root, "web", "clean-profile.js"), "utf8");
  const files = ["SnapshotCollector.java", "ProfileReader.java", "CollectionLog.java", "LeagueInfo.java", "LeagueTrophies.java", "SupplyTracker.java", "KillPace.java"];
  assert.ok(files.every((f) => readdirSync(dir).includes(f)));
  const names = new Set(files.flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/\.put\("([a-z]\w*)",/g)].map((m) => m[1])));
  names.delete("overall"); // a skill, and those can have any name
  assert.ok(names.size > 50, `found ${names.size}`);
  assert.deepEqual([...names].filter((n) => !new RegExp(`\\b${n}(:|,|\\b)`).test(known)), []);
});

test("clean profile: only the bad parts go", () => {
  const p = everything();
  p.quests[1] = null;
  p.killCounts.Zulrah = "lots";
  p.player.world = 302;
  p.collectionLog.pages["Abyssal Sire"].items[0].id = {};
  p.newThing = { a: 1 };
  p.skills = JSON.parse(`{"__proto__":{"level":5},"attack":{"level":50,"xp":1e999}}`);
  const want = everything();
  want.quests.splice(1, 1);
  delete want.killCounts.Zulrah;
  want.collectionLog.pages["Abyssal Sire"].items.shift();
  want.skills = { attack: { level: 50 } };
  assert.deepEqual(cleanProfile(p), want);
  assert.deepEqual(cleanProfile({ player: { name: "a" }, skills: [] }), { player: { name: "a" }, skills: {} }, "damaged skills: still a profile");
  assert.deepEqual(cleanProfile({ player: { name: "a" } }), { player: { name: "a" } }, "no skills: not one, as before");
  for (const v of [null, 5, "x", [1]]) assert.equal(cleanProfile(v), v);
});

test("clean profile: the website opens a profile whatever is wrong with it, with every tab", async () => {
  const cases = damaged(everything());
  assert.ok(cases.length >= 21);
  const realFetch = globalThis.fetch;
  try {
    for (const [what, p] of cases) {
      p.player.league = what === "the league is text" ? "yes" : undefined;
      globalThis.fetch = async (path) => new Response(String(path).includes("/v1/profile/")
        ? `{"id":"${"a".repeat(22)}","public":true,"updatedAt":5,"goals":[],"picksAt":null,"profile":${toText(p)}}` : `{"picks":null}`);
      state.name = null;
      await load("", { id: "a".repeat(22) }).catch((e) => assert.fail(`${what}: ${e.stack}`));
      assert.equal(state.name, "Zezima", `${what}: it didn't open`);
      for (const tab of ["skills", "quests", "diaries", "combat", "clog", "pets"]) {
        state.tab = tab;
        try { renderTabs(); } catch (e) { assert.fail(`${what}, ${tab}: ${e.stack}`); }
        assert.doesNotMatch(html("#tabbody"), /undefined|NaN|\[object/, `${what}, ${tab}`);
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("clean profile: a damaged profile kept in this browser from before is cleaned when it's opened", () => {
  localStorage.setItem("tm.profile:zezima", JSON.stringify({ player: { name: "Zezima" }, skills: {}, quests: [null] }));
  assert.deepEqual(local.get("Zezima").quests, []);
});
