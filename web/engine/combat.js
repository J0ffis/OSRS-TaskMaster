// Suggestions: combat achievements, and the plan for a reward tier.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CA_TIERS, CA_TIER_POINTS, CA_TYPES, MONSTER_EFFORT, WILDERNESS_MONSTERS } from "../knowledge-base.js";
import { analyse } from "./account.js";
import { EFFORTS } from "./clog.js";
import { cap, fmt } from "./numbers.js";
import { attemptTime, attemptsTimeText, hoursToEffort, killCountOf } from "./time.js";
import { lockOf, regionLock } from "./wiki-data.js";

/** The game's own Combat Achievement points for these tasks (not TaskMaster's: points.js). */
export const caPoints = (tasks) => tasks.reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 1), 0);

/** "409 Combat Achievement points to go until the Master reward tier", or null once every tier is reached. */
const caNextLine = (a) => (a.caNext ? `${a.caNext.gap} Combat Achievement point${a.caNext.gap === 1 ? "" : "s"} to go until the ${a.caNext.tier} reward tier` : null);

export function combatCandidates(snap, a) {
  const out = [];
  const ca = snap.combatAchievements ?? {};
  const tasks = (ca.tasks ?? []).filter((t) => !t.done);
  if (!ca.tasks?.length) {
    if (a.caNext) out.push({
      id: "ca:points", category: "combat", title: `Reach the ${a.caNext.tier} CA tier`,
      detail: `${a.caNext.gap} more points needed.`, why: ["Combat achievement rewards unlock at each tier"],
      progress: (ca.points ?? 0) / a.caNext.need, effort: "Medium", base: 30, meta: {},
    });
    return out;
  }
  // Bundles: "finish every Easy task at Royal Titans", one tier harder than a single task.
  const bundles = {};
  for (const t of tasks) (bundles[`${t.monster}|${t.tier}`] ??= []).push(t);
  for (const [key, list] of Object.entries(bundles)) {
    if (list.length < 2) continue; // a single task is already its own suggestion
    const [monster, tier] = key.split("|");
    if (monster === "Other") continue;
    const all = ca.tasks.filter((t) => t.monster === monster && t.tier === tier);
    const doneHere = all.length - list.length;
    const tierIdx = CA_TIERS.indexOf(tier);
    const taskEffort = tierIdx <= 1 ? 0 : tierIdx <= 3 ? 1 : 2;
    const pts = caPoints(list);
    out.push({
      id: `cabundle:${key}`,
      category: "combat",
      title: `Finish every ${tier} task at ${monster}`,
      // Task names are titles ("Let them fight"), so quote them to keep a list of them readable.
      detail: "Tasks: " + list.slice(0, 3).map((t) => `“${t.name}”`).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : ""),
      why: [`${list.length} ${tier} tasks left`, caNextLine(a)].filter(Boolean),
      caPts: pts,
      progress: doneHere / all.length,
      counter: `${doneHere}/${all.length} tasks`,
      effort: MONSTER_EFFORT[monster] ?? EFFORTS[Math.min(2, taskEffort + 1)],
      group: monster,
      base: 36 + Math.min(20, pts * 2) - tierIdx * 8,
      meta: { monster, tier },
    });
  }
  // One suggestion per unfinished task.
  for (const t of tasks) {
    const tierIdx = CA_TIERS.indexOf(t.tier);
    const pts = CA_TIER_POINTS[t.tier] ?? 1;
    const tierStats = a.caByTier[t.tier];
    const kills = killCountOf(snap, t.monster);
    const why = [`${/^[AEIOU]/.test(t.tier) ? "An" : "A"} ${t.tier} task`];
    if (a.caNext) why.push(caNextLine(a));
    // Kill-count tasks ("Kill Vorkath 50 times") track kills; any other task shows how much of
    // its tier is done, so the bar always says what it measures.
    const kp = caKillProgress(t, snap);
    if (kills != null && !kp) why.push(`You already have ${fmt(kills)} kills here`);
    const bar = kp ? killBar(kp)
      : tierStats?.total ? { progress: tierStats.done / tierStats.total, counter: `${tierStats.done}/${tierStats.total} ${t.tier} tasks` }
      : { progress: null };
    // Kill-count tasks: time for the kills left, and the tier is the harder of the task's tier and
    // that time (50 Vorkath kills isn't a quick win just because the task is Medium).
    const tierEffort = tierIdx <= 1 ? "Quick" : tierIdx <= 3 ? "Medium" : "Long";
    const est = kp ? killHours(kp, t.monster, snap) : null;
    if (est) why.push(est.line);
    const effort = MONSTER_EFFORT[t.monster]
      ?? (est ? EFFORTS[Math.max(EFFORTS.indexOf(tierEffort), EFFORTS.indexOf(hoursToEffort(est.hours)))] : tierEffort);
    out.push({
      id: `ca:${t.id}`,
      category: "combat",
      title: `${t.name}`,
      detail: `${t.monster === "Other" ? "" : `${t.monster}: `}${t.description}`,
      why,
      caPts: pts,
      ...bar,
      effort,
      group: t.monster,
      base: 40 + pts * 2 - tierIdx * 9 + (kills != null ? 10 : 0) + (t.monster === "Other" ? -10 : 0),
      meta: { monster: t.monster, tier: t.tier, task: t.id, taskName: t.name },
    });
  }
  return out;
}

