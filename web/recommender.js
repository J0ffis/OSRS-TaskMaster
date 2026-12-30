// OSRS TaskMaster recommendation engine.
// Pure functions: (snapshot, goals, options) -> ranked suggestions. No network access.
//
// How a suggestion is made (docs/how-suggestions-work.md explains this in more detail):
//   1. Generate: each "candidate generator" (levels, quests, diaries, combat, collection log, pets)
//      turns the snapshot into possible suggestions, each with a base score and an effort tier.
//   2. Filter:   opt-in content (minigames, Wilderness, clues) that's switched off, and content
//      you can't access yet (see CONTENT_REQS), is removed.
//   3. Score:    each suggestion that moves one of your goals forward gets +25 per goal.
//   4. Pick:     pickThree / pickMix / pickChallenge choose varied cards from the sorted list.
//
// Sections below, in order: drop rates, quest requirements, XP table, derived facts about the
// account, candidate generators, Slayer task, completion badges, items, goals, progress marked by
// hand, Within reach, Since last time, ranking, missing sections and impossible values, account
// type, picking, route planner.
// Game facts and tuning numbers live in knowledge-base.js, not here.

import {
  SKILLS, MILESTONES, QUESTS, DIARIES, WIKI_ATTEMPTS_PER_HOUR,
  CA_TIER_POINTS, CA_TIERS, CLOG_EASE, RARE_ITEMS,
  PAGE_EFFORT, MONSTER_EFFORT, PROTECTED_ITEMS, CLUE_PAGE_BASE, KC_REWARDS,
  WILDERNESS_PAGES, WILDERNESS_MONSTERS, CONTENT_REQS, SLAYER_BOSSES,
  SLAYER_KILLS_PER_HOUR, SLAYER_DEFAULT_KILLS_PER_HOUR, SLAYER_EFFORT_MINUTES,
  MINUTES_PER_ATTEMPT, TAB_MINUTES, EFFORT_HOURS, EFFORT_FALLBACK_HOURS, CLOG_RANKS, SOURCE_RULES, ITEM_EFFORT,
  QUEST_PREREQS, DIARY_REQS, IRON_PRIORITIES, GROUP_CONTENT_BOOST, TEAM_PAGES, XP_RATES,
  SKILL_UNLOCK_QUESTS, KC_PAGE_NAMES, KC_CA_NAMES, IRON_ITEMS, IRON_SUPPLIES, SUPPLY_ITEMS,
} from "./knowledge-base.js";
import { isMilestone, taskPoints } from "./points.js";

// Item names are matched without caring about capitalisation.
const ITEM_EFFORT_LC = Object.fromEntries(Object.entries(ITEM_EFFORT).map(([k, v]) => [k.toLowerCase(), v]));

// ---- Drop rates -------------------------------------------------------------------------
let DROP_RATES = {};
/** Load the wiki snapshot (web/data/drop-rates.json) once at startup. */
export function setDropRates(data) {
  // Keyed by lower-case name: the wiki and the game don't always capitalise the same way.
  DROP_RATES = {};
  for (const [name, rows] of Object.entries(data?.items ?? {})) DROP_RATES[name.toLowerCase()] = rows;
}

// ---- Quest requirements -----------------------------------------------------------------
let QUEST_REQS = {};
let BOOSTS = {};
/** Load the wiki snapshot (web/data/quest-reqs.json) once at startup. */
export function setQuestReqs(data) {
  QUEST_REQS = data?.quests ?? {};
  BOOSTS = data?.boosts ?? {};
}

// ---- League regions ---------------------------------------------------------------------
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

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
/**
 * The best chance per attempt of getting `item` for the activity behind collection log `page`.
 * Prefers sources that match the page ("Callisto" for "Callisto and Artio"); otherwise the best
 * source anywhere, since players farm the easiest one. Returns { p, from, rarity } or null.
 */
