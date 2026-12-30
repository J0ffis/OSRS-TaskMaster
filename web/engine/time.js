// How long things take: the player's own pace, kill counts, and the effort tier that follows.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import {
  EFFORT_HOURS, KC_CA_NAMES, KC_PAGE_NAMES, MINUTES_PER_ATTEMPT, RARE_ITEMS, TAB_MINUTES, WIKI_ATTEMPTS_PER_HOUR,
} from "../knowledge-base.js";
import { leagueInfo } from "./account.js";
import { cap, hoursRangeText, hoursText, levelHours } from "./numbers.js";
import { norm } from "./wiki-data.js";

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
export function slayerPaceOf(snap, task) {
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
export const rateText = (t) => (t.perHour[0] === t.perHour[1]
  ? `${t.perHour[0]} ${t.unit} an hour` : `${t.perHour[0]}–${t.perHour[1]} ${t.unit} an hour, by setup`);

/** "2 min" or "45 s" per attempt, for a rough guess. */
const eachText = (minutes) => (minutes >= 1 ? `${Math.round(minutes * 10) / 10} min` : `${Math.round(minutes * 60)} s`);

/**
 * Hours for `attempts` attempts at time `t` as text, with `what` after the time: "about 12–18
 * hours at 22–30 kills an hour, by setup (OSRS Wiki money making guide)", or "roughly 12 hours
 * (TaskMaster's rough guess: 2 min each)".
 */
export function attemptsTimeText(attempts, t, what = "") {
  const h = attempts * t.minutes / 60;
  if (t.pace) return `${hoursRangeText({ low: h, high: h })}${what} at your pace (${t.pace.perHour} ${t.unit} an hour, from your last ${t.pace.kills.toLocaleString()} ${t.unit})`;
  if (t.guess) return `${h < 1 ? "under an hour" : `roughly ${hoursText(h)}`}${what} (TaskMaster's rough guess: ${eachText(t.minutes)} each)`;
  const range = hoursRangeText({ low: attempts / t.perHour[1], high: attempts / t.perHour[0] });
  return `${range}${what} at ${rateText(t)} (OSRS Wiki money making guide)`;
}

/** Expected time to get an item: { hours, guess, text } from attempts needed and attemptTime. */
export function expectedHours(chance, page, tab, snap) {
  const t = attemptTime(page, tab, chance.rule, snap) ?? attemptTime(page, "Bosses", null, snap);
  const attempts = 1 / chance.p;
  return { hours: attempts * t.minutes / 60, guess: t.guess, text: attemptsTimeText(attempts, t) };
}

export const hoursToEffort = (h) => (h <= EFFORT_HOURS.Quick ? "Quick" : h <= EFFORT_HOURS.Medium ? "Medium" : "Long");

/**
 * Effort from an XP gap alone, for skills without XP_RATES: a level target below 99, or an XP
 * milestone past it (where the same XP is a smaller share of the journey).
 */
export const xpGapEffort = (gap, past99 = false) =>
  gap < (past99 ? 500e3 : 150e3) ? "Quick" : gap < (past99 ? 3e6 : 1.5e6) ? "Medium" : "Long";

/** A diary tier's effort: Easy is a quick win, Medium a session or two, Hard and Elite long hauls. */
export const DIARY_TIER_EFFORT = { easy: "Quick", medium: "Medium", hard: "Long", elite: "Long" };

/** "very rare", "rare" or null for a collection log item name. */
export function rarity(name) {
  return RARE_ITEMS.find((r) => r.match.test(name ?? ""))?.band ?? null;
}

// How many "ordinary" slots one missing item is worth when judging how close a log is.
export const RARITY_COST = { rare: 4, "very rare": 8 };

/** What a level card adds from levelHours: { hours, detail, why }, or null. */
export function levelTime(skill, xp, targetXp, snap) {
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
export function killCountOf(snap, monster) {
  const wanted = new Set([monster, ...(KC_CA_NAMES[monster] ?? [])].map(kcKey));
  const hits = Object.entries(snap.killCounts ?? {}).filter(([k, n]) => Number.isFinite(n) && wanted.has(kcKey(k)));
  return hits.length ? hits.reduce((t, [, n]) => t + n, 0) : null;
}

/**
 * The tier above Long haul. Only "Complete the log" suggestions that would be Long haul anyway
 * and still miss more than CHALLENGE_MIN_MISSING items that are each a Long haul get it (a whole raid log can be thousands of completions). Challenges never show
 * under any grind style or in Mixed: the page offers one on its own, apart from the regular picks.
 */
export const CHALLENGE = "Challenge";

/** The fewest hours a suggestion in effort tier `effort` can take (EFFORT_HOURS). */
export const tierFloor = (effort) => ({ Medium: EFFORT_HOURS.Quick, Long: EFFORT_HOURS.Medium, [CHALLENGE]: EFFORT_HOURS.Medium }[effort] ?? 0);

/**
 * `{ hours, hoursRaw, timeGuess }` for a card from `{ hours, guess }`: the estimate shown is never
 * below its tier's floor (a log that's a Long haul because it has many slots shouldn't read
 * "under 1 h"); the raw estimate still orders cards that share the floor. `timeGuess`: the time is
 * TaskMaster's rough guess, not from the wiki (raised to the floor counts as a guess too).
 */
export const timeFields = ({ hours: h, guess }, effort) => ({ hours: Math.max(h, tierFloor(effort)), hoursRaw: h, timeGuess: guess || h < tierFloor(effort) });

/** Several items' estimates added up (one after another): a guess if any part is. */
export const sumHours = (list) => ({ hours: list.reduce((n, e) => n + e.hours, 0), guess: list.some((e) => e.guess) });

/**
 * Everything the player could pick for one showcase slot, as { key, name, detail, itemId?,
 * sprite?, ... }. `key` is what gets saved. Items: only ones they own. Bosses: boss and raid log
 * pages and anything with a kill count, most killed first. Quests: finished first. Skills: game order.
 */
/** A kill count or page name, compared without capitals, a leading "The" or curly apostrophes. */
export const kcName = (s) => String(s).toLowerCase().replace(/[‘’`]/g, "'").replace(/\s+/g, " ").trim().replace(/^the /, "");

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
