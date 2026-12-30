// Has the game moved on since our data was made? Compares the OSRS Wiki's lists of quests, combat tasks
// and collection log items with ours, and says what's new. Nothing is changed.
//
//   node scripts/check-game-data.mjs     (.github/workflows/game-data.yml runs it every month)
//
// Three requests to the wiki. Ends with an error when something is new, or when the wiki's answer
// doesn't look right. To catch up: scripts/Update-GameData.ps1.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decode, gameName } from "./update-quest-reqs.mjs";

const API = "https://oldschool.runescape.wiki/api.php";
const UA = "osrs-game-data-check/1.0 (monthly check for new quests, combat tasks and items; 3 requests)";
/** What to ask for, and the fewest rows a whole answer can have (Dec 2026: 240, 655 and 1,738). */
const LISTS = {
  quests: ["bucket('quest').select('page_name').limit(1000).run()", 200],
  tasks: ["bucket('combat_achievement').select('id','name','tier','monster').limit(5000).run()", 600],
  items: ["bucket('collection_log_source').select('item_id','item_name').limit(5000).run()", 1500],
};

/**
 * What the wiki (rows of the lists above) has that we don't, as lines to read. `game` is
 * tests/fixtures/game-names.json and `reqs` web/data/quest-reqs.json.
 */
export function newInGame(game, reqs, wiki) {
  const quests = new Set([...game.quests, ...Object.keys(reqs.quests)]);
  const tasks = new Map(game.combatAchievements.map((t) => [t.id, t]));
  const ours = Object.values(game.pages).flatMap((p) => p.items);
  // By name too: the wiki sometimes has another id for the same item.
  const ids = new Set(ours.map((i) => i.id)), names = new Set(ours.map((i) => i.name.toLowerCase()));
  const out = [];
  for (const name of new Set(wiki.quests.map((q) => gameName(decode(q.page_name))))) {
    if (name && !quests.has(name)) out.push(`Quest: ${name}`);
  }
  for (const t of wiki.tasks) {
    const name = decode(t.name), old = tasks.get(t.id);
    if (!old) out.push(`Combat task: ${name} (${t.tier}, ${decode(t.monster ?? "no monster")})`);
    else if (old.name !== name || old.tier !== t.tier) out.push(`Combat task changed: ${old.name} (${old.tier}) is now ${name} (${t.tier})`);
  }
  for (const i of wiki.items) {
    const name = decode(i.item_name);
    if (!ids.has(i.item_id) && !names.has(name.toLowerCase())) out.push(`Collection log item: ${name}`);
  }
  return [...new Set(out)];
}

async function ask([query, fewest]) {
  const r = await fetch(`${API}?action=bucket&format=json&query=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`The wiki answered ${r.status}`);
  const { bucket, error } = await r.json();
  if (error || !(bucket?.length >= fewest)) throw new Error(`The wiki's answer doesn't look right: ${error ?? `${bucket?.length ?? 0} rows, expected at least ${fewest}`} (${query})`);
  return bucket;
}

async function main() {
  const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
  const wiki = {};
  for (const [what, list] of Object.entries(LISTS)) wiki[what] = await ask(list);
  const game = read("tests/fixtures/game-names.json");
  const found = newInGame(game, read("web/data/quest-reqs.json"), wiki);
  console.log(`Our game names are from ${game.generated}, our drop rates from ${read("web/data/drop-rates.json").generated.slice(0, 10)}.`);
  if (!found.length) { console.log("Nothing new: every quest, combat task and collection log item on the wiki is in our data."); return; }
  console.log(`${found.length} new or changed since then:\n${found.map((l) => `- ${l}`).join("\n")}\n\nTo catch up, run scripts/Update-GameData.ps1 on the PC.`);
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
