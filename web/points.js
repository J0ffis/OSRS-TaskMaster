// What each task is worth in points, on the cards here, in the RuneLite panel and on the hiscores.
//
// A task's points depend on the task, not on how far along you are: "Train Slayer to 90" is worth
// the same at level 85 as at level 89. (Its effort tier does change, so points can't come from
// that.) The exception is a single collection log item, which is worth its effort tier: that comes
// from the drop rate. Edit POINTS to rebalance; points already on the hiscores stay as they were.

import { CLOG_RANKS, MILESTONES } from "./knowledge-base.js";

export const POINTS = {
  // Reaching a level: the first row whose level is reached.
  level: [[99, 150], [90, 75], [80, 40], [70, 20], [50, 10], [1, 5]],
  // XP past 99, per milestone.
  xp: { 25e6: 100, 50e6: 150, 100e6: 250, 200e6: 400 },
  // Quests, by the OSRS Wiki's length.
  quest: { "Very Short": 10, Short: 15, "Short - Medium": 20, Medium: 25, Long: 50, "Very Long": 100 },
  questUnknown: 25,
  diary: { easy: 10, medium: 25, hard: 60, elite: 120 },
  // One combat achievement; "every Easy task at a boss" is worth one more of them.
  ca: { Easy: 5, Medium: 10, Hard: 20, Elite: 40, Master: 75, Grandmaster: 120 },
  // Reaching a combat achievement reward tier.
  caTier: { Easy: 25, Medium: 50, Hard: 100, Elite: 200, Master: 350, Grandmaster: 500 },
  // One collection log item, by effort tier.
  item: { Quick: 10, Medium: 25, Long: 75 },
  pet: 100,
  // Completing a log: per slot on the page, within these limits.
  logSlot: 3, logMin: 15, logMax: 200,
  // Collection log ranks: this much more for each one (Bronze 25, Iron 50, ...).
  logRank: 25,
};

/** One of the ten parts the game lists beside Recipe for Disaster itself. Only the whole quest is worth points. */
export const isQuestPart = (name) => String(name).startsWith("Recipe for Disaster - ");

/**
 * Points for a suggestion id ("quest:Dragon Slayer II", "lvl:slayer:85", ...), or 0 when it isn't
 * worth any. `about`: what the id alone doesn't say: `effort` (log items), `caTier` (one combat
 * task), `questLength`, `slots` (how many slots the log has).
 */
export function taskPoints(id, about = {}) {
  const at = String(id).indexOf(":");
  const kind = String(id).slice(0, at), rest = String(id).slice(at + 1);
  const last = rest.slice(rest.lastIndexOf(":") + 1);
  switch (kind) {
    case "lvl": return POINTS.level.find(([from]) => Number(last) >= from)?.[1] ?? 0;
    case "xp": return POINTS.xp[last] ?? 0;
    case "quest": return rest === "cape" || isQuestPart(rest) ? 0 : POINTS.quest[about.questLength] ?? POINTS.questUnknown;
    case "diary": return POINTS.diary[last] ?? 0;
    case "ca": return POINTS.ca[about.caTier] ?? 0;
    case "cabundle": return POINTS.ca[rest.slice(rest.lastIndexOf("|") + 1)] ?? 0;
    case "catier": return POINTS.caTier[rest] ?? 0;
    case "clog": return rest === "unknown" ? 0 : POINTS.item[about.effort] ?? POINTS.item.Medium;
    case "clogfam": return POINTS.item[about.effort] ?? POINTS.item.Medium;
    case "pet": return POINTS.pet;
    case "clogpage": return Math.max(POINTS.logMin, Math.min(POINTS.logMax, POINTS.logSlot * (about.slots ?? 0)));
    case "clogrank": return POINTS.logRank * (CLOG_RANKS.findIndex((r) => r.name === rest) + 1);
    default: return 0;
  }
}

/** Levels worth points as a goal you set yourself. Any level would let one skill pay out 98 times. */
export const isMilestone = (level) => MILESTONES.includes(level);
