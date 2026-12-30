// Within reach: quests and diary tiers the player can do now, or nearly can.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { DIARIES, DIARY_REQS, QUESTS } from "../knowledge-base.js";
import { DIARY_TIERS, accountKind, analyse } from "./account.js";
import { cap, xpForLevel } from "./numbers.js";
import { ironDiarySupplies, ironSupplies } from "./supplies.js";
import { DIARY_TIER_EFFORT } from "./time.js";
import { questRequirements, skillBoost } from "./wiki-data.js";

// Quests and diary tiers you can do now, or nearly can, judged from their full requirement lists
// (QUEST_PREREQS and DIARY_REQS). Recent progress (a level reached since the previous sync, a
// quest or tier just finished or marked done) is called out and ranks first.

/** How far short a requirement may be and still count as "nearly there". */
export const REACH_CLOSE = { skill: 5, combat: 3, questPoints: 10, quest: 1, quests: 3 };

export const REACH_MAX_MISSING = 2;
const REACH_RECENT_MS = 14 * 864e5; // marks made by hand count as recent for two weeks

/**
 * Every requirement in a { skills, quests, questPoints, allQuests } list with whether it's met:
 * [{ kind, key, label, need, have, met, gap, unknown }]. Quests missing from the profile are
 * shown as unknown and don't block.
 */
/**
 * Warriors' Guild entry: 99 Attack, OR 99 Strength, OR Attack + Strength of 130 or more. Returns
 * { met, have (Attack + Strength), gap (levels short on the nearest way in), targets } where
 * `targets` is the cheapest way in by XP, as [[skill, level]] ([] when met). `xpOf(skill)` is the
 * player's XP.
 */
export function warriorsGuildEntry(a, xpOf) {
  const at = a.lvl("attack"), st = a.lvl("strength");
  const have = at + st;
  if (at >= 99 || st >= 99 || have >= 130) return { met: true, have, gap: 0, targets: [] };
  const cost = (t) => t.reduce((s, [k, l]) => s + Math.max(0, xpForLevel(l) - xpOf(k)), 0);
  // 130 combined: raise whichever is lower, one level at a time (XP per level only grows).
  let x = at, y = st;
  while (x + y < 130) { if (x <= y) x++; else y++; }
  const options = [[["attack", x], ["strength", y]].filter(([k, l]) => l > (k === "attack" ? at : st)), [["attack", 99]], [["strength", 99]]];
  const targets = options.reduce((best, t) => (cost(t) < cost(best) ? t : best));
  return { met: false, have, gap: Math.min(130 - have, 99 - Math.max(at, st)), targets };
}

/**
 * An Ironman's supplies (ironSupplies / ironDiarySupplies) as extra requirements: the skill levels
 * and quests their usual way needs (IRON_ITEMS), merged into `req` (the higher level wins). Returns
 * { req, why } where `why` maps a requirement key to the items it is for, for the label.
 */
function withSupplyReqs(req, supplies) {
  const why = {};
  const skills = { ...(req.skills ?? {}) };
  const quests = [...(req.quests ?? [])];
  for (const s of supplies) {
    if (s.shop) continue; // buyable: no need to make it
    if (s.held != null && s.held >= s.qty) continue; // already in the bank (opt-in supply counts)
    for (const [k, l] of Object.entries(s.skills)) {
      skills[k] = Math.max(skills[k] ?? 0, l);
      (why[k] ??= []).push(s.item.toLowerCase());
    }
    for (const q of s.quests) {
      if (!quests.includes(q)) quests.push(q);
      (why[q] ??= []).push(s.item.toLowerCase());
    }
  }
  return { req: { ...req, skills, quests }, why };
}

export function requirementList(snap, a, req, boostable = []) {
  const out = [];
  const skills = { ...(req.skills ?? {}) };
  const qpNeed = req.questPoints ?? skills.questPoints;
  delete skills.questPoints;
  for (const [k, need] of Object.entries(skills)) {
    if (k === "combat") {
      const have = snap.player?.combatLevel ?? null;
      out.push({ kind: "combat", key: k, label: `Combat level ${need}`, need, have, met: have != null && have >= need, gap: have == null ? 0 : Math.max(0, need - have), unknown: have == null });
      continue;
    }
    const have = a.lvl(k);
    // The wiki says a boost can meet this one: counted as met, and the card says how.
    const boost = have < need && boostable.includes(k) ? skillBoost(k, snap) : null;
    if (boost && have + boost.amount >= need) {
      out.push({ kind: "skill", key: k, label: `${need} ${cap(k)} (with a ${boost.item}, +${boost.amount})`, need, have, met: true, gap: 0, boosted: boost });
      continue;
    }
    out.push({ kind: "skill", key: k, label: `${need} ${cap(k)}`, need, have, met: have >= need, gap: Math.max(0, need - have) });
  }
  if (req.warriorsGuild) {
    const w = warriorsGuildEntry(a, (s) => snap.skills?.[s]?.xp ?? xpForLevel(a.lvl(s)));
    out.push({ kind: "skill", key: "warriors-guild", label: "Warriors' Guild entry (Attack + Strength 130, or 99 in either)", need: 130, have: w.have, met: w.met, gap: w.gap });
  }
  if (qpNeed) {
    const have = snap.questPoints ?? 0;
    out.push({ kind: "questPoints", key: "qp", label: `${qpNeed} quest points`, need: qpNeed, have, met: have >= qpNeed, gap: Math.max(0, qpNeed - have) });
  }
  for (const q of req.quests ?? []) {
    const st = a.questState[q];
    out.push({ kind: "quest", key: q, label: q, have: st ?? null, met: st == null || st === "FINISHED", unknown: st == null, gap: st === "FINISHED" || st == null ? 0 : 1 });
  }
  if (req.allQuests) {
    const left = (snap.quests ?? []).filter((x) => x.state !== "FINISHED").length;
    out.push({ kind: "quests", key: "all", label: "Every quest (Quest point cape)", have: left, met: left === 0, gap: left });
  }
  // Unmet first (closest first), then met; skills before quests within each.
  const order = { skill: 0, combat: 1, questPoints: 2, quest: 3, quests: 4 };
  return out.sort((x, y) => Number(x.met) - Number(y.met) || order[x.kind] - order[y.kind] || x.gap - y.gap);
}