// Tasks that need N kills within one trip, in a row, or under conditions aren't counted by the
// overall kill count, so they get no kill bar.
const NOT_CUMULATIVE = /\b(in (one|a single) (trip|run|kill|attempt)|in a row|without|in under|within|at once|before|while|using only|solo)\b/i;

/** A boss as the Combat tab's search names it. */
const bossLabel = (t) => (isGeneralCa(t.monster) ? "Tasks not tied to a boss" : t.monster);
const typeLabel = (type) => `${CA_TYPES[type]} tasks`;

/** What the search suggests: the kinds of task, then every boss A to Z with the general tasks last. */
export function caSearchOptions(tasks) {
  const general = tasks.some((t) => isGeneralCa(t.monster));
  return [...Object.keys(CA_TYPES).filter((k) => tasks.some((t) => String(t.type) === k)).map(typeLabel),
    ...[...new Set(tasks.filter((t) => !isGeneralCa(t.monster)).map(bossLabel))].sort((a, b) => a.localeCompare(b)),
    ...(general ? [bossLabel({})] : [])];
}

/** The kind of task typed ("speed", "speed tasks", "kc", "kill"...): its number, or null. Part of a word counts from 3 letters. */
function typedKind(text) {
  const t = text.replace(/\s*tasks?$/, "").replace(/[\s-]/g, "").replace(/s$/, "");
  if (t === "kc") return 3;
  const hit = t.length >= 3 && Object.entries(CA_TYPES).find(([, name]) => name.replace(" ", "").toLowerCase().startsWith(t));
  return hit ? Number(hit[0]) : null;
}

/**
 * The combat achievements for what was typed on the Combat tab: those of the bosses whose name contains it, and
 * those of the kind it names. `noKinds`: a kind was typed, but the profile doesn't say any task's.
 */
export function caSearch(tasks, typed) {
  const text = String(typed ?? "").trim().toLowerCase();
  if (!text) return { tasks, noKinds: false };
  const type = typedKind(text);
  return {
    tasks: tasks.filter((t) => bossLabel(t).toLowerCase().includes(text) || (type != null && t.type === type)),
    noKinds: type != null && !tasks.some((t) => t.type != null),
  };
}

/**
 * For a combat achievement that asks for a number of kills ("Kill Vorkath 50 times"):
 * { need, have }, where `have` is the synced kill count or null when it hasn't synced.
 * Null for any other kind of task.
 */
export function caKillProgress(task, snap) {
  const d = String(task?.description ?? "");
  // "open": chest tasks ("Open the Barrows chest 10 times", "Open the Reward Chest 5 times").
  if (!/\b(kill|defeat|complete|subdue|finish|loot|open)\b/i.test(d) || NOT_CUMULATIVE.test(d)) return null;
  const m = d.match(/\b(\d[\d,]*)\s+times\b/i);
  const need = m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
  if (!need || need < 2) return null;
  return { need, have: killCountOf(snap, task.monster) };
}