function dropChance(itemName, page) {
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

// ---- Your pace ------------------------------------------------------------------------------
// The plugin times the player's own kills: profile `pace` = { bosses: { kill-count name: { perHour,
// kills, day } }, slayer: { task name: … } }, totals only. Used ahead of the wiki's rate once it's
// from at least PACE_MIN_KILLS kills measured within PACE_MAX_DAYS of the profile.
const PACE_MIN_KILLS = 10;
const PACE_MAX_DAYS = 120;
/** A pace entry fit to use: from enough kills and recent enough. Else null. */
function usablePace(p, snap) {
  if (!(p?.perHour > 0) || !(p.kills >= PACE_MIN_KILLS)) return null;
  const day = Date.parse(p.day ?? "");
  return Number.isFinite(day) && (snap?.syncedAt || Date.now()) - day > PACE_MAX_DAYS * 864e5 ? null : p;
}
/**
 * The player's pace at a boss or raid (a log page or a combat achievement's monster):
 * { perHour, kills, day } over every kill-count name it counts under (raid modes, KC_PAGE_NAMES,
 * KC_CA_NAMES), or null when there isn't a usable one.
 */
export function paceOf(snap, name) {
  const bosses = snap?.pace?.bosses;
  if (!bosses || !name) return null;
  const wanted = new Set([name, ...(KC_PAGE_NAMES[name] ?? []), ...(KC_CA_NAMES[name] ?? [])].map(kcName));
  const hits = Object.entries(bosses)
    .filter(([k, p]) => (wanted.has(kcName(k)) || wanted.has(kcModeless(k))) && p?.perHour > 0 && p.kills > 0)
    .map(([, p]) => p);
  if (!hits.length) return null;
  const kills = hits.reduce((t, p) => t + p.kills, 0);
  const hours = hits.reduce((t, p) => t + p.kills / p.perHour, 0);
  const day = hits.map((p) => p.day).filter(Boolean).sort().at(-1) ?? null;
  return usablePace({ perHour: Math.round((kills / hours) * 10) / 10, kills, day }, snap);
}
/** The player's pace on a Slayer task (by its name, any capitals), or null. */
function slayerPaceOf(snap, task) {
  const entry = Object.entries(snap?.pace?.slayer ?? {}).find(([k]) => norm(k) === norm(task));
  return entry ? usablePace(entry[1], snap) : null;
}

/**
 * How long one attempt (a kill, chest, raid or completion) at `page` takes, and where that comes
 * from: { minutes, perHour: [slowest, fastest], unit, guide, guess, pace }. In order: the player's
 * own pace (paceOf, `pace` set), the OSRS Wiki's money making guide rate (WIKI_ATTEMPTS_PER_HOUR,
 * or a SOURCE_RULES reward table), else TaskMaster's rough guess (`guess: true`, `perHour` null),
 * which the page labels as such. Null when there's nothing to go on and no tab to fall back to.
 */
export function attemptTime(page, tab, rule = null, snap = null) {
  // A reward table's own rate (Tempoross permits) isn't a kill rate, so pace doesn't apply there.
  const mine = rule?.perHour ? null : paceOf(snap, page);
  if (mine) {
    const unit = WIKI_ATTEMPTS_PER_HOUR[page]?.unit ?? "kills";
    return { minutes: 60 / mine.perHour, perHour: [mine.perHour, mine.perHour], unit, guide: null, guess: false, pace: mine };
  }
  const wiki = rule?.perHour ? { rate: [rule.perHour], unit: rule.unit, guide: rule.guide } : WIKI_ATTEMPTS_PER_HOUR[page];
  if (wiki) {
    const [slow, fast = slow] = wiki.rate;
    return { minutes: 60 / ((slow + fast) / 2), perHour: [slow, fast], unit: wiki.unit ?? "kills", guide: wiki.guide, guess: false };
  }
  const minutes = rule?.minutes ?? MINUTES_PER_ATTEMPT[page] ?? (tab ? TAB_MINUTES[tab] ?? 2.5 : null);
  return minutes ? { minutes, perHour: null, unit: "kills", guide: null, guess: true } : null;
}

/** "20 kills an hour" or "22–30 kills an hour, by setup" from attemptTime. */
const rateText = (t) => (t.perHour[0] === t.perHour[1]
  ? `${t.perHour[0]} ${t.unit} an hour` : `${t.perHour[0]}–${t.perHour[1]} ${t.unit} an hour, by setup`);
/** "2 min" or "45 s" per attempt, for a rough guess. */
const eachText = (minutes) => (minutes >= 1 ? `${Math.round(minutes * 10) / 10} min` : `${Math.round(minutes * 60)} s`);
/**
 * Hours for `attempts` attempts at time `t` as text, with `what` after the time: "about 12–18
 * hours at 22–30 kills an hour, by setup (OSRS Wiki money making guide)", or "roughly 12 hours
 * (TaskMaster's rough guess: 2 min each)".
 */
function attemptsTimeText(attempts, t, what = "") {
  const h = attempts * t.minutes / 60;
  if (t.pace) return `${hoursRangeText({ low: h, high: h })}${what} at your pace (${t.pace.perHour} ${t.unit} an hour, from your last ${t.pace.kills.toLocaleString()} ${t.unit})`;
  if (t.guess) return `${h < 1 ? "under an hour" : `roughly ${hoursText(h)}`}${what} (TaskMaster's rough guess: ${eachText(t.minutes)} each)`;
  const range = hoursRangeText({ low: attempts / t.perHour[1], high: attempts / t.perHour[0] });
  return `${range}${what} at ${rateText(t)} (OSRS Wiki money making guide)`;
}

/** Expected time to get an item: { hours, guess, text } from attempts needed and attemptTime. */
function expectedHours(chance, page, tab, snap) {
  const t = attemptTime(page, tab, chance.rule, snap) ?? attemptTime(page, "Bosses", null, snap);
  const attempts = 1 / chance.p;
  return { hours: attempts * t.minutes / 60, guess: t.guess, text: attemptsTimeText(attempts, t) };
}
const hoursToEffort = (h) => (h <= EFFORT_HOURS.Quick ? "Quick" : h <= EFFORT_HOURS.Medium ? "Medium" : "Long");
/**
 * Effort from an XP gap alone, for skills without XP_RATES: a level target below 99, or an XP
 * milestone past it (where the same XP is a smaller share of the journey).
 */
const xpGapEffort = (gap, past99 = false) =>
  gap < (past99 ? 500e3 : 150e3) ? "Quick" : gap < (past99 ? 3e6 : 1.5e6) ? "Medium" : "Long";
/** A diary tier's effort: Easy is a quick win, Medium a session or two, Hard and Elite long hauls. */
const DIARY_TIER_EFFORT = { easy: "Quick", medium: "Medium", hard: "Long", elite: "Long" };

/** "very rare", "rare" or null for a collection log item name. */
function rarity(name) {
  return RARE_ITEMS.find((r) => r.match.test(name ?? ""))?.band ?? null;
}
// How many "ordinary" slots one missing item is worth when judging how close a log is.
const RARITY_COST = { rare: 4, "very rare": 8 };

export const CATEGORIES = {
  levels: "Levels",
  quests: "Quests",
  diaries: "Achievement diaries",
  combat: "Combat achievements",
  clog: "Collection log",
  pets: "Pets",
  goals: "Goals",
};

const DIARY_TIERS = ["easy", "medium", "hard", "elite"];
const XP_MILESTONES = [25e6, 50e6, 100e6, 200e6];

// ---- XP table -------------------------------------------------------------------------
const XP = [0, 0];
{
  let pts = 0;
  for (let lvl = 1; lvl < 99; lvl++) {
    pts += Math.floor(lvl + 300 * Math.pow(2, lvl / 7));
    XP[lvl + 1] = Math.floor(pts / 4);
  }
}
export const xpForLevel = (lvl) => XP[Math.max(1, Math.min(99, lvl))];

/**
 * Rough time from `xp` to `targetXp` in a skill, from the wiki guide rates in XP_RATES:
 * { low, high, methods } in hours (low = at the top of each band's range), or null when the skill
 * has no rates or `xp` is below its first band.
 */
export function levelHours(skill, xp, targetXp, multiplier = 1) {
  const bands = XP_RATES[skill];
  if (!bands || !(targetXp > xp) || xp < xpForLevel(bands[0][0])) return null;
  // A league's XP multiplier (see leagueInfo) makes every XP drop that many times bigger.
  const mult = multiplier > 1 ? multiplier : 1;
  let low = 0, high = 0;
  const methods = [];
  bands.forEach(([from, slow, fast, method], i) => {
    const start = xpForLevel(from);
    const end = i + 1 < bands.length ? xpForLevel(bands[i + 1][0]) : Infinity;
    const gained = Math.min(targetXp, end) - Math.max(xp, start);
    if (gained <= 0) return;
    low += gained / fast / mult;
    high += gained / slow / mult;
    if (!methods.includes(method)) methods.push(method);
  });
  return { low, high, methods };
}

/** "under an hour", "about 3 hours", "about 12–18 hours". */
export function hoursRangeText({ low, high }) {
  const r = (h) => (h < 10 ? Math.round(h) : Math.round(h / 5) * 5);
  if (high < 1) return "under an hour";
  const a = Math.max(1, r(low)), b = Math.max(1, r(high));
  return a === b ? `about ${a.toLocaleString()} hour${a === 1 ? "" : "s"}` : `about ${a.toLocaleString()}–${b.toLocaleString()} hours`;
}

/** What a level card adds from levelHours: { hours, detail, why }, or null. */
function levelTime(skill, xp, targetXp, snap) {
  const mult = leagueInfo(snap)?.xpMultiplier ?? 1;
  const t = levelHours(skill, xp, targetXp, mult);
  if (!t) return null;
  return {
    hours: t,
    detail: ` ${cap(hoursRangeText(t))}.`,
    why: `Time based on ${t.methods.join(", then ")}, at the OSRS Wiki training guide's rates`
      + (mult > 1 ? `, divided by your league's ${mult}x XP multiplier` : ""),
  };
}

export const fmt = (n) => {
  if (n == null || n < 0) return "?";
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 2).replace(/\.?0+$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "K";
  return n.toLocaleString();
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---- Derived facts about the account ---------------------------------------------------

/**
 * Per-snapshot memo: these derived views are rebuilt only when a new snapshot object arrives
 * (a sync or a profile switch), not on every shuffle or every suggestion that asks for them.
 */
function memoBySnap(fn) {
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

// ---- Candidate generators --------------------------------------------------------------
// Each returns { id, category, title, detail, why: [..], progress (0..1)|null, effort, base }

function levelCandidates(snap, a) {
  const out = [];
  // Skill gaps that block notable quests or money-makers.
  const blockers = {};
  const addBlock = (skill, level, label) => {
    const b = (blockers[skill] ??= []);
    b.push({ level, label });
  };
  for (const [name, q] of Object.entries(QUESTS)) {
    if (a.done(name)) continue;
    for (const m of a.missingReqs(q.reqs)) addBlock(m.skill, m.level, name);
  }

  const levels = SKILLS.map((s) => a.lvl(s));
  const avg = levels.reduce((x, y) => x + y, 0) / levels.length;

  for (const skill of SKILLS) {
    if (!snap.skills?.[skill]) continue;
    const cur = a.lvl(skill);
    if (cur >= 99) {
      // Past 99: aim for the next XP milestone, favouring the skills with the least XP.
      const xp = snap.skills[skill].xp ?? 0;
      const target = XP_MILESTONES.find((m) => m > xp);
      if (!target) continue;
      const prev = [...XP_MILESTONES].reverse().find((m) => m <= xp) ?? xpForLevel(99);
      const allMaxed = levels.every((l) => l >= 99);
      const time = levelTime(skill, xp, target, snap);
      out.push({
        id: `xp:${skill}:${target}`,
        category: "levels",
        title: `Push ${cap(skill)} to ${fmt(target)} XP`,
        detail: `${fmt(xp)} → ${fmt(target)}: ${fmt(target - xp)} XP to go.${time?.detail ?? ""}`,
        why: [allMaxed ? "You're maxed, so XP milestones are the next frontier" : "Already 99; keep the XP climbing",
          target === 200e6 ? "200M is the hard cap" : null, time?.why].filter(Boolean),
        progress: (xp - prev) / (target - prev),
        effort: time ? hoursToEffort((time.hours.low + time.hours.high) / 2) : xpGapEffort(target - xp, true),
        base: allMaxed ? 30 - Math.log10(Math.max(1, xp)) : 5,
        meta: { skill, xpTarget: target, hours: time?.hours ?? null },
      });
      continue;
    }
    const xp = snap.skills[skill].xp ?? xpForLevel(cur);

    // Nearest unlock above the current level, if any.
    const blocks = (blockers[skill] ?? []).filter((b) => b.level > cur).sort((x, y) => x.level - y.level);
    let target, why = [];
    if (blocks.length && blocks[0].level - cur <= 12) {
      target = blocks[0].level;
      const names = blocks.filter((b) => b.level === target).map((b) => b.label);
      why.push(`Unlocks ${names.slice(0, 3).join(", ")}`);
    } else {
      target = MILESTONES.find((m) => m > cur) ?? 99;
    }
    const xpGap = xpForLevel(target) - xp;
    const fromXp = xpForLevel(cur);
    const progress = Math.max(0, Math.min(1, (xp - fromXp) / (xpForLevel(target) - fromXp || 1)));
    if (cur < avg - 10) why.push(`${cap(skill)} is well below your average level (${Math.round(avg)})`);
    if (target === 99) why.push("A skillcape is waiting at the end of this one");
    const base = 30 + (blocks.length ? 25 : 0) + Math.max(0, avg - cur) * 0.8 + (target === 99 && progress > 0.6 ? 20 : 0);
    const time = levelTime(skill, xp, xpForLevel(target), snap);
    // The time sets the tier when the skill has rates (1M Prayer XP is quicker than 1M Agility XP);
    // otherwise the XP gap does.
    const effort = time ? hoursToEffort((time.hours.low + time.hours.high) / 2) : xpGapEffort(xpGap);
    if (!why.length) why.push("Steady progress toward your next milestone");
    if (time) why.push(time.why);
    out.push({
      id: `lvl:${skill}:${target}`,
      category: "levels",
      title: `Train ${cap(skill)} to ${target}`,
      detail: `${cur} → ${target}: ${fmt(xpGap)} XP to go.${time?.detail ?? ""}`,
      why,
      progress, effort, base,
      meta: { skill, target, hours: time?.hours ?? null },
    });
  }
  return out;
}

/**
 * A quest's requirements checked against the profile (requirementList: levels, combat level,
 * quest points, prerequisite quests), from the wiki snapshot, or the hand tables when it isn't
 * loaded. A quest's own parts (Recipe for Disaster's subquests) are doing it, not requirements.
 * Prerequisites the profile doesn't list can't be checked and don't count as missing.
 */
function questReqList(snap, a, name) {
  const req = questRequirements(name);
  return { known: req.known, reqs: requirementList(snap, a, { ...req, quests: req.quests.filter((q) => !q.startsWith(`${name} - `)) }, req.boostable) };
}

/** "62 Sailing (you: 50)", "Combat level 85 (you: 80)", "175 quest points (you: 150)", "Dream Mentor (started)". */
const needText = (r) => (r.kind === "quest" ? `${r.label}${r.have === "IN_PROGRESS" ? " (started)" : ""}` : `${r.label} (you: ${r.have ?? "?"})`);

/**
 * Item names for a list, at most `max` different ones: a name the collection log has many of (My Notes'
 * 26 "Ancient page" slots) comes once, with how many. `more` is how many items the text leaves out.
 */
function namesOnce(names, max) {
  const counts = new Map();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const shown = [...counts].slice(0, max);
  return {
    text: shown.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", "),
    more: names.length - shown.reduce((sum, [, k]) => sum + k, 0),
  };
}

/** "A, B and C", or "A, B, C, D and 3 more" past `max`. */
function andList(items, max = Infinity) {
  const shown = items.length > max ? [...items.slice(0, max), `${items.length - max} more`] : items;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
}

function questCandidates(snap, a) {
  const out = [];
  const qp = snap.questPoints ?? 0;
  const unfinished = (snap.quests ?? []).filter((q) => q.state !== "FINISHED");
  const nearCape = unfinished.length > 0 && unfinished.length <= 10;
  for (const q of unfinished) {
    const questInfo = QUESTS[q.name];
    const inProgress = q.state === "IN_PROGRESS";
    // Keep the list focused on notable or started quests, unless only a handful are left.
    if (!questInfo && !inProgress && !nearCape) continue;
    // Every requirement the wiki lists (levels, combat level, quest points, prerequisite quests),
    // not just the hand table's main skills. A quest not started with anything missing is hidden
    // until unlocked (lockOf); a started one stays, saying what finishing it still needs.
    const { known, reqs } = questReqList(snap, a, q.name);
    const missing = reqs.filter((r) => !r.met);
    const why = [];
    if (questInfo) why.push(questInfo.why);
    if (inProgress) why.push("You've already started it");
    if (nearCape) why.push(`One of your last ${unfinished.length} unfinished quests and miniquests`);
    if (questInfo?.note) why.push(questInfo.note);
    let base = (questInfo?.weight ?? 3) * 5 + (inProgress ? 18 : 0) + (nearCape ? 12 : 0);
    let detail;
    if (missing.length === 0) {
      detail = !known ? "Its requirements aren't in our tables: check the wiki before you start."
        : inProgress ? "Pick up where you left off: you meet its level and quest requirements."
        : "You meet its level and quest requirements.";
      if (known) base += 20;
    } else {
      const gap = missing.reduce((s, r) => s + (r.kind === "quest" ? 5 : r.kind === "questPoints" ? r.gap / 3 : r.gap), 0);
      detail = `${inProgress ? "To finish it you still need" : "Needs"} ${andList(missing.map(needText), 4)}.`;
      base -= Math.min(40, gap * 1.5);
    }
    // How many of the requirements it can check are met (quests missing from the profile can't be).
    const checked = reqs.filter((r) => !r.unknown);
    const progress = checked.length ? (checked.length - missing.length) / checked.length : inProgress ? 0.5 : null;
    out.push({
      id: `quest:${q.name}`,
      category: "quests",
      title: `${inProgress ? "Finish" : "Complete"} ${q.name}`,
      detail, why, progress,
      effort: missing.length === 0 ? "Medium" : "Long",
      base,
      meta: { quest: q.name, missing, inProgress },
    });
  }
  if (!out.length && (snap.quests ?? []).length) {
    const left = snap.quests.filter((q) => q.state !== "FINISHED").length;
    if (left) out.push({
      id: "quest:cape", category: "quests", title: "Work toward the Quest cape",
      detail: `${left} quests left, ${qp} quest points so far.`, why: ["Every notable quest is done; the cape is next"],
      progress: 1 - left / snap.quests.length, effort: "Long", base: 25, meta: {},
    });
  }
  return out;
}

function diaryCandidates(snap, a) {
  const out = [];
  for (const [region, tiers] of Object.entries(snap.diaries ?? {})) {
    const next = DIARY_TIERS.find((t) => !tiers[t]);
    if (!next) continue;
    const diaryInfo = DIARIES[region] ?? { reward: "diary reward", weight: 5, highlight: "" };
    const idx = DIARY_TIERS.indexOf(next);
    // The tier's own requirements (OSRS Wiki, DIARY_REQS): what's still missing, if anything.
    const unmet = DIARY_REQS[region]?.[next] ? requirementList(snap, a, DIARY_REQS[region][next]).filter((r) => !r.met) : [];
    const reach = !unmet.length;
    // Close, as Within reach counts it: at most two requirements left, each a small gap.
    const close = unmet.length <= REACH_MAX_MISSING && unmet.every((r) => !r.unknown && r.gap <= REACH_CLOSE[r.kind]);
    const why = [`${diaryInfo.reward} ${idx + 1}: ${diaryInfo.highlight}`];
    if (!reach) {
      const names = unmet.slice(0, 3).map((r) => (r.kind === "skill" ? `${r.label} (you: ${r.have})` : r.label));
      why.push(`Still needs ${names.join(", ")}${unmet.length > 3 ? ` and ${unmet.length - 3} more` : ""}`);
    }
    out.push({
      id: `diary:${region}:${next}`,
      category: "diaries",
      title: `${region} ${cap(next)} diary`,
      detail: `${idx} of 4 tiers done. Open the diary in-game for the exact task list.`,
      why,
      progress: idx / 4,
      counter: `${idx}/4 tiers`,
      effort: DIARY_TIER_EFFORT[next],
      base: diaryInfo.weight * 4 + (reach || close ? 25 : -15) + (3 - idx) * 6,
      meta: { region, tier: next },
    });
  }
  return out;
}

/** "409 more points until the Master reward tier", or null once every tier is reached. */
const caNextLine = (a) => (a.caNext ? `${a.caNext.gap} more points until the ${a.caNext.tier} reward tier` : null);

function combatCandidates(snap, a) {
  const out = [];
  const ca = snap.combatAchievements ?? {};
  const tasks = (ca.tasks ?? []).filter((t) => !t.done);
  if (!ca.tasks?.length) {
    if (a.caNext) out.push({
      id: "ca:points", category: "combat", title: `Reach the ${a.caNext.tier} CA tier`,
      detail: `${a.caNext.gap} more points needed.`, why: ["Combat achievement rewards unlock at each tier"],
      progress: (ca.points ?? 0) / a.caNext.need, effort: "Medium", base: 30, meta: {},
    });
    return out;
  }
  // Bundles: "finish every Easy task at Royal Titans", one tier harder than a single task.
  const bundles = {};
  for (const t of tasks) (bundles[`${t.monster}|${t.tier}`] ??= []).push(t);
  for (const [key, list] of Object.entries(bundles)) {
    if (list.length < 2) continue; // a single task is already its own suggestion
    const [monster, tier] = key.split("|");
    if (monster === "Other") continue;
    const all = ca.tasks.filter((t) => t.monster === monster && t.tier === tier);
    const doneHere = all.length - list.length;
    const tierIdx = CA_TIERS.indexOf(tier);
    const taskEffort = tierIdx <= 1 ? 0 : tierIdx <= 3 ? 1 : 2;
    const pts = list.reduce((s, t) => s + (CA_TIER_POINTS[t.tier] ?? 1), 0);
    out.push({
      id: `cabundle:${key}`,
      category: "combat",
      title: `Finish every ${tier} task at ${monster}`,
      // Task names are titles ("Let them fight"), so quote them to keep a list of them readable.
      detail: "Tasks: " + list.slice(0, 3).map((t) => `“${t.name}”`).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : ""),
      why: [`${list.length} tasks, worth ${pts} points together`, caNextLine(a)].filter(Boolean),
      progress: doneHere / all.length,
      counter: `${doneHere}/${all.length} tasks`,
      effort: MONSTER_EFFORT[monster] ?? EFFORTS[Math.min(2, taskEffort + 1)],
      group: monster,
      base: 36 + Math.min(20, pts * 2) - tierIdx * 8,
      meta: { monster, tier },
    });
  }
  // One suggestion per unfinished task.
  for (const t of tasks) {
    const tierIdx = CA_TIERS.indexOf(t.tier);
    const pts = CA_TIER_POINTS[t.tier] ?? 1;
    const tierStats = a.caByTier[t.tier];
    const kills = killCountOf(snap, t.monster);
    const why = [`${/^[AEIOU]/.test(t.tier) ? "An" : "A"} ${t.tier} task, worth ${pts} point${pts > 1 ? "s" : ""}`];
    if (a.caNext) why.push(caNextLine(a));
    // Kill-count tasks ("Kill Vorkath 50 times") track kills; any other task shows how much of
    // its tier is done, so the bar always says what it measures.
    const kp = caKillProgress(t, snap);
    if (kills != null && !kp) why.push(`You already have ${fmt(kills)} kills here`);
    const bar = kp ? killBar(kp)
      : tierStats?.total ? { progress: tierStats.done / tierStats.total, counter: `${tierStats.done}/${tierStats.total} ${t.tier} tasks` }
      : { progress: null };
    // Kill-count tasks: time for the kills left, and the tier is the harder of the task's tier and
    // that time (50 Vorkath kills isn't a quick win just because the task is Medium).
    const tierEffort = tierIdx <= 1 ? "Quick" : tierIdx <= 3 ? "Medium" : "Long";
    const est = kp ? killHours(kp, t.monster, snap) : null;
    if (est) why.push(est.line);
    const effort = MONSTER_EFFORT[t.monster]
      ?? (est ? EFFORTS[Math.max(EFFORTS.indexOf(tierEffort), EFFORTS.indexOf(hoursToEffort(est.hours)))] : tierEffort);
    out.push({
      id: `ca:${t.id}`,
      category: "combat",
      title: `${t.name}`,
      detail: `${t.monster === "Other" ? "" : `${t.monster}: `}${t.description}`,
      why,
      ...bar,
      effort,
      group: t.monster,
      base: 40 + pts * 2 - tierIdx * 9 + (kills != null ? 10 : 0) + (t.monster === "Other" ? -10 : 0),
      meta: { monster: t.monster, tier: t.tier, task: t.id, taskName: t.name },
    });
  }
  return out;
}

/**
 * A kill count name as combat achievements compare it: kcName (no capitals, leading "The" or
 * curly apostrophes) without colons, with "CM" read as Challenge Mode. "Chambers of Xeric: CM"
 * is "Chambers of Xeric Challenge Mode"; "The Nightmare" is "Nightmare".
 */
const kcKey = (s) => kcName(s).replace(/:/g, "").replace(/\bcm$/, "challenge mode").replace(/\s+/g, " ").trim();

/**
 * The synced kill count for a combat achievement's boss, or null if none has synced: counts under
 * its own name and its KC_CA_NAMES, added up. Raid modes count apart unless listed there.
 * (Collection log pages add up their counts with pageKillCounts instead.)
 */
function killCountOf(snap, monster) {
  const wanted = new Set([monster, ...(KC_CA_NAMES[monster] ?? [])].map(kcKey));
  const hits = Object.entries(snap.killCounts ?? {}).filter(([k, n]) => Number.isFinite(n) && wanted.has(kcKey(k)));
  return hits.length ? hits.reduce((t, [, n]) => t + n, 0) : null;
}

// Tasks that need N kills within one trip, in a row, or under conditions aren't counted by the
// overall kill count, so they get no kill bar.
const NOT_CUMULATIVE = /\b(in (one|a single) (trip|run|kill|attempt)|in a row|without|in under|within|at once|before|while|using only|solo)\b/i;

/**
 * For a combat achievement that asks for a number of kills ("Kill Vorkath 50 times"):
 * { need, have }, where `have` is the synced kill count or null when it hasn't synced.
 * Null for any other kind of task.
 */
export function caKillProgress(task, snap) {
  const d = String(task?.description ?? "");
  // "open": chest tasks ("Open the Barrows chest 10 times", "Open the Reward Chest 5 times").
  if (!/\b(kill|defeat|complete|subdue|finish|loot|open)\b/i.test(d) || NOT_CUMULATIVE.test(d)) return null;
  const m = d.match(/\b(\d[\d,]*)\s+times\b/i);
  const need = m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
  if (!need || need < 2) return null;
  return { need, have: killCountOf(snap, task.monster) };
}

/** "under an hour", "1 hour", "12 hours". */
const hoursText = (h) => (h < 1 ? "under an hour" : `${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"}`);

/**
 * Time for the kills a kill-count task still needs: kills left at attemptTime's rate (the wiki's,
 * or a labelled rough guess). Null when there's nothing to go on or the kills are done.
 * { hours, guess, line }.
 */
function killHours({ need, have }, monster, snap) {
  const t = attemptTime(monster, snap.collectionLog?.pages?.[monster]?.tab, null, snap);
  if (!t) return null;
  const left = have == null ? need : need - have;
  if (left <= 0) return null;
  const what = ` for the ${left.toLocaleString()} kill${left === 1 ? "" : "s"} ${have == null ? "needed" : "left"}`;
  return { hours: left * t.minutes / 60, guess: t.guess, line: cap(attemptsTimeText(left, t, what)) };
}

/** Bar and counter for a kill-count task. */
function killBar({ need, have }) {
  if (have == null) return { progress: 0, counter: `?/${need} kills`, counterTip: "Kill count not synced yet. Check it in-game, or sync after your next kill." };
  return {
    progress: Math.min(1, have / need),
    counter: `${Math.min(have, need).toLocaleString()}/${need.toLocaleString()} kills`,
    counterTip: have >= need ? `${have.toLocaleString()} kills: past the target, so sync again (or mark it done) once it shows complete in-game.` : `${(need - have).toLocaleString()} kills to go`,
  };
}

// The game's own "All Pets" collection log page is the source of truth for what counts as a pet.
const PET_PAGES = new Set(["All Pets", "Skilling Pets"]);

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

const EFFORTS = ["Quick", "Medium", "Long"];

/**
 * The tier above Long haul. Only "Complete the log" suggestions that would be Long haul anyway
 * and still miss more than CHALLENGE_MIN_MISSING items that are each a Long haul get it (a whole raid log can be thousands of completions). Challenges never show
 * under any grind style or in Mixed: the page offers one on its own, apart from the regular picks.
 */
export const CHALLENGE = "Challenge";
const CHALLENGE_MIN_MISSING = 4;

const isKcReward = (name) => KC_REWARDS.some((re) => re.test(name));
// "Living record (tier 3)" -> "living record"; Xeric's capes share one series.
const kcSeries = (name) => /^xeric's /i.test(name) ? "xeric's"
  : name.toLowerCase().replace(/\s*\((tier )?\d+\)$|\s+tier \d+$/, "");
/** "the Zulrah log", but "The Leviathan log" rather than "the The Leviathan log". */
const theLog = (name) => (/^the /i.test(name) ? `${name} log` : `the ${name} log`);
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
/** The fewest hours a suggestion in effort tier `effort` can take (EFFORT_HOURS). */
const tierFloor = (effort) => ({ Medium: EFFORT_HOURS.Quick, Long: EFFORT_HOURS.Medium, [CHALLENGE]: EFFORT_HOURS.Medium }[effort] ?? 0);
/**
 * `{ hours, hoursRaw, timeGuess }` for a card from `{ hours, guess }`: the estimate shown is never
 * below its tier's floor (a log that's a Long haul because it has many slots shouldn't read
 * "under 1 h"); the raw estimate still orders cards that share the floor. `timeGuess`: the time is
 * TaskMaster's rough guess, not from the wiki (raised to the floor counts as a guess too).
 */
const timeFields = ({ hours: h, guess }, effort) => ({ hours: Math.max(h, tierFloor(effort)), hoursRaw: h, timeGuess: guess || h < tierFloor(effort) });
/** Several items' estimates added up (one after another): a guess if any part is. */
const sumHours = (list) => ({ hours: list.reduce((n, e) => n + e.hours, 0), guess: list.some((e) => e.guess) });

/** The player's collection log rank: { current: highest rank reached or null, next: the rank after it or null }. */
export function clogRank(snap) {
  const got = snap?.collectionLog?.obtained ?? 0;
  const next = CLOG_RANKS.find((r) => r.items > got) ?? null;
  const reached = CLOG_RANKS.filter((r) => r.items <= got);
  return { current: reached.length ? reached[reached.length - 1] : null, next };
}

function clogCandidates(snap) {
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

function petCandidates(snap) {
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

// ---- Slayer task -----------------------------------------------------------------------

/** "under 5 minutes", "40 minutes", "1 h 45 min", rounded to 5 minutes. */
function fmtMinutes(m) {
  if (m < 5) return "under 5 minutes";
  const r = Math.round(m / 5) * 5;
  if (r < 60) return `${r} minutes`;
  const h = Math.floor(r / 60), min = r % 60;
  return min ? `${h} h ${min} min` : `${h} hour${h > 1 ? "s" : ""}`;
}

/**
 * The Slayer assignment the player has right now, as a standalone card (never one of the regular
 * picks): { title, detail, why, progress, effort, task, stored, wilderness } or null without a task.
 * Ties the task to unfinished combat achievements and collection log pages for the same monster.
 */
export function slayerTask(snap, goals = []) {
  const s = snap.slayer;
  const t = s?.task;
  // Name and amount are only known once the player has opened the Slayer rewards interface.
  const stored = s?.storage?.unlocked && s.storage.raw
    ? { name: s.storage.name ?? null, amount: s.storage.amount ?? null } : null;
  if (!t?.name || !(t.remaining > 0)) return stored ? { task: null, stored } : null;

  const done = Math.max(0, (t.initial ?? t.remaining) - t.remaining);
  const total = Math.max(t.initial ?? t.remaining, t.remaining);
  // "Abyssal demons" -> "abyssal demon", so it matches "Abyssal demon" pages and CA monsters.
  // Both sides are singularised the same way, so "Cerberus" still equals "Cerberus".
  const single = (x) => norm(x).replace(/ies$/, "y").replace(/(?<!s)s$/, "");
  const stem = single(t.name);
  const related = (name) => {
    const n = single(name);
    return n && (n === stem || n.includes(stem) || (n.length > 3 && stem.includes(n)));
  };

  const why = [];
  const cas = (snap.combatAchievements?.tasks ?? []).filter((c) => !c.done && c.monster !== "Other" && related(c.monster));
  if (cas.length) why.push(`${cas.length} unfinished combat achievement${cas.length > 1 ? "s" : ""} here: ${cas.slice(0, 2).map((c) => c.name).join(", ")}${cas.length > 2 ? "…" : ""}`);
  const pages = Object.entries(snap.collectionLog?.pages ?? {}).filter(([name, p]) => related(name) && p.items.some((i) => !(i.quantity > 0)));
  for (const [name, p] of pages.slice(0, 2)) {
    const missing = p.items.filter((i) => !(i.quantity > 0)).length;
    why.push(`${missing} slot${missing > 1 ? "s" : ""} still open on ${theLog(name)}`);
  }
  const lvl = snap.skills?.slayer?.level ?? 1;
  const goal = goals.find((g) => (g.type === "skill" && g.skill === "slayer" && lvl < g.level) || (g.type === "xp" && g.skill === "slayer"));
  if (goal) why.push(`Moves your goal "${goalTitle(goal)}" forward`);
  if (s.streak) why.push(`${s.streak}-task streak${s.points != null ? ` · ${fmt(s.points)} Slayer points` : ""}`);

  // Your own pace on this task first; then a boss task's wiki rate; else TaskMaster's rough guess,
  // labelled so.
  const mine = slayerPaceOf(snap, t.name);
  const wikiBoss = !mine && t.boss ? Object.keys(WIKI_ATTEMPTS_PER_HOUR).find((k) => norm(k) === norm(t.name)) : null;
  const wiki = wikiBoss ? attemptTime(wikiBoss) : null;
  const perHour = mine ? mine.perHour : wiki ? 60 / wiki.minutes : SLAYER_KILLS_PER_HOUR[String(t.name).toLowerCase()]
    ?? (t.boss ? SLAYER_DEFAULT_KILLS_PER_HOUR.boss : SLAYER_DEFAULT_KILLS_PER_HOUR.task);
  const minutesLeft = (t.remaining / perHour) * 60;
  const timeLine = mine ? `About ${fmtMinutes(minutesLeft)} of killing left at your pace (${mine.perHour} kills an hour, from your last ${mine.kills} kills)`
    : wiki ? `About ${fmtMinutes(minutesLeft)} of killing left at ${rateText(wiki)} (OSRS Wiki money making guide)`
    : `Roughly ${fmtMinutes(minutesLeft)} of killing left (TaskMaster's rough guess: ${Math.round(perHour)} kills an hour)`;

  // Bosses that also count for this task, each with what still locks it (empty when open).
  const a = analyse(snap);
  const bosses = t.boss ? [] : (SLAYER_BOSSES[String(t.name).toLowerCase()] ?? []).map((b) => {
    const req = CONTENT_REQS.find((r) => r.match.test(b.name)) ?? {};
    const needs = [
      ...(req.quests ?? []).filter((q) => !a.done(q)),
      ...a.missingReqs({ ...req.skills, ...b.skills }).map((x) => `${x.level} ${cap(x.skill)}`),
    ];
    return { name: b.name, needs, wilderness: WILDERNESS_MONSTERS.has(b.name) };
  });

  return {
    task: t,
    bosses,
    title: `${t.boss ? "Slayer boss task" : "Slayer task"}: ${t.remaining} ${t.name} left`,
    detail: `${done}/${total} killed${t.location ? ` in ${t.location}` : ""}. ${timeLine}.`,
    timeGuess: !mine && !wiki,
    why,
    progress: total ? done / total : null,
    minutesLeft,
    // By estimated time, not kill count: 150 Rockslugs is minutes, 150 Gargoyles over an hour.
    effort: minutesLeft <= SLAYER_EFFORT_MINUTES.Quick ? "Quick" : minutesLeft <= SLAYER_EFFORT_MINUTES.Medium ? "Medium" : "Long",
    wilderness: !!t.wilderness,
    stored,
    meta: { monster: t.name, skill: "slayer" },
  };
}

// ---- Completion -------------------------------------------------------------------------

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

// ---- Items -------------------------------------------------------------------------------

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

// ---- Showcase ------------------------------------------------------------------------------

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

/**
 * Everything the player could pick for one showcase slot, as { key, name, detail, itemId?,
 * sprite?, ... }. `key` is what gets saved. Items: only ones they own. Bosses: boss and raid log
 * pages and anything with a kill count, most killed first. Quests: finished first. Skills: game order.
 */
/** A kill count or page name, compared without capitals, a leading "The" or curly apostrophes. */
const kcName = (s) => String(s).toLowerCase().replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().replace(/^the /, "");
/** The same, without a raid mode: "Theatre of Blood: Hard Mode" counts for Theatre of Blood. */
const kcModeless = (s) => kcName(s).replace(/:?\s+(?:challenge|hard|entry|expert) mode$/, "");

/**
 * Kill counts per boss page: { [page]: { kc, parts: [{ name, kc }] } }, plus `unmatched`, the
 * recorded counts that belong to no page. Counts are kept under the game's own names, which
 * aren't always the page's (KC_PAGE_NAMES); a page that counts under several adds them up.
 */
export function pageKillCounts(snap, pageNames) {
  const kc = snap.killCounts ?? {};
  const out = {};
  const used = new Set();
  for (const page of pageNames) {
    const wanted = new Set([page, ...(KC_PAGE_NAMES[page] ?? [])].map(kcName));
    const parts = Object.entries(kc)
      .filter(([k, n]) => Number.isFinite(n) && (wanted.has(kcName(k)) || wanted.has(kcModeless(k))))
      .map(([name, n]) => (used.add(name), { name, kc: n }));
    if (parts.length) out[page] = { kc: parts.reduce((t, p) => t + p.kc, 0), parts };
  }
  const unmatched = Object.fromEntries(Object.entries(kc).filter(([k]) => !used.has(k)));
  return { pages: out, unmatched };
}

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

// ---- League trophy badges ------------------------------------------------------------------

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

// ---- Goals -----------------------------------------------------------------------------

/** Returns { progress 0..1, done, label } for a goal against the snapshot. */
export function goalProgress(goal, snap) {
  const a = analyse(snap);
  switch (goal.type) {
    case "skill": {
      const xp = snap.skills?.[goal.skill]?.xp ?? 0;
      const lvl = a.lvl(goal.skill);
      return { progress: Math.min(1, xp / xpForLevel(goal.level)), done: lvl >= goal.level, label: `${lvl}/${goal.level} ${cap(goal.skill)}` };
    }
    case "xp": {
      const xp = snap.skills?.[goal.skill]?.xp ?? 0;
      return { progress: Math.min(1, xp / goal.xp), done: xp >= goal.xp, label: `${fmt(xp)}/${fmt(goal.xp)} XP` };
    }
    case "quest": {
      const st = a.questState[goal.quest];
      return { progress: st === "FINISHED" ? 1 : st === "IN_PROGRESS" ? 0.5 : 0, done: st === "FINISHED", label: st ? st.replace("_", " ").toLowerCase() : "unknown" };
    }
    case "diary": {
      const d = snap.diaries?.[goal.region] ?? {};
      const need = DIARY_TIERS.indexOf(goal.tier) + 1;
      const have = DIARY_TIERS.filter((t) => d[t]).length;
      return { progress: Math.min(1, have / need), done: !!d[goal.tier], label: `${have}/4 tiers` };
    }
    case "ca": {
      const ca = snap.combatAchievements ?? {};
      const need = ca.thresholds?.[goal.tier] ?? 0;
      const pts = ca.points ?? 0;
      return { progress: need ? Math.min(1, pts / need) : 0, done: need > 0 && pts >= need, label: `${pts}/${need || "?"} pts` };
    }
    case "caboss": {
      const left = caBossTasks(snap, goal.monster, goal.tier);
      const all = caBossTasks(snap, goal.monster, goal.tier, true);
      const pts = (l) => l.reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 1), 0);
      return { progress: all.length ? 1 - left.length / all.length : 0, done: all.length > 0 && !left.length, label: `${all.length - left.length}/${all.length} tasks · ${pts(left)} pts left` };
    }
    case "pet": {
      const pet = petInfo(snap).pets.find((p) => p.name === goal.pet);
      return { progress: pet?.owned ? 1 : 0, done: !!pet?.owned, label: pet?.owned ? "obtained" : "not yet" };
    }
    case "clog": {
      const p = snap.collectionLog?.pages?.[goal.page];
      if (!p) return { progress: 0, done: false, label: "page not synced" };
      const got = p.items.filter((i) => i.quantity > 0).length;
      return { progress: got / p.items.length, done: got === p.items.length, label: `${got}/${p.items.length}` };
    }
    case "family": {
      // "Any missing elegant piece": done as soon as one of the pieces it listed is logged.
      const items = itemIndex(snap);
      const got = goal.items.filter((n) => items.get(n.toLowerCase())?.owned).length;
      return { progress: got ? 1 : 0, done: got > 0, label: got ? "obtained one" : `${goal.items.length} to choose from` };
    }
    case "catask": {
      const t = snap.combatAchievements?.tasks?.find((x) => x.id === goal.task);
      if (t?.done) return { progress: 1, done: true, label: "complete" };
      // Kill-count tasks show kills so far, so there's no need to check the boss's counter in-game.
      const kp = t ? caKillProgress(t, snap) : null;
      if (kp) return { ...killBar(kp), done: false, label: killBar(kp).counter };
      return { progress: 0, done: false, label: `${goal.tier} task` };
    }
    case "cabundle": {
      const list = (snap.combatAchievements?.tasks ?? []).filter((t) => t.monster === goal.monster && t.tier === goal.tier);
      const got = list.filter((t) => t.done).length;
      return { progress: list.length ? got / list.length : 0, done: list.length > 0 && got === list.length, label: `${got}/${list.length} tasks` };
    }
    case "item": {
      // Collection log items track themselves; anything else is ticked off by hand.
      const it = itemIndex(snap).get(String(goal.item).toLowerCase());
      if (!it) return { progress: goal.done ? 1 : 0, done: !!goal.done, label: goal.done ? "obtained" : "tick when obtained", manual: true };
      return { progress: it.owned ? 1 : 0, done: it.owned, label: it.owned ? "in your collection log" : `from ${it.page}` };
    }
    case "supply": return supplyProgress(goal, snap);
    default:
      return { progress: goal.done ? 1 : 0, done: !!goal.done, label: goal.done ? "done" : "manual" };
  }
}

// ---- Supply goals (item 4C) -------------------------------------------------------------
// The plugin's opt-in bank counts arrive as snap.supplies = { asOf, counts: { item: n } } (owner only,
// never on a share link): the allowlisted SUPPLY_ITEMS as of the last bank visit, potions in doses.

/** "40 doses of Prayer potion" for potion families, "120 Shark" for everything else. */
export function supplyAmount(item, qty) {
  return SUPPLY_ITEMS[item]?.doses ? `${fmt(qty)} doses of ${item}` : `${fmt(qty)} ${item}`;
}

/** How many of `item` the last bank visit saw (0 if none), or null without a supplies section. */
export function supplyHeld(snap, item) {
  const c = snap?.supplies?.counts;
  return c && typeof c === "object" ? (Number.isFinite(c[item]) ? c[item] : 0) : null;
}

/** The profile as anyone but its owner gets it: no bank counts. */
export function withoutBank(snap) {
  if (!snap?.supplies) return snap;
  const { supplies: _, ...rest } = snap;
  return rest;
}

/** "as of last bank visit" with when, e.g. "as of last bank visit, 3 days ago". */
export function supplyAsOf(snap) {
  const at = snap?.supplies?.asOf;
  if (!(at > 0)) return "as of last bank visit";
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
  const ago = mins < 2 ? "just now" : mins < 120 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return `as of last bank visit, ${ago}`;
}

/**
 * A supply goal: "maintain" = the bank holds at least qty now (it stays in the list: it is a standing
 * target); "obtain" = qty more than the count when the goal was made (`base`; null until the first
 * count after the next bank visit, then fixed by fixSupplyBases). Without counts (copy and paste, or
 * the options off) it is ticked by hand.
 */
function supplyProgress(goal, snap) {
  const held = supplyHeld(snap, goal.item);
  if (held == null) return { progress: goal.done ? 1 : 0, done: !!goal.done, label: "tick when done", manual: true };
  const asOf = supplyAsOf(snap);
  if (goal.mode === "maintain") {
    return { progress: Math.min(1, held / goal.qty), done: held >= goal.qty, ongoing: true, label: `${fmt(held)}/${fmt(goal.qty)}${SUPPLY_ITEMS[goal.item]?.doses ? " doses" : ""}, ${asOf}` };
  }
  if (!Number.isInteger(goal.base)) return { progress: 0, done: !!goal.done, label: `counting from your next bank visit (${fmt(held)} now, ${asOf})` };
  const got = Math.max(0, held - goal.base);
  return { progress: Math.min(1, got / goal.qty), done: !!goal.done || got >= goal.qty, label: `${fmt(Math.min(got, goal.qty))}/${fmt(goal.qty)} more${SUPPLY_ITEMS[goal.item]?.doses ? " doses" : ""} (${fmt(held)} held, ${asOf})` };
}

/**
 * Fixes the "obtain" baselines of the goals in `goals` against the profile: pending ones (base null)
 * take the current count once there is one. A baseline is only ever set once: counts that are
 * missing for a moment (the plugin restarting, a profile without them) must not wipe it, or the
 * next count would become the new starting point and the goal could never finish. True if any changed.
 */
export function fixSupplyBases(goals, snap) {
  let changed = false;
  for (const g of goals) {
    if (g.type !== "supply" || g.mode === "maintain" || g.done) continue;
    const held = supplyHeld(snap, g.item);
    if (held != null && !Number.isInteger(g.base)) { g.base = held; changed = true; }
  }
  return changed;
}

export function goalTitle(g) {
  switch (g.type) {
    case "skill": return `${g.level} ${cap(g.skill)}`;
    case "xp": return `${fmt(g.xp)} ${cap(g.skill)} XP`;
    case "quest": return g.quest;
    case "diary": return `${g.region} ${cap(g.tier)} diary`;
    case "ca": return `${g.tier} combat achievements`;
    case "clog": return `${g.page} collection log`;
    case "pet": return g.pet;
    case "item": return `Obtain ${g.item}`;
    case "supply": return g.mode === "maintain" ? `Keep ${supplyAmount(g.item, g.qty)} in your bank` : `Gather ${fmt(g.qty)} more ${SUPPLY_ITEMS[g.item]?.doses ? "doses of " : ""}${g.item}`;
    case "family": return `${g.title ?? `Get any missing ${g.family} piece`} (${g.page})`;
    case "catask": return g.name;
    case "cabundle": return `Finish every ${g.tier} task at ${g.monster}`;
    case "caboss": return `${g.tier === "Easy" ? "Every Easy task" : `Every task up to ${g.tier}`} ${isGeneralCa(g.monster) ? "not tied to a boss" : `at ${g.monster}`}`;
    default: return g.text;
  }
}

/** Does candidate `c` move goal `g` forward? */
function advances(c, g, a) {
  const m = c.meta ?? {};
  switch (g.type) {
    case "skill":
    case "xp": return m.skill === g.skill;
    case "quest": {
      if (m.quest === g.quest) return true;
      // A prerequisite quest, or a level the quest needs (wiki requirements, as the quest cards).
      const req = questRequirements(g.quest);
      if (m.quest && req.quests.includes(m.quest)) return true;
      const need = req.skills[m.skill] ?? 0;
      return !!m.skill && a.lvl(m.skill) < need;
    }
    case "diary": return m.region === g.region;
    case "ca": return c.category === "combat";
    case "clog": return m.page === g.page;
    case "pet": return m.pet === g.pet;
    case "item": {
      const it = itemIndex(a.snap).get(String(g.item).toLowerCase());
      return !!it && (m.item === it.name || m.pet === it.name);
    }
    case "family": return m.family === g.family && m.page === g.page || (m.page === g.page && g.items.includes(m.item));
    case "catask": return m.task === g.task;
    case "cabundle": return m.monster === g.monster && m.tier === g.tier;
    case "caboss": return m.monster === g.monster && CA_TIERS.indexOf(m.tier) <= CA_TIERS.indexOf(g.tier);
    default: return false;
  }
}

/**
 * Is candidate `c` the very thing goal `g` asks for (not just a step towards it)? "Train Slayer to
 * 80" helps a goal of 85 Slayer and stays; "Sit Rat" is the goal "Sit Rat" and goes.
 */
function isGoalItself(c, g, a) {
  const m = c.meta ?? {};
  switch (g.type) {
    case "skill": return m.skill === g.skill && m.target === g.level;
    case "xp": return m.skill === g.skill && m.xpTarget === g.xp;
    case "quest": return m.quest === g.quest;
    case "diary": return m.region === g.region && m.tier === g.tier;
    case "clog": return c.id === `clogpage:${g.page}`;
    case "pet": return m.pet === g.pet;
    case "item": {
      const it = itemIndex(a.snap).get(String(g.item).toLowerCase());
      return !!it && (m.item === it.name || m.pet === it.name);
    }
    case "family": return c.id === `clogfam:${g.page}:${g.family}`;
    case "catask": return m.task === g.task;
    case "cabundle": return c.id === `cabundle:${g.monster}|${g.tier}`;
    default: return false;
  }
}

/**
 * Effort for a goal card, judged by what the goal is rather than how far along it is, using the
 * same rules as the matching suggestions. `byId` holds the other suggestions for reuse.
 */
function goalEffort(g, snap, a, byId, byItem) {
  switch (g.type) {
    case "skill": return xpGapEffort(xpForLevel(g.level) - (snap.skills?.[g.skill]?.xp ?? 0));
    case "xp": return xpGapEffort(g.xp - (snap.skills?.[g.skill]?.xp ?? 0), true);
    case "quest": return questReqList(snap, a, g.quest).reqs.some((r) => !r.met) ? "Long" : "Medium";
    case "diary": return DIARY_TIER_EFFORT[g.tier] ?? "Long";
    // Reaching a reward tier takes many tasks: Hard and above are long hauls.
    case "ca": return { Easy: "Quick", Medium: "Medium" }[g.tier] ?? "Long";
    case "pet": return "Long";
    // A log you chose as a goal shows as a Long haul, even if the suggestion was a Challenge.
    case "clog": { const e = byId.get(`clogpage:${g.page}`)?.effort; return e && e !== CHALLENGE ? e : "Long"; }
    case "item": {
      const it = itemIndex(snap).get(String(g.item).toLowerCase());
      if (!it) return "Medium"; // not in the collection log: ticked off by hand
      if (petInfo(snap).ids.has(it.id)) return "Long";
      return byItem.get(it.name)?.effort ?? (rarity(it.name) ? "Long" : "Medium");
    }
    // These keep the tier their suggestion had when it was made into a goal.
    case "family": return byId.get(`clogfam:${g.page}:${g.family}`)?.effort ?? g.effort ?? "Medium";
    case "catask": return byId.get(`ca:${g.task}`)?.effort ?? g.effort ?? "Medium";
    case "cabundle": return byId.get(`cabundle:${g.monster}|${g.tier}`)?.effort ?? g.effort ?? "Medium";
    case "caboss": return caBossEffort(caBossTasks(snap, g.monster, g.tier));
    default: return "Medium";
  }
}

/** What a generated suggestion is worth (points.js). */
function candidatePoints(c, snap) {
  const m = c.meta ?? {};
  return taskPoints(c.id, {
    effort: c.effort, caTier: m.tier, questLength: m.quest ? questLength(m.quest) : null,
    slots: snap.collectionLog?.pages?.[m.page]?.items?.length,
  });
}

/**
 * What a goal is worth: the same as the suggestion for the same thing. Goals only you can tick off,
 * supply goals and levels or XP totals that aren't a milestone (nor suggested) are worth nothing.
 * `byId` holds the generated suggestions, each with its points.
 */
function goalPoints(g, snap, effort, byId) {
  const worth = (id, about) => byId.get(id)?.pts ?? taskPoints(id, about);
  switch (g.type) {
    case "skill": return isMilestone(g.level) ? worth(`lvl:${g.skill}:${g.level}`) : byId.get(`lvl:${g.skill}:${g.level}`)?.pts ?? 0;
    case "xp": return worth(`xp:${g.skill}:${g.xp}`);
    case "quest": return worth(`quest:${g.quest}`, { questLength: questLength(g.quest) });
    case "diary": return worth(`diary:${g.region}:${g.tier}`);
    case "ca": return worth(`catier:${g.tier}`);
    case "catask": return worth(`ca:${g.task}`, { caTier: g.tier });
    case "cabundle": return worth(`cabundle:${g.monster}|${g.tier}`);
    case "clog": return worth(`clogpage:${g.page}`, { slots: snap.collectionLog?.pages?.[g.page]?.items?.length });
    case "family": return worth(`clogfam:${g.page}:${g.family}`, { effort });
    case "pet":
    case "item": {
      const it = itemIndex(snap).get(String(g.pet ?? g.item).toLowerCase());
      if (!it) return 0;
      return petInfo(snap).ids.has(it.id) ? worth(`pet:${it.id}`) : worth(`clog:${it.id}`, { effort });
    }
    default: return 0;
  }
}

/** Points for a route step: quests and diary tiers. Levels on the way pay when they're suggested. */
export const stepPoints = (key) => (/^quest:/.test(key) ? taskPoints(key, { questLength: questLength(key.slice(6)) })
  : /^diary:/.test(key) ? taskPoints(key) : 0);

function goalCandidates(snap, goals, others = []) {
  const out = [];
  const items = itemIndex(snap);
  const a = analyse(snap);
  const byId = new Map(others.map((c) => [c.id, c]));
  const byItem = new Map(others.filter((c) => c.meta?.item).map((c) => [c.meta.item, c]));
  for (const g of goals) {
    const p = goalProgress(g, snap);
    if (p.done) continue;
    let detail = `Currently ${p.label}.`;
    const why = ["You set this goal on your profile"];
    const effort = goalEffort(g, snap, a, byId, byItem);
    if (g.type === "item") {
      const it = items.get(String(g.item).toLowerCase());
      detail = it ? `Drops on the ${it.page} collection log page.` : "Not a collection log item, so tick it off yourself when you get it.";
    } else if (g.type === "family") {
      const { text, more } = namesOnce(g.items, 4);
      detail = `Any one of: ${text}${more ? "…" : ""}`;
    } else if (g.type === "catask") {
      detail = byId.get(`ca:${g.task}`)?.detail ?? `${g.tier} combat achievement.`;
    } else if (g.type === "quest") {
      // What it still needs, as on the quest's own suggestion card.
      const started = (snap.quests ?? []).find((q) => q.name === g.quest)?.state === "IN_PROGRESS";
      const { known, reqs } = questReqList(snap, a, g.quest);
      const missing = reqs.filter((r) => !r.met);
      detail += missing.length ? ` ${started ? "To finish it you still need" : "Needs"} ${andList(missing.map(needText), 4)}.`
        : known ? " You meet its level and quest requirements." : " Its requirements aren't in our tables: check the wiki before you start.";
      const note = QUESTS[g.quest]?.why;
      if (note) why.push(note);
    }
    out.push({
      id: `goal:${g.id}`, category: "goals", title: `Goal: ${goalTitle(g)}`,
      detail, why,
      progress: p.progress, effort, base: 45 + p.progress * 30,
      pts: goalPoints(g, snap, effort, byId),
      meta: { goalId: g.id }, goal: g,
      // Goals are never hidden by the Wilderness toggle, but still carry the warning.
      wilderness: WILDERNESS_PAGES.has(g.page ?? items.get(String(g.item ?? "").toLowerCase())?.page)
        || WILDERNESS_MONSTERS.has(g.monster) || g.region === "Wilderness",
    });
  }
  return out;
}

// ---- Combat achievement tier planner -----------------------------------------------------------
// Pick a reward tier to reach, then the bosses whose tasks get you there. Tasks count up to a tier
// (by default the one you're aiming for), so "Elite" plans with Easy to Elite tasks only.

/** A goal the tier planner made for a tier: a boss's tasks, or a single task picked for it. */
const isCaPlanPart = (g) => g.type === "caboss" || (g.type === "catask" && !!g.forTier);

/** "Other" and "None" tasks aren't tied to one boss. */
export const isGeneralCa = (m) => !m || m === "Other" || m === "None";

/** A boss's tasks of `maxTier` or easier: unfinished ones, or all of them with `all`. */
function caBossTasks(snap, monster, maxTier, all = false) {
  const top = CA_TIERS.indexOf(maxTier);
  const general = isGeneralCa(monster);
  return (snap.combatAchievements?.tasks ?? []).filter((t) => (all || !t.done)
    && (general ? isGeneralCa(t.monster) : t.monster === monster)
    && CA_TIERS.indexOf(t.tier) <= top && CA_TIERS.indexOf(t.tier) >= 0);
}

/** Rough work per task by tier, for ordering bosses by points per effort. Never shown. */
const CA_TASK_COST = { Easy: 1, Medium: 1.6, Hard: 2.6, Elite: 4.2, Master: 7, Grandmaster: 11 };
/** Work for taking on a boss at all (gear, travel, learning it): fewer bosses with more tasks win. */
const CA_BOSS_COST = 3;

/** A boss's effort from its hardest task left: like the single-task cards. */
function caBossEffort(tasks) {
  const top = Math.max(-1, ...tasks.map((t) => CA_TIERS.indexOf(t.tier)));
  return top <= 1 ? (tasks.length > 6 ? "Medium" : "Quick") : top <= 3 ? (tasks.length > 8 ? "Long" : "Medium") : "Long";
}

/**
 * caTierPlan(snap, tier, { maxTier = tier }) -> the bosses with points towards a reward tier:
 *   { tier, maxTier, need, have, gap, reached, available,
 *     bosses: [{ monster, general, tasks, points, byTier: {Easy: n, ..}, effort, efficiency,
 *               locked: { needs, goals } | null, wilderness }],
 *     suggested: [monster, ..] }
 * `need` is the tier's threshold, `gap` the points still to earn. `bosses` are best value first
 * (points per unit of work, open ones before locked ones). `suggested` is the fewest of them, in
 * that order, whose points cover the gap; all of them when they can't (see `available`), and
 * none once the tier is reached.
 */
export function caTierPlan(snap, tier, { maxTier = tier } = {}) {
  const a = analyse(snap);
  const ca = snap.combatAchievements ?? {};
  const need = ca.thresholds?.[tier] ?? 0;
  const have = ca.points ?? 0;
  const gap = Math.max(0, need - have);
  const names = new Set();
  for (const t of ca.tasks ?? []) if (!t.done) names.add(isGeneralCa(t.monster) ? "Other" : t.monster);
  const bosses = [];
  for (const monster of names) {
    const tasks = caBossTasks(snap, monster, maxTier);
    if (!tasks.length) continue;
    const points = tasks.reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 1), 0);
    const work = tasks.reduce((n, t) => n + (CA_TASK_COST[t.tier] ?? 4), 0);
    const byTier = {};
    for (const t of tasks) byTier[t.tier] = (byTier[t.tier] ?? 0) + 1;
    const general = isGeneralCa(monster);
    const lock = general ? null : lockOf({ meta: { monster } }, a);
    const rb = general ? null : regionLock(snap, { monster });
    bosses.push({
      monster, general, tasks, points, byTier, effort: caBossEffort(tasks),
      efficiency: points / (work + CA_BOSS_COST),
      locked: lock ? { needs: lock.needs, goals: lock.goals } : rb ? { needs: [`the ${rb.missing.join(rb.either ? " or " : ", ")} region`], goals: [], region: true } : null,
      wilderness: WILDERNESS_MONSTERS.has(monster),
    });
  }
  bosses.sort((x, y) => Number(!!x.locked) - Number(!!y.locked) || Number(x.general) - Number(y.general)
    || y.efficiency - x.efficiency || y.points - x.points || x.monster.localeCompare(y.monster));
  const available = bosses.reduce((n, b) => n + b.points, 0);
  const suggested = [];
  if (gap && available < gap) suggested.push(...bosses.map((b) => b.monster));
  else if (gap) {
    let sum = 0;
    for (const b of bosses) {
      if (sum >= gap) break;
      suggested.push(b.monster);
      sum += b.points;
    }
    // Drop picks the others cover anyway, cheapest-value first, so the list stays short.
    for (const m of [...suggested].reverse()) {
      const b = bosses.find((x) => x.monster === m);
      if (sum - b.points >= gap) { suggested.splice(suggested.indexOf(m), 1); sum -= b.points; }
    }
  }
  return { tier, maxTier, need, have, gap, reached: need > 0 && have >= need, available, bosses, suggested };
}

