// Suggestions: levels and XP milestones.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { MILESTONES, QUESTS, SKILLS } from "../knowledge-base.js";
import { cap, fmt, xpForLevel } from "./numbers.js";
import { hoursToEffort, levelTime, xpGapEffort } from "./time.js";

const XP_MILESTONES = [25e6, 50e6, 100e6, 200e6];

export function levelCandidates(snap, a) {
  const out = [];
  // Skill gaps that block notable quests or money-makers.
  const blockers = {};
  const addBlock = (skill, level, label) => {
    const b = (blockers[skill] ??= []);
    b.push({ level, label });
  };
  for (const [name, q] of Object.entries(QUESTS)) {
    if (a.done(name)) continue;
    for (const m of a.missingReqs(q.reqs)) addBlock(m.skill, m.level, name);
  }

  const levels = SKILLS.map((s) => a.lvl(s));
  const avg = levels.reduce((x, y) => x + y, 0) / levels.length;

  for (const skill of SKILLS) {
    if (!snap.skills?.[skill]) continue;
    const cur = a.lvl(skill);
    if (cur >= 99) {
      // Past 99: aim for the next XP milestone, favouring the skills with the least XP.
      const xp = snap.skills[skill].xp ?? 0;
      const target = XP_MILESTONES.find((m) => m > xp);
      if (!target) continue;
      const prev = [...XP_MILESTONES].reverse().find((m) => m <= xp) ?? xpForLevel(99);
      const allMaxed = levels.every((l) => l >= 99);
      const time = levelTime(skill, xp, target, snap);
      out.push({
        id: `xp:${skill}:${target}`,
        category: "levels",
        title: `Push ${cap(skill)} to ${fmt(target)} XP`,
        detail: `${fmt(xp)} → ${fmt(target)}: ${fmt(target - xp)} XP to go.${time?.detail ?? ""}`,
        why: [allMaxed ? "You're maxed, so XP milestones are the next frontier" : "Already 99; keep the XP climbing",
          target === 200e6 ? "200M is the hard cap" : null, time?.why].filter(Boolean),
        progress: (xp - prev) / (target - prev),
        effort: time ? hoursToEffort((time.hours.low + time.hours.high) / 2) : xpGapEffort(target - xp, true),
        base: allMaxed ? 30 - Math.log10(Math.max(1, xp)) : 5,
        meta: { skill, xpTarget: target, hours: time?.hours ?? null },
      });
      continue;
    }
    const xp = snap.skills[skill].xp ?? xpForLevel(cur);

    // Nearest unlock above the current level, if any.
    const blocks = (blockers[skill] ?? []).filter((b) => b.level > cur).sort((x, y) => x.level - y.level);
    let target, why = [];
    if (blocks.length && blocks[0].level - cur <= 12) {
      target = blocks[0].level;
      const names = blocks.filter((b) => b.level === target).map((b) => b.label);
      why.push(`Unlocks ${names.slice(0, 3).join(", ")}`);
    } else {
      target = MILESTONES.find((m) => m > cur) ?? 99;
    }
    const xpGap = xpForLevel(target) - xp;
    const fromXp = xpForLevel(cur);
    const progress = Math.max(0, Math.min(1, (xp - fromXp) / (xpForLevel(target) - fromXp || 1)));
    if (cur < avg - 10) why.push(`${cap(skill)} is well below your average level (${Math.round(avg)})`);
    if (target === 99) why.push("A skillcape is waiting at the end of this one");
    const base = 30 + (blocks.length ? 25 : 0) + Math.max(0, avg - cur) * 0.8 + (target === 99 && progress > 0.6 ? 20 : 0);
    const time = levelTime(skill, xp, xpForLevel(target), snap);
    // The time sets the tier when the skill has rates (1M Prayer XP is quicker than 1M Agility XP);
    // otherwise the XP gap does.
    const effort = time ? hoursToEffort((time.hours.low + time.hours.high) / 2) : xpGapEffort(xpGap);
    if (!why.length) why.push("Steady progress toward your next milestone");
    if (time) why.push(time.why);
    out.push({
      id: `lvl:${skill}:${target}`,
      category: "levels",
      title: `Train ${cap(skill)} to ${target}`,
      detail: `${cur} → ${target}: ${fmt(xpGap)} XP to go.${time?.detail ?? ""}`,
      why,
      progress, effort, base,
      meta: { skill, target, hours: time?.hours ?? null },
    });
  }
  return out;
}
