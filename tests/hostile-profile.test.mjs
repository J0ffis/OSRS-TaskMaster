// A profile somebody else made (a share link, a public name, a file to paste) can hold anything. None of
// it may reach the page as markup, whichever Account tab is open.

import { html } from "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fullAccount, loadDropRates } from "./test-account.mjs";

const { state } = await import("../web/ui/state.js");
const { renderTabs } = await import("../web/ui/account.js");
const { links, local } = await import("../web/ui/data.js");
const { cleanServerText } = await import("../web/server-text.js");
loadDropRates();

const EVIL = `"><img src=x onerror=alert(1)>`;
const TABS = ["skills", "quests", "diaries", "combat", "clog", "pets"];

/** `value` with everything a page only prints replaced by markup, keeping the shape it needs. */
function hostile() {
  const s = JSON.parse(JSON.stringify(fullAccount()));
  s.player.name = EVIL;
  s.skills.attack = { level: EVIL, xp: EVIL };
  s.quests[0].name = EVIL;
  s.quests[1].state = EVIL;
  s.diaries[EVIL] = { easy: true };
  s.combatAchievements.points = EVIL;
  s.combatAchievements.thresholds = Object.fromEntries(["Easy", "Medium", "Hard", "Elite", "Master", "Grandmaster"].map((t) => [t, EVIL]));
  Object.assign(s.combatAchievements.tasks[0], { name: EVIL, monster: EVIL, type: EVIL, description: EVIL });
  s.collectionLog.categories = { [EVIL]: { obtained: EVIL, total: EVIL }, Bosses: null };
  const page = Object.values(s.collectionLog.pages)[0];
  Object.assign(page, { tab: EVIL });
  Object.assign(page.items[0], { id: EVIL, name: EVIL, quantity: 2 });
  s.collectionLog.pages[EVIL] = { tab: EVIL, items: [{ id: 1, name: EVIL, quantity: EVIL }] };
  return s;
}

test("no Account tab lets a profile's text become markup", () => {
  state.snap = state.raw = hostile();
  state.name = "x";
  for (const tab of TABS) {
    state.tab = tab;
    renderTabs();
    const out = html("#tabbody");
    assert.ok(out.length > 100, `${tab} was drawn`);
    assert.doesNotMatch(out, /<img src=x/, tab);
  }
});

test("a pasted profile is cleaned, also one kept in this browser from before", () => {
  localStorage.setItem("tm.profile:old one", JSON.stringify({ player: { name: "Old One" }, killCounts: { [EVIL]: 5 } }));
  assert.deepEqual(local.get("Old One"), cleanServerText({ player: { name: "Old One" }, killCounts: { [EVIL]: 5 } }));
  assert.doesNotMatch(Object.keys(local.get("Old One").killCounts)[0], /[<>"]/);
  assert.equal(local.get("nobody"), null);
});

test("two profiles with one name: opening it by name takes the player's own", () => {
  links.save([{ id: "a".repeat(22), name: "Zezima", edit: null }, { id: "b".repeat(22), name: "zezima", edit: "token" }]);
  assert.equal(links.byName("Zezima").id, "b".repeat(22));
  links.save([{ id: "a".repeat(22), name: "Zezima", edit: null }, { id: "c".repeat(22), name: "Zezima", edit: null }]);
  assert.equal(links.byName("ZEZIMA").id, "a".repeat(22), "no own one: the latest opened, as before");
  assert.equal(links.byName("nobody"), undefined);
});