// ---- Progress marked by hand -------------------------------------------------------------

/**
 * The snapshot with progress the player marked by hand laid over it, for players who don't sync
 * after every session. `marks` is { quests: { name: time }, diaries: { "Region|tier": time },
 * ca: { taskId: time } }, times in ms. Returns a new object, so every per-snapshot memo rebuilds,
 * or the snapshot itself when nothing is marked. Quest points aren't added: the profile doesn't
 * say how many each quest gives, so they update on the next sync.
 */
export function applyManual(snap, marks) {
  const q = marks?.quests ?? {}, d = marks?.diaries ?? {}, c = marks?.ca ?? {};
  if (!Object.keys(q).length && !Object.keys(d).length && !Object.keys(c).length) return snap;
  const out = { ...snap };
  out.quests = (snap.quests ?? []).map((x) => (q[x.name] && x.state !== "FINISHED" ? { ...x, state: "FINISHED", manual: true } : x));
  out.diaries = Object.fromEntries(Object.entries(snap.diaries ?? {}).map(([region, tiers]) =>
    [region, { ...tiers, ...Object.fromEntries(DIARY_TIERS.filter((t) => d[`${region}|${t}`]).map((t) => [t, true])) }]));
  const ca = snap.combatAchievements;
  if (ca?.tasks) {
    let extra = 0;
    const tasks = ca.tasks.map((t) => {
      if (t.done || !c[t.id]) return t;
      extra += CA_TIER_POINTS[t.tier] ?? 0;
      return { ...t, done: true, manual: true };
    });
    out.combatAchievements = { ...ca, tasks, points: (ca.points ?? 0) + extra };
  }
  return out;
}

