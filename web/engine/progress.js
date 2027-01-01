// Progress between visits: marked by hand, since last time, and what is missing or can't be right in a profile.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CA_TIER_POINTS } from "../knowledge-base.js";
import { DIARY_TIERS, petInfo } from "./account.js";
import { goalProgress, goalTitle } from "./goals.js";
import { cap, fmt, xpForLevel } from "./numbers.js";
import { QUEST_REQS, questPointsOf } from "./wiki-data.js";

/**
 * The snapshot with progress the player marked by hand laid over it, for players who don't sync
 * after every session. `marks` is { quests: { name: time }, diaries: { "Region|tier": time },
 * ca: { taskId: time } }, times in ms. Returns a new object, so every per-snapshot memo rebuilds,
 * or the snapshot itself when nothing is marked. Quest points aren't added: the profile doesn't
 * say how many each quest gives, so they update on the next sync.
 */
export function applyManual(snap, marks) {
  const q = marks?.quests ?? {}, d = marks?.diaries ?? {}, c = marks?.ca ?? {};
  if (!Object.keys(q).length && !Object.keys(d).length && !Object.keys(c).length) return snap;
  const out = { ...snap };
  out.quests = (snap.quests ?? []).map((x) => (q[x.name] && x.state !== "FINISHED" ? { ...x, state: "FINISHED", manual: true } : x));
  out.diaries = Object.fromEntries(Object.entries(snap.diaries ?? {}).map(([region, tiers]) =>
    [region, { ...tiers, ...Object.fromEntries(DIARY_TIERS.filter((t) => d[`${region}|${t}`]).map((t) => [t, true])) }]));
  const ca = snap.combatAchievements;
  if (ca?.tasks) {
    let extra = 0;
    const tasks = ca.tasks.map((t) => {
      if (t.done || !c[t.id]) return t;
      extra += CA_TIER_POINTS[t.tier] ?? 0;
      return { ...t, done: true, manual: true };
    });
    out.combatAchievements = { ...ca, tasks, points: (ca.points ?? 0) + extra };
  }
  return out;
}

/**
 * What a profile knows of the collection log: { count, seen }. `count`: the slots logged, or null when the game
 * hadn't sent it yet (a 0 beside logged items, or with no total). `seen`: whether it knows which items those are:
 * the plugin finds out when the log is opened, on each PC. Less than half of them isn't knowing.
 */
function logKnown(log) {
  const ids = new Set();
  for (const p of Object.values(log?.pages ?? {})) for (const i of p?.items ?? []) if (i?.quantity > 0) ids.add(i.id);
  for (const [id, n] of Object.entries(log?.items ?? {})) if (n > 0) ids.add(Number(id));
  const count = log?.obtained > 0 || (log?.obtained === 0 && log.total > 0 && !ids.size) ? log.obtained : null;
  return { count, seen: count === null ? ids.size > 0 : ids.size * 2 >= count };
}

/** Totals a copy can't have had: a 0 from before the game had sent the real one (older copies hold them). */
const NEW_ACCOUNT_XP = 1e6; // with more than this, nothing at all in the log is taken for not read
function withoutFalseZeros(prev, now) {
  const clog = prev.clog === 0 && (prev.pets > 0 || prev.xp > NEW_ACCOUNT_XP) ? null : prev.clog;
  // Pets are log slots too: from none, no more of them can be new than slots are.
  const pets = prev.pets === 0 && now.pets > Math.max(1, clog == null ? 0 : now.clog - clog) ? null : prev.pets;
  return { ...prev, clog, pets, caDone: prev.caDone === 0 && prev.caPoints > 0 ? null : prev.caDone };
}

/**
 * Slayer tasks finished since `prev`, by the plugin's own count. Each PC keeps its own, so where the list of the
 * latest ones (with their times) reaches back far enough, no more than it shows.
 */
const SLAYER_LIST = 20; // the most the plugin keeps
function slayerSince(slayer, prev) {
  const rise = slayer.tasksDone - prev.slayerDone;
  const list = (slayer.finished ?? []).filter((f) => f?.at > 0);
  const since = list.filter((f) => f.at > (prev.syncedAt ?? 0)).length;
  return list.length && (list.length < SLAYER_LIST || since < list.length) ? Math.min(rise, since) : rise;
}

/**
 * A small copy of a profile, kept by the page between syncs: levels, quests and diaries (for
 * "Within reach") plus totals and the goals already done (for "Since last time").
 */
