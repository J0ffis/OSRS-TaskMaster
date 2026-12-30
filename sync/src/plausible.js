// Whether an upload's levels and XP can be real, for the hiscores. An upload that fails is still accepted
// and shown; it just changes nothing on the hiscores and is noted in upload_flags. A real player can be
// caught once, when the game itself is rolled back: the next upload counts as usual.

import { SKILLS } from "../../web/knowledge-base.js";

/** The XP each level starts at (the same sum as web/recommender.js). */
const LEVEL_XP = [0, 0];
for (let level = 1, sum = 0; level < 99; level++) {
  sum += Math.floor(level + 300 * 2 ** (level / 7));
  LEVEL_XP.push(Math.floor(sum / 4));
}
const MOST_XP = 200e6;

/** Whether a skill's level is the one its XP gives. */
const fits = ({ level, xp }) => Number.isInteger(level) && level >= 1 && level <= 99
  && xp >= LEVEL_XP[level] && (level === 99 ? xp <= MOST_XP : xp < LEVEL_XP[level + 1]);

/**
 * What can't be right about these skills: "level" (a level its XP doesn't give), "xp-down" (less XP than
 * the upload before, `last`), or null. A skill without both figures says nothing.
 */
export function implausible(skills, last) {
  let down = false;
  for (const s of SKILLS) {
    const now = skills?.[s];
    if (typeof now?.xp !== "number" || typeof now.level !== "number") continue;
    if (!fits(now)) return "level";
    if (last?.[s]?.xp > now.xp) down = true;
  }
  return down ? "xp-down" : null;
}
