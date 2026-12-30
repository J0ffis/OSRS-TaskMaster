// Suggestions: collection log items, sets and ranks, and pets.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import {
  CLOG_EASE, CLOG_RANKS, CLUE_PAGE_BASE, EFFORT_FALLBACK_HOURS, ITEM_EFFORT, KC_REWARDS, PAGE_EFFORT, PROTECTED_ITEMS,
} from "../knowledge-base.js";
import { PET_PAGES, petInfo } from "./account.js";
import { cap } from "./numbers.js";
import { namesOnce } from "./quests.js";
import {
  CHALLENGE, RARITY_COST, expectedHours, hoursToEffort, pageKillCounts, rarity, sumHours, tierFloor, timeFields,
} from "./time.js";
import { dropChance } from "./wiki-data.js";

// Item names are matched without caring about capitalisation.
const ITEM_EFFORT_LC = Object.fromEntries(Object.entries(ITEM_EFFORT).map(([k, v]) => [k.toLowerCase(), v]));

export const EFFORTS = ["Quick", "Medium", "Long"];

const CHALLENGE_MIN_MISSING = 4;

const isKcReward = (name) => KC_REWARDS.some((re) => re.test(name));

// "Living record (tier 3)" -> "living record"; Xeric's capes share one series.
const kcSeries = (name) => /^xeric's /i.test(name) ? "xeric's"
  : name.toLowerCase().replace(/\s*\((tier )?\d+\)$|\s+tier \d+$/, "");

/** "the Zulrah log", but "The Leviathan log" rather than "the The Leviathan log". */
export const theLog = (name) => (/^the /i.test(name) ? `${name} log` : `the ${name} log`);

const FAMILY_STOP = new Set(["with", "from", "piece", "pieces"]);

// Equipment slot words, longest first. What's left of a name once its slot is removed is the
// set it belongs to: "Iron platelegs (t)" -> "Iron" + trimmed.
const SLOT_WORDS = ["full helm", "robe top", "robe bottoms", "robe bottom", "robe legs", "wizard hat", "wizard robe",
  "platebody", "platelegs", "plateskirt", "kiteshield", "chainbody", "chestplate", "tassets", "cuirass", "chausses",
  "helmet", "helm", "shield", "chaps", "body", "coif", "vambraces", "bracers", "greaves", "top", "bottoms", "bottom",
  "legs", "skirt", "shirt", "blouse", "jacket", "trousers", "pants", "tabard", "hat", "hood", "mask", "kasa", "robe",
  "boots", "shoes", "gloves", "cuffs", "cape", "cloak"];

const SLOT_RE = new RegExp(`\\b(${SLOT_WORDS.join("|")})\\b`, "i");

const ARMOUR_SLOTS = new Set(["full helm", "platebody", "platelegs", "plateskirt", "kiteshield", "chainbody", "chestplate",
  "tassets", "cuirass", "chausses", "helmet", "helm", "shield", "chaps", "body", "coif", "vambraces", "greaves"]);

const TRIMS = { t: "trimmed", g: "gold-trimmed", h: "heraldic" };

/** "Iron platelegs (t)" -> { stem: "Iron", variant: "t", slot: "platelegs" }, or null if it has no slot. */
function setPart(name) {
  let rest = name, variant = "";
  const v = rest.match(/\s*\(([^)]+)\)\s*$/);
  if (v) { variant = v[1].toLowerCase().replace(/^h[1-5]$/, "h"); rest = rest.slice(0, v.index); }
  const slot = rest.match(SLOT_RE);
  if (!slot) return null;
  const stem = (rest.slice(0, slot.index) + rest.slice(slot.index + slot[0].length)).replace(/\s+/g, " ").trim();
  if (!stem) return null;
  return { stem, variant, slot: slot[0].toLowerCase() };
}

/** What to call a group of pieces: armour, robes, clothing or a set. */
function setNoun(items, parts) {
  // Boots, gloves and capes go with anything; the other pieces decide.
  const decisive = parts.filter((p) => !/boots|shoes|gloves|cape|cloak/.test(p.slot));
  if (decisive.length && decisive.every((p) => ARMOUR_SLOTS.has(p.slot))) return "armour";
  if (items.some((i) => /wizard/i.test(i.name))) return "wizard robes";
  if (parts.some((p) => /shirt|blouse/.test(p.slot))) return "clothing";
  if (parts.some((p) => /robe/.test(p.slot))) return "robes";
  return "set";
}