/**
 * Quests and diary tiers that are ready to do or one or two requirements away, best first:
 * [{ id, kind: "quest"|"diary", title, ready, reqs, missing, triggers, category, effort, meta }].
 * `prev` is a compact earlier profile { skills: { skill: level }, quests: { name: state },
 * diaries } (what the page saw before the latest sync), and `marks` the progress marked by hand;
 * both only decide what counts as "just happened".
 */
export function withinReach(snap, { prev = null, marks = null, now = Date.now(), max = 10 } = {}) {
  const a = analyse(snap);
  const iron = accountKind(snap).iron;
  // Ironman: the levels and quests behind the items they must make themselves count as requirements.
  const requirements = (req, supplies, boostable = []) => {
    const { req: merged, why } = iron ? withSupplyReqs(req, supplies) : { req, why: {} };
    return requirementList(snap, a, merged, boostable).map((r) => {
      const items = why[r.key];
      return items && r.kind !== "combat" ? { ...r, label: `${r.label} (for your ${items.join(" and ")})`, supply: items } : r;
    });
  };
  const markedRecently = (bucket, key) => {
    const at = marks?.[bucket]?.[key];
    return !!at && now - at < REACH_RECENT_MS;
  };
  // What just happened that this requirement is now met because of, if anything.
  const triggerFor = (r) => {
    if (!r.met || r.unknown || r.boosted) return null;
    if (r.kind === "skill" && prev?.skills?.[r.key] != null && prev.skills[r.key] < r.need) return `You just reached ${r.need} ${cap(r.key)}`;
    if (r.kind === "quest") {
      if (markedRecently("quests", r.key)) return `You marked ${r.key} as done`;
      if (prev?.quests?.[r.key] != null && prev.quests[r.key] !== "FINISHED") return `You just finished ${r.key}`;
    }
    return null;
  };
  const isClose = (r) => r.met || (!r.unknown && r.gap <= REACH_CLOSE[r.kind]);

  const entries = [];
  const consider = (base) => {
    const missing = base.reqs.filter((r) => !r.met);
    const ready = missing.length === 0;
    if (!ready && (missing.length > REACH_MAX_MISSING || !missing.every(isClose))) return;
    const triggers = [...base.reqs.map(triggerFor).filter(Boolean), ...(base.extraTriggers ?? [])];
    const gap = missing.reduce((s, r) => s + (r.kind === "quest" ? 4 : r.kind === "questPoints" ? r.gap / 3 : r.gap), 0);
    // Count only what can be checked; quests missing from the profile are listed separately.
    const known = base.reqs.filter((r) => !r.unknown);
    const met = known.filter((r) => r.met).length;
    entries.push({
      ...base, ready, missing, triggers,
      progress: known.length ? met / known.length : 1,
      counter: `${met}/${known.length} requirements`,
      score: (ready ? 100 : 40) + triggers.length * 60 + (base.weight ?? 5) * 2 - gap * 4,
    });
  };

  // Quests: only the notable ones have full requirement lists.
  for (const [name, info] of Object.entries(QUESTS)) {
    const st = a.questState[name];
    if (st == null || st === "FINISHED") continue;
    const req = questRequirements(name);
    consider({
      id: `reach:quest:${name}`, kind: "quest", category: "quests", title: name,
      why: info.why, weight: info.weight, inProgress: st === "IN_PROGRESS",
      // A quest's own parts (Recipe for Disaster's subquests) are doing the quest, not a requirement.
      reqs: requirements({ ...req, quests: req.quests.filter((q) => !q.startsWith(`${name} - `)) }, ironSupplies(name, snap), req.boostable),
      effort: "Medium", meta: { quest: name },
    });
  }

  // Diaries: the lowest tier not yet done in each region.
  for (const [region, tiers] of Object.entries(snap.diaries ?? {})) {
    const next = DIARY_TIERS.find((t) => !tiers[t]);
    const req = next && DIARY_REQS[region]?.[next];
    if (!req) continue;
    const idx = DIARY_TIERS.indexOf(next);
    const below = DIARY_TIERS[idx - 1];
    const extraTriggers = [];
    if (below && (markedRecently("diaries", `${region}|${below}`) || (prev?.diaries?.[region] && !prev.diaries[region][below]))) {
      extraTriggers.push(`You just finished the ${cap(below)} tier`);
    }
    const info = DIARIES[region];
    consider({
      id: `reach:diary:${region}:${next}`, kind: "diary", category: "diaries", title: `${region} ${cap(next)} diary`,
      why: info ? `${info.reward} ${idx + 1}: ${info.highlight}` : null, weight: info?.weight,
      reqs: requirements(req, ironDiarySupplies(region, next, snap)), extraTriggers,
      effort: DIARY_TIER_EFFORT[next], meta: { region, tier: next },
    });
  }
  return entries.sort((x, y) => y.score - x.score).slice(0, max);
}
