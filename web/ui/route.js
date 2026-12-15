// The route planner and the pinned route.

import { regionChipsHTML, regionLimitText, toggleRegion } from "./league.js";
import {
  goalProgress, hoursRangeText, accountKind, goalTitle, planRoute, isGeneralCa, shopNote, leagueInfo, leagueRegionList,
} from "../recommender.js";
import { store } from "../storage.js";
import { SAMPLE, state, storeName } from "./state.js";
import { $, cap, esc } from "./dom.js";
import { wikiPage } from "./cards.js";
import { isReadOnly, keyOf } from "./data.js";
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
  const sub = [lockedRegion, neededText, forText, note].filter(Boolean).join(". ");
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
  const plan = planRoute(state.snap, picked);
  if (!plan.steps.length) {
    $("#planbody").innerHTML = `<p class="muted small">${open.length ? "Tick at least one goal." : "No unfinished goals to plan."}</p>`;
    return;
  }
  const goalsIn = plan.steps.reduce((n, s) => n + s.completes.length, 0);
  const ids = picked.map((g) => g.id);
  const pinned = state.route && sameIds(state.route.goals, ids);
  const stepsFold = plan.steps.length > PLAN_STEPS_SHOWN && !planStepsOpen;
  const stepsShown = stepsFold ? plan.steps.slice(0, PLAN_STEPS_SHOWN) : plan.steps;
  $("#planbody").innerHTML = `
    <p class="plansum"><b>${plan.steps.length} steps</b> for ${goalsIn} goal${goalsIn === 1 ? "" : "s"}. ${esc(planTimeText(plan))}.</p>
    <ol class="planlist">${stepsShown.map((s) => `<li class="${s.completes.length ? "goalstep" : ""}">${stepHTML(s)}</li>`).join("")}</ol>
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

/** The pinned route as the RuneLite panel shows it (sent with the picks), or null. */
export function routeForPanel() {
  const p = pinnedRoute();
  if (!p?.plan?.steps.length) return null;
  return {
    goals: p.goals.map(goalTitle), done: p.done, total: p.total, left: p.plan.steps.length, time: planTimeText(p.plan),
    steps: p.plan.steps.slice(0, 30).map((s) => ({
      key: s.key, title: s.title, hours: s.hours ? hoursRangeText(s.hours) : null,
      for: s.forGoals, goal: s.completes.length > 0, note: s.note,
    })),
  };
}

/**
 * Whether a step from when the route was pinned is done now, judged from the profile (so steps
 * that only dropped off because their goal was removed don't count). Quest point and combat level
 * steps have no target in their key: they count as done once they're no longer needed.
 */
function stepDone(key, stillPlanned) {
  const s = state.snap;
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  if (kind === "skill") return (s.skills?.[rest[0]]?.xp ?? 0) >= Number(rest[1]);
  if (kind === "quest") return (s.quests ?? []).some((q) => q.name === id && q.state === "FINISHED");
  if (kind === "goal") { const g = state.goals.find((x) => x.id === id); return !!g && goalProgress(g, s).done; }
  // An Ironman's supplies ("iron:quest:<name>", "iron:diary:<region>:<tier>"): done once the
  // quest or diary tier is.
  if (kind === "iron") return stepDone(id, stillPlanned);
  if (kind === "diary") return !!s.diaries?.[rest[0]]?.[rest[1]];
  return !stillPlanned.has(key);
}

/** The pinned route's current plan: { goals, plan, done, total }, or null when nothing's pinned. */
function pinnedRoute() {
  const r = state.route;
  if (!r) return null;
  const goals = state.goals.filter((g) => r.goals.includes(g.id));
  const plan = goals.length ? planRoute(state.snap, goals) : null;
  const planned = new Set((plan?.steps ?? []).map((s) => s.key));
  const done = (r.keys ?? []).filter((k) => !planned.has(k) && stepDone(k, planned)).length;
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
      <span class="rt">${esc(planTimeText(p.plan))}.</span>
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
    const plan = planRoute(state.snap, picked);
    saveRoute({ goals: picked.map((g) => g.id), keys: plan.steps.map((s) => s.key), at: Date.now() });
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
  if (box.checked) planOff.delete(box.dataset.plan); else planOff.add(box.dataset.plan);
  renderPlan();
});