/** "Iron trimmed armour", "Black gold-trimmed wizard robes", "Dusk mystic robes", "Gold elegant clothing". */
function setLabel(stem, variant, noun) {
  if (TRIMS[variant]) return `${stem} ${TRIMS[variant]} ${noun}`;
  if (variant && !/^\d+$|tier/.test(variant)) return `${cap(variant)} ${stem.toLowerCase()} ${noun}`;
  return `${stem} ${noun}`;
}

/**
 * Groups missing items into named sets when at least three pieces are missing, so cards read
 * "Get any missing piece of Iron trimmed armour" rather than "any missing iron piece".
 * 1) Pieces of one set: same stem, same trim or variant, all armour or all clothing.
 * 2) Whatever's left falls back to a shared distinctive word ("Get any missing pearl").
 * Each item joins at most one family.
 */
function itemFamilies(items) {
  const out = [];
  const taken = new Set();

  const sets = {};
  for (const i of items) {
    const p = setPart(i.name);
    if (!p) continue;
    const kind = ARMOUR_SLOTS.has(p.slot) ? "armour" : "outfit";
    (sets[`${p.stem.toLowerCase()}|${p.variant}|${kind}`] ??= { stem: p.stem, variant: p.variant, items: [], parts: [] });
    const s = sets[`${p.stem.toLowerCase()}|${p.variant}|${kind}`];
    s.items.push(i); s.parts.push(p);
  }
  for (const [key, s] of Object.entries(sets)) {
    if (s.items.length < 3) continue;
    s.items.forEach((i) => taken.add(i.id));
    const label = setLabel(s.stem, s.variant, setNoun(s.items, s.parts));
    out.push({ key, label, title: `Get any missing piece of ${label}`, items: s.items });
  }

  const rest = items.filter((i) => !taken.has(i.id));
  const wordsOf = (i) => [...new Set(i.name.toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/)
    .filter((w) => w.length >= 4 && !FAMILY_STOP.has(w)))];
  const count = {};
  for (const i of rest) for (const w of wordsOf(i)) count[w] = (count[w] ?? 0) + 1;
  for (const [word, n] of Object.entries(count).sort((x, y) => y[1] - x[1])) {
    if (n < 3) break;
    const members = rest.filter((i) => !taken.has(i.id) && wordsOf(i).includes(word));
    if (members.length < 3) continue;
    members.forEach((i) => taken.add(i.id));
    const label = wordLabel(word, members);
    out.push({ key: word, label, title: `Get any missing ${label}`, items: members });
  }
  return out;
}

/**
 * A name for items grouped only by a shared word, taken from the words their names share:
 * "Red cavalier", "Navy cavalier" -> "cavalier"; "Evil chicken head", "Evil chicken legs" ->
 * "Evil chicken piece"; "Golden Armadyl special attack" -> "Golden special attack".
 */
function wordLabel(word, members) {
  if (SLOT_WORDS.includes(word)) return word; // "Get any missing cape"
  const words = members.map((i) => i.name.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+tier \d+$/i, "").split(/\s+/));
  const parts = members.map((i) => setPart(i.name));
  // Same kind of piece in several colours: "Blue tricorn hat", "Red tricorn hat" -> "tricorn hat".
  const ending = words.every((ws) => ws.length >= 2 && ws.slice(-2).join(" ").toLowerCase() === words[0].slice(-2).join(" ").toLowerCase());
  if (parts.every(Boolean) && !ending) {
    const shown = members[0].name.match(new RegExp(word, "i"))?.[0] ?? word;
    return `piece of ${shown} ${setNoun(members, parts)}`; // "piece of elegant clothing"
  }
  const shared = (pick) => {
    const out = [];
    for (let k = 0; ; k++) {
      const w = pick(words[0], k);
      if (!w || !words.every((ws) => pick(ws, k)?.toLowerCase() === w.toLowerCase()) || k >= Math.min(...words.map((ws) => ws.length))) break;
      out.push(w);
    }
    return out;
  };
  const prefix = shared((ws, k) => ws[k]);
  const suffix = shared((ws, k) => ws[ws.length - 1 - k]).reverse();
  if (prefix.length === words[0].length) return prefix.join(" "); // every item has the same name
  if (prefix.at(-1)?.toLowerCase() === "of") prefix.pop();      // "Remnant of ..." -> "Remnant"
  if (prefix.length && suffix.length) return `${prefix.join(" ")} ${suffix.join(" ")}`;
  if (suffix.length) return suffix.join(" ");
  if (prefix.length) return `${prefix.join(" ")} piece`;
  return `${word} piece`;
}

