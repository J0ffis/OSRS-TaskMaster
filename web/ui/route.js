// The route planner and the pinned route.

import { regionChipsHTML, regionLimitText, toggleRegion } from "./league.js";
import {
  goalProgress, hoursRangeText, accountKind, goalTitle, planRoute, isGeneralCa, shopNote, leagueInfo, leagueRegionList,
  moveRange, reorderKeys, stepPoints, withoutBank,
} from "../recommender.js";
import { store } from "../storage.js";
import { SAMPLE, state, storeName } from "./state.js";
import { $, cap, esc } from "./dom.js";
import { wikiPage } from "./cards.js";
import { isReadOnly, keyOf } from "./data.js";
import { renderCaPoints } from "./account.js";
import { schedulePicks } from "./publish.js";
import { SUPPLY_ITEMS } from "../knowledge-base.js";

/** The Keep / Gather buttons next to a quest or diary supply item (owner pages only). */
export function supplyGoalHTML(item, qty) {
  if (isReadOnly() || !SUPPLY_ITEMS[item]) return "";
  const q = Math.max(1, +qty || 1);
  return ` <span class="supplygoal"><button type="button" class="link small" data-supplygoal="${esc(item)}" data-qty="${q}" data-mode="maintain" title="Add a goal: keep ${q} in your bank">Keep goal</button>` +
    `<button type="button" class="link small" data-supplygoal="${esc(item)}" data-qty="${q}" data-mode="obtain" title="Add a goal: gather ${q} more">Gather goal</button></span>`;
}

// Goals left out of the plan (unticked) while the planner is open.
const planOff = new Set();
// Whether the planner's goal list and step list are expanded (reset each time it opens). With a
// long list (lots of combat achievement goals, say) they start folded so the dialog stays readable.
let planGoalsOpen = false;
let planStepsOpen = false;
// The order the player dragged the steps into (step keys), or null for the suggested order. Starts
// as the pinned route's order when the planner opens; saved with the route once it's pinned.
let planOrder = null;
// What the last move did or why it wasn't allowed (also announced to screen readers).
let planMsg = "";
const PLAN_GOALS_SHOWN = 8;
const PLAN_STEPS_SHOWN = 10;
export const openGoals = () => state.goals.filter((g) => g.type !== "custom" && !goalProgress(g, state.snap).done);

/** One step of a route: title (quests link to the wiki), time, which goals it's for, notes. */
function stepHTML(s, { showFor = true } = {}) {
  const quest = s.key.startsWith("quest:") ? s.key.slice(6) : null;
  const title = quest ? `<a href="${esc(wikiPage(quest))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(quest)} on the OSRS Wiki">${esc(s.title)}</a>` : esc(s.title);
  // What asks for this step directly ("Needed for The Hand in the Sand"), then the goals it's on
  // the way to when that doesn't already say so.
  const needed = (s.neededBy ?? []).filter((n) => !s.completes.includes(n));
  const neededText = needed.length && !needed.every((n) => s.forGoals.includes(n)) ? `Needed for ${needed.join(", ")}` : "";
  const forText = showFor && !(s.completes.length && s.forGoals.length === 1) && !(neededText && s.forGoals.every((g) => needed.includes(g))) ? `For: ${s.forGoals.join(", ")}` : "";
  // Ironman supply steps list their items (with what's still missing) instead of the one-line note.
  const shops = shopNote(s.items);
  const items = s.items?.length ? `<ul class="pitems">${s.items.map(supplyHTML).join("")}</ul>${shops ? `<span class="pf">${esc(shops)}</span>` : ""}` : "";
  // A training step for an Ironman's items: "Needed for Runite bar for Song of the Elves" already
  // says what its note says (the note is for the RuneLite panel, which doesn't show `neededBy`).
  const note = items ? "Ironman: you can't buy these, so make or gather them before you start"
    : s.iron && s.kind === "skill" && neededText ? null : s.note;
  const lockedRegion = s.blocked?.length ? `Needs the ${s.blocked.join(s.blockedEither ? " or " : ", ")} region${s.blocked.length === 1 ? "" : "s"}, which you haven't unlocked` : "";
  // A quest dragged after a training step it would have helped no longer counts towards it.
  const late = s.late?.length ? `${s.late.join(", ")} now comes after this step, so its XP isn't counted here` : "";
  const sub = [lockedRegion, neededText, forText, late, note].filter(Boolean).join(". ");
  return `<span class="pt">${title}</span>${s.iron ? `<span class="ironstep" title="Only on Ironman routes: for quest items you can't buy">Ironman</span>` : ""}${s.completes.length ? " ✓ goal" : ""}${s.shared ? `<span class="shared" title="${esc(s.forGoals.join(", "))}">shared by ${s.forGoals.length}</span>` : ""}
    ${s.hours ? `<span class="ph">· ${esc(hoursRangeText(s.hours))}</span>` : ""}
    ${sub ? `<span class="pf">${esc(sub)}</span>` : ""}${items}`;
}

