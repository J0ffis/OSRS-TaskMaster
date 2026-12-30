// Choosing the cards from the sorted suggestions.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CHALLENGE } from "./time.js";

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
