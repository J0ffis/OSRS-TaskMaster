// The OSRS Wiki snapshots (web/data/, loaded by app.js): drop rates, quest requirements and league regions.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CONTENT_REQS, QUESTS, QUEST_PREREQS, SKILLS, SOURCE_RULES } from "../knowledge-base.js";
import { accountKind } from "./account.js";
import { cap } from "./numbers.js";

let DROP_RATES = {};

/** Load the wiki snapshot (web/data/drop-rates.json) once at startup. */
export function setDropRates(data) {
  // Keyed by lower-case name: the wiki and the game don't always capitalise the same way.
  DROP_RATES = {};
  for (const [name, rows] of Object.entries(data?.items ?? {})) DROP_RATES[name.toLowerCase()] = rows;
}

export let QUEST_REQS = {};
let BOOSTS = {};

/** Load the wiki snapshot (web/data/quest-reqs.json) once at startup. */
export function setQuestReqs(data) {
  QUEST_REQS = data?.quests ?? {};
  BOOSTS = data?.boosts ?? {};
}

// Some leagues only open the regions you pick, which puts quests, bosses and log pages out of reach.
// web/data/league-regions.json has each one's regions and each league's rules.
let REGION_DATA = { regions: [], leagues: {}, quests: {}, content: {} };

/** Load web/data/league-regions.json once at startup. */
export function setLeagueRegions(data) {
  REGION_DATA = { regions: data?.regions ?? [], leagues: data?.leagues ?? {}, quests: data?.quests ?? {}, content: data?.content ?? {} };
}

/** The regions a league has: that league's own list when the rules give one, else every region the page knows. */
export function leagueRegionList(snap = null) {
  return (snap ? leagueRules(snap).regions : null) ?? REGION_DATA.regions;
}

/** A league's region rules: { regions (null: all), always: [regions open from the start], limit: how many you pick (null: unknown), note }. */
export function leagueRules(snap) {
  const name = snap?.player?.league?.name;
  const r = REGION_DATA.leagues[name] ?? REGION_DATA.leagues.default ?? {};
  return { regions: r.regions ?? null, always: r.always ?? [], limit: r.limit ?? null, note: r.note ?? "" };
}

/** The leagues the page has region rules for (not the catch-all). */
export const leagueRuleNames = () => Object.keys(REGION_DATA.leagues).filter((n) => n !== "default");

/**
 * A league profile played under another league's rules (a copy): for the sample account, so it can be tried
 * under any league's rules or none ("Custom league": every region, no always-open ones, no limit).
 */
export function withLeagueRules(snap, name) {
  const l = snap?.player?.league;
  if (!l || typeof l !== "object" || !name) return snap;
  return { ...snap, player: { ...snap.player, league: { ...l, name } } };
}

/**
 * The profile with the regions picked on the page (a copy, like withLeagueMultiplier). `null` or a
 * non-league profile: unchanged, and nothing is restricted.
 */
export function withLeagueRegions(snap, regions) {
  const l = snap?.player?.league;
  if (!l || typeof l !== "object" || !Array.isArray(regions)) return snap;
  return { ...snap, player: { ...snap.player, league: { ...l, regions: regions.filter((r) => leagueRegionList(snap).includes(r)) } } };
}

/**
 * The regions a league account can use: { open: Set (picked plus always-open), picked: [...] }, or
 * null when nothing is restricted: not a league, or a league whose rules aren't known and no regions
 * picked yet (nobody is told something is out of reach before they say what their league lets them use).
 * A league whose rules name always-open regions is restricted to them from the start.
 */
export function leagueRegions(snap) {
  const l = snap?.player?.league;
  if (!l) return null;
  const always = leagueRules(snap).always;
  if (!Array.isArray(l.regions) && !always.length) return null;
  const picked = l.regions ?? [];
  return { open: new Set([...always, ...picked]), picked };
}

/**
 * What a quest ({ quest }) or a boss / log page ({ page } or { monster }) needs from the regions, or null
 * when the index doesn't say: { need: [every one of these], auto: [any one finishes a quest for you], any: [any one of these] }.
 */
export function regionsNeeded({ quest, page, monster } = {}) {
  const e = quest ? REGION_DATA.quests[quest] : REGION_DATA.content[page ?? monster];
  if (!e) return null;
  if (Array.isArray(e)) return e.length ? { need: e } : null; // plain list: all of them
  return e.need?.length || e.auto?.length || e.any?.length ? e : null;
}

/**
 * What keeps this account out, or null when it can do it (or the index doesn't say, or nothing is picked):
 * { missing: the regions it still needs, either: true when ANY one of them is enough }.
 */
