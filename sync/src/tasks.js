// Which of the tasks TaskMaster gave a player are finished, for the opt-in hiscores.
//
// The tasks are what the website saved for the player: the suggestions on each list, the pinned
// route's quests and diary tiers, and their goals, each with the points the website shows for it
// (web/points.js). Whether one is done is judged from the uploaded profile, by the same rules as
// the plugin (PickProgress.java) and the website (goalProgress in web/recommender.js). Kept small:
// it runs inside an upload, on the free Workers plan's 10 ms of CPU.

import { CLOG_RANKS } from "../../web/knowledge-base.js";
import { isQuestPart } from "../../web/points.js";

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

/** Every task with points in the saved picks and goals: [{ key | names, pts }]. */
export function listedTasks(picks, goals) {
  const out = [];
  // A list saved before the parts of Recipe for Disaster were worth nothing may still give them points.
  const part = (key) => !!key?.startsWith("quest:") && isQuestPart(key.slice(6));
  const add = (task, pts) => { if (task && pts > 0 && !part(task.key)) out.push({ ...task, pts }); };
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
 * The listed tasks the profile shows finished: Map of task key -> points. The same thing listed
 * twice counts once, at its higher points. "Any missing elegant piece" counts per piece logged.
 */
export function finishedTasks(tasks, profile) {
  const done = new Map();
  const add = (key, pts) => done.set(key, Math.max(done.get(key) ?? 0, pts));
  const log = logIndex(profile);
  for (const t of tasks) {
    try {
      if (t.names) {
        for (const n of t.names) {
          // Some items share a name (recoloured sets): any of them is the item, each its own slot.
          for (const id of log().ids.get(String(n).toLowerCase()) ?? []) if (log().owned.has(id)) add(`clog:${id}`, t.pts);
        }
      } else if (isDone(t.key, profile, log)) add(t.key, t.pts);
    } catch { /* a profile shape this version doesn't know: not done */ }
  }
  return done;
}

/** The collection log by item: name -> ids, and the ids obtained. Built when first asked for. */
function logIndex(profile) {
  let index = null;
  return () => {
    if (index) return index;
    const ids = new Map(), owned = new Set();
    for (const page of Object.values(profile?.collectionLog?.pages ?? {})) {
      for (const i of page?.items ?? []) {
        const name = String(i.name).toLowerCase();
        if (!ids.has(name)) ids.set(name, new Set());
        ids.get(name).add(i.id);
        if (i.quantity > 0) owned.add(i.id);
      }
    }
    for (const [id, n] of Object.entries(profile?.collectionLog?.items ?? {})) if (n > 0) owned.add(Number(id));
    return (index = { ids, owned });
  };
}

function isDone(key, profile, log) {
  const at = key.indexOf(":");
  const rest = key.slice(at + 1);
  const cut = rest.lastIndexOf(":");
  const [head, last] = [rest.slice(0, cut), rest.slice(cut + 1)];
  const caTasks = () => profile.combatAchievements?.tasks ?? [];
  switch (key.slice(0, at)) {
    case "lvl": return profile.skills?.[head]?.level >= Number(last);
    case "xp": return profile.skills?.[head]?.xp >= Number(last);
    case "quest": return (profile.quests ?? []).some((q) => q.name === rest && q.state === "FINISHED");
    case "diary": return profile.diaries?.[head]?.[last] === true;
    case "ca": return caTasks().some((t) => t.id === Number(rest) && t.done === true);
    case "cabundle": {
      const bar = rest.lastIndexOf("|");
      const list = caTasks().filter((t) => t.monster === rest.slice(0, bar) && t.tier === rest.slice(bar + 1));
      return list.length > 0 && list.every((t) => t.done === true);
    }
    case "catier": {
      const need = profile.combatAchievements?.thresholds?.[rest];
      return need > 0 && profile.combatAchievements.points >= need;
    }
    case "clog": return log().owned.has(Number(rest));
    case "clogpage": {
      const items = profile.collectionLog?.pages?.[rest]?.items ?? [];
      return items.length > 0 && items.every((i) => log().owned.has(i.id));
    }
    case "clogrank": {
      const need = CLOG_RANKS.find((r) => r.name === rest)?.items;
      return need > 0 && profile.collectionLog?.obtained >= need;
    }
    default: return false;
  }
}
