// The route planner.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { CONTENT_REQS, DIARY_REQS, SKILL_UNLOCK_QUESTS } from "../knowledge-base.js";
import { accountKind, analyse, itemIndex, leagueInfo } from "./account.js";
import { isCaPlanPart } from "./combat.js";
import { goalProgress, goalTitle } from "./goals.js";
import { cap, fmt, levelHours, xpForLevel } from "./numbers.js";
import { warriorsGuildEntry } from "./reach.js";
import { heldAlready, ironDiarySupplies, ironSupplies, shopNote, supplyLine } from "./supplies.js";
import { QUEST_REQS, questLength, questPointsOf, questRequirements, regionLock, skillBoost } from "./wiki-data.js";

// Pick several goals and get one ordered list of steps: the skill levels, quests (with their
// prerequisite chains), quest points and combat level they need, with requirements shared between
// goals done once. Quests come from the wiki snapshot (web/data/quest-reqs.json, every quest and
// miniquest, followed down the whole prerequisite chain); diaries from DIARY_REQS and other goals
// from CONTENT_REQS. Anything none of these cover is listed as "not in our tables" rather than
// guessed. Times come from XP_RATES (levels only).

/** Rough internal cost (hours) for ordering steps that have no time estimate. Never shown. */
const PLAN_ORDER_COST = { quest: 1.5, qp: 4, combat: 4, goal: 2, iron: 0.5, levelUnknown: 0.5 };

/** The same for a quest by its wiki length, and the order lengths go in (shortest first). */
const QUEST_LENGTH_COST = { "Very Short": 0.5, Short: 1, Medium: 2, Long: 4, "Very Long": 6 };

/**
 * What a quest gives in experience, from the wiki's "Quest experience rewards" page
 * (web/data/quest-reqs.json): { xp: { skill: amount }, lamps: [{ xp, times, minLevel? }], varies }.
 * `xp` is fixed XP in a named skill. `lamps` are rewards the player points at a skill of their own
 * choosing, so they're shown but never counted towards one. `varies` is words only (level-based or
 * random rewards). Null when the quest gives none, or the snapshot doesn't have it.
 */
export function questRewards(q) {
  const w = QUEST_REQS[q];
  if (!w || (!w.xp && !w.lamps && !w.xpVaries)) return null;
  return { xp: w.xp ?? {}, lamps: w.lamps ?? [], varies: w.xpVaries ?? null };
}

/** "Gives 18,650 Defence XP and 18,650 Strength XP. Lamps: 2 × 500 XP (any skill above 30)." */
const exactXp = (n) => Math.round(n).toLocaleString("en-US");

// `mult` is a league's XP multiplier: quest XP is multiplied there too, so the amounts shown are what the player gets.
export function questRewardText(q, mult = 1) {
  const r = questRewards(q);
  if (!r) return "";
  const fixed = Object.entries(r.xp).map(([k, v]) => `${exactXp(v * mult)} ${cap(k)} XP`);
  const lamps = r.lamps.map((l) => `${l.times > 1 ? `${l.times} × ` : ""}${exactXp(l.xp * mult)} XP${l.minLevel ? ` (any skill above ${l.minLevel})` : " (any skill)"}`);
  const parts = [];
  if (fixed.length) parts.push(`Gives ${fixed.length > 1 ? `${fixed.slice(0, -1).join(", ")} and ${fixed[fixed.length - 1]}` : fixed[0]}.`);
  if (lamps.length) parts.push(`Lamps (you choose the skill): ${lamps.join(" and ")}.`);
  if (r.varies) parts.push(`${r.varies.replace(/^./, (c) => c.toUpperCase())}.`);
  if (mult > 1 && (fixed.length || lamps.length)) parts.push(`(${mult}x league XP multiplier included.)`);
  return parts.join(" ");
}