// ---- Within reach ------------------------------------------------------------------------
// Quests and diary tiers you can do now, or nearly can, judged from their full requirement lists
// (QUEST_PREREQS and DIARY_REQS). Recent progress (a level reached since the previous sync, a
// quest or tier just finished or marked done) is called out and ranks first.

/** How far short a requirement may be and still count as "nearly there". */
const REACH_CLOSE = { skill: 5, combat: 3, questPoints: 10, quest: 1, quests: 3 };
const REACH_MAX_MISSING = 2;
const REACH_RECENT_MS = 14 * 864e5; // marks made by hand count as recent for two weeks

/**
 * Every requirement in a { skills, quests, questPoints, allQuests } list with whether it's met:
 * [{ kind, key, label, need, have, met, gap, unknown }]. Quests missing from the profile are
 * shown as unknown and don't block.
 */
/**
 * Warriors' Guild entry: 99 Attack, OR 99 Strength, OR Attack + Strength of 130 or more. Returns
 * { met, have (Attack + Strength), gap (levels short on the nearest way in), targets } where
 * `targets` is the cheapest way in by XP, as [[skill, level]] ([] when met). `xpOf(skill)` is the
 * player's XP.
 */
export function warriorsGuildEntry(a, xpOf) {
  const at = a.lvl("attack"), st = a.lvl("strength");
  const have = at + st;
  if (at >= 99 || st >= 99 || have >= 130) return { met: true, have, gap: 0, targets: [] };
  const cost = (t) => t.reduce((s, [k, l]) => s + Math.max(0, xpForLevel(l) - xpOf(k)), 0);
  // 130 combined: raise whichever is lower, one level at a time (XP per level only grows).
  let x = at, y = st;
  while (x + y < 130) { if (x <= y) x++; else y++; }
  const options = [[["attack", x], ["strength", y]].filter(([k, l]) => l > (k === "attack" ? at : st)), [["attack", 99]], [["strength", 99]]];
  const targets = options.reduce((best, t) => (cost(t) < cost(best) ? t : best));
  return { met: false, have, gap: Math.min(130 - have, 99 - Math.max(at, st)), targets };
}