/**
 * Effort for one collection log item. Rules, first match wins:
 * fixed item effort (superior drops) > fixed page effort (guaranteed rewards, team content) > raids are Long > duplicate-protected
 * items are Balanced > clue pages taper up as they fill > the wiki drop rate (expected hours) >
 * the hand-made rare list > easy content is Quick > everything else is Balanced.
 */
function itemEffort(item, page, tab, pageRatio, snap) {
  const fixed = ITEM_EFFORT_LC[String(item.name).toLowerCase()];
  if (fixed) return fixed.effort;
  if (PAGE_EFFORT[page]) return PAGE_EFFORT[page];
  if (tab === "Raids") return "Long";
  if (PROTECTED_ITEMS.some((re) => re.test(item.name))) return "Medium";
  if (tab === "Clues") {
    const base = CLUE_PAGE_BASE[page] ?? 1;
    const taper = pageRatio >= 0.9 ? 2 : pageRatio >= 0.6 ? 1 : 0;
    return EFFORTS[Math.min(2, base + taper)];
  }
  const chance = tab !== "Minigames" ? dropChance(item.name, page) : null;
  if (chance) return hoursToEffort(expectedHours(chance, page, tab, snap).hours);
  if (rarity(item.name)) return "Long";
  return (CLOG_EASE[page] ?? 0) >= 6 ? "Quick" : "Medium";
}

/**
 * Hours to get one collection log item, for ordering cards under "Fastest logs first":
 * { hours, guess }. From the wiki drop rate and attemptTime when there is a drop rate, otherwise
 * TaskMaster's rough guess for its tier (EFFORT_FALLBACK_HOURS). Where a hand rule sets the effort
 * because the raw rate understates the grind (superior drops, raids, team content, duplicate
 * protection), the estimate is at least that tier's lower limit, which makes it a rough guess too.
 */
function itemHours(item, page, tab, effort, snap) {
  const chance = tab === "Clues" || tab === "Minigames" ? null : dropChance(item.name, page);
  const forced = ITEM_EFFORT_LC[String(item.name).toLowerCase()] || PAGE_EFFORT[page] || tab === "Raids"
    || PROTECTED_ITEMS.some((re) => re.test(item.name));
  const tier = effort === CHALLENGE ? "Long" : effort;
  if (!chance) return { hours: EFFORT_FALLBACK_HOURS[tier] ?? EFFORT_FALLBACK_HOURS.Medium, guess: true };
  const e = expectedHours(chance, page, tab, snap);
  const floor = forced ? tierFloor(effort) : 0;
  return e.hours >= floor ? { hours: e.hours, guess: e.guess } : { hours: floor, guess: true };
}