export function compactProfile(snap, goals = []) {
  const tasks = snap.combatAchievements?.tasks ?? [];
  const log = logKnown(snap.collectionLog);
  return {
    syncedAt: snap.syncedAt ?? 0,
    skills: Object.fromEntries(Object.entries(snap.skills ?? {}).map(([k, v]) => [k, v.level])),
    xp: Object.values(snap.skills ?? {}).reduce((n, v) => n + (v.xp ?? 0), 0),
    quests: Object.fromEntries((snap.quests ?? []).map((q) => [q.name, q.state])),
    diaries: snap.diaries ?? {},
    clog: log.count,
    caPoints: snap.combatAchievements?.points ?? null,
    caDone: tasks.length ? tasks.filter((t) => t.done).length : null,
    pets: log.seen && petInfo(snap).pets.length ? petInfo(snap).owned : null,
    slayerDone: snap.slayer?.tasksDone ?? null,
    slayerStreak: snap.slayer?.streak ?? null,
    goalsDone: goals.filter((g) => goalProgress(g, snap).done).map((g) => g.id),
  };
}

/**
 * What changed between the previous sync (`last`, a compactProfile) and this one:
 * [{ kind, text, detail? }] in a fixed order, empty when nothing did. Totals missing from an
 * older saved copy are skipped rather than guessed.
 */
export function sinceLast(snap, last, goals = []) {
  if (!last) return [];
  const now = compactProfile(snap, goals);
  const prev = withoutFalseZeros(last, now);
  const out = [];
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const ups = Object.entries(now.skills)
    .filter(([k, lvl]) => prev.skills?.[k] != null && lvl > prev.skills[k])
    .map(([k, lvl]) => ({ skill: k, from: prev.skills[k], to: lvl }))
    .sort((x, y) => y.to - y.from - (x.to - x.from));
  if (ups.length) {
    const levels = ups.reduce((n, u) => n + u.to - u.from, 0);
    out.push({
      kind: "levels",
      text: `+${plural(levels, "level")}`,
      detail: ups.map((u) => `${cap(u.skill)} ${u.from} → ${u.to}`).join(", "),
    });
  }
  if (prev.xp != null && now.xp > prev.xp) out.push({ kind: "xp", text: `+${fmt(now.xp - prev.xp)} XP` });
  const quests = Object.entries(now.quests).filter(([q, st]) => st === "FINISHED" && prev.quests?.[q] != null && prev.quests[q] !== "FINISHED").map(([q]) => q);
  if (quests.length) out.push({ kind: "quests", text: plural(quests.length, "quest"), detail: quests.join(", ") });
  const tiers = [];
  for (const [region, t] of Object.entries(now.diaries)) {
    for (const [tier, done] of Object.entries(t ?? {})) if (done && prev.diaries?.[region] && !prev.diaries[region][tier]) tiers.push(`${region} ${cap(tier)}`);
  }
  if (tiers.length) out.push({ kind: "diaries", text: plural(tiers.length, "diary tier"), detail: tiers.join(", ") });
  if (prev.caDone != null && now.caDone > prev.caDone) {
    out.push({ kind: "combat", text: plural(now.caDone - prev.caDone, "combat achievement"), detail: `+${now.caPoints - (prev.caPoints ?? now.caPoints)} points` });
  }
  // Slayer tasks: the plugin's own count of finished tasks. Profiles from before it only have the
  // streak, which a Turael task resets, so a rise in the streak may undercount but never overcounts.
  const slayer = prev.slayerDone != null && now.slayerDone != null ? slayerSince(snap.slayer, prev)
    : prev.slayerStreak != null && now.slayerStreak != null ? now.slayerStreak - prev.slayerStreak : 0;
  if (slayer > 0) {
    const names = (snap.slayer?.finished ?? []).filter((f) => f.name && f.at > (prev.syncedAt ?? 0)).map((f) => f.name);
    out.push({ kind: "slayer", text: plural(slayer, "Slayer task"), detail: names.length ? names.join(", ") : undefined });
  }
  if (prev.clog != null && now.clog > prev.clog) out.push({ kind: "clog", text: plural(now.clog - prev.clog, "new log slot") });
  if (prev.pets != null && now.pets > prev.pets) out.push({ kind: "pets", text: plural(now.pets - prev.pets, "new pet") });
  if (prev.goalsDone) {
    const done = goals.filter((g) => now.goalsDone.includes(g.id) && !prev.goalsDone.includes(g.id));
    if (done.length) out.push({ kind: "goals", text: `${plural(done.length, "goal")} done`, detail: done.map(goalTitle).join(", ") });
  }
  return out;
}

// Profiles come from different plugin versions, pasted by hand or uploaded automatically, so a
// section the site knows about can be absent. List each section a newer plugin added here, and the
// site says what's missing instead of leaving that part blank.
export const PROFILE_SECTIONS = [
  { key: "slayer", label: "Slayer task", detail: "your current Slayer task and any task in storage" },
  { key: "diaryStarted", label: "Diaries in progress", detail: "which diaries you've started (yellow on the Diaries tab)" },
];

