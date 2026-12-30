// Goals: how far along they are, and the suggestions they lead to.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CA_TIERS, CA_TIER_POINTS, QUESTS, SUPPLY_ITEMS, WILDERNESS_MONSTERS, WILDERNESS_PAGES } from "../knowledge-base.js";
import { isMilestone, taskPoints } from "../points.js";
import { DIARY_TIERS, analyse, itemIndex, petInfo } from "./account.js";
import { caBossEffort, caBossTasks, caKillProgress, caPoints, isGeneralCa, killBar } from "./combat.js";
import { cap, fmt, xpForLevel } from "./numbers.js";
import { andList, namesOnce, needText, questReqList } from "./quests.js";
import { supplyAmount, supplyProgress } from "./supplies.js";
import { CHALLENGE, DIARY_TIER_EFFORT, rarity, xpGapEffort } from "./time.js";
import { questLength, questRequirements } from "./wiki-data.js";

/** Returns { progress 0..1, done, label } for a goal against the snapshot. */
export function goalProgress(goal, snap) {
  const a = analyse(snap);
  switch (goal.type) {
    case "skill": {
      const xp = snap.skills?.[goal.skill]?.xp ?? 0;
      const lvl = a.lvl(goal.skill);
      return { progress: Math.min(1, xp / xpForLevel(goal.level)), done: lvl >= goal.level, label: `${lvl}/${goal.level} ${cap(goal.skill)}` };
    }
    case "xp": {
      const xp = snap.skills?.[goal.skill]?.xp ?? 0;
      return { progress: Math.min(1, xp / goal.xp), done: xp >= goal.xp, label: `${fmt(xp)}/${fmt(goal.xp)} XP` };
    }
    case "quest": {
      const st = a.questState[goal.quest];
      return { progress: st === "FINISHED" ? 1 : st === "IN_PROGRESS" ? 0.5 : 0, done: st === "FINISHED", label: st ? st.replace("_", " ").toLowerCase() : "unknown" };
    }
    case "diary": {
      const d = snap.diaries?.[goal.region] ?? {};
      const need = DIARY_TIERS.indexOf(goal.tier) + 1;
      const have = DIARY_TIERS.filter((t) => d[t]).length;
      return { progress: Math.min(1, have / need), done: !!d[goal.tier], label: `${have}/4 tiers` };
    }
    case "ca": {
      const ca = snap.combatAchievements ?? {};
      const need = ca.thresholds?.[goal.tier] ?? 0;
      const pts = ca.points ?? 0;
      return { progress: need ? Math.min(1, pts / need) : 0, done: need > 0 && pts >= need, label: `${pts}/${need || "?"} pts` };
    }
    case "caboss": {
      const left = caBossTasks(snap, goal.monster, goal.tier);
      const all = caBossTasks(snap, goal.monster, goal.tier, true);
      const pts = (l) => l.reduce((n, t) => n + (CA_TIER_POINTS[t.tier] ?? 1), 0);
      return { progress: all.length ? 1 - left.length / all.length : 0, done: all.length > 0 && !left.length, label: `${all.length - left.length}/${all.length} tasks · ${pts(left)} pts left` };
    }
    case "pet": {
      const pet = petInfo(snap).pets.find((p) => p.name === goal.pet);
      return { progress: pet?.owned ? 1 : 0, done: !!pet?.owned, label: pet?.owned ? "obtained" : "not yet" };
    }
    case "clog": {
      const p = snap.collectionLog?.pages?.[goal.page];
      if (!p) return { progress: 0, done: false, label: "page not synced" };
      const got = p.items.filter((i) => i.quantity > 0).length;
      return { progress: got / p.items.length, done: got === p.items.length, label: `${got}/${p.items.length}` };
    }
    case "family": {
      // "Any missing elegant piece": done as soon as one of the pieces it listed is logged.
      const items = itemIndex(snap);
      const got = goal.items.filter((n) => items.get(n.toLowerCase())?.owned).length;
      return { progress: got ? 1 : 0, done: got > 0, label: got ? "obtained one" : `${goal.items.length} to choose from` };
    }
    case "catask": {
      const t = snap.combatAchievements?.tasks?.find((x) => x.id === goal.task);
      if (t?.done) return { progress: 1, done: true, label: "complete" };
      // Kill-count tasks show kills so far, so there's no need to check the boss's counter in-game.
      const kp = t ? caKillProgress(t, snap) : null;
      if (kp) return { ...killBar(kp), done: false, label: killBar(kp).counter };
      return { progress: 0, done: false, label: `${goal.tier} task` };
    }
    case "cabundle": {
      const list = (snap.combatAchievements?.tasks ?? []).filter((t) => t.monster === goal.monster && t.tier === goal.tier);
      const got = list.filter((t) => t.done).length;
      return { progress: list.length ? got / list.length : 0, done: list.length > 0 && got === list.length, label: `${got}/${list.length} tasks` };
    }
    case "item": {
      // Collection log items track themselves; anything else is ticked off by hand.
      const it = itemIndex(snap).get(String(goal.item).toLowerCase());
      if (!it) return { progress: goal.done ? 1 : 0, done: !!goal.done, label: goal.done ? "obtained" : "tick when obtained", manual: true };
      return { progress: it.owned ? 1 : 0, done: it.owned, label: it.owned ? "in your collection log" : `from ${it.page}` };
    }
    case "supply": return supplyProgress(goal, snap);
    default:
      return { progress: goal.done ? 1 : 0, done: !!goal.done, label: goal.done ? "done" : "manual" };
  }
}