/**
 * An Ironman's supplies (ironSupplies / ironDiarySupplies) as extra requirements: the skill levels
 * and quests their usual way needs (IRON_ITEMS), merged into `req` (the higher level wins). Returns
 * { req, why } where `why` maps a requirement key to the items it is for, for the label.
 */
function withSupplyReqs(req, supplies) {
  const why = {};
  const skills = { ...(req.skills ?? {}) };
  const quests = [...(req.quests ?? [])];
  for (const s of supplies) {
    if (s.shop) continue; // buyable: no need to make it
    if (s.held != null && s.held >= s.qty) continue; // already in the bank (opt-in supply counts)
    for (const [k, l] of Object.entries(s.skills)) {
      skills[k] = Math.max(skills[k] ?? 0, l);
      (why[k] ??= []).push(s.item.toLowerCase());
    }
    for (const q of s.quests) {
      if (!quests.includes(q)) quests.push(q);
      (why[q] ??= []).push(s.item.toLowerCase());
    }
  }
  return { req: { ...req, skills, quests }, why };
}

function requirementList(snap, a, req, boostable = []) {
  const out = [];
  const skills = { ...(req.skills ?? {}) };
  const qpNeed = req.questPoints ?? skills.questPoints;
  delete skills.questPoints;
  for (const [k, need] of Object.entries(skills)) {
    if (k === "combat") {
      const have = snap.player?.combatLevel ?? null;
      out.push({ kind: "combat", key: k, label: `Combat level ${need}`, need, have, met: have != null && have >= need, gap: have == null ? 0 : Math.max(0, need - have), unknown: have == null });
      continue;
    }
    const have = a.lvl(k);
    // The wiki says a boost can meet this one: counted as met, and the card says how.
    const boost = have < need && boostable.includes(k) ? skillBoost(k, snap) : null;
    if (boost && have + boost.amount >= need) {
      out.push({ kind: "skill", key: k, label: `${need} ${cap(k)} (with a ${boost.item}, +${boost.amount})`, need, have, met: true, gap: 0, boosted: boost });
      continue;
    }
    out.push({ kind: "skill", key: k, label: `${need} ${cap(k)}`, need, have, met: have >= need, gap: Math.max(0, need - have) });
  }
  if (req.warriorsGuild) {
    const w = warriorsGuildEntry(a, (s) => snap.skills?.[s]?.xp ?? xpForLevel(a.lvl(s)));
    out.push({ kind: "skill", key: "warriors-guild", label: "Warriors' Guild entry (Attack + Strength 130, or 99 in either)", need: 130, have: w.have, met: w.met, gap: w.gap });
  }
  if (qpNeed) {
    const have = snap.questPoints ?? 0;
    out.push({ kind: "questPoints", key: "qp", label: `${qpNeed} quest points`, need: qpNeed, have, met: have >= qpNeed, gap: Math.max(0, qpNeed - have) });
  }
  for (const q of req.quests ?? []) {
    const st = a.questState[q];
    out.push({ kind: "quest", key: q, label: q, have: st ?? null, met: st == null || st === "FINISHED", unknown: st == null, gap: st === "FINISHED" || st == null ? 0 : 1 });
  }
  if (req.allQuests) {
    const left = (snap.quests ?? []).filter((x) => x.state !== "FINISHED").length;
    out.push({ kind: "quests", key: "all", label: "Every quest (Quest point cape)", have: left, met: left === 0, gap: left });
  }
  // Unmet first (closest first), then met; skills before quests within each.
  const order = { skill: 0, combat: 1, questPoints: 2, quest: 3, quests: 4 };
  return out.sort((x, y) => Number(x.met) - Number(y.met) || order[x.kind] - order[y.kind] || x.gap - y.gap);
}

/**
 * Quests and diary tiers that are ready to do or one or two requirements away, best first:
 * [{ id, kind: "quest"|"diary", title, ready, reqs, missing, triggers, category, effort, meta }].
 * `prev` is a compact earlier profile { skills: { skill: level }, quests: { name: state },
 * diaries } (what the page saw before the latest sync), and `marks` the progress marked by hand;
 * both only decide what counts as "just happened".
 */
export function withinReach(snap, { prev = null, marks = null, now = Date.now(), max = 10 } = {}) {
  const a = analyse(snap);
  const iron = accountKind(snap).iron;
  // Ironman: the levels and quests behind the items they must make themselves count as requirements.
  const requirements = (req, supplies, boostable = []) => {
    const { req: merged, why } = iron ? withSupplyReqs(req, supplies) : { req, why: {} };
    return requirementList(snap, a, merged, boostable).map((r) => {
      const items = why[r.key];
      return items && r.kind !== "combat" ? { ...r, label: `${r.label} (for your ${items.join(" and ")})`, supply: items } : r;
    });
  };
  const markedRecently = (bucket, key) => {
    const at = marks?.[bucket]?.[key];
    return !!at && now - at < REACH_RECENT_MS;
  };
  // What just happened that this requirement is now met because of, if anything.
  const triggerFor = (r) => {
    if (!r.met || r.unknown || r.boosted) return null;
    if (r.kind === "skill" && prev?.skills?.[r.key] != null && prev.skills[r.key] < r.need) return `You just reached ${r.need} ${cap(r.key)}`;
    if (r.kind === "quest") {
      if (markedRecently("quests", r.key)) return `You marked ${r.key} as done`;
      if (prev?.quests?.[r.key] != null && prev.quests[r.key] !== "FINISHED") return `You just finished ${r.key}`;
    }
    return null;
  };
  const isClose = (r) => r.met || (!r.unknown && r.gap <= REACH_CLOSE[r.kind]);

  const entries = [];
  const consider = (base) => {
    const missing = base.reqs.filter((r) => !r.met);
    const ready = missing.length === 0;
    if (!ready && (missing.length > REACH_MAX_MISSING || !missing.every(isClose))) return;
    const triggers = [...base.reqs.map(triggerFor).filter(Boolean), ...(base.extraTriggers ?? [])];
    const gap = missing.reduce((s, r) => s + (r.kind === "quest" ? 4 : r.kind === "questPoints" ? r.gap / 3 : r.gap), 0);
    // Count only what can be checked; quests missing from the profile are listed separately.
    const known = base.reqs.filter((r) => !r.unknown);
    const met = known.filter((r) => r.met).length;
    entries.push({
      ...base, ready, missing, triggers,
      progress: known.length ? met / known.length : 1,
      counter: `${met}/${known.length} requirements`,
      score: (ready ? 100 : 40) + triggers.length * 60 + (base.weight ?? 5) * 2 - gap * 4,
    });
  };

  // Quests: only the notable ones have full requirement lists.
  for (const [name, info] of Object.entries(QUESTS)) {
    const st = a.questState[name];
    if (st == null || st === "FINISHED") continue;
    const req = questRequirements(name);
    consider({
      id: `reach:quest:${name}`, kind: "quest", category: "quests", title: name,
      why: info.why, weight: info.weight, inProgress: st === "IN_PROGRESS",
      // A quest's own parts (Recipe for Disaster's subquests) are doing the quest, not a requirement.
      reqs: requirements({ ...req, quests: req.quests.filter((q) => !q.startsWith(`${name} - `)) }, ironSupplies(name, snap), req.boostable),
      effort: "Medium", meta: { quest: name },
    });
  }

  // Diaries: the lowest tier not yet done in each region.
  for (const [region, tiers] of Object.entries(snap.diaries ?? {})) {
    const next = DIARY_TIERS.find((t) => !tiers[t]);
    const req = next && DIARY_REQS[region]?.[next];
    if (!req) continue;
    const idx = DIARY_TIERS.indexOf(next);
    const below = DIARY_TIERS[idx - 1];
    const extraTriggers = [];
    if (below && (markedRecently("diaries", `${region}|${below}`) || (prev?.diaries?.[region] && !prev.diaries[region][below]))) {
      extraTriggers.push(`You just finished the ${cap(below)} tier`);
    }
    const info = DIARIES[region];
    consider({
      id: `reach:diary:${region}:${next}`, kind: "diary", category: "diaries", title: `${region} ${cap(next)} diary`,
      why: info ? `${info.reward} ${idx + 1}: ${info.highlight}` : null, weight: info?.weight,
      reqs: requirements(req, ironDiarySupplies(region, next, snap)), extraTriggers,
      effort: DIARY_TIER_EFFORT[next], meta: { region, tier: next },
    });
  }
  return entries.sort((x, y) => y.score - x.score).slice(0, max);
}

// ---- Since last time ----------------------------------------------------------------------

/**
 * A small copy of a profile, kept by the page between syncs: levels, quests and diaries (for
 * "Within reach") plus totals and the goals already done (for "Since last time").
 */
export function compactProfile(snap, goals = []) {
  const tasks = snap.combatAchievements?.tasks ?? [];
  return {
    syncedAt: snap.syncedAt ?? 0,
    skills: Object.fromEntries(Object.entries(snap.skills ?? {}).map(([k, v]) => [k, v.level])),
    xp: Object.values(snap.skills ?? {}).reduce((n, v) => n + (v.xp ?? 0), 0),
    quests: Object.fromEntries((snap.quests ?? []).map((q) => [q.name, q.state])),
    diaries: snap.diaries ?? {},
    clog: snap.collectionLog?.obtained ?? null,
    caPoints: snap.combatAchievements?.points ?? null,
    caDone: tasks.length ? tasks.filter((t) => t.done).length : null,
    pets: petInfo(snap).pets.length ? petInfo(snap).owned : null,
    slayerDone: snap.slayer?.tasksDone ?? null,
    slayerStreak: snap.slayer?.streak ?? null,
    goalsDone: goals.filter((g) => goalProgress(g, snap).done).map((g) => g.id),
  };
}

/**
 * What changed between the previous sync (`prev`, a compactProfile) and this one:
 * [{ kind, text, detail? }] in a fixed order, empty when nothing did. Totals missing from an
 * older saved copy are skipped rather than guessed.
 */
export function sinceLast(snap, prev, goals = []) {
  if (!prev) return [];
  const now = compactProfile(snap, goals);
  const out = [];
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const ups = Object.entries(now.skills)
    .filter(([k, lvl]) => prev.skills?.[k] != null && lvl > prev.skills[k])
    .map(([k, lvl]) => ({ skill: k, from: prev.skills[k], to: lvl }))
    .sort((x, y) => y.to - y.from - (x.to - x.from));
  if (ups.length) {
    const levels = ups.reduce((n, u) => n + u.to - u.from, 0);
    out.push({
      kind: "levels",
      text: `+${plural(levels, "level")}`,
      detail: ups.map((u) => `${cap(u.skill)} ${u.from} → ${u.to}`).join(", "),
    });
  }
  if (prev.xp != null && now.xp > prev.xp) out.push({ kind: "xp", text: `+${fmt(now.xp - prev.xp)} XP` });
  const quests = Object.entries(now.quests).filter(([q, st]) => st === "FINISHED" && prev.quests?.[q] != null && prev.quests[q] !== "FINISHED").map(([q]) => q);
  if (quests.length) out.push({ kind: "quests", text: plural(quests.length, "quest"), detail: quests.join(", ") });
  const tiers = [];
  for (const [region, t] of Object.entries(now.diaries)) {
    for (const [tier, done] of Object.entries(t ?? {})) if (done && prev.diaries?.[region] && !prev.diaries[region][tier]) tiers.push(`${region} ${cap(tier)}`);
  }
  if (tiers.length) out.push({ kind: "diaries", text: plural(tiers.length, "diary tier"), detail: tiers.join(", ") });
  if (prev.caDone != null && now.caDone > prev.caDone) {
    out.push({ kind: "combat", text: plural(now.caDone - prev.caDone, "combat achievement"), detail: `+${now.caPoints - (prev.caPoints ?? now.caPoints)} points` });
  }
  // Slayer tasks: the plugin's own count of finished tasks. Profiles from before it only have the
  // streak, which a Turael task resets, so a rise in the streak may undercount but never overcounts.
  const slayer = prev.slayerDone != null && now.slayerDone != null ? now.slayerDone - prev.slayerDone
    : prev.slayerStreak != null && now.slayerStreak != null ? now.slayerStreak - prev.slayerStreak : 0;
  if (slayer > 0) {
    const names = (snap.slayer?.finished ?? []).filter((f) => f.name && f.at > (prev.syncedAt ?? 0)).map((f) => f.name);
    out.push({ kind: "slayer", text: plural(slayer, "Slayer task"), detail: names.length ? names.join(", ") : undefined });
  }
  if (prev.clog != null && now.clog > prev.clog) out.push({ kind: "clog", text: plural(now.clog - prev.clog, "new log slot") });
  if (prev.pets != null && now.pets > prev.pets) out.push({ kind: "pets", text: plural(now.pets - prev.pets, "new pet") });
  if (prev.goalsDone) {
    const done = goals.filter((g) => now.goalsDone.includes(g.id) && !prev.goalsDone.includes(g.id));
    if (done.length) out.push({ kind: "goals", text: `${plural(done.length, "goal")} done`, detail: done.map(goalTitle).join(", ") });
  }
  return out;
}

// ---- Ranking ---------------------------------------------------------------------------

/** Each grind style shows exactly one effort tier, so the three never share a suggestion. */
export const STYLE_EFFORT = { quick: "Quick", balanced: "Medium", long: "Long" };

/** Opt-in content: off unless the player switches it on. */
export const CONTENT_TOGGLES = { minigames: "Minigames", wilderness: "Wilderness", clues: "Clues" };

/** Which opt-in content a suggestion belongs to, if any. */
function contentTag(c, snap) {
  const m = c.meta ?? {};
  const tab = m.page ? snap.collectionLog?.pages?.[m.page]?.tab : null;
  if (tab === "Minigames") return "minigames";
  if (tab === "Clues") return "clues";
  if (WILDERNESS_PAGES.has(m.page) || WILDERNESS_MONSTERS.has(m.monster) || m.region === "Wilderness") return "wilderness";
  return null;
}

