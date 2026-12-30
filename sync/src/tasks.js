// Which of the tasks TaskMaster gave a player are finished, for the opt-in hiscores.
//
// The tasks are what the website saved for the player: the suggestions on each list, the pinned
// route's quests and diary tiers, and their goals. What each pays is worked out here (worth.js),
// not taken from what was saved. Whether one is done is judged from the uploaded profile, by the same rules as
// the plugin (PickProgress.java) and the website (goalProgress in web/recommender.js). Kept small:
// it runs inside an upload, on the free Workers plan's 10 ms of CPU.

import { CLOG_RANKS } from "../../web/knowledge-base.js";
import { progressOf } from "./progress.js";
import { bundleTasks, pageItems, reachesTier, taskWorth } from "./worth.js";

export const MAX_TASK_POINTS = 500;

/** Points as sent by the website: a whole number from 0 to MAX_TASK_POINTS, else 0. */
export const cleanTaskPoints = (n) => (Number.isInteger(n) && n > 0 ? Math.min(n, MAX_TASK_POINTS) : 0);

/** A goal as a task: { key } for one the key says it all, { names } for log items by name, or null. */
function goalTask(g) {
  switch (g?.type) {
    case "skill": return { key: `lvl:${g.skill}:${g.level}` };
    case "xp": return { key: `xp:${g.skill}:${g.xp}` };
    case "quest": return { key: `quest:${g.quest}` };
    case "diary": return { key: `diary:${g.region}:${g.tier}` };
    case "ca": return { key: `catier:${g.tier}` };
    case "catask": return { key: `ca:${g.task}` };
    case "cabundle": return { key: `cabundle:${g.monster}|${g.tier}` };
    case "clog": return { key: `clogpage:${g.page}` };
    case "pet": return { names: [g.pet] };
    case "item": return { names: [g.item] };
    case "family": return Array.isArray(g.items) ? { names: g.items } : null;
    default: return null; // ticked by hand, or bank supplies: never counted
  }
}

/** Every task with points in the saved picks and goals: [{ key | names, pts }]. The points are what the website sent. */
export function listedTasks(picks, goals) {
  const out = [];
  const add = (task, pts) => { if (task && pts > 0) out.push({ ...task, pts }); };
  for (const p of Object.values(picks?.tiers ?? {}).flat()) {
    if (!p?.id || p.id.startsWith("goal:")) continue; // goals: below
    if (p.id.startsWith("clogfam:")) add(goalTask(p.goal), p.pts);
    else add({ key: p.id.replace(/^pet:/, "clog:") }, p.pts);
  }
  for (const s of picks?.route?.steps ?? []) add({ key: s.key }, s.pts);
  const worth = picks?.goalPts ?? {};
  for (const g of goals ?? []) if (Object.hasOwn(worth, g?.id)) add(goalTask(g), worth[g.id]);
  return out;
}

/**
 * The listed tasks the profile shows finished: Map of task key -> what it pays (worth.js), only those the
 * game has. The same thing listed twice counts once, at its higher points. "Any missing elegant piece"
 * counts per piece logged. `progress`: progressOf(profile).
 */
export function finishedTasks(tasks, profile, progress = progressOf(profile)) {
  const done = new Map();
  const ids = itemIds(profile);
  const add = (key, sent) => {
    const pts = taskWorth(key, sent);
    if (pts > 0 && pts > (done.get(key) ?? 0) && isDone(key, progress)) done.set(key, pts);
  };
  for (const t of tasks) {
    // Some items share a name (recoloured sets): any of them is the item, each its own slot.
    if (t.names) for (const n of t.names) for (const id of ids().get(String(n).toLowerCase()) ?? []) add(`clog:${id}`, t.pts);
    else add(t.key, t.pts);
  }
  return done;
}

/** The collection log's items: name -> ids. Built when first asked for. */
function itemIds(profile) {
  let index = null;
  return () => {
    if (index) return index;
    index = new Map();
    for (const page of Object.values(profile?.collectionLog?.pages ?? {})) {
      for (const i of Array.isArray(page?.items) ? page.items : []) {
        const name = String(i?.name).toLowerCase();
        if (!index.has(name)) index.set(name, new Set());
        index.get(name).add(i?.id);
      }
    }
    return index;
  };
}

/** Whether this progress (progress.js) shows the task done. What a boss's bundle or a log page holds comes from our own lists. */
export function isDone(key, progress) {
  const at = key.indexOf(":");
  const rest = key.slice(at + 1);
  const cut = rest.lastIndexOf(":");
  const [head, last] = [rest.slice(0, cut), rest.slice(cut + 1)];
  switch (key.slice(0, at)) {
    case "lvl": return progress.skills[head]?.level >= Number(last);
    case "xp": return progress.skills[head]?.xp >= Number(last);
    case "quest": return progress.quests.has(rest);
    case "diary": return progress.diaries[head]?.[last] === true;
    case "ca": return progress.combat.has(Number(rest));
    case "cabundle": {
      const bar = rest.lastIndexOf("|");
      return !!bundleTasks(rest.slice(0, bar), rest.slice(bar + 1))?.every((id) => progress.combat.has(id));
    }
    case "catier": return reachesTier(rest, progress.combat, progress.tiers);
    case "clog": return progress.owned.has(Number(rest));
    case "clogpage": return !!pageItems(rest)?.every((id) => progress.owned.has(id));
    case "clogrank": return progress.logged >= CLOG_RANKS.find((r) => r.name === rest)?.items;
    default: return false;
  }
}
