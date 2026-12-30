// The monthly look for quests, combat tasks and items we don't have yet (scripts/check-game-data.mjs).
// The wiki isn't asked here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newInGame } from "../scripts/check-game-data.mjs";

const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
const game = read("tests/fixtures/game-names.json"), reqs = read("web/data/quest-reqs.json");
const same = () => ({
  quests: game.quests.map((page_name) => ({ page_name: page_name.replace(/'/g, "&#039;") })),
  tasks: game.combatAchievements.map(({ id, name, tier, monster }) => ({ id, name, tier, monster })),
  items: Object.values(game.pages).flatMap((p) => p.items).map((i) => ({ item_id: i.id, item_name: i.name })),
});

test("game data check: nothing to say when the wiki has what we have", () => {
  const wiki = same();
  // Pages that aren't a quest of their own, a miniquest, and one item under another id.
  wiki.quests.push({ page_name: "Recipe for Disaster/Full guide" }, { page_name: "Recipe for Disaster/Freeing King Awowogei" });
  wiki.items.push({ item_id: 999999, item_name: wiki.items[0].item_name.toUpperCase() });
  assert.deepEqual(newInGame(game, reqs, wiki), []);
});

test("game data check: says what's new or changed, once", () => {
  const wiki = same();
  wiki.quests.push({ page_name: "The King&#039;s Test" }, { page_name: "Small Test (miniquest)" });
  wiki.tasks.push({ id: 99999, name: "Test Champion", tier: "Elite", monster: "Test Boss" });
  wiki.tasks[0] = { ...wiki.tasks[0], tier: "Master" };
  wiki.items.push({ item_id: 999999, item_name: "Test pet" }, { item_id: 999999, item_name: "Test pet" });
  const old = game.combatAchievements[0];
  assert.deepEqual(newInGame(game, reqs, wiki), [
    "Quest: The King's Test", "Quest: Small Test",
    `Combat task changed: ${old.name} (${old.tier}) is now ${old.name} (Master)`,
    "Combat task: Test Champion (Elite, Test Boss)",
    "Collection log item: Test pet",
  ]);
});