/** What still blocks access to a suggestion's content, or null if it's open to you. */
function lockOf(c, a) {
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

/**
 * Content hidden because you can't access it yet:
 *   [{ content, needs: [..], goals: [goal without an id, ..], hidden: n }].
 * `goals` are what to aim for to unlock it (see lockOf).
 * Opt-in toggles are applied first, so switched-off content isn't listed.
 */
export function lockedContent(snap, opts = {}) {
  return evaluate(snap, [], opts).locked;
}

/** What a league account's unlocked regions leave out of the suggestions: [{ content, regions }] (the regions it still needs). */
export function regionHiddenContent(snap, opts = {}) {
  return evaluate(snap, [], opts).byRegion;
}

export function candidates(snap, goals = [], opts = {}) {
  return evaluate(snap, goals, opts).list;
}

/** Every suggestion for a snapshot, before filters, goals and tiers. Built once per snapshot. */
const generateAll = memoBySnap((snap) => {
  const a = analyse(snap);
  return [
    ...levelCandidates(snap, a),
    ...questCandidates(snap, a),
    ...diaryCandidates(snap, a),
    ...combatCandidates(snap, a),
    ...clogCandidates(snap),
    ...petCandidates(snap),
  ];
});

/**
 * Which opt-in content each generated suggestion belongs to, and what still locks it. Both depend
 * only on the snapshot (not on goals or filters), so they're worked out once per snapshot, in step
 * with generateAll's list, instead of on every shuffle and filter change.
 */
const classifyAll = memoBySnap((snap) => {
  const a = analyse(snap);
  return generateAll(snap).map((c) => ({ tag: contentTag(c, snap), lock: lockOf(c, a), region: regionLock(snap, { quest: c.meta?.quest, page: c.meta?.page, monster: c.meta?.monster }) }));
});

function evaluate(snap, goals, opts) {
  const a = analyse(snap);
  const style = opts.style; // quick | balanced | long; omit for every tier
  const content = opts.content ?? {}; // { minigames, wilderness, clues }: opt-in, off by default
  // Extra score per effort tier. All zero today: a knob for nudging the mix without touching
  // every generator.
  const effortBias = { Quick: 0, Medium: 0, Long: 0, [CHALLENGE]: 0 };

  const locks = new Map();
  const regionHidden = new Map(); // content -> the regions it needs that aren't unlocked
  // Copies, because scoring below adds goal reasons to `why`.
  const generated = generateAll(snap).map((c) => ({ ...c, why: [...c.why], pts: candidatePoints(c, snap) }));
  const classes = classifyAll(snap);
  let list = generated.filter((c, i) => {
    const { tag, lock, region } = classes[i];
    if (region) {
      // Out of reach for a league account's regions: left out, and counted so the page can say so.
      regionHidden.set(c.meta?.quest ?? c.meta?.page ?? c.meta?.monster, region);
      return false;
    }
    if (tag && !content[tag]) return false;
    // Flag Wilderness content so the card can warn about PvP risk.
    if (tag === "wilderness") c.wilderness = true;
    if (lock) {
      const entry = locks.get(lock.content) ?? { ...lock, hidden: 0 };
      entry.hidden++;
      locks.set(lock.content, entry);
      return false;
    }
    return true;
  });
  const open = goals.filter((g) => !goalProgress(g, snap).done);
  for (const c of list) {
    c.score = c.base + effortBias[c.effort];
    const helps = open.filter((g) => advances(c, g, a));
    if (helps.length) {
      c.score += 25 * helps.length;
      c.why = [`Moves your goal "${goalTitle(helps[0])}" forward`, ...c.why];
    }
  }
  applyAccountType(list, snap);
  const enabled = opts.categories;
  if (opts.includeGoals !== false) {
    // A suggestion that is exactly one of your goals would show twice (the goal card and the
    // suggestion): keep only the goal card. Not when goal cards are filtered out, or it'd vanish.
    if (open.length && (!enabled || enabled.has("goals"))) list = list.filter((c) => !open.some((g) => isGoalItself(c, g, a)));
    list.push(...goalCandidates(snap, open, generated).map((c) => ({ ...c, score: c.base + effortBias[c.effort] })));
  }
  if (enabled) list = list.filter((c) => enabled.has(c.category));
  if (style) list = list.filter((c) => c.effort === STYLE_EFFORT[style]);
  const locked = [...locks.values()].sort((x, y) => x.content.localeCompare(y.content));
  const byRegion = [...regionHidden].map(([content, r]) => ({ content, regions: r.missing, either: r.either })).sort((x, y) => x.content.localeCompare(y.content));
  return { list: list.sort((x, y) => y.score - x.score), locked, byRegion };
}

// ---- Sections missing from a profile -------------------------------------------------------
// Profiles come from different plugin versions, pasted by hand or uploaded automatically, so a
// section the site knows about can be absent. List each section a newer plugin added here, and the
// site says what's missing instead of leaving that part blank.
export const PROFILE_SECTIONS = [
  { key: "slayer", label: "Slayer task", detail: "your current Slayer task and any task in storage" },
  { key: "diaryStarted", label: "Diaries in progress", detail: "which diaries you've started (yellow on the Diaries tab)" },
];

/** The PROFILE_SECTIONS this profile doesn't have. */
export function missingSections(snap) {
  return snap ? PROFILE_SECTIONS.filter((s) => snap[s.key] == null) : [];
}

/**
 * Values in a profile that can't be right (a damaged paste, a hand-edited file, a plugin bug), so
 * the page can say its suggestions may be off instead of quietly building on them:
 * [{ key, text }]. Empty for a normal profile. Checks only what the game guarantees.
 */
export function profileIssues(snap, now = Date.now()) {
  if (!snap) return [];
  const out = [];
  const bad = [];
  for (const [skill, v] of Object.entries(snap.skills ?? {})) {
    if (skill === "overall" || !v) continue;
    const { level, xp } = v;
    if (!Number.isInteger(level) || level < 1 || level > 99) bad.push(`${cap(skill)} level ${level}`);
    else if (xp != null && (!(xp >= 0 && xp <= 200e6) || xp < xpForLevel(level) || (level < 99 && xp >= xpForLevel(level + 1)))) {
      bad.push(`${cap(skill)} (level ${level} with ${fmt(xp)} XP)`);
    }
  }
  if (bad.length) out.push({ key: "skills", text: `Skill levels or XP that can't be right: ${bad.slice(0, 4).join(", ")}${bad.length > 4 ? ` and ${bad.length - 4} more` : ""}` });

  const ca = snap.combatAchievements;
  if (ca?.tasks?.length && ca.points != null) {
    const sum = ca.tasks.filter((t) => t.done).reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 0), 0);
    // The plugin sends every task, so the ticked ones add up to the points exactly. A short list
    // (an old or trimmed profile) can only be checked one way: ticked tasks can't exceed the points.
    if (sum > ca.points || (ca.tasks.length >= 400 && sum !== ca.points)) {
      out.push({ key: "combatAchievements", text: `Combat achievement points (${ca.points}) don't match the tasks marked done (${sum})` });
    }
  }
  const kcBad = Object.entries(snap.killCounts ?? {}).filter(([, n]) => !Number.isInteger(n) || n < 0).map(([k]) => k);
  if (kcBad.length) out.push({ key: "killCounts", text: `Kill counts that aren't whole numbers: ${kcBad.slice(0, 3).join(", ")}` });
  if (snap.questPoints != null && !(Number.isInteger(snap.questPoints) && snap.questPoints >= 0)) {
    out.push({ key: "questPoints", text: `Quest points of ${snap.questPoints}` });
  } else if (snap.quests?.length && Number.isInteger(snap.questPoints)) {
    // Quest points only come from finished quests, and every quest that isn't a miniquest gives
    // some. One without the other is a profile taken before the game had sent everything after
    // a login or hop, or a damaged one. (Points per quest come from the wiki snapshot.)
    const finished = (snap.quests ?? []).filter((q) => q.state === "FINISHED");
    const worthPoints = finished.filter((q) => questPointsOf(q.name) > 0).length;
    // The game's total is exactly the points of the finished quests (miniquests give none).
    // Checked only when the wiki snapshot has every finished quest. Quests the profile doesn't
    // list at all (newer than the player's RuneLite, or a trimmed profile) may be done too, so the
    // total can be up to their points higher, never lower.
    const pointsKnown = Object.keys(QUEST_REQS).length > 0 && finished.every((q) => QUEST_REQS[q.name]);
    const sum = finished.reduce((n, q) => n + questPointsOf(q.name), 0);
    const named = new Set(snap.quests.map((q) => q.name));
    const unlisted = Object.entries(QUEST_REQS).reduce((n, [q, r]) => n + (named.has(q) ? 0 : r.points ?? 0), 0);
    if (snap.questPoints > 0 && !finished.length) {
      out.push({ key: "quests", text: `${snap.questPoints} quest points, but no quest finished` });
    } else if (snap.questPoints === 0 && worthPoints) {
      out.push({ key: "quests", text: `No quest points, but ${worthPoints} finished quest${worthPoints === 1 ? "" : "s"} that give some` });
    } else if (pointsKnown && (sum > snap.questPoints || snap.questPoints > sum + unlisted)) {
      out.push({ key: "quests", text: `Quest points (${snap.questPoints}) don't match the quests marked finished (${sum})` });
    }
  }
  if (snap.syncedAt > now + 864e5) out.push({ key: "syncedAt", text: "A sync time in the future (check this PC's clock)" });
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

/**
 * What an Ironman has to make or gather for quest `q` themselves (IRON_SUPPLIES / IRON_ITEMS),
 * with what the profile still lacks for the usual way: [{ item, qty, how, alt, skills, quests,
 * missing: ["Woodcutting 75"] }]. Empty for quests with nothing listed. Without a profile every
 * level counts as missing.
 */
export function ironSupplies(q, snap = null) {
  return supplyList(IRON_SUPPLIES.quests[q], snap);
}
/** The same for a diary tier ("Kandarin", "medium"). */
export function ironDiarySupplies(region, tier, snap = null) {
  return supplyList(IRON_SUPPLIES.diaries?.[region]?.[tier], snap);
}
function supplyList(items, snap) {
  const a = snap ? analyse(snap) : null;
  return Object.entries(items ?? {}).map(([item, qty]) => {
    const i = IRON_ITEMS[item] ?? {};
    const missing = [
      ...Object.entries(i.skills ?? {}).filter(([k, l]) => !a || a.lvl(k) < l).map(([k, l]) => `${cap(k)} ${l}`),
      ...(i.quests ?? []).filter((x) => !a?.done(x)),
    ];
    // A shop that sells it and that the profile has the quests for (none without a profile).
    const shop = a ? (i.shops ?? []).find((x) => x.quests.every((q) => a.done(q))) : null;
    const held = supplyHeld(snap, item);
    return { item, qty, held, how: i.how ?? null, alt: i.alt ?? null, shop: shop ? `${shop.name} (${shop.price})` : null, skills: i.skills ?? {}, quests: i.quests ?? [], missing };
  });
}
/** "12 × Magic logs", or just "Unfired bowl" for one. */
const supplyText = (s) => (s.qty > 1 ? `${s.qty} × ${s.item}` : s.item);
/** The item's name, with an asterisk when a shop also sells it ("silver sickle*"). */
const starred = (s, text) => (s.shop ? `${text}*` : text);
/** "*Also sold in shops (Silver sickle: ...)", for the items a shop sells; "" when none. */
export const shopNote = (items) => {
  const shops = (items ?? []).filter((s) => s.shop).map((s) => `${s.item}: ${s.shop}`);
  return shops.length ? `*Also sold in shops (${shops.join("; ")})` : "";
};
/** "12 × Magic logs: cut magic trees (Woodcutting 75), or Nature implings (Hunter 58) ...". */
function supplyLine(s) {
  const lv = [...Object.entries(s.skills).map(([k, l]) => `${cap(k)} ${l}`), ...s.quests].join(", ");
  const hold = s.held > 0 && s.held < s.qty ? ` [you hold ${s.held}, as of last bank visit]` : "";
  return `${starred(s, supplyText(s))}${hold}: ${s.how ?? "make or gather it"}${lv ? ` (${lv})` : ""}${s.alt ? `, or ${s.alt}` : ""}`;
}
/** Already in the bank (opt-in supply counts): nothing to make or gather. */
const heldAlready = (s) => s.held != null && s.held >= s.qty;

/**
 * Ironman priorities (IRON_PRIORITIES) and Group Ironman team content (GROUP_CONTENT_BOOST):
 * extra score and a reason on the card. Quest cards also say what an Ironman has to make
 * themselves (IRON_SUPPLIES). Hardcore accounts get the Hardcore Wilderness warning on the
 * website (app.js); their suggestions aren't changed here.
 */
function applyAccountType(list, snap) {
  const k = accountKind(snap);
  if (!k.iron) return;
  for (const c of list) {
    const m = c.meta ?? {};
    const sup = c.category === "quests" && m.quest ? ironSupplies(m.quest, snap)
      : c.category === "diaries" && m.region && m.tier ? ironDiarySupplies(m.region, m.tier, snap) : [];
    if (!sup.length) continue;
    // Items the last bank visit already saw in full (opt-in counts) are no longer something to make.
    if (sup.every(heldAlready)) { c.why.push("Ironman: the supplies are in your bank (as of last bank visit)"); continue; }
    const short = sup.filter((s) => s.missing.length && !heldAlready(s));
    // A late reason: it's a heads-up, not why the quest is worth doing.
    c.why.push(short.length
      ? `Ironman: you'll make your own ${short.map((s) => `${starred(s, s.item.toLowerCase())} (${s.missing.join(", ")})`).join(" and ")}`
      : `Ironman: bring your own ${sup.map((s) => starred(s, supplyText(s).toLowerCase())).join(", ")}`);
  }
  const pages = snap.collectionLog?.pages ?? {};
  // Cards show the first three reasons: put this one first, after a "Moves your goal" line.
  const addWhy = (c, text) => {
    const at = c.why[0]?.startsWith("Moves your goal") ? 1 : 0;
    c.why = [...c.why.slice(0, at), text, ...c.why.slice(at)];
  };
  for (const c of list) {
    const m = c.meta ?? {};
    const rule = (m.quest && IRON_PRIORITIES.quests[m.quest]) || (c.category === "diaries" && m.region && IRON_PRIORITIES.diaries[m.region]);
    if (rule) {
      c.score += rule.boost;
      addWhy(c, rule.why);
    }
    const team = (m.page && (pages[m.page]?.tab === "Raids" || TEAM_PAGES.has(m.page))) || TEAM_PAGES.has(m.monster);
    if (k.group && team) {
      c.score += GROUP_CONTENT_BOOST;
      addWhy(c, "Team content: a good fit for your Ironman group");
    }
  }
}

// ---- Fastest logs first ---------------------------------------------------------------------
// For collection log hunters: log and pet cards come in order of their rough time estimate
// (`hours`), quickest first, instead of by score. Other categories keep their usual order.

/** The categories "Fastest logs first" reorders: the collection log and its pets. */
export const HUNT_CATEGORIES = new Set(["clog", "pets"]);
const isHunt = (c) => HUNT_CATEGORIES.has(c.category) && c.hours != null;
const byHours = (x, y) => x.hours - y.hours || (x.hoursRaw ?? x.hours) - (y.hoursRaw ?? y.hours) || y.score - x.score;

/**
 * `list` with its collection log and pet suggestions put in time order, quickest first. They keep
 * the places they had, so other categories still sit where their score puts them.
 */
export function fastestFirst(list) {
  const hunt = list.filter(isHunt).sort(byHours);
  let k = 0;
  return list.map((c) => (isHunt(c) ? hunt[k++] : c));
}

/**
 * Pick `n` suggestions from different categories. `seed` adds a small, repeatable shuffle so
 * "Shuffle" gives fresh but still sensible picks. `exclude` removes ids the user skipped.
 * `fastest` serves collection log and pet suggestions quickest first (see fastestFirst); Shuffle
 * then moves on to the next quickest, since the cards already shown are excluded.
 */
