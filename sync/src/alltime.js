// The hiscores' All-time points: the full total, from before a player joined and since. That is
//   - what the uploaded profile shows finished, whenever that was, of the tasks the game has and at our
//     own points (worth.js): quests, diary tiers, combat tasks and their reward tiers, and
//     collection log ranks; and
//   - every task TaskMaster paid points for (tasks.js), of any kind.
// A task in both counts once, at the higher points, so All-time is never below Points. Both sides
// name a task the same way (its key). Levels, XP, and single log items, pets or pages from before
// joining don't count. Kept small, like tasks.js: it runs inside an upload.

import { CLOG_RANKS, CA_TIERS } from "../../web/knowledge-base.js";
import { POINTS } from "../../web/points.js";
import { DIARY_REGIONS } from "./game-tasks.js";
import { progressOf } from "./progress.js";
import { isDone } from "./tasks.js";
import { taskWorth } from "./worth.js";

/** The diary tiers, reward tiers and log ranks: few enough to ask about each. */
const FIXED = [
  ...DIARY_REGIONS.flatMap((region) => Object.keys(POINTS.diary).map((tier) => `diary:${region}:${tier}`)),
  ...CA_TIERS.map((tier) => `catier:${tier}`),
  ...CLOG_RANKS.map((rank) => `clogrank:${rank.name}`),
].map((key) => [key, taskWorth(key)]);

/** What the profile alone shows finished, of the tasks the game has: Map of task key -> points. An odd or missing part of it counts as nothing. */
export function finishedEver(profile, progress = progressOf(profile)) {
  const done = new Map();
  const add = (key) => { const pts = taskWorth(key); if (pts > 0) done.set(key, pts); };
  for (const name of progress.quests) add(`quest:${name}`);
  for (const id of progress.combat) add(`ca:${id}`);
  for (const [key, pts] of FIXED) if (isDone(key, progress)) done.set(key, pts);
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
