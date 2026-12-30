// Snapshot of every quest's and miniquest's requirements from the OSRS Wiki, kept in
// web/data/quest-reqs.json. The route planner and "Within reach" use it so a plan has no gaps.
//
// Run by hand after a game update (Update-GameData.ps1 does it for you); the site never contacts
// the wiki itself. By default the wiki is only asked when tests/fixtures/game-names.json has a
// quest the file doesn't cover yet, so a re-run usually sends nothing. When it does ask, it's one
// request to the wiki's "quest" bucket. The file only changes (and only gets a new date) when the
// requirements themselves changed. Quest point rewards come from the wiki's quest lists (two more
// requests: free-to-play and members), since the bucket doesn't have them. Experience rewards come
// from the wiki's "Quest experience rewards" page (one more request; the bucket has no XP). Which
// skill requirements a boost can meet comes from "Quests/Requirements by skill" (its Boostable
// column), and the flat boosts themselves from "Temporary skill boost" (two more requests).
//
//   node scripts/update-quest-reqs.mjs            # ask the wiki only if there are new quests
//   node scripts/update-quest-reqs.mjs --dry-run  # say whether it would ask; contact nothing
//   node scripts/update-quest-reqs.mjs --full     # ask anyway (e.g. after a quest's requirements changed)
//
// Data from the OSRS Wiki, licensed CC BY-NC-SA 3.0.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "web", "data", "quest-reqs.json");
const GAME_NAMES = join(root, "tests", "fixtures", "game-names.json");
const API = "https://oldschool.runescape.wiki/api.php";
const UA = "OSRS-TaskMaster/0.1 (personal quest planner; one-off quest requirement snapshot)";

// The wiki's skill names, as our profile keys.
const SKILLS = new Set(["attack", "strength", "defence", "ranged", "prayer", "magic", "runecraft", "hitpoints",
  "crafting", "mining", "smithing", "fishing", "cooking", "firemaking", "woodcutting", "agility", "herblore",
  "thieving", "fletching", "slayer", "farming", "construction", "hunter", "sailing"]);