export function clogCandidates(snap) {
  const out = [];
  const log = snap.collectionLog ?? {};
  const pages = Object.entries(log.pages ?? {});
  const { ids: petIds } = petInfo(snap);
  const seen = new Set();
  const pool = new Map(); // missing item id -> { hours, guess }, for the rank estimate below
  for (const [name, p] of pages) {
    if (PET_PAGES.has(name)) continue; // pets have their own category
    // Pets are left out: a missing pet is a Pets suggestion, never a collection log one.
    const nonPet = p.items.filter((i) => !petIds.has(i.id));
    const missing = nonPet.filter((i) => !(i.quantity > 0));
    if (!missing.length) continue;
    const got = nonPet.length - missing.length;
    const ratio = got / nonPet.length;
    const ease = CLOG_EASE[name] ?? 0;
    const effortOf = (i) => itemEffort(i, name, p.tab, ratio, snap);
    // Show the game's own counts (pets included) so numbers match the in-game log; effort and
    // scoring above still leave pets out.
    const shownGot = p.items.filter((i) => i.quantity > 0).length;
    const petMissing = p.items.length - nonPet.length - (shownGot - got);
    const progressLine = `${shownGot}/${p.items.length} of ${theLog(name)} done`;

    // 1) Completing the whole log: one tier harder than its hardest missing item, but a single
    //    missing slot is never a quick win (completing a log is at least Balanced).
    const hardest = Math.max(...missing.map((i) => EFFORTS.indexOf(effortOf(i))));
    const usual = PAGE_EFFORT[name] ?? (p.tab === "Raids" ? "Long"
      : EFFORTS[missing.length > 6 ? 2 : missing.length === 1 ? Math.max(1, hardest) : Math.min(2, hardest + 1)]);
    // Challenge: a Long haul log where more than CHALLENGE_MIN_MISSING of the missing items are each a
    // Long haul themselves (raids, Barrows, Nex). Logs that are long only because they're big
    // (Easy clues, Random Events) stay Long haul.
    const longMissing = missing.filter((i) => effortOf(i) === "Long").length;
    const pageEffort = usual === "Long" && longMissing > CHALLENGE_MIN_MISSING ? CHALLENGE : usual;
    const rares = missing.filter((i) => rarity(i.name));
    const missingNames = namesOnce(missing.map((i) => i.name), 4);
    const hoursOf = (i) => itemHours(i, name, p.tab, effortOf(i), snap);
    for (const i of missing) if (!pool.has(i.id)) pool.set(i.id, hoursOf(i));
    out.push({
      id: `clogpage:${name}`,
      category: "clog",
      title: `Complete ${theLog(name)}`,
      detail: `${shownGot}/${p.items.length} slots. Missing: ${missingNames.text}${missingNames.more ? ` and ${missingNames.more} more` : ""}${petMissing > 0 ? " (plus the pet)" : ""}.`,
      why: [
        missing.length === 1 ? "One slot from a green log" : `${missing.length} slots from a green log`,
        rares.length ? `Includes ${rares.length > 1 ? "rare drops" : "a rare drop"}: ${rares.slice(0, 2).map((i) => i.name).join(", ")}` : null,
        `In the ${p.tab} tab of the collection log`,
      ].filter(Boolean),
      progress: ratio, counter: `${shownGot}/${p.items.length}`,
      effort: pageEffort,
      // Every missing slot, one after another (a rough upper bound: drops overlap in practice).
      ...timeFields(sumHours(missing.map(hoursOf)), pageEffort),
      group: name,
      base: 22 + ratio * 30 + ease + (missing.length <= 2 ? 10 : 0) - rares.length * 3,
      meta: { page: name },
    });
    // A single missing slot is the same task as completing the log, so don't list it twice.
    if (missing.length === 1) { seen.add(missing[0].id); continue; }

    // 2) Families of similar items ("any elegant piece") become one broad suggestion.
    const fresh = missing.filter((i) => !seen.has(i.id));
    // Kill-count rewards always stay single suggestions.
    for (const fam of itemFamilies(fresh.filter((i) => !rarity(i.name) && !isKcReward(i.name)))) {
      fam.items.forEach((i) => seen.add(i.id));
      const effort = effortOf(fam.items[0]);
      const famNames = namesOnce(fam.items.map((i) => i.name), 4);
      out.push({
        id: `clogfam:${name}:${fam.key}`,
        category: "clog",
        title: fam.title,
        detail: `${fam.items.length} still missing from ${name}: ${famNames.text}${famNames.more ? "…" : ""}`,
        why: [ease >= 6 ? `${name} is one of the quicker logs to fill` : "Any one of these counts", progressLine],
        progress: ratio, counter: `${shownGot}/${p.items.length}`,
        effort,
        // Any one of them counts: the quickest.
        ...timeFields(fam.items.map(hoursOf).reduce((x, y) => (y.hours < x.hours ? y : x)), effort),
        group: name,
        base: 24 + ratio * 15 + ease + Math.min(10, fam.items.length),
        meta: { page: name, family: fam.key, familyTitle: fam.title, items: fam.items.map((i) => i.name) },
      });
    }

    // 3) Everything else, one suggestion per item.
    for (const item of missing) {
      if (seen.has(item.id)) continue; // shared items (e.g. clue rewards) appear once
      seen.add(item.id);
      const band = rarity(item.name);
      const chance = p.tab === "Clues" || p.tab === "Minigames" ? null : dropChance(item.name, name);
      const why = [];
      const fixed = ITEM_EFFORT_LC[String(item.name).toLowerCase()];
      // Kill-count rewards: rank within their series (tier 1 first). Past the first rank they're Long.
      const kc = isKcReward(item.name);
      const rank = kc ? nonPet.filter((i) => isKcReward(i.name) && kcSeries(i.name) === kcSeries(item.name)).findIndex((i) => i.id === item.id) : 0;
      if (fixed?.why) why.push(fixed.why);
      else if (kc) why.push(rank ? "A kill-count reward: needs many more completions than the last rank" : "A kill-count reward: unlocks after a set number of completions");
      else if (chance) why.push(`${chance.rarity} from ${chance.from}: on average ${expectedHours(chance, name, p.tab, snap).text}`);
      else if (band) why.push(`A ${band} drop: plan for a long haul`);
      else if (ease >= 6) why.push(`${name} is one of the quicker logs to fill`);
      why.push(progressLine);
      out.push({
        id: `clog:${item.id}`,
        category: "clog",
        title: `Get ${item.name}`,
        detail: `From ${/^the /i.test(name) ? name : `the ${name}`} collection log page (${p.tab} tab).`,
        why,
        progress: ratio, counter: `${shownGot}/${p.items.length}`,
        effort: kc && rank > 0 ? "Long" : effortOf(item),
        // Later kill-count ranks need that many more completions again.
        ...timeFields(kc ? { hours: EFFORT_FALLBACK_HOURS[rank ? "Long" : effortOf(item)] * (1 + rank), guess: true } : hoursOf(item),
          kc && rank > 0 ? "Long" : effortOf(item)),
        group: name,
        base: 20 + ratio * 20 + ease - (band ? RARITY_COST[band] : 0) - rank * 3,
        meta: { page: name, item: item.name },
      });
    }
  }
  // Collection log rank: the next staff of collection. Needs the game's own logged-items count.
  const next = log.obtained > 0 || log.total > 0 ? CLOG_RANKS.find((r) => r.items > (log.obtained ?? 0)) : null;
  if (next && (!log.total || next.items <= log.total)) {
    const need = next.items - (log.obtained ?? 0);
    const prev = CLOG_RANKS[CLOG_RANKS.indexOf(next) - 1];
    // Any `need` slots count, so the estimate is the cheapest `need` missing slots added up.
    const cheapest = [...pool.values()].sort((a, b) => a.hours - b.hours).slice(0, need);
    const enough = cheapest.length >= need;
    const est = enough ? sumHours(cheapest) : null;
    const effort = est ? hoursToEffort(est.hours) : "Long";
    out.push({
      id: `clogrank:${next.name}`,
      category: "clog",
      title: `Reach ${next.name} collection log rank`,
      detail: `${log.obtained}/${next.items} logged items for the ${next.name} staff of collection. ${need} more to go.`,
      why: [prev ? `Next rank after ${prev.name} (${prev.items} items)` : "The first collection log rank",
        "Any slot counts, so the quickest ones come first",
        "Rank thresholds: OSRS Wiki, Collection log"],
      progress: (log.obtained ?? 0) / next.items, counter: `${log.obtained}/${next.items}`,
      effort,
      ...(est ? timeFields(est, effort) : {}),
      base: 30 + ((log.obtained ?? 0) / next.items) * 25,
      meta: { rank: next.name },
    });
  }
  if (!pages.length && log.total > 0) {
    out.push({
      id: "clog:unknown", category: "clog", title: "Show OSRS TaskMaster your collection log",
      detail: `${log.obtained}/${log.total} slots logged, but the page layout hasn't synced yet.`,
      why: ["Update the plugin and sync again so suggestions can point at specific pages"],
      progress: log.obtained / log.total, effort: "Quick", base: 10, meta: {},
    });
  }
  return out;
}

