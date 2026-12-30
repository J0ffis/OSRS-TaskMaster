// All suggestions together: made, filtered, scored and sorted.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { WILDERNESS_MONSTERS, WILDERNESS_PAGES } from "../knowledge-base.js";
import { analyse, memoBySnap } from "./account.js";
import { clogCandidates, petCandidates } from "./clog.js";
import { combatCandidates } from "./combat.js";
import { diaryCandidates } from "./diaries.js";
import { advances, candidatePoints, goalCandidates, goalProgress, goalTitle, isGoalItself } from "./goals.js";
import { levelCandidates } from "./levels.js";
import { questCandidates } from "./quests.js";
import { applyAccountType } from "./supplies.js";
import { CHALLENGE } from "./time.js";
import { lockOf, regionLock } from "./wiki-data.js";

export const CATEGORIES = {
  levels: "Levels",
  quests: "Quests",
  diaries: "Achievement diaries",
  combat: "Combat achievements",
  clog: "Collection log",
  pets: "Pets",
  goals: "Goals",
};

/** Each grind style shows exactly one effort tier, so the three never share a suggestion. */
export const STYLE_EFFORT = { quick: "Quick", balanced: "Medium", long: "Long" };

/** Opt-in content: off unless the player switches it on. */
export const CONTENT_TOGGLES = { minigames: "Minigames", wilderness: "Wilderness", clues: "Clues" };

/** Which opt-in content a suggestion belongs to, if any. */
function contentTag(c, snap) {
  const m = c.meta ?? {};
  const tab = m.page ? snap.collectionLog?.pages?.[m.page]?.tab : null;
  if (tab === "Minigames") return "minigames";
  if (tab === "Clues") return "clues";
  if (WILDERNESS_PAGES.has(m.page) || WILDERNESS_MONSTERS.has(m.monster) || m.region === "Wilderness") return "wilderness";
  return null;
}

/**
 * Content hidden because you can't access it yet:
 *   [{ content, needs: [..], goals: [goal without an id, ..], hidden: n }].
 * `goals` are what to aim for to unlock it (see lockOf).
 * Opt-in toggles are applied first, so switched-off content isn't listed.
 */
export function lockedContent(snap, opts = {}) {
  return evaluate(snap, [], opts).locked;
}

/** What a league account's unlocked regions leave out of the suggestions: [{ content, regions }] (the regions it still needs). */
export function regionHiddenContent(snap, opts = {}) {
  return evaluate(snap, [], opts).byRegion;
}

export function candidates(snap, goals = [], opts = {}) {
  return evaluate(snap, goals, opts).list;
}

// Each returns { id, category, title, detail, why: [..], progress (0..1)|null, effort, base }

/** Every suggestion for a snapshot, before filters, goals and tiers. Built once per snapshot. */
const generateAll = memoBySnap((snap) => {
  const a = analyse(snap);
  return [
    ...levelCandidates(snap, a),
    ...questCandidates(snap, a),
    ...diaryCandidates(snap, a),
    ...combatCandidates(snap, a),
    ...clogCandidates(snap),
    ...petCandidates(snap),
  ];
});

/**
 * Which opt-in content each generated suggestion belongs to, and what still locks it. Both depend
 * only on the snapshot (not on goals or filters), so they're worked out once per snapshot, in step
 * with generateAll's list, instead of on every shuffle and filter change.
 */
const classifyAll = memoBySnap((snap) => {
  const a = analyse(snap);
  return generateAll(snap).map((c) => ({ tag: contentTag(c, snap), lock: lockOf(c, a), region: regionLock(snap, { quest: c.meta?.quest, page: c.meta?.page, monster: c.meta?.monster }) }));
});

function evaluate(snap, goals, opts) {
  const a = analyse(snap);
  const style = opts.style; // quick | balanced | long; omit for every tier
  const content = opts.content ?? {}; // { minigames, wilderness, clues }: opt-in, off by default
  // Extra score per effort tier. All zero today: a knob for nudging the mix without touching
  // every generator.
  const effortBias = { Quick: 0, Medium: 0, Long: 0, [CHALLENGE]: 0 };

  const locks = new Map();
  const regionHidden = new Map(); // content -> the regions it needs that aren't unlocked
  // Copies, because scoring below adds goal reasons to `why`.
  const generated = generateAll(snap).map((c) => ({ ...c, why: [...c.why], pts: candidatePoints(c, snap) }));
  const classes = classifyAll(snap);
  let list = generated.filter((c, i) => {
    const { tag, lock, region } = classes[i];
    if (region) {
      // Out of reach for a league account's regions: left out, and counted so the page can say so.
      regionHidden.set(c.meta?.quest ?? c.meta?.page ?? c.meta?.monster, region);
      return false;
    }
    if (tag && !content[tag]) return false;
    // Flag Wilderness content so the card can warn about PvP risk.
    if (tag === "wilderness") c.wilderness = true;
    if (lock) {
      const entry = locks.get(lock.content) ?? { ...lock, hidden: 0 };
      entry.hidden++;
      locks.set(lock.content, entry);
      return false;
    }
    return true;
  });
  const open = goals.filter((g) => !goalProgress(g, snap).done);
  for (const c of list) {
    c.score = c.base + effortBias[c.effort];
    const helps = open.filter((g) => advances(c, g, a));
    if (helps.length) {
      c.score += 25 * helps.length;
      c.why = [`Moves your goal "${goalTitle(helps[0])}" forward`, ...c.why];
    }
  }
  applyAccountType(list, snap);
  const enabled = opts.categories;
  if (opts.includeGoals !== false) {
    // A suggestion that is exactly one of your goals would show twice (the goal card and the
    // suggestion): keep only the goal card. Not when goal cards are filtered out, or it'd vanish.
    if (open.length && (!enabled || enabled.has("goals"))) list = list.filter((c) => !open.some((g) => isGoalItself(c, g, a)));
    list.push(...goalCandidates(snap, open, generated).map((c) => ({ ...c, score: c.base + effortBias[c.effort] })));
  }
  if (enabled) list = list.filter((c) => enabled.has(c.category));
  if (style) list = list.filter((c) => c.effort === STYLE_EFFORT[style]);
  const locked = [...locks.values()].sort((x, y) => x.content.localeCompare(y.content));
  const byRegion = [...regionHidden].map(([content, r]) => ({ content, regions: r.missing, either: r.either })).sort((x, y) => x.content.localeCompare(y.content));
  return { list: list.sort((x, y) => y.score - x.score), locked, byRegion };
}