/** HTML's codes for characters, as those characters. "&" last: "&amp;nbsp;" is the text "&nbsp;", not a space. */
export const decode = (s) => s.replace(/&#0*39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#91;/g, "[").replace(/&#93;/g, "]").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/** "[[Barbarian_Training#Pyre|pyre ship]]" -> "Barbarian Training". */
const linkTarget = (t) => decode(t.split("|")[0].split("#")[0].replace(/_/g, " ").trim());

/** Wiki markup to plain text: links to their label, tags, templates and file links dropped. */
export function plainText(s) {
  return decode(s
    .replace(/<sup[^>]*>.*?<\/sup>/g, "")
    .replace(/\[\[File:[^\]]*\]\]/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/'{2,}/g, ""))
    .replace(/\s+/g, " ").replace(/^[\s*:]+|\s+$/g, "");
}

/**
 * One quest's `requirements` text (rendered wiki list) -> { skills, questPoints, combat, quests,
 * other }. `isQuest(name)` says whether a link is to a quest or miniquest.
 *  - quests: direct prerequisites only (links not nested under another quest link); the planner
 *    follows the chain through each quest's own entry.
 *  - skills / questPoints / combat: from the wiki's skill tags, outside the prerequisite chain
 *    (a prerequisite's own levels belong to that quest's entry). Highest wins.
 *  - other: anything else that has to be true ("100 Kudos", "Access to Keldagrim").
 *  - fights: what you must be able to fight ("The ability to defeat a level 83 dragon").
 */
export function parseRequirements(text, isQuest) {
  const out = { skills: {}, questPoints: 0, combat: 0, quests: [], other: [], fights: [], warriorsGuild: false };
  if (!text || /^\s*none\.?\s*$/i.test(plainText(text))) return out;
  const stack = []; // [{ depth, quest }] for the lines above this one
  for (const raw of text.split("\n")) {
    const m = raw.match(/^(\*+|:+)?\s*(.*)$/);
    const depth = m[1]?.length ?? 0;
    const body = m[2];
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    const underQuest = stack.some((s) => s.quest);
    const links = [...body.matchAll(/\[\[([^\]]+)\]\]/g)].map((x) => linkTarget(x[1])).filter((t) => !/^File:/i.test(t));
    const quests = links.filter(isQuest);
    // A line that is about quests: its own first link is a quest ("[[Legends' Quest]]",
    // "Completion of [[Cook's Assistant]]").
    // ("Completion of" lines carry an empty quest point icon; only tags with a level are skills.)
    const questLine = quests.length > 0 && !/data-level=/.test(body);
    stack.push({ depth, quest: questLine });
    if (underQuest) continue;
    if (questLine) {
      for (const q of quests) if (!out.quests.includes(q)) out.quests.push(q);
      continue;
    }
    // Warriors' Guild entry (99 Attack, OR 99 Strength, OR Attack + Strength 130): the planner works it out.
    if (/Warriors'? Guild/i.test(plainText(body))) out.warriorsGuild = true;
    // A line with alternatives ("Attack + Strength at least 130; OR 99 Attack, OR 99 Strength")
    // isn't a set of levels you all need: keep it as text instead of reading each tag as required.
    if (/\bOR\b/.test(plainText(body)) && (body.match(/data-level=/g) ?? []).length > 1) {
      const alt = plainText(body);
      if (!out.other.includes(alt)) out.other.push(alt);
      continue;
    }
    let tagged = false;
    for (const t of body.matchAll(/data-skill="([^"]+)"\s+data-level="(\d+)"/g)) {
      tagged = true;
      const name = t[1].toLowerCase(), lvl = Number(t[2]);
      if (name === "quest points" || name === "quest") out.questPoints = Math.max(out.questPoints, lvl);
      else if (name === "combat" || name === "combat level") out.combat = Math.max(out.combat, lvl);
      else if (SKILLS.has(name)) out.skills[name] = Math.max(out.skills[name] ?? 0, lvl);
    }
    if (tagged) continue;
    const plain = plainText(body);
    // Headers ("Completion of the following quests:"), notes and advice aren't requirements.
    if (!plain || /:$/.test(plain) || NOT_A_REQUIREMENT.test(plain)) continue;
    const list = FIGHT.test(plain) ? out.fights : out.other;
    if (!list.includes(plain)) list.push(plain);
  }
  return out;
}
const NOT_A_REQUIREMENT = /^(none|note|the following|completion of the following|all prerequisite)|beneficial|recommended|could help|you do not need|is a requirement for the/i;
// "The ability to defeat a level 83 dragon": real, but not something a route can plan.
const FIGHT = /\b(defeat|kill|killing|withstand|survive|evade|defend|run past|run away|run from|get past)\b/i;

/**
 * The wiki's page name -> the name the game (and so the profile) uses, or null for pages that
 * aren't a quest of their own. Recipe for Disaster's parts: "Recipe for Disaster/Freeing King
 * Awowogei" -> "Recipe for Disaster - King Awowogei".
 */
export function gameName(page) {
  const n = page.replace(/\s*\(miniquest\)$/, "");
  const m = n.match(/^Recipe for Disaster\/(.+)$/);
  if (!m) return n;
  if (/full guide/i.test(m[1])) return null;
  if (/goblin generals/i.test(m[1])) return "Recipe for Disaster - Wartface & Bentnoze";
  return `Recipe for Disaster - ${m[1].replace(/^(Freeing|Defeating) (the )?/, "")}`;
}

/** Pages listing every quest with its quest point reward (rendered HTML). */
const QP_PAGES = ["Quests/Free-to-play", "Quests/Members"];

/**
 * A rendered wiki quest list -> { "Quest name": quest points }. Each quest is a table row
 * `<tr data-rowid="Name">` whose cells are: number, name, difficulty, length, quest points, ...
 */
export function parseQuestPoints(html) {
  const out = {};
  for (const m of html.matchAll(/<tr data-rowid="([^"]+)">([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].replace(/<[^>]+>/g, "").trim());
    const qp = Number(cells[4]);
    if (cells.length >= 5 && Number.isInteger(qp) && qp >= 0) out[decode(m[1])] = qp;
  }
  return out;
}