/** One item on an Ironman supply step: "12 × Magic logs: cut magic trees (Woodcutting 75, you need it), or ...". */
function supplyHTML(i) {
  // Each level or quest the usual way needs: bold while missing, ticked once you have it.
  const lv = [...Object.entries(i.skills ?? {}).map(([k, l]) => `${cap(k)} ${l}`), ...(i.quests ?? [])]
    .map((x) => (i.missing?.includes(x) ? `<b title="You don't have this yet">${esc(x)}</b>` : `${esc(x)} ✓`));
  const name = i.qty > 1 ? `${i.qty} × ${i.item}` : i.item;
  return `<li><a href="${esc(wikiPage(i.item))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(i.item)} on the OSRS Wiki">${esc(name)}</a>${i.shop ? `<span class="shopstar" title="${esc(`Also sold in shops: ${i.shop}`)}">*</span>` : ""}: ${esc(i.how ?? "make or gather it")}${lv.length ? ` (${lv.join(", ")})` : ""}${i.alt ? `, or ${esc(i.alt)}` : ""}${i.held > 0 && i.held < i.qty ? ` <span class="muted">(you hold ${i.held}, as of last bank visit)</span>` : ""}${supplyGoalHTML(i.item, i.qty)}</li>`;
}

/** "About 3–5 hours for the 2 training steps with a time; 7 steps without a time estimate". */
function planTimeText(plan) {
  const t = plan.total;
  const time = t.timed ? `${cap(hoursRangeText(t))} for the ${t.timed} training step${t.timed === 1 ? "" : "s"} with a time` : "";
  const untimed = t.untimed ? `${t.untimed} step${t.untimed === 1 ? "" : "s"} without a time estimate (quests, unlisted skills)` : "";
  return [time, untimed].filter(Boolean).join("; ");
}

/** "Unlock X" buttons for the regions this league has, and a note for the ones it doesn't (you can't unlock those). */
function unlockHTML(regions) {
  const has = leagueRegionList(state.snap);
  const can = regions.filter((r) => has.includes(r));
  const cant = regions.filter((r) => !has.includes(r));
  return [...can.map((r) => `<button type="button" class="link small" data-region="${esc(r)}">Unlock ${esc(r)}</button>`),
    ...cant.map((r) => `<span class="muted">${esc(r)} isn't in this league${state.name === SAMPLE ? " (change the sample's league rules on the page)" : ""}</span>`)].join(" ");
}

