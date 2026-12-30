// What a profile says about the account, each worked out once per profile.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CA_TIERS, CLOG_RANKS, SKILLS } from "../knowledge-base.js";

export const DIARY_TIERS = ["easy", "medium", "hard", "elite"];

/**
 * Per-snapshot memo: these derived views are rebuilt only when a new snapshot object arrives
 * (a sync or a profile switch), not on every shuffle or every suggestion that asks for them.
 */
export function memoBySnap(fn) {
  const cache = new WeakMap();
  return (snap) => {
    if (!cache.has(snap)) cache.set(snap, fn(snap));
    return cache.get(snap);
  };
}

export const analyse = memoBySnap(analyseRaw);
export const petInfo = memoBySnap(petInfoRaw);
export const itemIndex = memoBySnap(itemIndexRaw);

function analyseRaw(snap) {
  const lvl = (s) => snap.skills?.[s]?.level ?? 1;
  const questState = {};
  for (const q of snap.quests ?? []) questState[q.name] = q.state;
  const done = (q) => questState[q] === "FINISHED";
  const total = snap.skills?.overall?.level ?? SKILLS.reduce((a, s) => a + lvl(s), 0);

  const ca = snap.combatAchievements ?? {};
  const caTasks = ca.tasks ?? [];
  const caByTier = {};
  for (const t of CA_TIERS) caByTier[t] = { done: 0, total: 0 };
  for (const t of caTasks) {
    const b = caByTier[t.tier];
    if (!b) continue;
    b.total++;
    if (t.done) b.done++;
  }
  // Highest reward tier whose threshold is reached.
  let caRank = "None";
  let caNext = null;
  for (const t of CA_TIERS) {
    const need = ca.thresholds?.[t];
    if (!need) continue;
    if ((ca.points ?? 0) >= need) caRank = t;
    else if (!caNext) caNext = { tier: t, need, gap: need - (ca.points ?? 0) };
  }

  const missingReqs = (reqs) =>
    Object.entries(reqs ?? {}).filter(([s, l]) => lvl(s) < l).map(([s, l]) => ({ skill: s, level: l, have: lvl(s) }));

  return { snap, lvl, questState, done, total, caByTier, caRank, caNext, missingReqs };
}

// The game's own "All Pets" collection log page is the source of truth for what counts as a pet.
export const PET_PAGES = new Set(["All Pets", "Skilling Pets"]);

/** Every pet with whether it's owned and the collection log page it drops on. */
function petInfoRaw(snap) {
  const pages = snap.collectionLog?.pages ?? {};
  const all = pages["All Pets"]?.items ?? [];
  const ids = new Set(all.map((i) => i.id));
  const source = {};
  for (const [name, p] of Object.entries(pages)) {
    if (PET_PAGES.has(name)) continue;
    for (const i of p.items) if (ids.has(i.id) && !source[i.id]) source[i.id] = name;
  }
  for (const i of pages["Skilling Pets"]?.items ?? []) source[i.id] ??= "Skilling Pets";
  const pets = all.map((i) => ({ id: i.id, name: i.name, owned: i.quantity > 0, source: source[i.id] ?? null }));
  return { ids, pets, owned: pets.filter((p) => p.owned).length };
}

/** The player's collection log rank: { current: highest rank reached or null, next: the rank after it or null }. */
export function clogRank(snap) {
  const got = snap?.collectionLog?.obtained ?? 0;
  const next = CLOG_RANKS.find((r) => r.items > got) ?? null;
  const reached = CLOG_RANKS.filter((r) => r.items <= got);
  return { current: reached.length ? reached[reached.length - 1] : null, next };
}