/** The page with every quest's experience rewards: a table per skill, plus a table of lamps. */
const XP_PAGE = "Quest_experience_rewards";

/**
 * Quests whose experience the page describes in words only, so no number can be stored (the page's
 * "Other" section, read 2026-12-08): shown to the player, never counted towards a skill.
 */
export const XP_VARIES = {
  "While Guthix Sleeps": "Slayer experience equal to 15 times your level, after speaking with Kuradal about Duradel",
  "Observatory Quest": "875 experience in Attack, Strength, Defence or Hitpoints, or nothing, depending on the random constellation",
};

const NUMBER_WORDS = { once: 1, twice: 2, "three times": 3, "four times": 4, "five times": 5, "six times": 6 };
const FOOTNOTE = /\[[^\]]*\]/g;
const cellText = (c) => decode(c.replace(/<[^>]+>/g, "")).replace(FOOTNOTE, "").replace(/\s+/g, " ").trim();

/**
 * "2,500 three times" -> [{ xp: 2500, times: 3 }]; "35,000 & 20,000" -> two lamps. Footnote marks
 * ("[sc 1]") are dropped. Anything else gives [].
 */
export function parseLamps(text) {
  const out = [];
  for (const part of text.replace(FOOTNOTE, "").split("&")) {
    const m = part.trim().match(/^([\d,]+(?:\.\d+)?)(?:\s+(twice|once|(?:three|four|five|six) times))?$/i);
    if (!m) return [];
    out.push({ xp: Number(m[1].replace(/,/g, "")), times: NUMBER_WORDS[(m[2] ?? "once").toLowerCase()] });
  }
  return out;
}

/**
 * The rendered "Quest experience rewards" page -> { xp: { "Quest": { skill: xp } }, lamps: { "Quest":
 * [{ xp, times, minLevel? }] }, unmatched }. Each skill has its own heading and table (columns: quest,
 * members, experience, requirement, enemy). The "Skill choice" table lists lamps the player points at
 * a skill of their choice, so they are kept apart and never counted towards a skill. `known` is the
 * set of quest names rows must match; other rows come back in `unmatched`.
 */
export function parseQuestXp(html, known) {
  const xp = {}, lamps = {}, unmatched = new Set();
  const byLower = new Map([...known].map((n) => [n.toLowerCase(), n]));
  const resolve = (rowid, label) => {
    const raw = rowid ? gameName(decode(rowid)) : gameName(label.replace(/\((?!miniquest\)).*\)$/, "").trim());
    return (raw && (known.has(raw) ? raw : byLower.get(raw.toLowerCase()))) || null;
  };
  let section = "";
  for (const m of html.matchAll(/<h([23])[^>]*>([\s\S]*?)<\/h\1>|<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    if (m[1]) { section = cellText(m[2]).replace(/\[?edit.*$/i, "").trim().toLowerCase(); continue; }
    const cells = [...m[4].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => cellText(c[1]));
    if (!cells.length || cells[0] === "Total") continue;
    const rowid = /data-rowid="([^"]*)"/.exec(m[3])?.[1];
    if (section === "skill choice") {
      const list = parseLamps(cells[1] ?? "");
      if (!list.length) continue;
      const name = resolve(rowid, cells[0]);
      if (!name) { unmatched.add(cells[0]); continue; }
      const above = /above (\d+)/i.exec(cells[2] ?? "");
      lamps[name] = list.map((l) => (above ? { ...l, minLevel: Number(above[1]) } : l));
      continue;
    }
    if (!SKILLS.has(section)) continue;
    const amount = Number((cells[2] ?? "").replace(/,/g, "")); // cells: quest, members, experience, requirement, enemy
    if (!(amount > 0)) continue;
    const name = resolve(rowid, cells[0]);
    if (!name) { unmatched.add(cells[0]); continue; }
    (xp[name] ??= {})[section] = amount;
  }
  return { xp, lamps, unmatched: [...unmatched] };
}

