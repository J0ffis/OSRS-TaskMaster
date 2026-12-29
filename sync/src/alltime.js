// The hiscores' All-time points: the full total, from before a player joined and since. That is
//   - what the uploaded profile shows finished, whenever that was, at the points the website gives the
//     same task (web/points.js): quests, diary tiers, combat tasks and their reward tiers, and
//     collection log ranks; and
//   - every task TaskMaster paid points for (tasks.js), of any kind.
// A task in both counts once, at the higher points, so All-time is never below Points. Both sides
// name a task the same way (its key). Levels, XP, and single log items, pets or pages from before
// joining don't count. Kept small, like tasks.js: it runs inside an upload.

import { CLOG_RANKS } from "../../web/knowledge-base.js";
import { POINTS } from "../../web/points.js";
import { QUEST_LENGTHS } from "./quest-lengths.js";

// Recipe for Disaster counts once, as the whole quest; the game also lists its ten parts.
const QUEST_PART = "Recipe for Disaster - ";

/** The points for `key`, or `other`. The key comes from an upload, so "constructor" is no key. */
const worth = (table, key, other = 0) => (Object.hasOwn(table, key) ? table[key] : other);

const PARTS = [
  function quests(profile, add) {
    for (const q of profile.quests ?? []) {
      if (q?.state !== "FINISHED" || typeof q.name !== "string" || q.name.startsWith(QUEST_PART)) continue;
      add(`quest:${q.name}`, worth(POINTS.quest, worth(QUEST_LENGTHS, q.name, null), POINTS.questUnknown));
    }
  },
  function diaries(profile, add) {
    for (const [region, tiers] of Object.entries(profile.diaries ?? {})) {
      for (const tier of Object.keys(POINTS.diary)) if (tiers?.[tier] === true) add(`diary:${region}:${tier}`, POINTS.diary[tier]);
    }
  },
  function combatTasks(profile, add) {
    for (const t of profile.combatAchievements?.tasks ?? []) {
      if (t?.done === true) add(`ca:${t.id}`, worth(POINTS.ca, t.tier));
    }
  },
  function combatTiers(profile, add) {
    const { points, thresholds } = profile.combatAchievements ?? {};
    for (const [tier, pts] of Object.entries(POINTS.caTier)) if (thresholds?.[tier] > 0 && points >= thresholds[tier]) add(`catier:${tier}`, pts);
  },
  function logRanks(profile, add) {
    CLOG_RANKS.forEach((rank, i) => { if (profile.collectionLog?.obtained >= rank.items) add(`clogrank:${rank.name}`, POINTS.logRank * (i + 1)); });
  },
];

/** What the profile alone shows finished: Map of task key -> points. A missing or odd part of it counts as nothing. */
export function finishedEver(profile) {
  const done = new Map();
  for (const part of PARTS) {
    const found = [];
    try {
      part(profile, (key, pts) => { if (pts > 0) found.push([key, pts]); });
    } catch { continue; }
    for (const [key, pts] of found) done.set(key, pts);
  }
  return done;
}

/** { pts, tasks } for `done` (finishedEver) and the tasks TaskMaster paid for ([[key, points]]) together, each task once. */
export function allTime(done, paid = []) {
  const all = new Map(done);
  for (const [key, pts] of paid) if (pts > 0) all.set(key, Math.max(all.get(key) ?? 0, pts));
  let pts = 0;
  for (const n of all.values()) pts += n;
  return { pts, tasks: all.size };
}