export function goalTitle(g) {
  switch (g.type) {
    case "skill": return `${g.level} ${cap(g.skill)}`;
    case "xp": return `${fmt(g.xp)} ${cap(g.skill)} XP`;
    case "quest": return g.quest;
    case "diary": return `${g.region} ${cap(g.tier)} diary`;
    case "ca": return `${g.tier} combat achievements`;
    case "clog": return `${g.page} collection log`;
    case "pet": return g.pet;
    case "item": return `Obtain ${g.item}`;
    case "supply": return g.mode === "maintain" ? `Keep ${supplyAmount(g.item, g.qty)} in your bank` : `Gather ${fmt(g.qty)} more ${SUPPLY_ITEMS[g.item]?.doses ? "doses of " : ""}${g.item}`;
    case "family": return `${g.title ?? `Get any missing ${g.family} piece`} (${g.page})`;
    case "catask": return g.name;
    case "cabundle": return `Finish every ${g.tier} task at ${g.monster}`;
    case "caboss": return `${g.tier === "Easy" ? "Every Easy task" : `Every task up to ${g.tier}`} ${isGeneralCa(g.monster) ? "not tied to a boss" : `at ${g.monster}`}`;
    default: return g.text;
  }
}

/** Does candidate `c` move goal `g` forward? */
export function advances(c, g, a) {
  const m = c.meta ?? {};
  switch (g.type) {
    case "skill":
    case "xp": return m.skill === g.skill;
    case "quest": {
      if (m.quest === g.quest) return true;
      // A prerequisite quest, or a level the quest needs (wiki requirements, as the quest cards).
      const req = questRequirements(g.quest);
      if (m.quest && req.quests.includes(m.quest)) return true;
      const need = req.skills[m.skill] ?? 0;
      return !!m.skill && a.lvl(m.skill) < need;
    }
    case "diary": return m.region === g.region;
    case "ca": return c.category === "combat";
    case "clog": return m.page === g.page;
    case "pet": return m.pet === g.pet;
    case "item": {
      const it = itemIndex(a.snap).get(String(g.item).toLowerCase());
      return !!it && (m.item === it.name || m.pet === it.name);
    }
    case "family": return m.family === g.family && m.page === g.page || (m.page === g.page && g.items.includes(m.item));
    case "catask": return m.task === g.task;
    case "cabundle": return m.monster === g.monster && m.tier === g.tier;
    case "caboss": return m.monster === g.monster && CA_TIERS.indexOf(m.tier) <= CA_TIERS.indexOf(g.tier);
    default: return false;
  }
}

/**
 * Is candidate `c` the very thing goal `g` asks for (not just a step towards it)? "Train Slayer to
 * 80" helps a goal of 85 Slayer and stays; "Sit Rat" is the goal "Sit Rat" and goes.
 */