/** Which skill requirements a boosted level can meet: the wiki's "Quests/Requirements by skill" tables. */
const BOOSTABLE_PAGE = "Quests/Requirements_by_skill";

/**
 * The rendered requirements-by-skill page -> { "Quest": ["herblore", ...] }: the skills whose
 * requirement the wiki marks "Boostable: Yes". A "No" (a hard requirement) or an empty cell (the wiki
 * doesn't say) is left out, so a requirement only counts as boostable when the wiki says so.
 */
export function parseBoostable(html, known) {
  const out = {};
  const byLower = new Map([...known].map((n) => [n.toLowerCase(), n]));
  let section = "", inTable = false;
  for (const m of html.matchAll(/<h([23])[^>]*>([\s\S]*?)<\/h\1>|<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    if (m[1]) { section = cellText(m[2]).replace(/\[?edit.*$/i, "").trim().toLowerCase(); inTable = false; continue; }
    const cells = [...m[4].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => cellText(c[1]));
    if (cells.join("|") === "Quest|Level|Boostable") { inTable = true; continue; }
    if (!inTable || cells.length !== 3 || !SKILLS.has(section) || cells[2] !== "Yes") continue;
    const rowid = /data-rowid="([^"]*)"/.exec(m[3])?.[1];
    const raw = gameName(decode(rowid ?? cells[0]).replace(/\s*\(miniquest\)$/, ""));
    const name = raw && (known.has(raw) ? raw : byLower.get(raw.toLowerCase()));
    if (name) (out[name] ??= []).push(section);
  }
  return out;
}

/** The wiki page listing every temporary skill boost, one table per skill. */
const BOOST_PAGE = "Temporary_skill_boost";

/**
 * One flat boost per skill the planner may point a player at: a consumable the wiki lists as a visible,
 * fixed increase (no level formulas, nothing random, no capes, tools, minigame or guild boosts). Chosen
 * by hand from the page on 2026-12-08; `parseBoosts` checks each is still on the page with that amount,
 * so the numbers are the wiki's, not ours. The planner uses them for accounts that can buy food and
 * potions (not Ironmen, whose ways of making them aren't checked).
 */
export const BOOST_ITEMS = {
  agility: "Summer pie", attack: "Kebab", crafting: "Mushroom pie", defence: "Kebab", farming: "Garden pie",
  fishing: "Admiral pie", fletching: "Dragonfruit pie", herblore: "Botanical pie", magic: "Magic potion",
  ranged: "Wild pie", slayer: "Wild pie", strength: "Kebab", thieving: "Summer sq'irkjuice",
};