/**
 * Time for the kills a kill-count task still needs: kills left at attemptTime's rate (the wiki's,
 * or a labelled rough guess). Null when there's nothing to go on or the kills are done.
 * { hours, guess, line }.
 */
function killHours({ need, have }, monster, snap) {
  const t = attemptTime(monster, snap.collectionLog?.pages?.[monster]?.tab, null, snap);
  if (!t) return null;
  const left = have == null ? need : need - have;
  if (left <= 0) return null;
  const what = ` for the ${left.toLocaleString()} kill${left === 1 ? "" : "s"} ${have == null ? "needed" : "left"}`;
  return { hours: left * t.minutes / 60, guess: t.guess, line: cap(attemptsTimeText(left, t, what)) };
}

/** Bar and counter for a kill-count task. */
export function killBar({ need, have }) {
  if (have == null) return { progress: 0, counter: `?/${need} kills`, counterTip: "Kill count not synced yet. Check it in-game, or sync after your next kill." };
  return {
    progress: Math.min(1, have / need),
    counter: `${Math.min(have, need).toLocaleString()}/${need.toLocaleString()} kills`,
    counterTip: have >= need ? `${have.toLocaleString()} kills: past the target, so sync again (or mark it done) once it shows complete in-game.` : `${(need - have).toLocaleString()} kills to go`,
  };
}

/** Every Combat Achievement point in the game, from the profile's own tasks. Null when they can't add up (none listed, or fewer than the player has). */
export function caPointsTotal(snap) {
  const total = caPoints(snap.combatAchievements?.tasks ?? []);
  return total > 0 && total >= (snap.combatAchievements?.points ?? 0) ? total : null;
}

/**
 * The Combat Achievement points the player would have with these goals done: { points, tier, next: { tier, gap } | null },
 * or null when they add none. A task two goals cover counts once, and finished ones don't count again. A goal for a
 * reward tier means having its points, however they're earned: it lifts the result to them, rather than adding to
 * the tasks chosen for it.
 */
export function caPointsAfter(snap, goals) {
  const ca = snap.combatAchievements ?? {};
  const now = ca.points ?? 0;
  const tasks = new Set(goals.flatMap((g) => goalTasks(g, snap)));
  const wanted = goals.filter((g) => g.type === "ca").map((g) => ca.thresholds?.[g.tier] ?? 0);
  const points = Math.max(now + caPoints([...tasks]), ...wanted);
  if (points <= now) return null;
  const { caRank, caNext } = analyse({ ...snap, combatAchievements: { ...ca, points } });
  return { points, tier: caRank, next: caNext && { tier: caNext.tier, gap: caNext.gap } };
}

/** The unfinished combat achievements a goal names: one task, a tier of them at a boss, or a boss's up to a tier. */
export function goalTasks(g, snap) {
  if (g.type === "caboss") return caBossTasks(snap, g.monster, g.tier);
  if (g.type !== "catask" && g.type !== "cabundle") return [];
  return (snap.combatAchievements?.tasks ?? []).filter((t) => !t.done
    && (g.type === "catask" ? t.id === g.task : t.monster === g.monster && t.tier === g.tier));
}

// Pick a reward tier to reach, then the bosses whose tasks get you there. Tasks count up to a tier
// (by default the one you're aiming for), so "Elite" plans with Easy to Elite tasks only.

/** A goal the tier planner made for a tier: a boss's tasks, or a single task picked for it. */
export const isCaPlanPart = (g) => g.type === "caboss" || (g.type === "catask" && !!g.forTier);

/** "Other" and "None" tasks aren't tied to one boss. */
export const isGeneralCa = (m) => !m || m === "Other" || m === "None";

/** A boss's tasks of `maxTier` or easier: unfinished ones, or all of them with `all`. */
export function caBossTasks(snap, monster, maxTier, all = false) {
  const top = CA_TIERS.indexOf(maxTier);
  const general = isGeneralCa(monster);
  return (snap.combatAchievements?.tasks ?? []).filter((t) => (all || !t.done)
    && (general ? isGeneralCa(t.monster) : t.monster === monster)
    && CA_TIERS.indexOf(t.tier) <= top && CA_TIERS.indexOf(t.tier) >= 0);
}