export function regionLock(snap, what) {
  const r = leagueRegions(snap);
  const e = r && regionsNeeded(what);
  if (!e) return null;
  const has = (x) => r.open.has(x);
  if (e.any?.length) return e.any.some(has) ? null : { missing: e.any, either: e.any.length > 1 };
  if (e.auto?.some(has) || (e.need?.length && e.need.every(has))) return null;
  return e.need?.length ? { missing: e.need.filter((x) => !has(x)), either: false } : { missing: e.auto, either: e.auto.length > 1 };
}

/** The regions this account still needs for it, [] when it can do it. */
export const regionBlock = (snap, what) => regionLock(snap, what)?.missing ?? [];

/**
 * A temporary boost the planner may point the player at for `skill`: { item, amount } (OSRS Wiki,
 * "Temporary skill boost"; web/data/quest-reqs.json `boosts`), or null. Ironmen get none: how they
 * would make the pie or potion isn't checked. A quest requirement can only use it where the wiki
 * marks that requirement boostable (`questRequirements(...).boostable`).
 */
export function skillBoost(skill, snap) {
  if (accountKind(snap).iron) return null;
  return BOOSTS[skill] ?? null;
}

/**
 * Everything a quest needs: { skills (incl. combat), quests, questPoints, other, known }.
 * The wiki snapshot covers every quest and miniquest; the hand tables (QUESTS, QUEST_PREREQS) are
 * the fallback when it isn't loaded. `known` is false when neither has the quest.
 */
export function questRequirements(name) {
  const w = QUEST_REQS[name];
  if (w) {
    const skills = { ...(w.skills ?? {}) };
    if (w.combat) skills.combat = w.combat;
    return { skills, quests: w.quests ?? [], questPoints: w.questPoints ?? 0, other: w.other ?? [], warriorsGuild: !!w.warriorsGuild, boostable: w.boostable ?? [], known: true };
  }
  const known = !!(QUESTS[name] || QUEST_PREREQS[name]);
  return { skills: { ...(QUESTS[name]?.reqs ?? {}) }, quests: QUEST_PREREQS[name]?.quests ?? [], questPoints: QUEST_PREREQS[name]?.questPoints ?? 0, other: [], known };
}

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/**
 * The best chance per attempt of getting `item` for the activity behind collection log `page`.
 * Prefers sources that match the page ("Callisto" for "Callisto and Artio"); otherwise the best
 * source anywhere, since players farm the easiest one. Returns { p, from, rarity } or null.
 */
export function dropChance(itemName, page) {
  // "Always" rows are rewards or follow-up mechanics, not the drop you grind for; guaranteed
  // rewards are handled by the hand rules in knowledge-base.js instead.
  const rows = (DROP_RATES[String(itemName).toLowerCase()] ?? []).filter((r) => r.p > 0 && r.p < 1);
  if (!rows.length) return null;
  const pg = norm(page);
  // A source belongs to the page if one name contains the other ("Callisto" / "Callisto and
  // Artio") or a rule in knowledge-base.js links them ("Unsired" -> "Abyssal Sire").
  const matched = rows.filter((r) => {
    const f = norm(r.from);
    return f && (pg.includes(f) || f.includes(pg) || SOURCE_RULES[r.from]?.page === page);
  });
  const pool = matched.length ? matched : rows;
  const chance = (r) => (1 - Math.pow(1 - Math.min(1, r.p), Math.max(1, r.rolls || 1))) * (SOURCE_RULES[r.from]?.perAttempt ?? 1);
  const best = pool.reduce((x, y) => (chance(y) > chance(x) ? y : x));
  return { p: chance(best), from: best.from, rarity: best.rarity, rule: SOURCE_RULES[best.from] ?? null };
}

/** What still blocks access to a suggestion's content, or null if it's open to you. */
export function lockOf(c, a) {
  const m = c.meta ?? {};
  // `goals`: what to aim for to unlock it. A quest is its own goal (the planner adds its
  // requirements); other content gets a goal per missing quest or skill level. A quest already
  // started stays on the list (its card says what finishing it still needs).
  if (m.quest && m.missing?.length && !m.inProgress) {
    return { content: m.quest, needs: m.missing.map((x) => x.label), goals: [{ type: "quest", quest: m.quest }] };
  }
  const name = m.page ?? m.monster;
  if (!name) return null;
  const req = CONTENT_REQS.find((r) => r.match.test(name));
  if (!req) return null;
  const quests = (req.quests ?? []).filter((q) => !a.done(q));
  const skills = a.missingReqs(req.skills);
  const needs = [...quests, ...skills.map((x) => `${x.level} ${cap(x.skill)}`)];
  const goals = [
    ...quests.map((quest) => ({ type: "quest", quest })),
    ...skills.filter((x) => SKILLS.includes(x.skill)).map((x) => ({ type: "skill", skill: x.skill, level: x.level })),
  ];
  return needs.length ? { content: name, needs, goals } : null;
}

export const questLength = (q) => QUEST_REQS[q]?.length ?? null;
export const questPointsOf = (q) => QUEST_REQS[q]?.points ?? 0;