/** The notes under a plan: what it couldn't plan, and where the times come from. */
function planNotes(plan) {
  return `
    ${plan.blocked?.length ? `<p class="plannote"><b>Can't be finished with your regions:</b> ${plan.blocked.map((b) => `${esc(b.title)} (needs ${esc(b.regions.join(b.either ? " or " : ", "))}${isReadOnly() ? "" : `: ${unlockHTML(b.regions)}`})`).join("; ")}.</p>` : ""}
    ${plan.unchecked?.length ? `<p class="plannote">Not in this profile, so not planned (if you haven't done them, copy a fresh profile from the plugin): ${esc(plan.unchecked.join(", "))}.</p>` : ""}
    ${plan.unknown.length ? `<p class="plannote">Not in our requirement tables, so their own requirements aren't included (check the wiki): ${esc(plan.unknown.join(", "))}.</p>` : ""}
    ${plan.unordered?.length ? `<p class="plannote">Left out because our requirement tables have them waiting for each other, so they can't be put in order (check the wiki): ${esc(plan.unordered.join(", "))}.</p>` : ""}
    ${plan.skipped.length ? `<p class="plannote">Custom goals aren't planned: ${esc(plan.skipped.join(", "))}.</p>` : ""}
    <p class="plannote">Quest requirements are from the OSRS Wiki, down every prerequisite chain. Times use the wiki training guides' XP rates and assume you start each skill where you are now. Fixed XP from quests earlier on the route (OSRS Wiki) is taken off the training; quest lamps, where you choose the skill, are listed but not counted. A requirement the wiki says a boost can meet is planned at the boosted level for accounts that aren't Ironmen (the step says so); items you already own aren't counted.${leagueInfo(state.snap) ? ` On a league account the XP multiplier applies to training times and to quest XP rewards alike (lamps shown multiplied too).` : ""}${accountKind(state.snap).iron ? " As an Ironman, quest and diary items you can't buy are steps of their own (only the quests and diary tiers we've checked so far)." : ""}</p>`;
}

// The plan the dialog is showing (what a drag works on).
let planPlan = null;

/** The drag handle and up/down arrows on a step of the planner (owner pages only). */
function moveHTML(s, i, n) {
  const t = esc(s.title);
  return `<span class="stepmove"><button type="button" class="grip" data-grip="${i}" aria-label="Move ${t}: drag, or press the up and down arrow keys" title="Drag to move (or use the arrow keys)">⠿</button>` +
    `<button type="button" class="mv" data-move="up" data-i="${i}" aria-label="Move ${t} up" ${i === 0 ? "disabled" : ""}>▲</button>` +
    `<button type="button" class="mv" data-move="down" data-i="${i}" aria-label="Move ${t} down" ${i === n - 1 ? "disabled" : ""}>▼</button></span>`;
}

/** The goal ids the planner has ticked. */
const pickedIds = () => openGoals().filter((g) => !planOff.has(g.id)).map((g) => g.id);

/** Why step `s` can't go where it was dragged ("Song of the Elves needs Train Smithing to 70 first, ..."). */
function whyNot(s, r, wantedIndex, from) {
  if (wantedIndex < from && wantedIndex < r.lo && r.after) return `${s.title} needs ${r.after} first, so it can't go above it.`;
  if (wantedIndex > from && wantedIndex > r.hi && r.before) return `${r.before} needs ${s.title} first, so ${s.title} can't go below it.`;
  return "";
}

/**
 * Move step `from` towards `to` (kept to where it may go) and keep the result: held for when the
 * route is pinned, or saved straight away when this is the pinned route.
 */
function moveStep(from, to) {
  const steps = planPlan.steps;
  const s = steps[from], r = moveRange(steps, from);
  planMsg = whyNot(s, r, to, from);
  const keys = reorderKeys(steps, from, to);
  if (keys.some((k, i) => k !== steps[i].key)) {
    const next = planRoute(state.snap, openGoals().filter((g) => !planOff.has(g.id)), { order: keys });
    setOrder(next.custom ? keys : null);
  }
  renderPlan();
  return keys.indexOf(s.key);
}

/** Hold a new order, and save it when the planner is showing the pinned route. */
function setOrder(order) {
  planOrder = order;
  if (state.route && sameIds(state.route.goals, pickedIds())) {
    const { order: _old, ...rest } = state.route;
    saveRoute(order ? { ...rest, order } : rest);
    renderRoute();
  }
}

export function renderPlan() {
  const open = openGoals();
  const picked = open.filter((g) => !planOff.has(g.id));
  // Few goals: always listed. Many: a one-line summary until expanded.
  const foldable = open.length > PLAN_GOALS_SHOWN;
  const goalsOpen = !foldable || planGoalsOpen;
  $("#planpick").innerHTML = (foldable ? `<div class="planpickhead"><span>${picked.length} of ${open.length} goals ticked</span>
      <button type="button" class="btn tiny ghost" data-plantoggle="goals" aria-expanded="${goalsOpen}">${goalsOpen ? "Hide goals ▴" : "Show goals ▾"}</button></div>` : "")
    + (goalsOpen ? `<div class="planpicklist">${open.map((g) => `<label><input type="checkbox" data-plan="${esc(g.id)}" ${planOff.has(g.id) ? "" : "checked"}> ${esc(goalTitle(g))}</label>`).join("")}</div>` : "");
  // League accounts: toggle regions here to see what unlocking them does to the route.
  if (leagueInfo(state.snap) && !isReadOnly()) {
    $("#planpick").innerHTML += `<div class="planregions"><div class="muted small">Regions you can use. Unlock one to see how it changes the route. ${esc(regionLimitText())}${state.leagueRegions ? "" : " Nothing is left out until you pick one."}</div><div class="regionchips">${regionChipsHTML()}</div></div>`;
  }
  const plan = planRoute(state.snap, picked, { order: planOrder });
  if (!plan.steps.length) {
    $("#planbody").innerHTML = `<p class="muted small">${open.length ? "Tick at least one goal." : "No unfinished goals to plan."}</p>`;
    return;
  }
  planPlan = plan;
  const edit = !isReadOnly() && plan.steps.length > 1;
  const goalsIn = plan.steps.reduce((n, s) => n + s.completes.length, 0);
  const ids = picked.map((g) => g.id);
  const pinned = state.route && sameIds(state.route.goals, ids);
  const stepsFold = plan.steps.length > PLAN_STEPS_SHOWN && !planStepsOpen;
  const stepsShown = stepsFold ? plan.steps.slice(0, PLAN_STEPS_SHOWN) : plan.steps;
  $("#planbody").innerHTML = `
    <p class="plansum"><b>${plan.steps.length} steps</b> for ${goalsIn} goal${goalsIn === 1 ? "" : "s"}. ${esc(planTimeText(plan))}.
      ${plan.custom ? `<span class="customtag" title="You've moved steps from the order TaskMaster suggested">Custom order</span>` : ""}
      ${plan.custom && !isReadOnly() ? `<button type="button" class="btn tiny ghost" data-planreset>Reset to suggested order</button>` : ""}</p>
    ${edit ? `<p class="muted small planhelp">Drag a step by its ⠿ handle, or use its arrows, to change the order. A step can't go before something it needs.${plan.custom && !pinned ? " Your order is saved when you pin the route." : ""}</p>
    <p class="planmsg" id="planmsg" role="status" aria-live="polite">${esc(planMsg)}</p>` : ""}
    <ol class="planlist${edit ? " movable" : ""}">${stepsShown.map((s, i) => `<li data-key="${esc(s.key)}" class="${s.completes.length ? "goalstep" : ""}">${edit ? moveHTML(s, i, plan.steps.length) : ""}${stepHTML(s)}</li>`).join("")}</ol>
    ${plan.steps.length > PLAN_STEPS_SHOWN ? `<p class="more"><button type="button" class="btn tiny ghost" data-plantoggle="steps" aria-expanded="${!stepsFold}">${stepsFold ? `Show all ${plan.steps.length} steps ▾` : "Show fewer steps ▴"}</button></p>` : ""}
    <div class="planfoot" ${isReadOnly() ? "hidden" : ""}>
      <button id="planpin" type="button" class="btn primary" ${pinned ? "disabled" : ""}>${pinned ? "Pinned to the page ✓" : state.route ? "Pin this route instead" : "Pin this route to the page"}</button>
      <span class="muted small">${pinned ? "It's shown above your goals and updates as you progress." : "Keeps it above your goals, updating as you progress."}</span>
    </div>
    ${planNotes(plan)}`;
}

// The goals a pinned route plans for, kept per profile in this browser, plus the step keys it had
// when pinned (for "4 of 19 steps done"). Steps are worked out again on every render, so finished
// ones drop off by themselves and new requirements show up.
const routeKey = (name) => `tm.route:${keyOf(name)}`;
export const loadRoute = (name) => store.json(routeKey(name), null);
const sameIds = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const ROUTE_SHOWN = 4;

export function saveRoute(route) {
  if (isReadOnly()) return;
  state.route = route;
  // Per sample account too, like marks and hidden suggestions (storeName).
  if (route) store.set(routeKey(storeName(state.name)), JSON.stringify(route));
  else store.remove(routeKey(storeName(state.name)));
  schedulePicks(); // the RuneLite panel shows the pinned route too
}

/**
 * The pinned route as it's sent with the picks: { route, visitorRoute, view }.
 *   route:        for the owner's RuneLite panel, or null
 *   visitorRoute: the same planned without the bank counts, for everyone else: which steps are there,
 *                 and "[you hold N]" on one, would show what is in the bank. "same" without counts.
 *   view:         { goals, keys, order? } for visitors, who plan it themselves; null when nothing is pinned.
 */
export function routeToSend() {
  const r = state.route;
  const open = withoutBank(state.snap);
  const shared = pinnedRoute(open);
  const same = open === state.snap;
  // The keys from when it was pinned leave out supplies that were in the bank then. The steps planned
  // now without the counts are added (they don't change how many count as done) and the order they are
  // listed in says nothing.
  const planned = (shared?.plan?.steps ?? []).map((s) => s.key);
  const view = r && {
    goals: r.goals, keys: [...new Set([...(r.keys ?? []), ...planned])].sort(),
    ...(r.order?.length ? { order: planned } : {}),
  };
  return { route: panelRoute(same ? shared : pinnedRoute()), visitorRoute: same ? "same" : panelRoute(shared), view };
}

/** A pinned route (pinnedRoute) as the RuneLite panel shows it, or null. */
function panelRoute(p) {
  if (!p?.plan?.steps.length) return null;
  return {
    goals: p.goals.map(goalTitle), done: p.done, total: p.total, left: p.plan.steps.length, time: planTimeText(p.plan),
    steps: p.plan.steps.slice(0, 30).map((s) => ({
      key: s.key, title: s.title, hours: s.hours ? hoursRangeText(s.hours) : null,
      for: s.forGoals, goal: s.completes.length > 0, note: s.note,
      pts: stepPoints(s.key),
    })),
  };
}

/**
 * Whether a step from when the route was pinned is done now, judged from the profile (so steps
 * that only dropped off because their goal was removed don't count). Quest point and combat level
 * steps have no target in their key: they count as done once they're no longer needed.
 */
function stepDone(key, stillPlanned, s) {
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  if (kind === "skill") return (s.skills?.[rest[0]]?.xp ?? 0) >= Number(rest[1]);
  if (kind === "quest") return (s.quests ?? []).some((q) => q.name === id && q.state === "FINISHED");
  if (kind === "goal") { const g = state.goals.find((x) => x.id === id); return !!g && goalProgress(g, s).done; }
  // An Ironman's supplies ("iron:quest:<name>", "iron:diary:<region>:<tier>"): done once the
  // quest or diary tier is.
  if (kind === "iron") return stepDone(id, stillPlanned, s);
  if (kind === "diary") return !!s.diaries?.[rest[0]]?.[rest[1]];
  return !stillPlanned.has(key);
}

/** The pinned route's current plan for profile `s`: { goals, plan, done, total }, or null when nothing's pinned. */
function pinnedRoute(s = state.snap) {
  const r = state.route;
  if (!r) return null;
  const goals = state.goals.filter((g) => r.goals.includes(g.id));
  const plan = goals.length ? planRoute(s, goals, { order: r.order }) : null;
  const planned = new Set((plan?.steps ?? []).map((x) => x.key));
  const done = (r.keys ?? []).filter((k) => !planned.has(k) && stepDone(k, planned, s)).length;
  return { goals, plan, done, total: done + planned.size };
}

/** Bullets the "For" list starts with while it's collapsed. */
const ROUTE_FOR_SHOWN = 3;
/** Whether the route's "For" list is expanded (this page view only). */
let routeForOpen = false;

/**
 * The goals a route is for, as bullets: "every task up to a tier" goals for two or more bosses
 * fold into one bullet ("Every task up to Elite at 42 bosses") whose boss names show when the
 * list is expanded. A toggle (bottom right) shows or hides the rest.
 */
function routeForHTML(goals) {
  const items = [];
  const groups = new Map();
  for (const g of goals) {
    if (g.type === "caboss" && !isGeneralCa(g.monster)) {
      const k = g.tier;
      if (!groups.has(k)) { groups.set(k, { tier: g.tier, bosses: [], goal: g }); items.push(groups.get(k)); }
      groups.get(k).bosses.push(g.monster);
    } else items.push({ goal: g });
  }
  const lines = items.map((it) => {
    if (!it.bosses || it.bosses.length === 1) return { text: esc(goalTitle(it.goal)) };
    const lead = it.tier === "Easy" ? "Every Easy task" : `Every task up to ${esc(it.tier)}`;
    return { text: `${lead} at ${it.bosses.length} bosses`, sub: it.bosses.map((b) => `<li>${esc(b)}</li>`).join("") };
  });
  const open = routeForOpen;
  const hidden = Math.max(0, lines.length - ROUTE_FOR_SHOWN);
  const canToggle = hidden > 0 || lines.some((l) => l.sub);
  const shown = open ? lines : lines.slice(0, ROUTE_FOR_SHOWN);
  return `<div class="routefor">
      <span class="muted small">For ${goals.length === 1 ? "1 goal" : `${goals.length} goals`}:</span>
      <ul>${shown.map((l) => `<li>${l.text}${open && l.sub ? `<ul class="rfsub">${l.sub}</ul>` : ""}</li>`).join("")}</ul>
      ${canToggle ? `<button type="button" class="btn tiny ghost rftoggle" data-route="for" aria-expanded="${open}">${open ? "Show less ▴" : hidden ? `+${hidden} more ▾` : "Show bosses ▾"}</button>` : ""}
    </div>`;
}

export function renderRoute() {
  renderCaPoints(); // the Combat tab says what the route's goals add
  const el = $("#route");
  const p = pinnedRoute();
  el.hidden = !p;
  if (!p) return;
  const ro = isReadOnly();
  const head = (extra = "") => `
    <div class="panelhead">
      <h3 id="route-h">${ro ? "Their route" : "Your route"}</h3>
      <span class="routeacts">${ro ? "" : `${extra}<button type="button" class="btn tiny ghost" data-route="unpin">Unpin</button>`}</span>
    </div>
    ${p.goals.length ? routeForHTML(p.goals) : ""}`;
  if (!p.goals.length) {
    el.innerHTML = `${head()}<p class="muted small">The goals this route was for have been removed. Plan a new one from your goals.</p>`;
    return;
  }
  const steps = p.plan.steps;
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 100;
  if (!steps.length) {
    el.innerHTML = `${head()}<p class="routedone">Route complete: every goal on it is done. ✓</p>`;
    return;
  }
  const multi = p.goals.length > 1;
  el.innerHTML = `${head(`<button type="button" class="btn tiny" data-route="edit">Change goals</button>`)}
    <div class="routemeta">
      <span>${p.done} of ${p.total} steps done</span>
      <div class="bar" style="--c:var(--good)"><i style="width:${pct}%"></i></div>
      <span class="rt">${esc(planTimeText(p.plan))}.${p.plan.custom ? ` <span class="customtag" title="${ro ? "The owner" : "You"} moved steps from the order TaskMaster suggested">Custom order</span>` : ""}</span>
    </div>
    <ol class="planlist" start="1">${steps.slice(0, ROUTE_SHOWN).map((s, i) => `
      <li class="${i === 0 ? "next" : ""} ${s.completes.length ? "goalstep" : ""}">${i === 0 ? `<span class="nexttag">Next</span>` : ""}${stepHTML(s, { showFor: multi })}</li>`).join("")}
    </ol>
    ${steps.length > ROUTE_SHOWN ? `<p class="more"><button type="button" class="link" data-route="all">See all ${steps.length} steps</button></p>` : ""}`;
}

/**
 * Open the planner with the pinned route's goals ticked (or every goal when nothing's pinned).
 * With `withIds` (goals just added): those, plus the pinned route's goals if there is one.
 */
export function openPlanner(withIds = null) {
  planOff.clear();
  planOrder = state.route?.order?.length ? state.route.order : null;
  planMsg = "";
  planGoalsOpen = false;
  planStepsOpen = false;
  const on = (g) => withIds?.includes(g.id) || (state.route ? state.route.goals.includes(g.id) : !withIds);
  for (const g of openGoals()) if (!on(g)) planOff.add(g.id);
  renderPlan();
  $("#plandlg").showModal();
}

$("#planbtn").addEventListener("click", () => openPlanner());
$("#plandlg").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-region]");
  if (chip && !isReadOnly()) { toggleRegion(chip.dataset.region); renderPlan(); return; }
  const tog = e.target.closest("[data-plantoggle]")?.dataset.plantoggle;
  if (tog) {
    if (tog === "goals") planGoalsOpen = !planGoalsOpen; else planStepsOpen = !planStepsOpen;
    renderPlan();
    return;
  }
  if (e.target.closest("#planpin")) {
    if (isReadOnly()) return;
    const picked = openGoals().filter((g) => !planOff.has(g.id));
    const plan = planRoute(state.snap, picked, { order: planOrder });
    saveRoute({ goals: picked.map((g) => g.id), keys: plan.steps.map((s) => s.key), ...(planOrder ? { order: planOrder } : {}), at: Date.now() });
    renderRoute();
    e.currentTarget.close();
    $("#route").scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) e.currentTarget.close();
});
$("#route").addEventListener("click", (e) => {
  const b = e.target.closest("[data-route]");
  if (!b) return;
  if (b.dataset.route === "unpin") { if (!isReadOnly()) { saveRoute(null); renderRoute(); } return; }
  if (b.dataset.route === "for") { routeForOpen = !routeForOpen; renderRoute(); return; }
  openPlanner();
});
$("#plandlg").addEventListener("change", (e) => {
  const box = e.target.closest("[data-plan]");
  if (!box) return;
  planMsg = "";
  if (box.checked) planOff.delete(box.dataset.plan); else planOff.add(box.dataset.plan);
  renderPlan();
});