export function pickThree(list, { seed = 0, exclude = new Set(), keep = [], n = 3, fastest = false } = {}) {
  const rand = mulberry32(seed);
  let jittered = list
    .filter((c) => !exclude.has(c.id))
    .map((c) => ({ c, s: c.score + (seed ? rand() * 30 : 0) }))
    .sort((x, y) => y.s - x.s)
    .map((x) => x.c);
  if (fastest) jittered = fastestFirst(jittered);
  const picked = [...keep];
  const has = (c) => picked.some((p) => p.id === c.id);
  const groupOf = (c) => `${c.category}:${c.group ?? c.id}`;
  // 1) different categories, 2) same category but a different page/boss, 3) anything left.
  const passes = [
    (c) => !picked.some((p) => p.category === c.category),
    (c) => !picked.some((p) => groupOf(p) === groupOf(c)),
    () => true,
  ];
  for (const ok of passes) {
    for (const c of jittered) {
      if (picked.length >= n) break;
      if (!has(c) && ok(c)) picked.push(c);
    }
  }
  // Still short (everything left was skipped or shuffled past): reuse skipped suggestions rather
  // than show fewer cards than the filters allow.
  for (const c of fastest ? fastestFirst(list) : list) {
    if (picked.length >= n) break;
    if (!has(c)) picked.push(c);
  }
  return fastest ? fastestFirst(picked) : picked;
}

/**
 * A replacement for the card in slot `i` (Swap). Never returns a card already on screen, so a
 * swap always changes the card when anything else exists in `list`. `excluded` holds cards swapped
 * away earlier; once nothing fresh is left it starts over, keeping only what's on screen excluded.
 * Returns { next, excluded }; `next` is null when `list` has nothing else to offer.
 */
export function swapCandidate(list, picks, i, { seed = 0, excluded = new Set(), fastest = false } = {}) {
  const old = picks[i];
  const others = picks.filter((_, j) => j !== i);
  const shown = new Set(picks.map((c) => c.id));
  const pool = list.filter((c) => !shown.has(c.id));
  let ex = new Set([...excluded, old.id]);
  if (!pool.length) return { next: null, excluded: ex };
  if (!pool.some((c) => !ex.has(c.id))) ex = shown;
  const next = pickThree(pool, { seed, exclude: ex, keep: others, n: others.length + 1, fastest })
    .find((c) => !shown.has(c.id)) ?? null;
  return { next, excluded: ex };
}

/** How the 7-card Mixed carousel is split across the three tiers. */
const MIX_QUOTA = { Quick: 2, Medium: 3, Long: 2 };

/**
 * Seven picks spanning every tier, ordered Quick -> Balanced -> Long. Each tier keeps the usual
 * variety rules, and categories already picked in earlier tiers are avoided where possible. If a
 * tier runs short, the other tiers fill the gap so the carousel stays full.
 */
export function pickMix(list, { seed = 0, exclude = new Set(), quota = MIX_QUOTA, fastest = false } = {}) {
  const total = Object.values(quota).reduce((a, b) => a + b, 0);
  const tiers = Object.keys(quota);
  let picked = [];
  tiers.forEach((tier, k) => {
    const sub = list.filter((c) => c.effort === tier);
    const next = pickThree(sub, { seed: seed ? seed + k * 101 : 0, exclude, keep: picked, n: picked.length + quota[tier], fastest });
    picked = next;
  });
  // Top up from any tier if one ran short.
  if (picked.length < total) picked = pickThree(list.filter((c) => c.effort !== CHALLENGE), { seed, exclude, keep: picked, n: total, fastest });
  return tiers.flatMap((t) => {
    const inTier = picked.filter((c) => c.effort === t);
    return fastest ? fastestFirst(inTier) : inTier;
  });
}

/** One Challenge suggestion (a huge log completion), shown apart from the regular picks. */
export function pickChallenge(list, { seed = 0, exclude = new Set(), fastest = false } = {}) {
  return pickThree(list.filter((c) => c.effort === CHALLENGE), { seed, exclude, n: 1, fastest })[0] ?? null;
}

/**
 * A tiny seeded random number generator (the "Mulberry32" algorithm): the same seed always gives
 * the same sequence, so a Shuffle can be repeated. Returns a function giving numbers in [0, 1).
 */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Route planner ----------------------------------------------------------------------------
// Pick several goals and get one ordered list of steps: the skill levels, quests (with their
// prerequisite chains), quest points and combat level they need, with requirements shared between
// goals done once. Quests come from the wiki snapshot (web/data/quest-reqs.json, every quest and
// miniquest, followed down the whole prerequisite chain); diaries from DIARY_REQS and other goals
// from CONTENT_REQS. Anything none of these cover is listed as "not in our tables" rather than
// guessed. Times come from XP_RATES (levels only).

/** Rough internal cost (hours) for ordering steps that have no time estimate. Never shown. */
const PLAN_ORDER_COST = { quest: 1.5, qp: 4, combat: 4, goal: 2, iron: 0.5, levelUnknown: 0.5 };
/** The same for a quest by its wiki length, and the order lengths go in (shortest first). */
const QUEST_LENGTH_COST = { "Very Short": 0.5, Short: 1, Medium: 2, Long: 4, "Very Long": 6 };
const questLength = (q) => QUEST_REQS[q]?.length ?? null;
const questPointsOf = (q) => QUEST_REQS[q]?.points ?? 0;

/**
 * What a quest gives in experience, from the wiki's "Quest experience rewards" page
 * (web/data/quest-reqs.json): { xp: { skill: amount }, lamps: [{ xp, times, minLevel? }], varies }.
 * `xp` is fixed XP in a named skill. `lamps` are rewards the player points at a skill of their own
 * choosing, so they're shown but never counted towards one. `varies` is words only (level-based or
 * random rewards). Null when the quest gives none, or the snapshot doesn't have it.
 */
export function questRewards(q) {
  const w = QUEST_REQS[q];
  if (!w || (!w.xp && !w.lamps && !w.xpVaries)) return null;
  return { xp: w.xp ?? {}, lamps: w.lamps ?? [], varies: w.xpVaries ?? null };
}

/** "Gives 18,650 Defence XP and 18,650 Strength XP. Lamps: 2 × 500 XP (any skill above 30)." */
const exactXp = (n) => Math.round(n).toLocaleString("en-US");
// `mult` is a league's XP multiplier: quest XP is multiplied there too, so the amounts shown are what the player gets.
export function questRewardText(q, mult = 1) {
  const r = questRewards(q);
  if (!r) return "";
  const fixed = Object.entries(r.xp).map(([k, v]) => `${exactXp(v * mult)} ${cap(k)} XP`);
  const lamps = r.lamps.map((l) => `${l.times > 1 ? `${l.times} × ` : ""}${exactXp(l.xp * mult)} XP${l.minLevel ? ` (any skill above ${l.minLevel})` : " (any skill)"}`);
  const parts = [];
  if (fixed.length) parts.push(`Gives ${fixed.length > 1 ? `${fixed.slice(0, -1).join(", ")} and ${fixed[fixed.length - 1]}` : fixed[0]}.`);
  if (lamps.length) parts.push(`Lamps (you choose the skill): ${lamps.join(" and ")}.`);
  if (r.varies) parts.push(`${r.varies.replace(/^./, (c) => c.toUpperCase())}.`);
  if (mult > 1 && (fixed.length || lamps.length)) parts.push(`(${mult}x league XP multiplier included.)`);
  return parts.join(" ");
}

/**
 * What finishing a quest gives and opens up, for a card's "Rewards & unlocks": { points, length,
 * rewards (questRewardText), opensQuests (quests that list it as a requirement), opensContent
 * (bosses and areas CONTENT_REQS gates behind it), unlocksSkills }. All from the OSRS Wiki snapshot
 * (web/data/quest-reqs.json) and the hand tables; null when there is nothing to show.
 */