/** The PROFILE_SECTIONS this profile doesn't have. */
export function missingSections(snap) {
  return snap ? PROFILE_SECTIONS.filter((s) => snap[s.key] == null) : [];
}

/**
 * Values in a profile that can't be right (a damaged paste, a hand-edited file, a plugin bug), so
 * the page can say its suggestions may be off instead of quietly building on them:
 * [{ key, text }]. Empty for a normal profile. Checks only what the game guarantees.
 */
export function profileIssues(snap, now = Date.now()) {
  if (!snap) return [];
  const out = [];
  const bad = [];
  for (const [skill, v] of Object.entries(snap.skills ?? {})) {
    if (skill === "overall" || !v) continue;
    const { level, xp } = v;
    if (!Number.isInteger(level) || level < 1 || level > 99) bad.push(`${cap(skill)} level ${level}`);
    else if (xp != null && (!(xp >= 0 && xp <= 200e6) || xp < xpForLevel(level) || (level < 99 && xp >= xpForLevel(level + 1)))) {
      bad.push(`${cap(skill)} (level ${level} with ${fmt(xp)} XP)`);
    }
  }
  if (bad.length) out.push({ key: "skills", text: `Skill levels or XP that can't be right: ${bad.slice(0, 4).join(", ")}${bad.length > 4 ? ` and ${bad.length - 4} more` : ""}` });

  const ca = snap.combatAchievements;
  if (ca?.tasks?.length && ca.points != null) {
    const sum = ca.tasks.filter((t) => t.done).reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 0), 0);
    // The plugin sends every task, so the ticked ones add up to the points exactly. A short list
    // (an old or trimmed profile) can only be checked one way: ticked tasks can't exceed the points.
    if (sum > ca.points || (ca.tasks.length >= 400 && sum !== ca.points)) {
      out.push({ key: "combatAchievements", text: `Combat achievement points (${ca.points}) don't match the tasks marked done (${sum})` });
    }
  }
  const kcBad = Object.entries(snap.killCounts ?? {}).filter(([, n]) => !Number.isInteger(n) || n < 0).map(([k]) => k);
  if (kcBad.length) out.push({ key: "killCounts", text: `Kill counts that aren't whole numbers: ${kcBad.slice(0, 3).join(", ")}` });
  if (snap.questPoints != null && !(Number.isInteger(snap.questPoints) && snap.questPoints >= 0)) {
    out.push({ key: "questPoints", text: `Quest points of ${snap.questPoints}` });
  } else if (snap.quests?.length && Number.isInteger(snap.questPoints)) {
    // Quest points only come from finished quests, and every quest that isn't a miniquest gives
    // some. One without the other is a profile taken before the game had sent everything after
    // a login or hop, or a damaged one. (Points per quest come from the wiki snapshot.)
    const finished = (snap.quests ?? []).filter((q) => q.state === "FINISHED");
    const worthPoints = finished.filter((q) => questPointsOf(q.name) > 0).length;
    // The game's total is exactly the points of the finished quests (miniquests give none).
    // Checked only when the wiki snapshot has every finished quest. Quests the profile doesn't
    // list at all (newer than the player's RuneLite, or a trimmed profile) may be done too, so the
    // total can be up to their points higher, never lower.
    const pointsKnown = Object.keys(QUEST_REQS).length > 0 && finished.every((q) => QUEST_REQS[q.name]);
    const sum = finished.reduce((n, q) => n + questPointsOf(q.name), 0);
    const named = new Set(snap.quests.map((q) => q.name));
    const unlisted = Object.entries(QUEST_REQS).reduce((n, [q, r]) => n + (named.has(q) ? 0 : r.points ?? 0), 0);
    if (snap.questPoints > 0 && !finished.length) {
      out.push({ key: "quests", text: `${snap.questPoints} quest points, but no quest finished` });
    } else if (snap.questPoints === 0 && worthPoints) {
      out.push({ key: "quests", text: `No quest points, but ${worthPoints} finished quest${worthPoints === 1 ? "" : "s"} that give some` });
    } else if (pointsKnown && (sum > snap.questPoints || snap.questPoints > sum + unlisted)) {
      out.push({ key: "quests", text: `Quest points (${snap.questPoints}) don't match the quests marked finished (${sum})` });
    }
  }
  if (snap.syncedAt > now + 864e5) out.push({ key: "syncedAt", text: "A sync time in the future (check this PC's clock)" });
  return out;
}