export function petCandidates(snap) {
  const { pets } = petInfo(snap);
  const pages = snap.collectionLog?.pages ?? {};
  const out = [];
  for (const pet of pets) {
    if (pet.owned) continue;
    const page = pet.source ? pages[pet.source] : null;
    // Pets from content you've otherwise finished rank higher: you're likely farming it anyway.
    const others = page ? page.items.filter((i) => i.id !== pet.id) : [];
    const otherRatio = others.length ? others.filter((i) => i.quantity > 0).length / others.length : 0;
    // The pet's page, with every count that belongs to it (all raid modes, both Gauntlets).
    const kills = pet.source ? pageKillCounts(snap, [pet.source]).pages[pet.source]?.kc ?? null : null;
    const why = ["Pets are rare drops: plan for a long haul"];
    if (page && otherRatio === 1) why.push(`It's the last slot on your ${pet.source} log`);
    else if (page && otherRatio >= 0.5) why.push(`You have ${Math.round(otherRatio * 100)}% of the rest of that log`);
    if (kills != null) why.push(`${kills} kills so far`);
    out.push({
      id: `pet:${pet.id}`,
      category: "pets",
      title: `Hunt ${pet.name}`,
      detail: pet.source ? `Drops from ${pet.source === "Skilling Pets" ? "skilling" : pet.source}.` : "Source page not synced.",
      why,
      progress: null,
      effort: "Long",
      ...timeFields(itemHours(pet, pet.source ?? "", page?.tab, "Long", snap), "Long"),
      base: 14 + otherRatio * 18 + (kills != null ? 4 : 0),
      meta: { pet: pet.name, page: pet.source },
    });
  }
  return out;
}