/** The rendered boost page -> { skill: { item, amount } } for BOOST_ITEMS. Throws when one is missing. */
export function parseBoosts(html) {
  const found = {};
  let section = "";
  for (const m of html.matchAll(/<h([234])[^>]*>([\s\S]*?)<\/h\1>|<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    if (m[1]) { section = cellText(m[2]).replace(/\[?edit.*$/i, "").trim().toLowerCase(); continue; }
    const cells = [...m[4].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => cellText(c[1]));
    // cells: (image), boost, level increase, visibility, other info
    if (cells.length < 4 || cells[3] !== "Visible" || !/^\d+$/.test(cells[2])) continue;
    if (BOOST_ITEMS[section] === cells[1]) found[section] = { item: cells[1], amount: Number(cells[2]) };
  }
  for (const [skill, item] of Object.entries(BOOST_ITEMS)) {
    if (!found[skill]) throw new Error(`The wiki's boost page no longer lists ${item} as a visible flat boost for ${cap(skill)}. Update BOOST_ITEMS.`);
  }
  return found;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The parsed bucket rows (and quest points by name) -> the file's `quests` object (sorted, empty fields dropped). */
export function buildQuests(rows, points = {}, rewards = { xp: {}, lamps: {}, boostable: {} }) {
  const names = new Set(rows.map((r) => decode(r.page_name)));
  const isQuest = (n) => names.has(n);
  const quests = {};
  const byGame = rows.map((r) => ({ ...r, name: gameName(decode(r.page_name)) })).filter((r) => r.name);
  for (const r of byGame.sort((x, y) => x.name.localeCompare(y.name))) {
    const name = r.name;
    const p = parseRequirements(r.requirements ?? "", isQuest);
    p.quests = p.quests.map(gameName).filter(Boolean);
    const e = {};
    if (Object.keys(p.skills).length) e.skills = Object.fromEntries(Object.entries(p.skills).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])));
    if (p.questPoints) e.questPoints = p.questPoints;
    if (p.combat) e.combat = p.combat;
    if (p.quests.length) e.quests = p.quests.filter((q) => q !== name);
    if (p.warriorsGuild) e.warriorsGuild = true;
    if (p.other.length) e.other = p.other;
    if (p.fights.length) e.fights = p.fights;
    if (r.official_length) e.length = plainText(r.official_length);
    if (points[name] != null) e.points = points[name];
    if (rewards.xp[name]) e.xp = Object.fromEntries(Object.entries(rewards.xp[name]).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])));
    if (rewards.lamps[name]) e.lamps = rewards.lamps[name];
    if (XP_VARIES[name]) e.xpVaries = XP_VARIES[name];
    if (rewards.boostable?.[name]) e.boostable = [...new Set(rewards.boostable[name])].sort();
    quests[name] = e;
  }
  return quests;
}

/**
 * The game's quest names (from tests/fixtures/game-names.json) that the file doesn't cover yet.
 * Names the wiki was asked about before and had no entry for (`notOnWiki`) count as covered, so
 * one odd name doesn't send a request on every run.
 */
export function missingQuests(gameQuests, file) {
  const have = new Set([...Object.keys(file?.quests ?? {}), ...(file?.notOnWiki ?? [])]);
  return gameQuests.filter((q) => !have.has(q));
}