/** Rough work per task by tier, for ordering bosses by points per effort. Never shown. */
const CA_TASK_COST = { Easy: 1, Medium: 1.6, Hard: 2.6, Elite: 4.2, Master: 7, Grandmaster: 11 };

/** Work for taking on a boss at all (gear, travel, learning it): fewer bosses with more tasks win. */
const CA_BOSS_COST = 3;

/** A boss's effort from its hardest task left: like the single-task cards. */
export function caBossEffort(tasks) {
  const top = Math.max(-1, ...tasks.map((t) => CA_TIERS.indexOf(t.tier)));
  return top <= 1 ? (tasks.length > 6 ? "Medium" : "Quick") : top <= 3 ? (tasks.length > 8 ? "Long" : "Medium") : "Long";
}

/**
 * caTierPlan(snap, tier, { maxTier = tier }) -> the bosses with points towards a reward tier:
 *   { tier, maxTier, need, have, gap, reached, available,
 *     bosses: [{ monster, general, tasks, points, byTier: {Easy: n, ..}, effort, efficiency,
 *               locked: { needs, goals } | null, wilderness }],
 *     suggested: [monster, ..] }
 * `need` is the tier's threshold, `gap` the points still to earn. `bosses` are best value first
 * (points per unit of work, open ones before locked ones). `suggested` is the fewest of them, in
 * that order, whose points cover the gap; all of them when they can't (see `available`), and
 * none once the tier is reached.
 */
export function caTierPlan(snap, tier, { maxTier = tier } = {}) {
  const a = analyse(snap);
  const ca = snap.combatAchievements ?? {};
  const need = ca.thresholds?.[tier] ?? 0;
  const have = ca.points ?? 0;
  const gap = Math.max(0, need - have);
  const names = new Set();
  for (const t of ca.tasks ?? []) if (!t.done) names.add(isGeneralCa(t.monster) ? "Other" : t.monster);
  const bosses = [];
  for (const monster of names) {
    const tasks = caBossTasks(snap, monster, maxTier);
    if (!tasks.length) continue;
    const points = caPoints(tasks);
    const work = tasks.reduce((n, t) => n + (CA_TASK_COST[t.tier] ?? 4), 0);
    const byTier = {};
    for (const t of tasks) byTier[t.tier] = (byTier[t.tier] ?? 0) + 1;
    const general = isGeneralCa(monster);
    const lock = general ? null : lockOf({ meta: { monster } }, a);
    const rb = general ? null : regionLock(snap, { monster });
    bosses.push({
      monster, general, tasks, points, byTier, effort: caBossEffort(tasks),
      efficiency: points / (work + CA_BOSS_COST),
      locked: lock ? { needs: lock.needs, goals: lock.goals } : rb ? { needs: [`the ${rb.missing.join(rb.either ? " or " : ", ")} region`], goals: [], region: true } : null,
      wilderness: WILDERNESS_MONSTERS.has(monster),
    });
  }
  bosses.sort((x, y) => Number(!!x.locked) - Number(!!y.locked) || Number(x.general) - Number(y.general)
    || y.efficiency - x.efficiency || y.points - x.points || x.monster.localeCompare(y.monster));
  const available = bosses.reduce((n, b) => n + b.points, 0);
  const suggested = [];
  if (gap && available < gap) suggested.push(...bosses.map((b) => b.monster));
  else if (gap) {
    let sum = 0;
    for (const b of bosses) {
      if (sum >= gap) break;
      suggested.push(b.monster);
      sum += b.points;
    }
    // Drop picks the others cover anyway, cheapest-value first, so the list stays short.
    for (const m of [...suggested].reverse()) {
      const b = bosses.find((x) => x.monster === m);
      if (sum - b.points >= gap) { suggested.splice(suggested.indexOf(m), 1); sum -= b.points; }
    }
  }
  return { tier, maxTier, need, have, gap, reached: need > 0 && have >= need, available, bosses, suggested };
}