/**
 * What finishing a quest gives and opens up, for a card's "Rewards & unlocks": { points, length,
 * rewards (questRewardText), opensQuests (quests that list it as a requirement), opensContent
 * (bosses and areas CONTENT_REQS gates behind it), unlocksSkills }. All from the OSRS Wiki snapshot
 * (web/data/quest-reqs.json) and the hand tables; null when there is nothing to show.
 */
export function questDetails(name, snapForRewards = null) {
  const w = QUEST_REQS[name];
  const opensQuests = Object.entries(QUEST_REQS).filter(([n, r]) => n !== name && r.quests?.includes(name)).map(([n]) => n).sort();
  // CONTENT_REQS.match is a pattern like /^(Duke Sucellus|The Leviathan)$/: plain names only.
  const opensContent = CONTENT_REQS.filter((c) => c.quests?.includes(name)).flatMap((c) => {
    const names = c.match.source.replace(/^\^\(?/, "").replace(/\)?\$$/, "").split("|");
    return names.every((n) => /^[A-Za-z' -]+$/.test(n)) ? names : [];
  });
  const unlocksSkills = Object.entries(SKILL_UNLOCK_QUESTS).filter(([, q]) => q === name).map(([k]) => cap(k));
  const out = {
    points: w?.points ?? null, length: w?.length ?? null, rewards: questRewardText(name, leagueInfo(snapForRewards)?.xpMultiplier ?? 1),
    opensQuests, opensContent, unlocksSkills,
  };
  return out.points || out.length || out.rewards || opensQuests.length || opensContent.length || unlocksSkills.length ? out : null;
}

/**
 * planRoute(snap, goals, { order }) -> { steps, done, skipped, unknown, unchecked, unordered, total }
 *   steps:   [{ key, kind: "skill"|"quest"|"qp"|"combat"|"goal"|"iron", title, forGoals: [title],
 *              shared, completes: [title], neededBy: [name], hours: {low, high}|null, note, iron,
 *              items? }] in order
 *            `neededBy` names what asks for the step directly: a quest, a skill it unlocks, or a
 *            goal (so "Train Crafting to 49" says it's for The Hand in the Sand).
 *            Ironman accounts only: "iron" steps (key `iron:quest:<name>` or
 *            `iron:diary:<region>:<tier>`, just before the quest or diary tier)
 *            list the quest items to make or gather yourself (`items`, from ironSupplies); `iron`
 *            is true on them and on training steps that are only there for those items.
 *            `needs` lists the keys of the steps it can't go before; `late` (custom orders only) names
 *            quests whose XP this training no longer counts because they were moved after it.
 *   custom:  true when `opts.order` (step keys, from drag and drop) changed the suggested order
 *   suggestedOrder: the step keys in the order the planner would choose on its own
 *   done:    titles of goals already complete
 *   skipped: titles of goals the planner can't plan (custom goals)
 *   unknown: quests whose requirements aren't in our tables (check the wiki)
 *   unchecked: quests needed on the way that the profile doesn't list, so their state is unknown
 *   unordered: titles of steps left out because they wait for each other (a loop in the
 *            requirement tables); empty normally
 *   total:   { low, high, timed, untimed } summed over the steps
 */
export function planRoute(snap, goals = [], opts = {}) {
  const leagueMult = leagueInfo(snap)?.xpMultiplier ?? 1;
  const a = analyse(snap);
  const iron = accountKind(snap).iron;
  const nodes = new Map();
  const unknown = new Set(), unchecked = new Set();
  const node = (key, init) => {
    if (!nodes.has(key)) nodes.set(key, { key, deps: new Set(), completes: [], neededBy: new Set(), ...init });
    return nodes.get(key);
  };
  // `n` needs step `d`: the dependency, plus the name shown on `d` ("for The Hand in the Sand").
  const need = (n, d) => {
    n.deps.add(d.key);
    if (n.label) d.neededBy.add(n.label);
  };
  const xpOf = (s) => snap.skills?.[s]?.xp ?? xpForLevel(a.lvl(s));

  // A skill target (level or XP); null when it's already reached.
  // A skill that a quest unlocks (Herblore: Druidic Ritual) gets that quest first.
  const skillNode = (skill, targetXp, title) => {
    if (!snap.skills?.[skill] || xpOf(skill) >= targetXp) return null;
    const n = node(`skill:${skill}:${targetXp}`, { kind: "skill", skill, targetXp, title });
    const unlock = SKILL_UNLOCK_QUESTS[skill];
    if (unlock && !n.unlockChecked) {
      n.unlockChecked = true;
      const qn = questNode(unlock);
      if (qn) {
        n.deps.add(qn.key);
        qn.neededBy.add(`training ${cap(skill)}`);
        qn.note ??= `Unlocks ${cap(skill)}.`;
      }
    }
    return n;
  };
  const levelNode = (skill, level) => skillNode(skill, xpForLevel(level), `Train ${cap(skill)} to ${level}`);

  let qpNeed = 0, combatNeed = 0;
  // Requirements { skills (incl. combat / questPoints), quests, questPoints } become deps of `n`.
  const addReqs = (n, req, seen) => {
    for (const [k, lvl] of Object.entries(req?.skills ?? {})) {
      if (k === "combat") {
        if ((snap.player?.combatLevel ?? 0) < lvl) { combatNeed = Math.max(combatNeed, lvl); need(n, node("combat", { kind: "combat" })); }
        continue;
      }
      if (k === "questPoints") { addQp(n, lvl); continue; }
      // A requirement the wiki says a boost can meet needs that much less training.
      const boost = req?.boostable?.includes(k) && a.lvl(k) < lvl ? skillBoost(k, snap) : null;
      if (boost) {
        const low = Math.max(1, lvl - boost.amount);
        (n.boostNotes ??= []).push(`${lvl} ${cap(k)} can be reached with a ${boost.item} (+${boost.amount})`);
        const s = low > a.lvl(k) ? skillNode(k, xpForLevel(low), `Train ${cap(k)} to ${low} (${lvl} with a boost)`) : null;
        if (s) need(n, s);
        continue;
      }
      const s = levelNode(k, lvl);
      if (s) need(n, s);
    }
    if (req?.warriorsGuild) {
      for (const [k, lvl] of warriorsGuildEntry(a, xpOf).targets) {
        const s = levelNode(k, lvl);
        if (s) need(n, s);
      }
    }
    if (req?.questPoints) addQp(n, req.questPoints);
    for (const q of req?.quests ?? []) {
      const qn = questNode(q, seen);
      if (qn) need(n, qn);
    }
  };
  const addQp = (n, pts) => {
    if ((snap.questPoints ?? 0) >= pts) return;
    qpNeed = Math.max(qpNeed, pts);
    need(n, node("qp", { kind: "qp" }));
  };
  const questNode = (q, seen = new Set(), isGoal = false) => {
    const st = a.questState[q];
    if (st === "FINISHED" || seen.has(q)) return null;
    // Not in the profile (a trimmed profile, or a quest newer than the plugin): can't tell if it's
    // done, so it's named rather than planned. A goal is still planned.
    if (st == null && !isGoal && snap.quests?.length) { unchecked.add(q); return null; }
    const n = node(`quest:${q}`, { kind: "quest", quest: q, label: q, title: `${st === "IN_PROGRESS" ? "Finish" : "Do"} ${q}` });
    if (n.expanded) return n;
    n.expanded = true;
    const req = questRequirements(q);
    if (!req.known) unknown.add(q);
    if (req.other.length) n.note = `Also needs: ${req.other.join("; ").replace(/\.$/, "")}.`;
    addReqs(n, req, new Set([...seen, q]));
    if (iron) addSupplies(n, q, new Set([...seen, q]));
    return n;
  };
  // Ironman: the quest items they can't buy (IRON_SUPPLIES) become a step before the quest, and
  // the skills or quests the usual way of getting them needs become steps before that, even when
  // the quest itself doesn't ask for them ("Train Woodcutting to 75" for Desert Treasure I's logs).
  // `qn` is the quest's (or diary tier goal's) node and `q` the name the steps use for it; diary
  // tiers pass their own `sup` (ironDiarySupplies) and key (`iron:diary:<region>:<tier>`).
  const addSupplies = (qn, q, seen, supAll = ironSupplies(q, snap), key = `iron:quest:${q}`) => {
    // What the bank already holds (opt-in counts) isn't a step: it shortens or removes this one.
    const sup = supAll.filter((s) => !heldAlready(s));
    if (!sup.length) return;
    const g = node(key, {
      kind: "iron", iron: true, items: sup, title: `Get your own supplies for ${q}`,
      note: `Ironman: ${sup.map(supplyLine).join("; ")}.${shopNote(sup) ? ` ${shopNote(sup)}.` : ""}`,
    });
    need(qn, g);
    for (const s of sup) {
      const why = `${s.item} for ${q}`;
      for (const [k, lvl] of Object.entries(s.skills)) {
        const sn = levelNode(k, lvl);
        if (!sn) continue;
        g.deps.add(sn.key);
        sn.neededBy.add(why);
        (sn.ironFor ??= []).push(why);
      }
      for (const x of s.quests) {
        const xn = questNode(x, seen);
        if (xn) { g.deps.add(xn.key); xn.neededBy.add(why); }
      }
    }
  };
  const contentReqs = (name) => CONTENT_REQS.filter((r) => name && r.match.test(name));

  // Can quest `q` be started now (every requirement already met)?
  const questReady = (q) => {
    const req = questRequirements(q);
    if (!req.known) return false;
    return Object.entries(req.skills).every(([k, lvl]) => (k === "combat" ? (snap.player?.combatLevel ?? 0) : a.lvl(k)) >= lvl)
      && (req.questPoints ?? 0) <= (snap.questPoints ?? 0)
      && req.quests.every((x) => a.questState[x] === "FINISHED");
  };
  // "Reach N quest points": quests already on the route count (those that don't wait for the
  // quest points themselves), and the quickest quests you can start now make up the rest.
  const planQuestPoints = (target) => {
    const qp = nodes.get("qp");
    const have = snap.questPoints ?? 0;
    const waits = (key, seen = new Set()) => {
      if (key === "qp") return true;
      if (seen.has(key) || !nodes.has(key)) return false;
      seen.add(key);
      return [...nodes.get(key).deps].some((d) => waits(d, seen));
    };
    const counted = [...nodes.values()].filter((n) => n.quest && questPointsOf(n.quest) && !waits(n.key));
    const onRoute = counted.reduce((t, n) => t + questPointsOf(n.quest), 0);
    let short = target - have - onRoute;
    const picked = [];
    const value = (q) => (QUEST_LENGTH_COST[questLength(q)] ?? 3) / questPointsOf(q);
    const ready = (snap.quests ?? []).map((q) => q.name)
      .filter((q) => a.questState[q] !== "FINISHED" && !nodes.has(`quest:${q}`) && questPointsOf(q) > 0 && questReady(q))
      .sort((x, y) => value(x) - value(y) || questPointsOf(y) - questPointsOf(x) || x.localeCompare(y));
    for (const q of ready) {
      if (short <= 0) break;
      const qn = questNode(q);
      if (!qn) continue;
      qn.neededBy.add("quest points");
      qn.note ??= `${questLength(q) ?? "A"} quest worth ${questPointsOf(q)} quest point${questPointsOf(q) === 1 ? "" : "s"}, picked to make up the total.`;
      picked.push(qn);
      short -= questPointsOf(q);
    }
    for (const n of [...counted, ...picked]) qp.deps.add(n.key);
    const parts = [`You have ${have}`];
    if (onRoute) parts.push(`quests earlier on this route give ${onRoute}`);
    if (picked.length) parts.push(`${picked.length} quick quest${picked.length === 1 ? "" : "s"} added for the rest`);
    const tail = short > 0 ? ` Still ${short} short: any other quests count.` : "";
    Object.assign(qp, { title: `Reach ${target} quest points`, note: `${parts.join("; ")}.${tail}` });
  };

  const done = [], skipped = [], goalRoots = [];
  for (const g of goals) {
    const title = goalTitle(g);
    if (goalProgress(g, snap).done) { done.push(title); continue; }
    let root = null;
    switch (g.type) {
      case "skill": root = levelNode(g.skill, g.level); break;
      case "xp": root = skillNode(g.skill, g.xp, `Push ${cap(g.skill)} to ${fmt(g.xp)} XP`); break;
      case "quest": root = questNode(g.quest, new Set(), true); break;
      case "diary": {
        root = node(`goal:${g.id}`, { kind: "goal", title, label: title });
        const req = DIARY_REQS[g.region]?.[g.tier];
        if (req) addReqs(root, { skills: req.skills, quests: req.quests, questPoints: req.questPoints });
        else unknown.add(title);
        if (iron) addSupplies(root, title, new Set(), ironDiarySupplies(g.region, g.tier, snap), `iron:diary:${g.region}:${g.tier}`);
        const questsLeft = (snap.quests ?? []).filter((q) => q.state !== "FINISHED").length;
        if (req?.allQuests && questsLeft) {
          need(root, node("allquests", { kind: "quest", title: `Finish every remaining quest (${questsLeft} left)`, note: "For the Quest point cape." }));
        }
        break;
      }
      case "custom": skipped.push(title); continue;
      default: {
        // Collection log, pets, items and combat achievements: the access gates in CONTENT_REQS.
        const page = g.page ?? (g.type === "item" || g.type === "pet" ? itemIndex(snap).get(String(g.item ?? g.pet).toLowerCase())?.page : null);
        const monster = g.monster ?? (g.type === "catask" ? (snap.combatAchievements?.tasks ?? []).find((t) => t.id === g.task)?.monster : null);
        root = node(`goal:${g.id}`, { kind: "goal", title, label: title });
        for (const r of [...contentReqs(page), ...(monster !== page ? contentReqs(monster) : [])]) addReqs(root, r);
      }
    }
    if (!root) { done.push(title); continue; }
    root.completes.push(title);
    goalRoots.push({ title, key: root.key, goal: g });
  }
  // A CA tier goal comes after the bosses picked for it (with the combat achievement planner), so
  // those steps count towards the tier too.
  for (const r of goalRoots) {
    if (r.goal.type !== "ca") continue;
    for (const b of goalRoots) if (isCaPlanPart(b.goal) && b.goal.forTier === r.goal.tier) nodes.get(r.key).deps.add(b.key);
  }
  if (qpNeed) planQuestPoints(qpNeed);
  if (combatNeed) Object.assign(nodes.get("combat"), { title: `Reach combat level ${combatNeed}`, note: `You're level ${snap.player?.combatLevel ?? "?"}.` });

  // A skill's targets are trained in order: each one after the one below it.
  const bySkill = {};
  for (const n of nodes.values()) if (n.kind === "skill") (bySkill[n.skill] ??= []).push(n);
  // Everything a step waits for, directly or not.
  const before = (k) => { const out = new Set(), walk = (x) => { for (const d of [...(nodes.get(x)?.deps ?? []), ...(nodes.get(x)?.after ?? [])]) if (!out.has(d)) { out.add(d); walk(d); } }; walk(k); return out; };
  for (const list of Object.values(bySkill)) {
    list.sort((x, y) => x.targetXp - y.targetXp);
    list.forEach((n, i) => { if (i) n.deps.add(list[i - 1].key); });
  }
  // A quest on the route that gives fixed XP in a skill is done before that skill's training when
  // it can be (not when it needs that training itself), so its XP counts towards the target.
  for (const [skill, list] of Object.entries(bySkill)) {
    for (const q of nodes.values()) {
      if (q.kind !== "quest" || !q.quest || !(questRewards(q.quest)?.xp[skill] > 0)) continue;
      const first = list.find((n) => !before(q.key).has(n.key));
      // Only an ordering: the quest doesn't become something the training is *for*.
      if (first) (first.after ??= new Set()).add(q.key);
    }
  }
  for (const list of Object.values(bySkill)) {
    list.forEach((n, i) => {
      // Quests this step waits for are done before it, so their fixed XP in this skill is already
      // gained. A quest an earlier step in the chain waited for was counted there.
      const earlier = i ? before(list[i - 1].key) : new Set();
      const gives = [...before(n.key)].filter((k) => !earlier.has(k)).map((k) => nodes.get(k))
        .filter((x) => x?.kind === "quest" && x.quest && questRewards(x.quest)?.xp[n.skill] > 0);
      // A league multiplies quest XP like any other, so a quest covers that much more of the training.
      const bonus = gives.reduce((t, x) => t + questRewards(x.quest).xp[n.skill], 0) * leagueMult;
      const base = i ? list[i - 1].targetXp : xpOf(n.skill);
      const from = Math.min(n.targetXp, base + bonus);
      if (bonus) {
        const names = gives.map((x) => x.quest).join(", ");
        n.xpNote = from >= n.targetXp
          ? `Covered by the XP from ${names} earlier on this route.`
          : `${exactXp(bonus)} XP of this comes from ${names} earlier on this route.`;
      }
      n.hours = levelHours(n.skill, from, n.targetXp, leagueMult);
      n.cost = n.hours ? (n.hours.low + n.hours.high) / 2 : PLAN_ORDER_COST.levelUnknown * Math.max(1, levelOf(n.targetXp) - levelOf(from));
    });
  }
  for (const n of nodes.values()) n.cost ??= (n.quest && QUEST_LENGTH_COST[questLength(n.quest)]) || (PLAN_ORDER_COST[n.kind] ?? 1);

  // Which goals each step serves (everything a goal's root depends on, directly or not).
  // A CA tier goal waits for its bosses but doesn't share their steps: they're for the boss goals.
  const bossKeys = new Set(goalRoots.filter((g) => isCaPlanPart(g.goal)).map((g) => g.key));
  const closure = (key, out = new Set(), skip = null) => {
    if (out.has(key) || !nodes.has(key) || skip?.has(key)) return out;
    out.add(key);
    for (const d of nodes.get(key).deps) closure(d, out, skip);
    return out;
  };
  const goalSets = goalRoots.map((g) => ({ ...g, keys: closure(g.key, new Set(), g.goal.type === "ca" ? bossKeys : null) }));
  for (const n of nodes.values()) n.forGoals = goalSets.filter((g) => g.keys.has(n.key)).map((g) => g.title);

  // League regions: a step in a region that isn't unlocked can't be done, so the goals that need it
  // can't be finished. They stay on the route (so the plan shows everything) but are named in `blocked`.
  const blockedAt = new Map(); // step key -> { missing, either }
  for (const n of nodes.values()) {
    const rb = n.quest ? regionLock(snap, { quest: n.quest }) : null;
    if (rb) blockedAt.set(n.key, rb);
  }
  for (const g of goalRoots) {
    const rb = regionLock(snap, { page: g.goal.page, monster: g.goal.monster });
    if (rb) blockedAt.set(g.key, rb);
  }
  const blocked = goalSets.map((g) => {
    const hits = [...g.keys].map((k) => blockedAt.get(k)).filter(Boolean);
    return { title: g.title, regions: [...new Set(hits.flatMap((h) => h.missing))], either: hits.length === 1 && hits[0].either };
  }).filter((b) => b.regions.length);

  // Order: of the steps that are ready, take the one on the way to the goal that's closest to
  // done (so goals finish early, one by one), preferring steps shared by more goals.
  const inPlan = [...nodes.keys()].filter((k) => nodes.get(k).forGoals.length);
  const remaining = (g, left) => [...g.keys].reduce((s, k) => s + (left.has(k) ? nodes.get(k).cost : 0), 0);
  // Put the steps in order. With no `rank` the planner chooses: of the steps that are ready, the one
  // on the way to the goal that's closest to done (so goals finish early, one by one), preferring
  // steps shared by more goals. With a `rank` (key -> position, from a custom order) the ready step
  // with the lowest rank goes first, so a saved order can never break a requirement.
  const orderSteps = (rank) => {
    const left = new Set(inPlan);
    const seq = [];
    let stuck = [];
    while (left.size) {
      // `after` (a quest's XP counting towards training) is only a preference: the suggested order
      // keeps it, but a custom order may break it (the step then says its XP isn't counted).
      const ready = [...left].map((k) => nodes.get(k)).filter((n) => [...n.deps, ...(rank ? [] : n.after ?? [])].every((d) => !left.has(d)));
      if (!ready.length) {
        // A loop in the requirement tables: every step left waits for another one of them. They
        // can't be put in order, so they're named for the page instead of silently left out.
        stuck = [...left].map((k) => nodes.get(k).title).sort();
        break;
      }
      if (rank) ready.sort((x, y) => rank.get(x.key) - rank.get(y.key));
      else {
        const goalCost = new Map(goalSets.map((g) => [g.title, remaining(g, left)]));
        const score = (n) => Math.min(...n.forGoals.map((t) => goalCost.get(t)));
        ready.sort((x, y) => score(x) - score(y) || y.forGoals.length - x.forGoals.length || x.cost - y.cost || x.key.localeCompare(y.key));
      }
      left.delete(ready[0].key);
      seq.push(ready[0]);
    }
    return { seq, stuck };
  };
  const suggested = orderSteps(null);
  let { seq } = suggested;
  const unordered = suggested.stuck;
  // A custom order (step keys the player dragged into place). Steps it doesn't know about (new
  // requirements, a goal added since) keep their suggested spot: after whichever step came before
  // them in the suggested order. Only `deps` and `after` limit it, so it can't break a requirement.
  const planned = new Set(inPlan);
  const wanted = (opts.order ?? []).filter((k, i, a) => planned.has(k) && a.indexOf(k) === i);
  let custom = false;
  if (wanted.length && !unordered.length) {
    const merged = [...wanted];
    let prev = null;
    for (const n of suggested.seq) {
      if (!merged.includes(n.key)) merged.splice(prev == null ? 0 : merged.indexOf(prev) + 1, 0, n.key);
      prev = n.key;
    }
    seq = orderSteps(new Map(merged.map((k, i) => [k, i]))).seq;
    custom = seq.some((n, i) => n.key !== suggested.seq[i].key);
  }
  const pos = new Map(seq.map((n, i) => [n.key, i]));
  // Quests that give fixed XP count towards a skill's training when they come before it. With a
  // custom order that depends on where the quest was put, so those training times are worked out
  // again from the order (the suggested order puts such quests first whenever it can).
  const late = new Map();
  if (custom) {
    const quests = seq.filter((q) => q.kind === "quest" && q.quest);
    for (const list of Object.values(bySkill)) {
      list.forEach((n, i) => {
        const lo = i ? pos.get(list[i - 1].key) : -1, hi = pos.get(n.key);
        const gives = quests.filter((q) => pos.get(q.key) > lo && pos.get(q.key) < hi && questRewards(q.quest)?.xp[n.skill] > 0);
        const bonus = gives.reduce((t, x) => t + questRewards(x.quest).xp[n.skill], 0) * leagueMult;
        const base = i ? list[i - 1].targetXp : xpOf(n.skill);
        const from = Math.min(n.targetXp, base + bonus);
        n.hours = levelHours(n.skill, from, n.targetXp, leagueMult);
        const names = gives.map((x) => x.quest).join(", ");
        n.xpNote = !bonus ? null : from >= n.targetXp
          ? `Covered by the XP from ${names} earlier on this route.`
          : `${exactXp(bonus)} XP of this comes from ${names} earlier on this route.`;
        // Quests that would have given XP here but were moved after it.
        const missed = [...(n.after ?? [])].map((k) => nodes.get(k)).filter((q) => pos.get(q.key) > hi);
        if (missed.length) late.set(n.key, missed.map((q) => q.quest));
      });
    }
  }
  const steps = seq.map((n) => {
    // A training step only there for an Ironman's supplies is an Ironman step too, and says so
    // in its note (the RuneLite panel shows notes, not what needs a step).
    const ironOnly = !!n.ironFor && !n.completes.length && [...n.neededBy].every((x) => n.ironFor.includes(x));
    const ironNote = n.ironFor && `Ironman: to get your own ${n.ironFor.map((x) => x.replace(/^(\S)/, (c) => c.toLowerCase())).join(", ")}.`;
    return {
      key: n.key, kind: n.kind, title: n.title, forGoals: n.forGoals, shared: n.forGoals.length > 1,
      completes: n.completes, neededBy: [...n.neededBy], hours: n.hours ?? null,
      // The steps this one can't go before (for drag and drop), and quests whose XP it no longer counts.
      needs: [...n.deps].filter((d) => pos.has(d)),
      ...(late.has(n.key) ? { late: late.get(n.key) } : {}),
      note: [n.note, ironNote, n.xpNote, n.boostNotes?.length ? `With a boost: ${n.boostNotes.join("; ")} (OSRS Wiki).` : "", n.quest ? questRewardText(n.quest, leagueMult) : ""].filter(Boolean).join(" ") || null,
      iron: !!n.iron || ironOnly, ...(n.items ? { items: n.items } : {}),
      ...(blockedAt.has(n.key) ? { blocked: blockedAt.get(n.key).missing, blockedEither: blockedAt.get(n.key).either } : {}),
    };
  });
  const timed = steps.filter((s) => s.hours);
  return {
    steps, custom, suggestedOrder: suggested.seq.map((n) => n.key), done, skipped, blocked, unknown: [...unknown], unchecked: [...unchecked].sort(), unordered,
    total: { low: timed.reduce((t, s) => t + s.hours.low, 0), high: timed.reduce((t, s) => t + s.hours.high, 0), timed: timed.length, untimed: steps.length - timed.length },
  };
}

/** The level a total XP amount is (1-99). */
function levelOf(xp) {
  let l = 1;
  while (l < 99 && xpForLevel(l + 1) <= xp) l++;
  return l;
}

/**
 * Where step `i` of a route may be dragged to (drag and drop): the first and last positions it can
 * take without going before something it needs or after something that needs it. Returns
 * { lo, hi, after, before }: `after` is the step stopping it going earlier, `before` the one stopping
 * it going later (titles, or null when nothing does).
 */
export function moveRange(steps, i) {
  const key = steps[i].key;
  let lo = 0, hi = steps.length - 1, after = null, before = null;
  steps.forEach((s, j) => {
    if (j < i && steps[i].needs?.includes(s.key) && j + 1 > lo) { lo = j + 1; after = s.title; }
    if (j > i && s.needs?.includes(key) && j - 1 < hi) { hi = j - 1; before = s.title; }
  });
  return { lo, hi, after, before };
}

/** The step keys with step `from` moved to position `to` (kept to where it may go). */
export function reorderKeys(steps, from, to) {
  const { lo, hi } = moveRange(steps, from);
  const keys = steps.map((s) => s.key);
  const [k] = keys.splice(from, 1);
  keys.splice(Math.max(lo, Math.min(hi, to)), 0, k);
  return keys;
}