export function questDetails(name, snapForRewards = null) {
  const w = QUEST_REQS[name];
  const opensQuests = Object.entries(QUEST_REQS).filter(([n, r]) => n !== name && r.quests?.includes(name)).map(([n]) => n).sort();
  // CONTENT_REQS.match is a pattern like /^(Duke Sucellus|The Leviathan)$/: plain names only.
  const opensContent = CONTENT_REQS.filter((c) => c.quests?.includes(name)).flatMap((c) => {
    const names = c.match.source.replace(/^\^\(?/, "").replace(/\)?\$$/, "").split("|");
    return names.every((n) => /^[A-Za-z' -]+$/.test(n)) ? names : [];
  });
  const unlocksSkills = Object.entries(SKILL_UNLOCK_QUESTS).filter(([, q]) => q === name).map(([k]) => cap(k));
  const out = {
    points: w?.points ?? null, length: w?.length ?? null, rewards: questRewardText(name, leagueInfo(snapForRewards)?.xpMultiplier ?? 1),
    opensQuests, opensContent, unlocksSkills,
  };
  return out.points || out.length || out.rewards || opensQuests.length || opensContent.length || unlocksSkills.length ? out : null;
}

/**
 * planRoute(snap, goals, { order }) -> { steps, done, skipped, unknown, unchecked, unordered, total }
 *   steps:   [{ key, kind: "skill"|"quest"|"qp"|"combat"|"goal"|"iron", title, forGoals: [title],
 *              shared, completes: [title], neededBy: [name], hours: {low, high}|null, note, iron,
 *              items? }] in order
 *            `neededBy` names what asks for the step directly: a quest, a skill it unlocks, or a
 *            goal (so "Train Crafting to 49" says it's for The Hand in the Sand).
 *            Ironman accounts only: "iron" steps (key `iron:quest:<name>` or
 *            `iron:diary:<region>:<tier>`, just before the quest or diary tier)
 *            list the quest items to make or gather yourself (`items`, from ironSupplies); `iron`
 *            is true on them and on training steps that are only there for those items.
 *            `needs` lists the keys of the steps it can't go before; `late` (custom orders only) names
 *            quests whose XP this training no longer counts because they were moved after it.
 *   custom:  true when `opts.order` (step keys, from drag and drop) changed the suggested order
 *   suggestedOrder: the step keys in the order the planner would choose on its own
 *   done:    titles of goals already complete
 *   skipped: titles of goals the planner can't plan (custom goals)
 *   unknown: quests whose requirements aren't in our tables (check the wiki)
 *   unchecked: quests needed on the way that the profile doesn't list, so their state is unknown
 *   unordered: titles of steps left out because they wait for each other (a loop in the
 *            requirement tables); empty normally
 *   total:   { low, high, timed, untimed } summed over the steps
 */
export function planRoute(snap, goals = [], opts = {}) {
  const leagueMult = leagueInfo(snap)?.xpMultiplier ?? 1;
  const a = analyse(snap);
  const iron = accountKind(snap).iron;
  const nodes = new Map();
  const unknown = new Set(), unchecked = new Set();
  const node = (key, init) => {
    if (!nodes.has(key)) nodes.set(key, { key, deps: new Set(), completes: [], neededBy: new Set(), ...init });
    return nodes.get(key);
  };
  // `n` needs step `d`: the dependency, plus the name shown on `d` ("for The Hand in the Sand").
  const need = (n, d) => {
    n.deps.add(d.key);
    if (n.label) d.neededBy.add(n.label);
  };
  const xpOf = (s) => snap.skills?.[s]?.xp ?? xpForLevel(a.lvl(s));

  // A skill target (level or XP); null when it's already reached.
  // A skill that a quest unlocks (Herblore: Druidic Ritual) gets that quest first.
  const skillNode = (skill, targetXp, title) => {
    if (!snap.skills?.[skill] || xpOf(skill) >= targetXp) return null;
    const n = node(`skill:${skill}:${targetXp}`, { kind: "skill", skill, targetXp, title });
    const unlock = SKILL_UNLOCK_QUESTS[skill];
    if (unlock && !n.unlockChecked) {
      n.unlockChecked = true;
      const qn = questNode(unlock);
      if (qn) {
        n.deps.add(qn.key);
        qn.neededBy.add(`training ${cap(skill)}`);
        qn.note ??= `Unlocks ${cap(skill)}.`;
      }
    }
    return n;
  };
  const levelNode = (skill, level) => skillNode(skill, xpForLevel(level), `Train ${cap(skill)} to ${level}`);

  let qpNeed = 0, combatNeed = 0;
  // Requirements { skills (incl. combat / questPoints), quests, questPoints } become deps of `n`.
  const addReqs = (n, req, seen) => {
    for (const [k, lvl] of Object.entries(req?.skills ?? {})) {
      if (k === "combat") {
        if ((snap.player?.combatLevel ?? 0) < lvl) { combatNeed = Math.max(combatNeed, lvl); need(n, node("combat", { kind: "combat" })); }
        continue;
      }
      if (k === "questPoints") { addQp(n, lvl); continue; }
      // A requirement the wiki says a boost can meet needs that much less training.
      const boost = req?.boostable?.includes(k) && a.lvl(k) < lvl ? skillBoost(k, snap) : null;
      if (boost) {
        const low = Math.max(1, lvl - boost.amount);
        (n.boostNotes ??= []).push(`${lvl} ${cap(k)} can be reached with a ${boost.item} (+${boost.amount})`);
        const s = low > a.lvl(k) ? skillNode(k, xpForLevel(low), `Train ${cap(k)} to ${low} (${lvl} with a boost)`) : null;
        if (s) need(n, s);
        continue;
      }
      const s = levelNode(k, lvl);
      if (s) need(n, s);
    }
    if (req?.warriorsGuild) {
      for (const [k, lvl] of warriorsGuildEntry(a, xpOf).targets) {
        const s = levelNode(k, lvl);
        if (s) need(n, s);
      }
    }
    if (req?.questPoints) addQp(n, req.questPoints);
    for (const q of req?.quests ?? []) {
      const qn = questNode(q, seen);
      if (qn) need(n, qn);
    }
  };
  const addQp = (n, pts) => {
    if ((snap.questPoints ?? 0) >= pts) return;
    qpNeed = Math.max(qpNeed, pts);
    need(n, node("qp", { kind: "qp" }));
  };
  const questNode = (q, seen = new Set(), isGoal = false) => {
    const st = a.questState[q];
    if (st === "FINISHED" || seen.has(q)) return null;
    // Not in the profile (a trimmed profile, or a quest newer than the plugin): can't tell if it's
    // done, so it's named rather than planned. A goal is still planned.
    if (st == null && !isGoal && snap.quests?.length) { unchecked.add(q); return null; }
    const n = node(`quest:${q}`, { kind: "quest", quest: q, label: q, title: `${st === "IN_PROGRESS" ? "Finish" : "Do"} ${q}` });
    if (n.expanded) return n;
    n.expanded = true;
    const req = questRequirements(q);
    if (!req.known) unknown.add(q);
    if (req.other.length) n.note = `Also needs: ${req.other.join("; ").replace(/\.$/, "")}.`;
    addReqs(n, req, new Set([...seen, q]));
    if (iron) addSupplies(n, q, new Set([...seen, q]));
    return n;
  };
  // Ironman: the quest items they can't buy (IRON_SUPPLIES) become a step before the quest, and
  // the skills or quests the usual way of getting them needs become steps before that, even when
  // the quest itself doesn't ask for them ("Train Woodcutting to 75" for Desert Treasure I's logs).
  // `qn` is the quest's (or diary tier goal's) node and `q` the name the steps use for it; diary
  // tiers pass their own `sup` (ironDiarySupplies) and key (`iron:diary:<region>:<tier>`).
  const addSupplies = (qn, q, seen, supAll = ironSupplies(q, snap), key = `iron:quest:${q}`) => {
    // What the bank already holds (opt-in counts) isn't a step: it shortens or removes this one.
    const sup = supAll.filter((s) => !heldAlready(s));
    if (!sup.length) return;
    const g = node(key, {
      kind: "iron", iron: true, items: sup, title: `Get your own supplies for ${q}`,
      note: `Ironman: ${sup.map(supplyLine).join("; ")}.${shopNote(sup) ? ` ${shopNote(sup)}.` : ""}`,
    });
    need(qn, g);
    for (const s of sup) {
      const why = `${s.item} for ${q}`;
      for (const [k, lvl] of Object.entries(s.skills)) {
        const sn = levelNode(k, lvl);
        if (!sn) continue;
        g.deps.add(sn.key);
        sn.neededBy.add(why);
        (sn.ironFor ??= []).push(why);
      }
      for (const x of s.quests) {
        const xn = questNode(x, seen);
        if (xn) { g.deps.add(xn.key); xn.neededBy.add(why); }
      }
    }
  };
  const contentReqs = (name) => CONTENT_REQS.filter((r) => name && r.match.test(name));

  // Can quest `q` be started now (every requirement already met)?
  const questReady = (q) => {
    const req = questRequirements(q);
    if (!req.known) return false;
    return Object.entries(req.skills).every(([k, lvl]) => (k === "combat" ? (snap.player?.combatLevel ?? 0) : a.lvl(k)) >= lvl)
      && (req.questPoints ?? 0) <= (snap.questPoints ?? 0)
      && req.quests.every((x) => a.questState[x] === "FINISHED");
  };
  // "Reach N quest points": quests already on the route count (those that don't wait for the
  // quest points themselves), and the quickest quests you can start now make up the rest.
  const planQuestPoints = (target) => {
    const qp = nodes.get("qp");
    const have = snap.questPoints ?? 0;
    const waits = (key, seen = new Set()) => {
      if (key === "qp") return true;
      if (seen.has(key) || !nodes.has(key)) return false;
      seen.add(key);
      return [...nodes.get(key).deps].some((d) => waits(d, seen));
    };
    const counted = [...nodes.values()].filter((n) => n.quest && questPointsOf(n.quest) && !waits(n.key));
    const onRoute = counted.reduce((t, n) => t + questPointsOf(n.quest), 0);
    let short = target - have - onRoute;
    const picked = [];
    const value = (q) => (QUEST_LENGTH_COST[questLength(q)] ?? 3) / questPointsOf(q);
    const ready = (snap.quests ?? []).map((q) => q.name)
      .filter((q) => a.questState[q] !== "FINISHED" && !nodes.has(`quest:${q}`) && questPointsOf(q) > 0 && questReady(q))
      .sort((x, y) => value(x) - value(y) || questPointsOf(y) - questPointsOf(x) || x.localeCompare(y));
    for (const q of ready) {
      if (short <= 0) break;
      const qn = questNode(q);
      if (!qn) continue;
      qn.neededBy.add("quest points");
      qn.note ??= `${questLength(q) ?? "A"} quest worth ${questPointsOf(q)} quest point${questPointsOf(q) === 1 ? "" : "s"}, picked to make up the total.`;
      picked.push(qn);
      short -= questPointsOf(q);
    }
    for (const n of [...counted, ...picked]) qp.deps.add(n.key);
    const parts = [`You have ${have}`];
    if (onRoute) parts.push(`quests earlier on this route give ${onRoute}`);
    if (picked.length) parts.push(`${picked.length} quick quest${picked.length === 1 ? "" : "s"} added for the rest`);
    const tail = short > 0 ? ` Still ${short} short: any other quests count.` : "";
    Object.assign(qp, { title: `Reach ${target} quest points`, note: `${parts.join("; ")}.${tail}` });
  };

  const done = [], skipped = [], goalRoots = [];
  for (const g of goals) {
    const title = goalTitle(g);
    if (goalProgress(g, snap).done) { done.push(title); continue; }
    let root = null;
    switch (g.type) {
      case "skill": root = levelNode(g.skill, g.level); break;
      case "xp": root = skillNode(g.skill, g.xp, `Push ${cap(g.skill)} to ${fmt(g.xp)} XP`); break;
      case "quest": root = questNode(g.quest, new Set(), true); break;
      case "diary": {
        root = node(`goal:${g.id}`, { kind: "goal", title, label: title });
        const req = DIARY_REQS[g.region]?.[g.tier];
        if (req) addReqs(root, { skills: req.skills, quests: req.quests, questPoints: req.questPoints });
        else unknown.add(title);
        if (iron) addSupplies(root, title, new Set(), ironDiarySupplies(g.region, g.tier, snap), `iron:diary:${g.region}:${g.tier}`);
        const questsLeft = (snap.quests ?? []).filter((q) => q.state !== "FINISHED").length;
        if (req?.allQuests && questsLeft) {
          need(root, node("allquests", { kind: "quest", title: `Finish every remaining quest (${questsLeft} left)`, note: "For the Quest point cape." }));
        }
        break;
      }
      case "custom": skipped.push(title); continue;
      default: {
        // Collection log, pets, items and combat achievements: the access gates in CONTENT_REQS.
        const page = g.page ?? (g.type === "item" || g.type === "pet" ? itemIndex(snap).get(String(g.item ?? g.pet).toLowerCase())?.page : null);
        const monster = g.monster ?? (g.type === "catask" ? (snap.combatAchievements?.tasks ?? []).find((t) => t.id === g.task)?.monster : null);
        root = node(`goal:${g.id}`, { kind: "goal", title, label: title });
        for (const r of [...contentReqs(page), ...(monster !== page ? contentReqs(monster) : [])]) addReqs(root, r);
      }
    }
    if (!root) { done.push(title); continue; }
    root.completes.push(title);
    goalRoots.push({ title, key: root.key, goal: g });
  }
  // A CA tier goal comes after the bosses picked for it (with the combat achievement planner), so
  // those steps count towards the tier too.
  for (const r of goalRoots) {
    if (r.goal.type !== "ca") continue;
    for (const b of goalRoots) if (isCaPlanPart(b.goal) && b.goal.forTier === r.goal.tier) nodes.get(r.key).deps.add(b.key);
  }
  if (qpNeed) planQuestPoints(qpNeed);
  if (combatNeed) Object.assign(nodes.get("combat"), { title: `Reach combat level ${combatNeed}`, note: `You're level ${snap.player?.combatLevel ?? "?"}.` });

  // A skill's targets are trained in order: each one after the one below it.
  const bySkill = {};
  for (const n of nodes.values()) if (n.kind === "skill") (bySkill[n.skill] ??= []).push(n);
  // Everything a step waits for, directly or not.
  const before = (k) => { const out = new Set(), walk = (x) => { for (const d of [...(nodes.get(x)?.deps ?? []), ...(nodes.get(x)?.after ?? [])]) if (!out.has(d)) { out.add(d); walk(d); } }; walk(k); return out; };
  for (const list of Object.values(bySkill)) {
    list.sort((x, y) => x.targetXp - y.targetXp);
    list.forEach((n, i) => { if (i) n.deps.add(list[i - 1].key); });
  }
  // A quest on the route that gives fixed XP in a skill is done before that skill's training when
  // it can be (not when it needs that training itself), so its XP counts towards the target.
  for (const [skill, list] of Object.entries(bySkill)) {
    for (const q of nodes.values()) {
      if (q.kind !== "quest" || !q.quest || !(questRewards(q.quest)?.xp[skill] > 0)) continue;
      const first = list.find((n) => !before(q.key).has(n.key));
      // Only an ordering: the quest doesn't become something the training is *for*.
      if (first) (first.after ??= new Set()).add(q.key);
    }
  }
  for (const list of Object.values(bySkill)) {
    list.forEach((n, i) => {
      // Quests this step waits for are done before it, so their fixed XP in this skill is already
      // gained. A quest an earlier step in the chain waited for was counted there.
      const earlier = i ? before(list[i - 1].key) : new Set();
      const gives = [...before(n.key)].filter((k) => !earlier.has(k)).map((k) => nodes.get(k))
        .filter((x) => x?.kind === "quest" && x.quest && questRewards(x.quest)?.xp[n.skill] > 0);
      // A league multiplies quest XP like any other, so a quest covers that much more of the training.
      const bonus = gives.reduce((t, x) => t + questRewards(x.quest).xp[n.skill], 0) * leagueMult;
      const base = i ? list[i - 1].targetXp : xpOf(n.skill);
      const from = Math.min(n.targetXp, base + bonus);
      if (bonus) {
        const names = gives.map((x) => x.quest).join(", ");
        n.xpNote = from >= n.targetXp
          ? `Covered by the XP from ${names} earlier on this route.`
          : `${exactXp(bonus)} XP of this comes from ${names} earlier on this route.`;
      }
      n.hours = levelHours(n.skill, from, n.targetXp, leagueMult);
      n.cost = n.hours ? (n.hours.low + n.hours.high) / 2 : PLAN_ORDER_COST.levelUnknown * Math.max(1, levelOf(n.targetXp) - levelOf(from));
    });
  }
  for (const n of nodes.values()) n.cost ??= (n.quest && QUEST_LENGTH_COST[questLength(n.quest)]) || (PLAN_ORDER_COST[n.kind] ?? 1);

  // Which goals each step serves (everything a goal's root depends on, directly or not).
  // A CA tier goal waits for its bosses but doesn't share their steps: they're for the boss goals.
  const bossKeys = new Set(goalRoots.filter((g) => isCaPlanPart(g.goal)).map((g) => g.key));
  const closure = (key, out = new Set(), skip = null) => {
    if (out.has(key) || !nodes.has(key) || skip?.has(key)) return out;
    out.add(key);
    for (const d of nodes.get(key).deps) closure(d, out, skip);
    return out;
  };
  const goalSets = goalRoots.map((g) => ({ ...g, keys: closure(g.key, new Set(), g.goal.type === "ca" ? bossKeys : null) }));
  for (const n of nodes.values()) n.forGoals = goalSets.filter((g) => g.keys.has(n.key)).map((g) => g.title);

  // League regions: a step in a region that isn't unlocked can't be done, so the goals that need it
  // can't be finished. They stay on the route (so the plan shows everything) but are named in `blocked`.
  const blockedAt = new Map(); // step key -> { missing, either }
  for (const n of nodes.values()) {
    const rb = n.quest ? regionLock(snap, { quest: n.quest }) : null;
    if (rb) blockedAt.set(n.key, rb);
  }
  for (const g of goalRoots) {
    const rb = regionLock(snap, { page: g.goal.page, monster: g.goal.monster });
    if (rb) blockedAt.set(g.key, rb);
  }
  const blocked = goalSets.map((g) => {
    const hits = [...g.keys].map((k) => blockedAt.get(k)).filter(Boolean);
    return { title: g.title, regions: [...new Set(hits.flatMap((h) => h.missing))], either: hits.length === 1 && hits[0].either };
  }).filter((b) => b.regions.length);

  // Order: of the steps that are ready, take the one on the way to the goal that's closest to
  // done (so goals finish early, one by one), preferring steps shared by more goals.
  const inPlan = [...nodes.keys()].filter((k) => nodes.get(k).forGoals.length);
  const remaining = (g, left) => [...g.keys].reduce((s, k) => s + (left.has(k) ? nodes.get(k).cost : 0), 0);
  // Put the steps in order. With no `rank` the planner chooses: of the steps that are ready, the one
  // on the way to the goal that's closest to done (so goals finish early, one by one), preferring
  // steps shared by more goals. With a `rank` (key -> position, from a custom order) the ready step
  // with the lowest rank goes first, so a saved order can never break a requirement.
  const orderSteps = (rank) => {
    const left = new Set(inPlan);
    const seq = [];
    let stuck = [];
    while (left.size) {
      // `after` (a quest's XP counting towards training) is only a preference: the suggested order
      // keeps it, but a custom order may break it (the step then says its XP isn't counted).
      const ready = [...left].map((k) => nodes.get(k)).filter((n) => [...n.deps, ...(rank ? [] : n.after ?? [])].every((d) => !left.has(d)));
      if (!ready.length) {
        // A loop in the requirement tables: every step left waits for another one of them. They
        // can't be put in order, so they're named for the page instead of silently left out.
        stuck = [...left].map((k) => nodes.get(k).title).sort();
        break;
      }
      if (rank) ready.sort((x, y) => rank.get(x.key) - rank.get(y.key));
      else {
        const goalCost = new Map(goalSets.map((g) => [g.title, remaining(g, left)]));
        const score = (n) => Math.min(...n.forGoals.map((t) => goalCost.get(t)));
        ready.sort((x, y) => score(x) - score(y) || y.forGoals.length - x.forGoals.length || x.cost - y.cost || x.key.localeCompare(y.key));
      }
      left.delete(ready[0].key);
      seq.push(ready[0]);
    }
    return { seq, stuck };
  };
  const suggested = orderSteps(null);
  let { seq } = suggested;
  const unordered = suggested.stuck;
  // A custom order (step keys the player dragged into place). Steps it doesn't know about (new
  // requirements, a goal added since) keep their suggested spot: after whichever step came before
  // them in the suggested order. Only `deps` and `after` limit it, so it can't break a requirement.
  const planned = new Set(inPlan);
  const wanted = (opts.order ?? []).filter((k, i, a) => planned.has(k) && a.indexOf(k) === i);
  let custom = false;
  if (wanted.length && !unordered.length) {
    const merged = [...wanted];
    let prev = null;
    for (const n of suggested.seq) {
      if (!merged.includes(n.key)) merged.splice(prev == null ? 0 : merged.indexOf(prev) + 1, 0, n.key);
      prev = n.key;
    }
    seq = orderSteps(new Map(merged.map((k, i) => [k, i]))).seq;
    custom = seq.some((n, i) => n.key !== suggested.seq[i].key);
  }
  const pos = new Map(seq.map((n, i) => [n.key, i]));
  // Quests that give fixed XP count towards a skill's training when they come before it. With a
  // custom order that depends on where the quest was put, so those training times are worked out
  // again from the order (the suggested order puts such quests first whenever it can).
  const late = new Map();
  if (custom) {
    const quests = seq.filter((q) => q.kind === "quest" && q.quest);
    for (const list of Object.values(bySkill)) {
      list.forEach((n, i) => {
        const lo = i ? pos.get(list[i - 1].key) : -1, hi = pos.get(n.key);
        const gives = quests.filter((q) => pos.get(q.key) > lo && pos.get(q.key) < hi && questRewards(q.quest)?.xp[n.skill] > 0);
        const bonus = gives.reduce((t, x) => t + questRewards(x.quest).xp[n.skill], 0) * leagueMult;
        const base = i ? list[i - 1].targetXp : xpOf(n.skill);
        const from = Math.min(n.targetXp, base + bonus);
        n.hours = levelHours(n.skill, from, n.targetXp, leagueMult);
        const names = gives.map((x) => x.quest).join(", ");
        n.xpNote = !bonus ? null : from >= n.targetXp
          ? `Covered by the XP from ${names} earlier on this route.`
          : `${exactXp(bonus)} XP of this comes from ${names} earlier on this route.`;
        // Quests that would have given XP here but were moved after it.
        const missed = [...(n.after ?? [])].map((k) => nodes.get(k)).filter((q) => pos.get(q.key) > hi);
        if (missed.length) late.set(n.key, missed.map((q) => q.quest));
      });
    }
  }
  const steps = seq.map((n) => {
    // A training step only there for an Ironman's supplies is an Ironman step too, and says so
    // in its note (the RuneLite panel shows notes, not what needs a step).
    const ironOnly = !!n.ironFor && !n.completes.length && [...n.neededBy].every((x) => n.ironFor.includes(x));
    const ironNote = n.ironFor && `Ironman: to get your own ${n.ironFor.map((x) => x.replace(/^(\S)/, (c) => c.toLowerCase())).join(", ")}.`;
    return {
      key: n.key, kind: n.kind, title: n.title, forGoals: n.forGoals, shared: n.forGoals.length > 1,
      completes: n.completes, neededBy: [...n.neededBy], hours: n.hours ?? null,
      // The steps this one can't go before (for drag and drop), and quests whose XP it no longer counts.
      needs: [...n.deps].filter((d) => pos.has(d)),
      ...(late.has(n.key) ? { late: late.get(n.key) } : {}),
      note: [n.note, ironNote, n.xpNote, n.boostNotes?.length ? `With a boost: ${n.boostNotes.join("; ")} (OSRS Wiki).` : "", n.quest ? questRewardText(n.quest, leagueMult) : ""].filter(Boolean).join(" ") || null,
      iron: !!n.iron || ironOnly, ...(n.items ? { items: n.items } : {}),
      ...(blockedAt.has(n.key) ? { blocked: blockedAt.get(n.key).missing, blockedEither: blockedAt.get(n.key).either } : {}),
    };
  });
  const timed = steps.filter((s) => s.hours);
  return {
    steps, custom, suggestedOrder: suggested.seq.map((n) => n.key), done, skipped, blocked, unknown: [...unknown], unchecked: [...unchecked].sort(), unordered,
    total: { low: timed.reduce((t, s) => t + s.hours.low, 0), high: timed.reduce((t, s) => t + s.hours.high, 0), timed: timed.length, untimed: steps.length - timed.length },
  };
}

/** The level a total XP amount is (1-99). */
function levelOf(xp) {
  let l = 1;
  while (l < 99 && xpForLevel(l + 1) <= xp) l++;
  return l;
}

/**
 * Where step `i` of a route may be dragged to (drag and drop): the first and last positions it can
 * take without going before something it needs or after something that needs it. Returns
 * { lo, hi, after, before }: `after` is the step stopping it going earlier, `before` the one stopping
 * it going later (titles, or null when nothing does).
 */
export function moveRange(steps, i) {
  const key = steps[i].key;
  let lo = 0, hi = steps.length - 1, after = null, before = null;
  steps.forEach((s, j) => {
    if (j < i && steps[i].needs?.includes(s.key) && j + 1 > lo) { lo = j + 1; after = s.title; }
    if (j > i && s.needs?.includes(key) && j - 1 < hi) { hi = j - 1; before = s.title; }
  });
  return { lo, hi, after, before };
}

/** The step keys with step `from` moved to position `to` (kept to where it may go). */
export function reorderKeys(steps, from, to) {
  const { lo, hi } = moveRange(steps, from);
  const keys = steps.map((s) => s.key);
  const [k] = keys.splice(from, 1);
  keys.splice(Math.max(lo, Math.min(hi, to)), 0, k);
  return keys;
}
