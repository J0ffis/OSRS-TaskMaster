// Suggestions: quests.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { QUESTS } from "../knowledge-base.js";
import { requirementList } from "./reach.js";
import { questRequirements } from "./wiki-data.js";

/**
 * A quest's requirements checked against the profile (requirementList: levels, combat level,
 * quest points, prerequisite quests), from the wiki snapshot, or the hand tables when it isn't
 * loaded. A quest's own parts (Recipe for Disaster's subquests) are doing it, not requirements.
 * Prerequisites the profile doesn't list can't be checked and don't count as missing.
 */
export function questReqList(snap, a, name) {
  const req = questRequirements(name);
  return { known: req.known, reqs: requirementList(snap, a, { ...req, quests: req.quests.filter((q) => !q.startsWith(`${name} - `)) }, req.boostable) };
}

/** "62 Sailing (you: 50)", "Combat level 85 (you: 80)", "175 quest points (you: 150)", "Dream Mentor (started)". */
export const needText = (r) => (r.kind === "quest" ? `${r.label}${r.have === "IN_PROGRESS" ? " (started)" : ""}` : `${r.label} (you: ${r.have ?? "?"})`);

/**
 * Item names for a list, at most `max` different ones: a name the collection log has many of (My Notes'
 * 26 "Ancient page" slots) comes once, with how many. `more` is how many items the text leaves out.
 */
export function namesOnce(names, max) {
  const counts = new Map();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const shown = [...counts].slice(0, max);
  return {
    text: shown.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", "),
    more: names.length - shown.reduce((sum, [, k]) => sum + k, 0),
  };
}

/** "A, B and C", or "A, B, C, D and 3 more" past `max`. */
export function andList(items, max = Infinity) {
  const shown = items.length > max ? [...items.slice(0, max), `${items.length - max} more`] : items;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
}

export function questCandidates(snap, a) {
  const out = [];
  const qp = snap.questPoints ?? 0;
  const unfinished = (snap.quests ?? []).filter((q) => q.state !== "FINISHED");
  const nearCape = unfinished.length > 0 && unfinished.length <= 10;
  for (const q of unfinished) {
    const questInfo = QUESTS[q.name];
    const inProgress = q.state === "IN_PROGRESS";
    // Keep the list focused on notable or started quests, unless only a handful are left.
    if (!questInfo && !inProgress && !nearCape) continue;
    // Every requirement the wiki lists (levels, combat level, quest points, prerequisite quests),
    // not just the hand table's main skills. A quest not started with anything missing is hidden
    // until unlocked (lockOf); a started one stays, saying what finishing it still needs.
    const { known, reqs } = questReqList(snap, a, q.name);
    const missing = reqs.filter((r) => !r.met);
    const why = [];
    if (questInfo) why.push(questInfo.why);
    if (inProgress) why.push("You've already started it");
    if (nearCape) why.push(`One of your last ${unfinished.length} unfinished quests and miniquests`);
    if (questInfo?.note) why.push(questInfo.note);
    let base = (questInfo?.weight ?? 3) * 5 + (inProgress ? 18 : 0) + (nearCape ? 12 : 0);
    let detail;
    if (missing.length === 0) {
      detail = !known ? "Its requirements aren't in our tables: check the wiki before you start."
        : inProgress ? "Pick up where you left off: you meet its level and quest requirements."
        : "You meet its level and quest requirements.";
      if (known) base += 20;
    } else {
      const gap = missing.reduce((s, r) => s + (r.kind === "quest" ? 5 : r.kind === "questPoints" ? r.gap / 3 : r.gap), 0);
      detail = `${inProgress ? "To finish it you still need" : "Needs"} ${andList(missing.map(needText), 4)}.`;
      base -= Math.min(40, gap * 1.5);
    }
    // How many of the requirements it can check are met (quests missing from the profile can't be).
    const checked = reqs.filter((r) => !r.unknown);
    const progress = checked.length ? (checked.length - missing.length) / checked.length : inProgress ? 0.5 : null;
    out.push({
      id: `quest:${q.name}`,
      category: "quests",
      title: `${inProgress ? "Finish" : "Complete"} ${q.name}`,
      detail, why, progress,
      effort: missing.length === 0 ? "Medium" : "Long",
      base,
      meta: { quest: q.name, missing, inProgress },
    });
  }
  if (!out.length && (snap.quests ?? []).length) {
    const left = snap.quests.filter((q) => q.state !== "FINISHED").length;
    if (left) out.push({
      id: "quest:cape", category: "quests", title: "Work toward the Quest cape",
      detail: `${left} quests left, ${qp} quest points so far.`, why: ["Every notable quest is done; the cape is next"],
      progress: 1 - left / snap.quests.length, effort: "Long", base: 25, meta: {},
    });
  }
  return out;
}
