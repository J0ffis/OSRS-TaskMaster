// Experience, levels and how numbers are written.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { XP_RATES } from "../knowledge-base.js";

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

export const fmt = (n) => {
  if (n == null || n < 0) return "?";
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 2).replace(/\.?0+$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "K";
  return n.toLocaleString();
};

export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "under an hour", "1 hour", "12 hours". */
export const hoursText = (h) => (h < 1 ? "under an hour" : `${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"}`);
