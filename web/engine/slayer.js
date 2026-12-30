// The Slayer task card.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import {
  CONTENT_REQS, SLAYER_BOSSES, SLAYER_DEFAULT_KILLS_PER_HOUR, SLAYER_EFFORT_MINUTES, SLAYER_KILLS_PER_HOUR,
  WIKI_ATTEMPTS_PER_HOUR, WILDERNESS_MONSTERS,
} from "../knowledge-base.js";
import { analyse } from "./account.js";
import { theLog } from "./clog.js";
import { goalTitle } from "./goals.js";
import { cap, fmt } from "./numbers.js";
import { attemptTime, rateText, slayerPaceOf } from "./time.js";
import { norm } from "./wiki-data.js";

/** "under 5 minutes", "40 minutes", "1 h 45 min", rounded to 5 minutes. */
function fmtMinutes(m) {
  if (m < 5) return "under 5 minutes";
  const r = Math.round(m / 5) * 5;
  if (r < 60) return `${r} minutes`;
  const h = Math.floor(r / 60), min = r % 60;
  return min ? `${h} h ${min} min` : `${h} hour${h > 1 ? "s" : ""}`;
}

/**
 * The Slayer assignment the player has right now, as a standalone card (never one of the regular
 * picks): { title, detail, why, progress, effort, task, stored, wilderness } or null without a task.
 * Ties the task to unfinished combat achievements and collection log pages for the same monster.
 */
export function slayerTask(snap, goals = []) {
  const s = snap.slayer;
  const t = s?.task;
  // Name and amount are only known once the player has opened the Slayer rewards interface.
  const stored = s?.storage?.unlocked && s.storage.raw
    ? { name: s.storage.name ?? null, amount: s.storage.amount ?? null } : null;
  if (!t?.name || !(t.remaining > 0)) return stored ? { task: null, stored } : null;

  const done = Math.max(0, (t.initial ?? t.remaining) - t.remaining);
  const total = Math.max(t.initial ?? t.remaining, t.remaining);
  // "Abyssal demons" -> "abyssal demon", so it matches "Abyssal demon" pages and CA monsters.
  // Both sides are singularised the same way, so "Cerberus" still equals "Cerberus".
  const single = (x) => norm(x).replace(/ies$/, "y").replace(/(?<!s)s$/, "");
  const stem = single(t.name);
  const related = (name) => {
    const n = single(name);
    return n && (n === stem || n.includes(stem) || (n.length > 3 && stem.includes(n)));
  };

  const why = [];
  const cas = (snap.combatAchievements?.tasks ?? []).filter((c) => !c.done && c.monster !== "Other" && related(c.monster));
  if (cas.length) why.push(`${cas.length} unfinished combat achievement${cas.length > 1 ? "s" : ""} here: ${cas.slice(0, 2).map((c) => c.name).join(", ")}${cas.length > 2 ? "…" : ""}`);
  const pages = Object.entries(snap.collectionLog?.pages ?? {}).filter(([name, p]) => related(name) && p.items.some((i) => !(i.quantity > 0)));
  for (const [name, p] of pages.slice(0, 2)) {
    const missing = p.items.filter((i) => !(i.quantity > 0)).length;
    why.push(`${missing} slot${missing > 1 ? "s" : ""} still open on ${theLog(name)}`);
  }
  const lvl = snap.skills?.slayer?.level ?? 1;
  const goal = goals.find((g) => (g.type === "skill" && g.skill === "slayer" && lvl < g.level) || (g.type === "xp" && g.skill === "slayer"));
  if (goal) why.push(`Moves your goal "${goalTitle(goal)}" forward`);
  if (s.streak) why.push(`${s.streak}-task streak${s.points != null ? ` · ${fmt(s.points)} Slayer points` : ""}`);

  // Your own pace on this task first; then a boss task's wiki rate; else TaskMaster's rough guess,
  // labelled so.
  const mine = slayerPaceOf(snap, t.name);
  const wikiBoss = !mine && t.boss ? Object.keys(WIKI_ATTEMPTS_PER_HOUR).find((k) => norm(k) === norm(t.name)) : null;
  const wiki = wikiBoss ? attemptTime(wikiBoss) : null;
  const perHour = mine ? mine.perHour : wiki ? 60 / wiki.minutes : SLAYER_KILLS_PER_HOUR[String(t.name).toLowerCase()]
    ?? (t.boss ? SLAYER_DEFAULT_KILLS_PER_HOUR.boss : SLAYER_DEFAULT_KILLS_PER_HOUR.task);
  const minutesLeft = (t.remaining / perHour) * 60;
  const timeLine = mine ? `About ${fmtMinutes(minutesLeft)} of killing left at your pace (${mine.perHour} kills an hour, from your last ${mine.kills} kills)`
    : wiki ? `About ${fmtMinutes(minutesLeft)} of killing left at ${rateText(wiki)} (OSRS Wiki money making guide)`
    : `Roughly ${fmtMinutes(minutesLeft)} of killing left (TaskMaster's rough guess: ${Math.round(perHour)} kills an hour)`;

  // Bosses that also count for this task, each with what still locks it (empty when open).
  const a = analyse(snap);
  const bosses = t.boss ? [] : (SLAYER_BOSSES[String(t.name).toLowerCase()] ?? []).map((b) => {
    const req = CONTENT_REQS.find((r) => r.match.test(b.name)) ?? {};
    const needs = [
      ...(req.quests ?? []).filter((q) => !a.done(q)),
      ...a.missingReqs({ ...req.skills, ...b.skills }).map((x) => `${x.level} ${cap(x.skill)}`),
    ];
    return { name: b.name, needs, wilderness: WILDERNESS_MONSTERS.has(b.name) };
  });

  return {
    task: t,
    bosses,
    title: `${t.boss ? "Slayer boss task" : "Slayer task"}: ${t.remaining} ${t.name} left`,
    detail: `${done}/${total} killed${t.location ? ` in ${t.location}` : ""}. ${timeLine}.`,
    timeGuess: !mine && !wiki,
    why,
    progress: total ? done / total : null,
    minutesLeft,
    // By estimated time, not kill count: 150 Rockslugs is minutes, 150 Gargoyles over an hour.
    effort: minutesLeft <= SLAYER_EFFORT_MINUTES.Quick ? "Quick" : minutesLeft <= SLAYER_EFFORT_MINUTES.Medium ? "Medium" : "Long",
    wilderness: !!t.wilderness,
    stored,
    meta: { monster: t.name, skill: "slayer" },
  };
}