/** Which categories are finished (nothing left to suggest) and which milestones to celebrate. */
export function completions(snap) {
  const a = analyse(snap);
  const quests = snap.quests ?? [];
  const diaries = Object.values(snap.diaries ?? {});
  const tasks = snap.combatAchievements?.tasks ?? [];
  const log = snap.collectionLog ?? {};
  const skills = SKILLS.filter((s) => snap.skills?.[s]);
  const done = {
    quests: quests.length > 0 && quests.every((q) => q.state === "FINISHED"),
    diaries: diaries.length > 0 && diaries.every((d) => DIARY_TIERS.every((t) => d[t])),
    combat: tasks.length > 0 && tasks.every((t) => t.done),
    clog: log.total > 0 && log.obtained >= log.total,
    pets: (() => { const p = petInfo(snap); return p.pets.length > 0 && p.owned === p.pets.length; })(),
    levels: skills.length > 0 && skills.every((s) => (snap.skills[s].xp ?? 0) >= 200e6),
  };
  const maxed = skills.length > 0 && skills.every((s) => a.lvl(s) >= 99);
  const badges = [];
  if (maxed) badges.push({ label: "Maxed", detail: `Every skill at 99 (${a.total} total)` });
  if (done.quests) badges.push({ label: "Quest cape", detail: "Every quest complete" });
  if (done.diaries) badges.push({ label: "Achievement Diary cape", detail: `All ${diaries.length * 4} diary tiers complete` });
  if (["Elite", "Master", "Grandmaster"].includes(a.caRank)) badges.push({ label: `${a.caRank} combat achievements`, detail: `${snap.combatAchievements.points} points` });
  if (done.combat) badges.push({ label: "Every combat achievement", detail: `${tasks.length} tasks` });
  if (done.clog) badges.push({ label: "Collection log complete", detail: `${log.obtained}/${log.total}` });
  if (done.pets) badges.push({ label: "Every pet", detail: "All pets obtained" });
  return { done, maxed, badges };
}

/**
 * Every collection log item by lower-case name: { id, name, owned, page }.
 * Item goals use it to track "obtain X" automatically. Ownership comes only from the collection
 * log; banks are never read.
 */
function itemIndexRaw(snap) {
  const out = new Map();
  for (const [page, p] of Object.entries(snap.collectionLog?.pages ?? {})) {
    if (PET_PAGES.has(page)) continue;
    for (const i of p.items) {
      const key = String(i.name).toLowerCase();
      const prev = out.get(key);
      if (!prev) out.set(key, { id: i.id, name: i.name, owned: i.quantity > 0, page });
      else if (i.quantity > 0) prev.owned = true;
    }
  }
  for (const pet of petInfo(snap).pets) {
    const key = pet.name.toLowerCase();
    if (!out.has(key)) out.set(key, { id: pet.id, name: pet.name, owned: pet.owned, page: pet.source });
  }
  return out;
}

/**
 * The league this profile was taken in, from the plugin ({ name, xpMultiplier }), or null for a
 * normal account. xpMultiplier is what the player set in the plugin (a whole number 1 to 100; 1
 * means none or not set): TaskMaster can't read it from the game, and it changes with relics.
 */
export function leagueInfo(snap) {
  const l = snap?.player?.league;
  if (!l || typeof l !== "object") return null;
  const m = Math.floor(Number(l.xpMultiplier));
  const pts = Math.floor(Number(l.points));
  return { name: typeof l.name === "string" ? l.name : "League", xpMultiplier: m >= 1 && m <= 100 ? m : 1, points: pts > 0 ? pts : 0 };
}

/** The XP multipliers the page offers for a league account (the plugin's own value is added if it isn't one of them). */
export const LEAGUE_XP_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 30, 50];

/**
 * The profile with a league XP multiplier picked on the page instead of the plugin's (a copy, so
 * the per-profile caches start over); the same profile when it is no league account or nothing was picked.
 */
export function withLeagueMultiplier(snap, multiplier) {
  const l = snap?.player?.league;
  const m = Math.floor(Number(multiplier));
  if (!l || typeof l !== "object" || !(m >= 1 && m <= 100)) return snap;
  return { ...snap, player: { ...snap.player, league: { ...l, xpMultiplier: m } } };
}

/**
 * The account type from the profile ("Hardcore Group Ironman" etc.) as flags. Unknown or missing
 * types count as a normal account.
 */
export function accountKind(snap) {
  const t = String(snap?.player?.accountType ?? snap?.accountType ?? "");
  const iron = /iron/i.test(t);
  return { type: t || "Normal", iron, hardcore: iron && /hardcore/i.test(t), ultimate: /ultimate/i.test(t), group: iron && /group/i.test(t) };
}
