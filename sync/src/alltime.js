// The hiscores' All-time points: what a player has done in the game, whenever that was and whether
// or not TaskMaster listed it. Worked out from the uploaded profile alone, at the points the website
// gives the same task (web/points.js): finished quests, diary tiers, combat tasks and their reward
// tiers, and collection log ranks. Not counted: levels, XP, and single log items, pets or pages.
// Never added to the Points and Tasks done totals (tasks.js). Kept small, like tasks.js: it runs
// inside an upload.

import { CLOG_RANKS } from "../../web/knowledge-base.js";
import { POINTS } from "../../web/points.js";
import { QUEST_LENGTHS } from "./quest-lengths.js";

// Recipe for Disaster counts once, as the whole quest; the game also lists its ten parts.
const QUEST_PART = "Recipe for Disaster - ";

/** The points for `key`, or `other`. The key comes from an upload, so "constructor" is no key. */
const worth = (table, key, other = 0) => (Object.hasOwn(table, key) ? table[key] : other);

const PARTS = [
  function quests(profile, add) {
    const seen = new Set();
    for (const q of profile.quests ?? []) {
      if (q?.state !== "FINISHED" || typeof q.name !== "string" || seen.has(q.name) || q.name.startsWith(QUEST_PART)) continue;
      seen.add(q.name);
      add(worth(POINTS.quest, worth(QUEST_LENGTHS, q.name, null), POINTS.questUnknown));
    }
  },
  function diaries(profile, add) {
    for (const region of Object.values(profile.diaries ?? {})) {
      for (const tier of Object.keys(POINTS.diary)) if (region?.[tier] === true) add(POINTS.diary[tier]);
    }
  },
  function combatTasks(profile, add) {
    const seen = new Set();
    for (const t of profile.combatAchievements?.tasks ?? []) {
      if (t?.done !== true || seen.has(t.id)) continue;
      seen.add(t.id);
      add(worth(POINTS.ca, t.tier));
    }
  },
  function combatTiers(profile, add) {
    const { points, thresholds } = profile.combatAchievements ?? {};
    for (const [tier, pts] of Object.entries(POINTS.caTier)) if (thresholds?.[tier] > 0 && points >= thresholds[tier]) add(pts);
  },
  function logRanks(profile, add) {
    CLOG_RANKS.forEach((rank, i) => { if (profile.collectionLog?.obtained >= rank.items) add(POINTS.logRank * (i + 1)); });
  },
];

/** { pts, tasks } for everything the profile shows done. A missing or odd part of it counts as 0. */
export function allTime(profile) {
  const total = { pts: 0, tasks: 0 };
  for (const part of PARTS) {
    let pts = 0, tasks = 0;
    try {
      part(profile, (n) => { if (n > 0) { pts += n; tasks++; } });
    } catch { continue; }
    total.pts += pts;
    total.tasks += tasks;
  }
  return total;
}