// ---- Reordering the steps (owner pages only) ----------------------------------------------------
// Drag a step by its handle, or use its arrows or the arrow keys on the handle. Where a step may go
// comes from `moveRange` (never before something it needs, never after something that needs it).

/** Put focus back on the same control after the list is drawn again. */
function refocus(key, sel) {
  const li = [...$("#planbody").querySelectorAll("li[data-key]")].find((x) => x.dataset.key === key);
  (li?.querySelector(sel) ?? li?.querySelector("[data-grip]"))?.focus();
}

/** Move step `i` one place up or down (the arrow buttons and the arrow keys). */
function nudge(i, dir) {
  if (isReadOnly() || !planPlan?.steps[i]) return;
  const key = planPlan.steps[i].key;
  const at = moveStep(i, i + (dir === "up" ? -1 : 1));
  refocus(key, `[data-move="${dir}"]:not([disabled])`);
  return at;
}

$("#plandlg").addEventListener("click", (e) => {
  if (isReadOnly()) return;
  if (e.target.closest("[data-planreset]")) {
    planMsg = "";
    setOrder(null);
    renderPlan();
    return;
  }
  const mv = e.target.closest("[data-move]");
  if (mv) nudge(+mv.dataset.i, mv.dataset.move);
});

$("#plandlg").addEventListener("keydown", (e) => {
  const grip = e.target.closest?.("[data-grip]");
  if (!grip || isReadOnly() || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  nudge(+grip.dataset.grip, e.key === "ArrowUp" ? "up" : "down");
});

let drag = null;

function dragRows() { return [...$("#planbody").querySelectorAll(".planlist > li")]; }

/** Where the pointer would drop the dragged step: its place in the list once it's taken out. */
function dropIndex(y) {
  const rows = dragRows();
  let t = 0;
  rows.forEach((li, i) => {
    if (i === drag.from) return;
    const r = li.getBoundingClientRect();
    if (r.top + r.height / 2 < y) t++;
  });
  return t;
}

function dragMark(t) {
  const rows = dragRows();
  const r = moveRange(planPlan.steps, drag.from);
  const max = Math.min(r.hi, rows.length - 1);
  const to = Math.max(r.lo, Math.min(max, t));
  rows.forEach((li, i) => {
    li.classList.toggle("dragsrc", i === drag.from);
    li.classList.toggle("nodrop", i !== drag.from && (i < r.lo || i > r.hi));
    li.classList.remove("dropbefore", "dropafter");
  });
  if (to !== drag.from) rows[to]?.classList.add(to < drag.from ? "dropbefore" : "dropafter");
  const why = whyNot(planPlan.steps[drag.from], r, t, drag.from);
  const msg = $("#planmsg");
  if (msg) msg.textContent = why;
  drag.to = to;
  drag.raw = t;
}

function dragEnd(commit) {
  if (!drag) return;
  const { from, to, raw, pointer, grip } = drag;
  drag = null;
  try { grip.releasePointerCapture(pointer); } catch { /* already released */ }
  $("#planbody").querySelector(".planlist")?.classList.remove("dragging");
  if (commit) {
    const key = planPlan.steps[from].key;
    // `raw` (where the pointer is) tells moveStep what to explain if the step was held back.
    moveStep(from, Math.max(0, raw ?? to));
    refocus(key, "[data-grip]");
  } else renderPlan();
}

$("#plandlg").addEventListener("pointerdown", (e) => {
  const grip = e.target.closest("[data-grip]");
  if (!grip || isReadOnly() || (e.pointerType === "mouse" && e.button !== 0) || !planPlan) return;
  e.preventDefault();
  drag = { from: +grip.dataset.grip, to: +grip.dataset.grip, raw: +grip.dataset.grip, pointer: e.pointerId, grip };
  grip.setPointerCapture(e.pointerId);
  $("#planbody").querySelector(".planlist")?.classList.add("dragging");
  dragMark(drag.from);
});
$("#plandlg").addEventListener("pointermove", (e) => { if (drag && e.pointerId === drag.pointer) dragMark(dropIndex(e.clientY)); });
$("#plandlg").addEventListener("pointerup", (e) => { if (drag && e.pointerId === drag.pointer) dragEnd(true); });
$("#plandlg").addEventListener("pointercancel", () => dragEnd(false));
$("#plandlg").addEventListener("keydown", (e) => { if (drag && e.key === "Escape") { e.preventDefault(); dragEnd(false); } });
