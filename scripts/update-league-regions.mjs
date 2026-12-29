// Snapshot of which league region each quest, boss and collection log page needs, from the OSRS Wiki,
// kept in web/data/league-regions.json. The suggestions and the route planner use it for league accounts
// that have picked their regions; the site never contacts the wiki itself.
//
// Run by hand when a new league comes out (Update-GameData.ps1 does it for you). It asks the wiki for:
//   - the newest league's "Guide/Quests" table (1 request): per quest the regions that must be unlocked
//     ("Yes") and the regions that finish it for you when unlocked ("auto");
//   - the league's Combat Achievements by area (11 requests, one per area): which areas each monster is in.
// The hand-kept parts of the file (`regions`, `leagues`: each league's rules) are left alone.
//
//   node scripts/update-league-regions.mjs            # ask the wiki and rewrite the snapshot
//   node scripts/update-league-regions.mjs --dry-run  # say what it would ask; contact nothing
//
// Data from the OSRS Wiki, licensed CC BY-NC-SA 3.0.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "web", "data", "league-regions.json");
const API = "https://oldschool.runescape.wiki/api.php";
const UA = "OSRS-TaskMaster/0.1 (personal quest planner; one-off league region snapshot)";
// The newest league the wiki has a quest-by-area guide for, and its quest template.
const QUEST_PAGE = "Raging Echoes League/Guide/Quests";
const QUEST_TEMPLATE = "RagingEchoesQuestLine";
// The wiki's area keys (data-league-area) and the names the page shows.
const AREAS = { misthalin: "Misthalin", karamja: "Karamja", asgarnia: "Asgarnia", kandarin: "Kandarin", morytania: "Morytania",
  desert: "Desert", fremennik: "Fremennik", tirannwn: "Tirannwn", kourend: "Kourend", wilderness: "Wilderness", varlamore: "Varlamore" };
const CA_AREAS = Object.values(AREAS);

const dry = process.argv.includes("--dry-run");
if (dry) {
  console.log(`Would ask the wiki for "${QUEST_PAGE}" and the Combat Achievements of ${CA_AREAS.length} areas (${1 + CA_AREAS.length} requests). Contacted nothing.`);
  process.exit(0);
}

const decode = (s) => s.replace(/&#0*39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
async function call(params) {
  const r = await fetch(`${API}?format=json&${new URLSearchParams(params)}`, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`wiki: ${r.status}`);
  return r.json();
}

// Quests ---------------------------------------------------------------------------------------
const page = (await call({ action: "parse", page: QUEST_PAGE, prop: "wikitext", redirects: "1" })).parse.wikitext["*"];
const quests = {};
for (const line of page.split("\n")) {
  if (!line.startsWith(`{{${QUEST_TEMPLATE}|`)) continue;
  const name = decode(/\[\[([^\]|]+)/.exec(line)?.[1] ?? "").trim();
  const params = line.split("|notes=")[0];
  const need = [], auto = [];
  for (const [key, label] of Object.entries(AREAS)) {
    const m = new RegExp(`\\|${key}=(Yes|auto)`, "i").exec(params);
    if (m) (m[1].toLowerCase() === "yes" ? need : auto).push(label);
  }
  if (name && (need.length || auto.length)) quests[name] = { ...(need.length ? { need } : {}), ...(auto.length ? { auto } : {}) };
}

// Monsters -------------------------------------------------------------------------------------
const seen = new Set(), content = {};
for (const area of CA_AREAS) {
  const x = (await call({ action: "expandtemplates", prop: "wikitext", text: `{{Template:Leagues Combat Achievements|region=${area}}}` })).expandtemplates?.wikitext ?? "";
  for (const row of x.split("<tr data-ca-task-id=").slice(1)) {
    const id = /^"(\d+)"/.exec(row)?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const monster = decode(/<td>\[\[([^\]|]+)/.exec(row)?.[1] ?? "").trim();
    const regions = [...row.matchAll(/data-league-area="(\w+)"/g)].map((m) => AREAS[m[1]]).filter(Boolean);
    if (!monster || !regions.length) continue;
    const set = new Set(content[monster]?.any ?? []);
    for (const r of regions) set.add(r);
    content[monster] = { any: CA_AREAS.filter((r) => set.has(r)) };
  }
}

// Quests the wiki names differently from the game.
const QUEST_ALIAS = { "Desert Treasure II": "Desert Treasure II - The Fallen Empire" };
for (const [wiki, ours] of Object.entries(QUEST_ALIAS)) if (quests[wiki] && !quests[ours]) quests[ours] = quests[wiki];

// Our collection log pages and combat achievement monsters don't always use the wiki's monster name:
// a page that is several monsters needs any of theirs (they sit in the same place), so it gets all their areas.
const ALIAS = {
  "Barrows Chests": ["Barrows"], "Callisto and Artio": ["Callisto"], "Venenatis and Spindel": ["Venenatis"],
  "Vet'ion and Calvar'ion": ["Vet'ion"], "Dagannoth Kings": ["Dagannoth Rex", "Dagannoth Prime", "Dagannoth Supreme"],
  "The Fight Caves": ["TzTok-Jad"], "The Inferno": ["TzKal-Zuk"], "The Gauntlet": ["Corrupted Hunllef"], "TzHaar": ["TzTok-Jad", "TzKal-Zuk"],
  "The Leviathan": ["Leviathan"], "The Whisperer": ["Whisperer"], "Mimic": ["The Mimic"],
  "Chambers of Xeric: CM": ["Chambers of Xeric: Challenge Mode"],
};
for (const [ours, theirs] of Object.entries(ALIAS)) {
  if (content[ours]) continue;
  const any = new Set(theirs.flatMap((t) => content[t]?.any ?? []));
  if (any.size) content[ours] = { any: CA_AREAS.filter((r) => any.has(r)) };
}

// Write: keep the hand-kept parts, replace what the wiki gave.
const old = JSON.parse(readFileSync(OUT, "utf8"));
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const next = { ...old, snapshot: { from: "OSRS Wiki", date: new Date().toISOString().slice(0, 10), quests: QUEST_PAGE, content: "Leagues Combat Achievements, by area" }, quests: sorted(quests), content: sorted(content) };
writeFileSync(OUT, JSON.stringify(next, null, 2) + "\n");

// Say what it covers, and what our own names don't match.
const names = JSON.parse(readFileSync(join(root, "tests", "fixtures", "game-names.json"), "utf8"));
const ours = new Set(Object.keys(JSON.parse(readFileSync(join(root, "web", "data", "quest-reqs.json"), "utf8")).quests));
console.log(`quests: ${Object.keys(quests).length} from the wiki, ${[...ours].filter((q) => quests[q]).length} of our ${ours.size} quests covered`);
console.log(`monsters: ${Object.keys(content).length} from ${seen.size} tasks`);
const pages = new Set([...Object.keys(names.pages ?? {}), ...(names.combatAchievements ?? []).map((t) => t.monster)]);
console.log(`our monsters/pages covered: ${[...pages].filter((p) => content[p]).length} of ${pages.size}`);
console.log("quest names the wiki has that we don't:", Object.keys(quests).filter((q) => !ours.has(q)).join(" | ") || "none");
