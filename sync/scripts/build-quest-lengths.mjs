// Writes sync/src/quest-lengths.js: each quest's length (null when the wiki gives none) from
// web/data/quest-reqs.json, which is all the service needs of it (the whole file would make it slower to start).
//
//   node scripts/build-quest-lengths.mjs      (scripts/Update-GameData.ps1 runs it after new quests)
//
// test/alltime.test.mjs fails if the two get out of step.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const OUT = new URL("../src/quest-lengths.js", import.meta.url);

export function questLengthsModule() {
  const { quests } = JSON.parse(readFileSync(new URL("../../web/data/quest-reqs.json", import.meta.url), "utf8"));
  const lengths = Object.entries(quests).map(([name, q]) => `  ${JSON.stringify(name)}: ${JSON.stringify(q.length ?? null)},\n`);
  return "// Made by scripts/build-quest-lengths.mjs from web/data/quest-reqs.json (OSRS Wiki, CC BY-NC-SA 3.0).\n"
    + `// Don't edit it by hand.\nexport const QUEST_LENGTHS = {\n${lengths.join("")}};\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(OUT, questLengthsModule());
  console.log(`Wrote ${fileURLToPath(OUT)}`);
}