async function main() {
  const dry = process.argv.includes("--dry-run");
  const full = process.argv.includes("--full");
  const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
  const game = JSON.parse(readFileSync(GAME_NAMES, "utf8")).quests ?? [];

  // Requirements of quests already in the file almost never change, so by default the wiki is
  // only asked when the game has a quest the file doesn't know yet. --full asks anyway.
  const todo = missingQuests(game, old);
  // Files from before quest point rewards were kept need one full refresh.
  const noPoints = old && !Object.values(old.quests ?? {}).some((q) => q.points != null);
  const noXp = old && !Object.values(old.quests ?? {}).some((q) => q.xp);
  const noBoosts = old && !old.boosts;
  if (!full && old && !todo.length && !noPoints && !noXp && !noBoosts) {
    console.log(`All ${game.length} quests in the game names are already in web/data/quest-reqs.json; the wiki was not contacted (--full to re-check).`);
    return;
  }
  const why = full ? "--full" : !old ? "no file yet" : noPoints ? "no quest point rewards yet" : noXp ? "no experience rewards yet" : noBoosts ? "no boosts yet" : `${todo.length} new quest(s): ${todo.slice(0, 5).join(", ")}${todo.length > 5 ? ", ..." : ""}`;
  const query = "bucket('quest').select('page_name','requirements','official_length').limit(1000).run()";
  const url = `${API}?action=bucket&format=json&query=${encodeURIComponent(query)}`;
  if (dry) { console.log(`Dry run: would send ${4 + QP_PAGES.length} requests to ${API} (the "quest" bucket and the quest lists) because of ${why}.`); return; }
  console.log(`Asking the wiki for quest requirements, quest points, experience rewards and boosts (${4 + QP_PAGES.length} requests) because of ${why}.`);
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`Wiki request failed: HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Wiki query failed: ${json.error}`);
  const rows = json.bucket ?? [];
  if (rows.length < 150) throw new Error(`Only ${rows.length} quests came back; expected over 150. Not writing.`);
  const points = {};
  for (const page of QP_PAGES) {
    const r = await fetch(`${API}?action=parse&format=json&formatversion=2&prop=text&page=${encodeURIComponent(page)}`, { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error(`Wiki request for ${page} failed: HTTP ${r.status}`);
    Object.assign(points, parseQuestPoints((await r.json()).parse?.text ?? ""));
  }
  if (Object.keys(points).length < 150) throw new Error(`Only ${Object.keys(points).length} quest point rewards came back; expected over 150. Not writing.`);
  const rx = await fetch(`${API}?action=parse&format=json&formatversion=2&prop=text&page=${XP_PAGE}`, { headers: { "User-Agent": UA } });
  if (!rx.ok) throw new Error(`Wiki request for ${XP_PAGE} failed: HTTP ${rx.status}`);
  const rewards = parseQuestXp((await rx.json()).parse?.text ?? "", new Set(rows.map((r) => gameName(decode(r.page_name))).filter(Boolean)));
  if (Object.keys(rewards.xp).length < 100) throw new Error(`Only ${Object.keys(rewards.xp).length} quests with experience rewards came back; expected over 100. Not writing.`);
  if (rewards.unmatched.length) console.log(`  Experience rows with no matching quest (skipped): ${rewards.unmatched.join(", ")}`);
  const knownNames = new Set(rows.map((r) => gameName(decode(r.page_name))).filter(Boolean));
  const rb = await fetch(`${API}?action=parse&format=json&formatversion=2&prop=text&page=${encodeURIComponent(BOOSTABLE_PAGE)}`, { headers: { "User-Agent": UA } });
  if (!rb.ok) throw new Error(`Wiki request for ${BOOSTABLE_PAGE} failed: HTTP ${rb.status}`);
  rewards.boostable = parseBoostable((await rb.json()).parse?.text ?? "", knownNames);
  if (Object.keys(rewards.boostable).length < 50) throw new Error(`Only ${Object.keys(rewards.boostable).length} quests with boostable requirements came back; expected over 50. Not writing.`);
  const rbo = await fetch(`${API}?action=parse&format=json&formatversion=2&prop=text&page=${BOOST_PAGE}`, { headers: { "User-Agent": UA } });
  if (!rbo.ok) throw new Error(`Wiki request for ${BOOST_PAGE} failed: HTTP ${rbo.status}`);
  const boosts = parseBoosts((await rbo.json()).parse?.text ?? "");
  const quests = buildQuests(rows, points, rewards);
  const notOnWiki = game.filter((q) => !quests[q]).sort();

  if (old && JSON.stringify(old.quests) === JSON.stringify(quests) && JSON.stringify(old.boosts) === JSON.stringify(boosts)
    && JSON.stringify(old.notOnWiki ?? []) === JSON.stringify(notOnWiki)) {
    console.log(`Quest requirements unchanged (${rows.length} quests and miniquests). Nothing written.`);
    return;
  }
  const file = {
    generated: new Date().toISOString().slice(0, 10),
    source: "OSRS Wiki (oldschool.runescape.wiki), CC BY-NC-SA 3.0",
    boosts,
    quests,
  };
  if (notOnWiki.length) file.notOnWiki = notOnWiki;
  writeFileSync(OUT, JSON.stringify(file, null, 1) + "\n");
  const withChain = Object.values(quests).filter((q) => q.quests?.length).length;
  console.log(`web/data/quest-reqs.json: ${Object.keys(quests).length} quests and miniquests (${withChain} with prerequisite quests).`);
  if (notOnWiki.length) console.log(`  Not on the wiki under the game's name (remembered, not asked again): ${notOnWiki.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