export function isGoalItself(c, g, a) {
  const m = c.meta ?? {};
  switch (g.type) {
    case "skill": return m.skill === g.skill && m.target === g.level;
    case "xp": return m.skill === g.skill && m.xpTarget === g.xp;
    case "quest": return m.quest === g.quest;
    case "diary": return m.region === g.region && m.tier === g.tier;
    case "clog": return c.id === `clogpage:${g.page}`;
    case "pet": return m.pet === g.pet;
    case "item": {
      const it = itemIndex(a.snap).get(String(g.item).toLowerCase());
      return !!it && (m.item === it.name || m.pet === it.name);
    }
    case "family": return c.id === `clogfam:${g.page}:${g.family}`;
    case "catask": return m.task === g.task;
    case "cabundle": return c.id === `cabundle:${g.monster}|${g.tier}`;
    default: return false;
  }
}

/**
 * Effort for a goal card, judged by what the goal is rather than how far along it is, using the
 * same rules as the matching suggestions. `byId` holds the other suggestions for reuse.
 */
function goalEffort(g, snap, a, byId, byItem) {
  switch (g.type) {
    case "skill": return xpGapEffort(xpForLevel(g.level) - (snap.skills?.[g.skill]?.xp ?? 0));
    case "xp": return xpGapEffort(g.xp - (snap.skills?.[g.skill]?.xp ?? 0), true);
    case "quest": return questReqList(snap, a, g.quest).reqs.some((r) => !r.met) ? "Long" : "Medium";
    case "diary": return DIARY_TIER_EFFORT[g.tier] ?? "Long";
    // Reaching a reward tier takes many tasks: Hard and above are long hauls.
    case "ca": return { Easy: "Quick", Medium: "Medium" }[g.tier] ?? "Long";
    case "pet": return "Long";
    // A log you chose as a goal shows as a Long haul, even if the suggestion was a Challenge.
    case "clog": { const e = byId.get(`clogpage:${g.page}`)?.effort; return e && e !== CHALLENGE ? e : "Long"; }
    case "item": {
      const it = itemIndex(snap).get(String(g.item).toLowerCase());
      if (!it) return "Medium"; // not in the collection log: ticked off by hand
      if (petInfo(snap).ids.has(it.id)) return "Long";
      return byItem.get(it.name)?.effort ?? (rarity(it.name) ? "Long" : "Medium");
    }
    // These keep the tier their suggestion had when it was made into a goal.
    case "family": return byId.get(`clogfam:${g.page}:${g.family}`)?.effort ?? g.effort ?? "Medium";
    case "catask": return byId.get(`ca:${g.task}`)?.effort ?? g.effort ?? "Medium";
    case "cabundle": return byId.get(`cabundle:${g.monster}|${g.tier}`)?.effort ?? g.effort ?? "Medium";
    case "caboss": return caBossEffort(caBossTasks(snap, g.monster, g.tier));
    default: return "Medium";
  }
}

/** What a generated suggestion is worth (points.js). */
export function candidatePoints(c, snap) {
  const m = c.meta ?? {};
  return taskPoints(c.id, {
    effort: c.effort, caTier: m.tier, questLength: m.quest ? questLength(m.quest) : null,
    slots: snap.collectionLog?.pages?.[m.page]?.items?.length,
  });
}

/**
 * What a goal is worth: the same as the suggestion for the same thing. Goals only you can tick off,
 * supply goals and levels or XP totals that aren't a milestone (nor suggested) are worth nothing.
 * `byId` holds the generated suggestions, each with its points.
 */
