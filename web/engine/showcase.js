// The showcase, the hiscores badge and the league trophies.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { SKILLS } from "../knowledge-base.js";
import { itemIndex, memoBySnap, petInfo } from "./account.js";
import { cap } from "./numbers.js";
import { kcName, pageKillCounts } from "./time.js";
import { dropChance } from "./wiki-data.js";

// Clue casket rates are per reward roll, not per clue, so they'd look far rarer than boss drops.
const isCluePage = (page) => /Treasure Trails/i.test(page ?? "");

/**
 * Everything the player could show off next to their name: each owned collection log item and
 * pet once, as { id, name, pet, page, p, rarity }. `p` is the best chance per attempt from the
 * drop-rate snapshot, null when it has none or when it's a clue reward (see isCluePage).
 * Pets first, then rarest first, clue rewards last, then A–Z (the first is the picker's suggestion).
 */
function showcaseOptionsRaw(snap) {
  const pets = petInfo(snap).ids;
  const out = [];
  for (const i of itemIndex(snap).values()) {
    if (!i.owned) continue;
    const d = isCluePage(i.page) ? null : dropChance(i.name, i.page ?? "");
    out.push({ id: i.id, name: i.name, pet: pets.has(i.id), page: i.page ?? null, p: d?.p ?? null, rarity: d?.rarity ?? null, from: d?.from ?? null });
  }
  const rank = (o) => (o.p ?? (isCluePage(o.page) ? 3 : 2));
  return out.sort((a, b) => Number(b.pet) - Number(a.pet) || rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const showcaseOptions = memoBySnap(showcaseOptionsRaw);

/** What can go in the showcase, in the order the picker and the banner show them. */
export const SHOWCASE_KINDS = ["item", "boss", "quest", "skill"];

const BOSS_TABS = new Set(["Bosses", "Raids"]);

function showcaseChoicesRaw(snap) {
  const pages = snap.collectionLog?.pages ?? {};
  const petByPage = {};
  for (const p of petInfo(snap).pets) if (p.source && !petByPage[p.source]) petByPage[p.source] = p.id;
  const bossPages = Object.keys(pages).filter((n) => BOSS_TABS.has(pages[n].tab));
  const counts = pageKillCounts(snap, bossPages);
  // Every boss and raid page, plus any count that belongs to none (a boss without a log page).
  const entries = [
    ...bossPages.map((n) => ({ name: n, ...(counts.pages[n] ?? { kc: null, parts: [] }) })),
    ...Object.entries(counts.unmatched).map(([n, k]) => ({ name: n, kc: k, parts: [{ name: n, kc: k }] })),
  ];
  const boss = entries.map(({ name: n, kc, parts }) => ({
    key: n, name: n, kc,
    // "1,234 KC", and what it adds up when the page counts under other names.
    detail: kc == null ? "" : `${kc.toLocaleString()} KC${parts.length > 1 || (parts[0] && kcName(parts[0].name) !== kcName(n))
      ? ` (${parts.map((p) => `${p.name} ${p.kc.toLocaleString()}`).join(", ")})` : ""}`,
    // The boss's pet if it has one, otherwise the first item on its log page.
    itemId: petByPage[n] ?? pages[n]?.items?.[0]?.id ?? null,
  })).sort((a, b) => (b.kc ?? -1) - (a.kc ?? -1) || a.name.localeCompare(b.name));
  const quest = (snap.quests ?? []).map((q) => ({
    key: q.name, name: q.name, finished: q.state === "FINISHED", sprite: "cat-quests",
    detail: q.state === "FINISHED" ? "Finished" : q.state === "IN_PROGRESS" ? "In progress" : "Not started",
  })).sort((a, b) => Number(b.finished) - Number(a.finished) || a.name.localeCompare(b.name));
  const skill = SKILLS.filter((k) => snap.skills?.[k]).map((k) => ({
    key: k, name: cap(k), level: snap.skills[k].level, xp: snap.skills[k].xp ?? 0, sprite: `skill-${k}`,
    detail: `Level ${snap.skills[k].level}`,
  }));
  const item = showcaseOptions(snap).map((o) => ({ ...o, key: o.name, itemId: o.id }));
  return { item, boss, quest, skill };
}

const showcaseChoicesMemo = memoBySnap(showcaseChoicesRaw);
export const showcaseChoices = (snap, kind) => showcaseChoicesMemo(snap)[kind] ?? [];

/**
 * The player's picks, resolved against this profile: { item, boss, quest, skill }, each a choice
 * from showcaseChoices or null. Nothing is ever picked for them: an empty or unknown pick (an item
 * they don't own, a boss from another account) is simply not shown.
 */
export function showcasePicks(snap, saved) {
  const out = {};
  for (const kind of SHOWCASE_KINDS) {
    const want = String(saved?.[kind] ?? "").toLowerCase();
    out[kind] = (want && showcaseChoices(snap, kind).find((c) => c.key.toLowerCase() === want)) || null;
  }
  return out;
}

/** The hiscores lists a showcase badge can show (HISCORE_LISTS in sync/src/index.js), best known first. */
export const HISCORE_BADGES = ["alltime", "pts", "tasks"];

const HISCORE_BADGE = {
  alltime: { name: "All-time", figure: (r) => `${r.pts.toLocaleString()} pts` },
  pts: { name: "Points", figure: (r) => `${r.pts.toLocaleString()} pts` },
  tasks: { name: "Tasks done", chip: "Tasks", figure: (r) => `${r.tasks.toLocaleString()} done` },
};

/**
 * The hiscores badges a player could show, from the `ranks` the upload service worked out:
 * [{ key, name, text, detail, sprite }]. Only lists they are on. Nothing here comes from the
 * profile or this browser, so a rank can't be typed in.
 */
export function hiscoreBadges(ranks) {
  const whole = (n) => Number.isInteger(n) && n > 0;
  return HISCORE_BADGES.filter((k) => whole(ranks?.[k]?.rank) && whole(ranks[k].pts) && whole(ranks[k].tasks)).map((k) => {
    const { name, chip = name, figure } = HISCORE_BADGE[k];
    const detail = `#${ranks[k].rank.toLocaleString()} · ${figure(ranks[k])}`;
    return { key: k, name, text: `${chip} ${detail}`, detail, sprite: "skill-total" };
  });
}

/** The hiscores page on the tab a badge shows, opened at a player's row (web/hiscores.js reads both). */
export const hiscoreRankUrl = (base, key, name) => `${base}?${new URLSearchParams({ by: key, player: name })}`;

/** The trophy tiers a league gives, lowest first (the same names the game's trophies use). */
export const LEAGUE_TIERS = ["bronze", "iron", "steel", "mithril", "adamant", "rune", "dragon"];

/**
 * The league trophies this profile has, as { league, tier, tierIndex } rows (the highest tier per
 * league, in the order the plugin sent them). The plugin reads them from the game's League
 * Trophies screen, which only shows the trophies the account owns, so none can be claimed by hand.
 * Anything that isn't a league name and a known tier is dropped.
 */
export function leagueTrophies(snap) {
  const rows = Array.isArray(snap?.leagueTrophies) ? snap.leagueTrophies : [];
  const best = new Map();
  for (const r of rows) {
    const tierIndex = LEAGUE_TIERS.indexOf(r?.tier);
    const league = typeof r?.league === "string" ? r.league.trim().slice(0, 40) : "";
    if (league && tierIndex >= 0) best.set(league, Math.max(best.get(league) ?? -1, tierIndex));
  }
  return [...best].map(([league, tierIndex]) => ({ league, tier: LEAGUE_TIERS[tierIndex], tierIndex }));
}

/**
 * The league badges the player chose to show, resolved against this profile: only leagues it has a
 * trophy for. Nothing is shown unless chosen (unlike the combat and collection log tier badges).
 */
export function leagueBadgePicks(snap, chosen) {
  const want = new Set(leagueBadgesToShare(chosen));
  return leagueTrophies(snap).filter((t) => want.has(t.league));
}

/** The chosen league names as they are saved and shared: plain, unique, at most 20. */
export function leagueBadgesToShare(chosen) {
  if (!Array.isArray(chosen)) return [];
  return [...new Set(chosen.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().slice(0, 40)))].slice(0, 20);
}

/** The longest showcase name that is shared (sync/src/index.js cleans to the same length). */
export const SHOWCASE_NAME_MAX = 80;

/**
 * The saved showcase as it is shared with visitors of a share link or public profile: only the
 * four known slots, only plain names (a visitor's page looks them up in the same profile with
 * showcasePicks), empty slots left out. Plus which hiscores list the badge shows, never the figures.
 */
export function showcaseToShare(saved) {
  const out = {};
  if (!saved || typeof saved !== "object") return out;
  for (const kind of SHOWCASE_KINDS) {
    const v = saved[kind];
    if (typeof v === "string" && v.trim()) out[kind] = v.trim().slice(0, SHOWCASE_NAME_MAX);
  }
  if (HISCORE_BADGES.includes(saved.hiscore)) out.hiscore = saved.hiscore;
  return out;
}

/**
 * The one choice the picker offers first for a slot, or null: the rarest pet (else rarest item),
 * the most-killed boss, the skill with the most XP. Quests have no obvious favourite.
 */
export function showcaseSuggestion(snap, kind) {
  const list = showcaseChoices(snap, kind);
  if (kind === "item") return list[0] ?? null;
  if (kind === "boss") return list.find((b) => b.kc > 0) ?? null;
  if (kind === "skill") return list.reduce((x, y) => (!x || y.xp > x.xp ? y : x), null);
  return null;
}
