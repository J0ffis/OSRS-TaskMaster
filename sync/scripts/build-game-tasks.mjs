// Writes sync/src/game-tasks.js: the diaries, combat tasks and collection log slots the game has, from
// tests/fixtures/game-names.json. The hiscores only pay for tasks on these lists (src/worth.js). Quests
// have their own list, src/quest-lengths.js.
//
//   node scripts/build-game-tasks.mjs      (scripts/Update-GameData.ps1 runs it after new game names)
//
// test/worth.test.mjs fails if the two get out of step.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const OUT = new URL("../src/game-tasks.js", import.meta.url);

export function gameTasksModule() {
  const game = JSON.parse(readFileSync(new URL("../../tests/fixtures/game-names.json", import.meta.url), "utf8"));
  const tasks = {}; // tier -> monster -> task ids
  for (const t of game.combatAchievements) ((tasks[t.tier] ??= {})[t.monster] ??= []).push(t.id);
  const row = ([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)},\n`;
  const tier = ([name, monsters]) => `  ${JSON.stringify(name)}: {\n${Object.entries(monsters).map((m) => `  ${row(m)}`).join("")}  },\n`;
  return "// Made by scripts/build-game-tasks.mjs from tests/fixtures/game-names.json (the game's own names and ids).\n"
    + `// Don't edit it by hand.\n\nexport const DIARY_REGIONS = ${JSON.stringify(game.diaries)};\n`
    + `\n/** Combat tasks: tier -> monster -> task ids. */\nexport const COMBAT_TASKS = {\n${Object.entries(tasks).map(tier).join("")}};\n`
    + `\n/** Collection log pages: the item ids on each. */\nexport const LOG_PAGES = {\n${Object.entries(game.pages).map(([name, p]) => row([name, p.items.map((i) => i.id)])).join("")}};\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(OUT, gameTasksModule());
  console.log(`Wrote ${fileURLToPath(OUT)}`);
}