function goalPoints(g, snap, effort, byId) {
  const worth = (id, about) => byId.get(id)?.pts ?? taskPoints(id, about);
  switch (g.type) {
    case "skill": return isMilestone(g.level) ? worth(`lvl:${g.skill}:${g.level}`) : byId.get(`lvl:${g.skill}:${g.level}`)?.pts ?? 0;
    case "xp": return worth(`xp:${g.skill}:${g.xp}`);
    case "quest": return worth(`quest:${g.quest}`, { questLength: questLength(g.quest) });
    case "diary": return worth(`diary:${g.region}:${g.tier}`);
    case "ca": return worth(`catier:${g.tier}`);
    case "catask": return worth(`ca:${g.task}`, { caTier: g.tier });
    case "cabundle": return worth(`cabundle:${g.monster}|${g.tier}`);
    case "clog": return worth(`clogpage:${g.page}`, { slots: snap.collectionLog?.pages?.[g.page]?.items?.length });
    case "family": return worth(`clogfam:${g.page}:${g.family}`, { effort });
    case "pet":
    case "item": {
      const it = itemIndex(snap).get(String(g.pet ?? g.item).toLowerCase());
      if (!it) return 0;
      return petInfo(snap).ids.has(it.id) ? worth(`pet:${it.id}`) : worth(`clog:${it.id}`, { effort });
    }
    default: return 0;
  }
}

/** Points for a route step: quests and diary tiers. Levels on the way pay when they're suggested. */
export const stepPoints = (key) => (/^quest:/.test(key) ? taskPoints(key, { questLength: questLength(key.slice(6)) })
  : /^diary:/.test(key) ? taskPoints(key) : 0);

/** The game's Combat Achievement points still to earn from a goal's tasks, as on the matching suggestion; 0 for other goals. */
function goalCaPoints(g, snap) {
  if (g.type === "caboss") return caPoints(caBossTasks(snap, g.monster, g.tier));
  if (g.type !== "catask" && g.type !== "cabundle") return 0;
  return caPoints((snap.combatAchievements?.tasks ?? []).filter((t) => !t.done
    && (g.type === "catask" ? t.id === g.task : t.monster === g.monster && t.tier === g.tier)));
}

export function goalCandidates(snap, goals, others = []) {
  const out = [];
  const items = itemIndex(snap);
  const a = analyse(snap);
  const byId = new Map(others.map((c) => [c.id, c]));
  const byItem = new Map(others.filter((c) => c.meta?.item).map((c) => [c.meta.item, c]));
  for (const g of goals) {
    const p = goalProgress(g, snap);
    if (p.done) continue;
    let detail = `Currently ${p.label}.`;
    const why = ["You set this goal on your profile"];
    const effort = goalEffort(g, snap, a, byId, byItem);
    if (g.type === "item") {
      const it = items.get(String(g.item).toLowerCase());
      detail = it ? `Drops on the ${it.page} collection log page.` : "Not a collection log item, so tick it off yourself when you get it.";
    } else if (g.type === "family") {
      const { text, more } = namesOnce(g.items, 4);
      detail = `Any one of: ${text}${more ? "…" : ""}`;
    } else if (g.type === "catask") {
      detail = byId.get(`ca:${g.task}`)?.detail ?? `${g.tier} combat achievement.`;
    } else if (g.type === "quest") {
      // What it still needs, as on the quest's own suggestion card.
      const started = (snap.quests ?? []).find((q) => q.name === g.quest)?.state === "IN_PROGRESS";
      const { known, reqs } = questReqList(snap, a, g.quest);
      const missing = reqs.filter((r) => !r.met);
      detail += missing.length ? ` ${started ? "To finish it you still need" : "Needs"} ${andList(missing.map(needText), 4)}.`
        : known ? " You meet its level and quest requirements." : " Its requirements aren't in our tables: check the wiki before you start.";
      const note = QUESTS[g.quest]?.why;
      if (note) why.push(note);
    }
    out.push({
      id: `goal:${g.id}`, category: "goals", title: `Goal: ${goalTitle(g)}`,
      detail, why,
      progress: p.progress, effort, base: 45 + p.progress * 30,
      pts: goalPoints(g, snap, effort, byId),
      caPts: goalCaPoints(g, snap),
      meta: { goalId: g.id }, goal: g,
      // Goals are never hidden by the Wilderness toggle, but still carry the warning.
      wilderness: WILDERNESS_PAGES.has(g.page ?? items.get(String(g.item ?? "").toLowerCase())?.page)
        || WILDERNESS_MONSTERS.has(g.monster) || g.region === "Wilderness",
    });
  }
  return out;
}
