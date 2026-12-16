// Combat achievements: task cards, the boss filter and the planner.

import { isGeneralCa, caTierPlan, goalProgress, goalTitle, itemIndex } from "../recommender.js";
import { CA_TIER_POINTS, CA_TIERS, SUPPLY_ITEMS } from "../knowledge-base.js";
import { store } from "../storage.js";
import { addressFor } from "../address.js";
import { $, esc } from "./dom.js";
import { renderCards, wikiGo } from "./cards.js";
import { SAMPLE, state } from "./state.js";
import { isReadOnly } from "./data.js";
import { TIER_LABEL, renderReach } from "./suggestions.js";
import {
  addGoalFrom, newGoalId, parseAmount, renderGoalFields, renderGoals, supplyGoal, toggleItemGoal, typeaheadValue,
} from "./goals.js";
import { saveGoals } from "./publish.js";
import { openPlanner, saveRoute } from "./route.js";
import { renderTabs } from "./account.js";
import { openShowcase, renderShowcasePicker, setShowcase, showcaseOverview, showcaseSlot } from "./showcase.js";
import { renderAll, setSampleType } from "./summary.js";
import { setMark } from "./marks.js";

/** The key a task files under for the boss filter: tasks not tied to a boss share "Other". */
export const caBossKey = (t) => (isGeneralCa(t.monster) ? "Other" : t.monster);

/** Every boss that has a task in the profile, A to Z, with the general tasks last. */
export function caBossOptions(tasks) {
  const keys = [...new Set(tasks.map(caBossKey))];
  return keys
    .map((value) => ({ value, label: value === "Other" ? "Tasks not tied to a boss" : value }))
    .sort((a, b) => Number(a.value === "Other") - Number(b.value === "Other") || a.label.localeCompare(b.label));
}

/**
 * One task as the Combat tab shows it, and the planner too, so the two read the same. With `pick`
 * (planner) the card gets a checkbox and says its tier and points where the tab says "to do".
 */
export function caTaskCard(x, pick = null) {
  const title = `<span><a class="plainlink" href="${esc(wikiGo(x.name))}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a>${x.monster && x.monster !== "Other" ? ` <span class="muted small">· ${esc(x.monster)}</span>` : ""}</span>`;
  const body = `<span>${title}${x.description ? `<span class="catdesc">${esc(x.description)}</span>` : ""}</span>`;
  if (pick) {
    const pts = CA_TIER_POINTS[x.tier] ?? 1;
    return `<li class="need pick ${pick.on ? "on" : ""}" title="${esc(x.description ?? "")}"><label>
      <input type="checkbox" data-ca-task="${esc(String(x.id))}" ${pick.on ? "checked" : ""}>
      ${body}<span class="q">${esc(x.tier)} · ${pts} pt${pts === 1 ? "" : "s"}</span></label></li>`;
  }
  // Unfinished tasks can become goals right here (not on view-only pages).
  const isGoal = !x.done && state.goals.some((g) => g.type === "catask" && g.task === x.id);
  const act = x.done || isReadOnly() ? ""
    : isGoal ? `<span class="goalmark" title="This task is one of your goals">goal ✓</span>`
    : `<button type="button" class="btn tiny ghost" data-ca-goal-task="${esc(String(x.id))}" title="Add this task to your goals">+ Goal</button>`;
  return `
    <li class="${x.done ? "have" : "need"}" title="${esc(x.description ?? "")}">
      ${body}
      <span class="q">${act}${act ? " " : ""}${x.done ? (x.manual ? "marked" : "✓") : "to do"}</span>
    </li>`;
}

/** The goal for one task, as made from its card. */
function caTaskGoal(t, forTier) {
  const top = CA_TIERS.indexOf(t.tier);
  return { type: "catask", task: t.id, name: t.name, tier: t.tier, effort: top <= 1 ? "Quick" : top <= 3 ? "Medium" : "Long", ...(forTier ? { forTier } : {}) };
}

// Choose a reward tier and the bosses to get there with (tasks up to a tier you pick), then add
// them as goals: the tier itself plus one "every task up to X at boss" goal each, and plan a route.
// Whole bosses or single tasks: ticking a boss ticks all its tasks, and you can open a boss to
// tick just the ones you want. A boss with every task ticked becomes a boss goal; one with only
// some becomes a goal per task.
const caPick = { tier: null, maxTier: null, tasks: new Set(), open: new Set(), saved: "" };
/** The ticks as a comparable string, to tell whether anything changed since the planner opened. */
const caSig = () => [caPick.tier, caPick.maxTier, ...[...caPick.tasks].sort()].join("|");
const caDirty = () => caPick.tasks.size > 0 && caSig() !== caPick.saved;
const CA_LEAVE = "Are you sure you wish to exit? You have unsaved changes.";
/** Close the planner, asking first if ticks would be thrown away. */
function caClose() {
  if (caDirty() && !confirm(CA_LEAVE)) return;
  $("#cadlg").close();
}
const caIds = (b) => b.tasks.map((t) => String(t.id));
const caPts = (t) => CA_TIER_POINTS[t.tier] ?? 1;
/** Reward tiers not reached yet, easiest first. */
const caTiersLeft = () => {
  const ca = state.snap.combatAchievements ?? {};
  return CA_TIERS.filter((t) => ca.thresholds?.[t] && (ca.points ?? 0) < ca.thresholds[t]);
};
const caBossName = (b) => (b.general ? "Tasks not tied to a boss" : b.monster);
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

/** Start over for a tier: tick the bosses already on your goals for it, or else the suggestion. */
function caReset(tier, maxTier = tier) {
  Object.assign(caPick, { tier, maxTier });
  const plan = caTierPlan(state.snap, tier, { maxTier });
  const open = state.goals.filter((g) => g.forTier === tier && !goalProgress(g, state.snap).done);
  const bosses = new Set(open.filter((g) => g.type === "caboss" && g.tier === maxTier).map((g) => g.monster));
  const single = new Set(open.filter((g) => g.type === "catask").map((g) => String(g.task)));
  const ids = new Set();
  for (const b of plan.bosses) for (const id of caIds(b)) if (bosses.has(b.monster) || single.has(id)) ids.add(id);
  caPick.tasks = ids.size ? ids : new Set(plan.suggested.flatMap((m) => caIds(plan.bosses.find((b) => b.monster === m))));
  caPick.open = new Set();
  caPick.saved = caSig();
}

function openCaPlanner(tier = null) {
  const left = caTiersLeft();
  caReset(left.includes(tier) ? tier : left[0] ?? null);
  renderCaPlanner();
  $("#cadlg").showModal();
}

function renderCaPlanner() {
  const left = caTiersLeft();
  if (!caPick.tier) {
    $("#cacontrols").innerHTML = "";
    $("#cabody").innerHTML = `<p class="muted small">${(state.snap.combatAchievements?.tasks ?? []).length ? "You've reached every reward tier. ✓" : "This profile has no combat achievement tasks. Copy a fresh profile from the plugin."}</p>`;
    return;
  }
  const opt = (list, v) => list.map((t) => `<option value="${t}" ${t === v ? "selected" : ""}>${t}</option>`).join("");
  $("#cacontrols").innerHTML = `
    <label>Reward tier <select data-ca="tier">${opt(left, caPick.tier)}</select></label>
    <label>Count tasks up to <select data-ca="max">${opt(CA_TIERS, caPick.maxTier)}</select></label>`;
  const plan = caTierPlan(state.snap, caPick.tier, { maxTier: caPick.maxTier });
  const pickedOf = (b) => b.tasks.filter((t) => caPick.tasks.has(String(t.id)));
  const picked = plan.bosses.filter((b) => pickedOf(b).length);
  const pickedTasks = picked.reduce((n, b) => n + pickedOf(b).length, 0);
  const pts = picked.reduce((n, b) => n + pickedOf(b).reduce((s, t) => s + caPts(t), 0), 0);
  const pct = Math.min(100, Math.round(((plan.have + pts) / plan.need) * 100));
  const status = pts >= plan.gap
    ? `<span class="ok">Enough to reach ${esc(plan.tier)} ✓${pts > plan.gap ? ` (${pts - plan.gap} to spare)` : ""}</span>`
    : `<span class="short">${plan.gap - pts} more points needed</span>`;
  const short = plan.available < plan.gap
    ? `<p class="plannote">Every task up to ${esc(plan.maxTier)} is worth ${plan.available} points, ${plan.gap - plan.available} short of ${esc(plan.tier)}. Count harder tasks to get there.</p>` : "";
  const row = (b) => {
    const tiers = CA_TIERS.filter((t) => b.byTier[t]).map((t) => `${b.byTier[t]} ${t}`).join(", ");
    const sub = [tiers, TIER_LABEL[b.effort],
      b.locked ? `<span class="lock">Needs ${esc(b.locked.needs.join(", "))}${b.locked.region ? " (not unlocked in your league)" : " (planned on the route)"}</span>` : "",
      b.wilderness ? "Wilderness" : ""].filter(Boolean).join(" · ");
    const mine = pickedOf(b);
    const all = mine.length === b.tasks.length;
    const open = caPick.open.has(b.monster);
    const mineLeft = mine.reduce((s, t) => s + caPts(t), 0);
    const count = !mine.length || all
      ? `${b.points} pts · ${plural(b.tasks.length, "task")}`
      : `${mineLeft} of ${b.points} pts · ${mine.length} of ${plural(b.tasks.length, "task")}`;
    return `<li class="${b.locked ? "locked" : ""}">
      <div class="cahead"><label>
        <input type="checkbox" data-ca-boss="${esc(b.monster)}" ${all ? "checked" : ""} ${mine.length && !all ? "data-partial" : ""}>
        <span class="cn">${esc(caBossName(b))}</span>
        <span class="cp">${count}</span>
        <span class="cs">${sub}</span></label>
        <button type="button" class="btn tiny ghost cax" data-ca-open="${esc(b.monster)}" aria-expanded="${open}" title="${open ? "Hide" : "Choose"} individual tasks">${open ? "▾" : "▸"} Tasks</button></div>
      ${open ? `<ul class="clogitems catasks capick">${b.tasks.map((t) => caTaskCard(t, { on: caPick.tasks.has(String(t.id)) })).join("")}</ul>` : ""}
    </li>`;
  };
  $("#cabody").innerHTML = `
    <div class="casum">
      <span>You have <b>${plan.have}</b> of the <b>${plan.need}</b> points for ${esc(plan.tier)}: ${plan.gap} to go. Picked: <b>${pts}</b> points from ${plural(picked.length, "boss", "bosses")}. ${status}</span>
      <div class="bar" style="--c:${pts >= plan.gap ? "var(--good)" : "var(--c-combat)"}"><i style="width:${pct}%"></i></div>
    </div>
    <div class="caacts">
      <button type="button" class="btn tiny" data-ca-act="suggest" ${plan.suggested.length ? "" : "disabled"} title="The fewest bosses that cover the gap, best points for the work first">Pick for me</button>
      <button type="button" class="btn tiny ghost" data-ca-act="clear" ${picked.length ? "" : "disabled"}>Clear</button>
    </div>
    ${plan.bosses.length ? `<ul class="cabosses">${plan.bosses.map(row).join("")}</ul>` : `<p class="muted small">No unfinished tasks up to ${esc(plan.maxTier)}.</p>`}
    ${short}
    <div class="planfoot">
      <button type="button" class="btn primary" data-ca-act="add" ${picked.length ? "" : "disabled"}>Add as goals and plan a route</button>
      <span class="muted small">Adds the ${esc(plan.tier)} tier${(() => {
        const { whole, singles } = caSplit(plan);
        return [whole.length ? plural(whole.length, "boss goal") : "", singles.length ? plural(singles.length, "task goal") : ""].filter(Boolean).map((s) => ` and ${s}`).join("");
      })()}.</span>
    </div>
    <p class="plannote">Bosses are ordered by points for the work (easier tasks are quicker points), with locked ones last. Open a boss to pick single tasks. Tasks marked done by hand count as done.</p>`;
  // A boss with only some of its tasks ticked shows a dash in its box.
  for (const box of $("#cabody").querySelectorAll("[data-partial]")) box.indeterminate = true;
}

/** What the ticks turn into: a goal for each boss with every task ticked, a goal for each single task of the rest. */
function caSplit(plan) {
  const whole = [], singles = [];
  for (const b of plan.bosses) {
    const mine = b.tasks.filter((t) => caPick.tasks.has(String(t.id)));
    if (mine.length === b.tasks.length) whole.push(b);
    else singles.push(...mine.map((t) => ({ task: t, boss: b })));
  }
  return { whole, singles };
}

/** Add the tier and the picked bosses as goals (reusing ones you have), then open the route planner. */
function addCaGoals() {
  const plan = caTierPlan(state.snap, caPick.tier, { maxTier: caPick.maxTier });
  const ids = [];
  const add = (g) => {
    const have = state.goals.find((x) => goalTitle(x) === goalTitle(g));
    if (have) { if (g.forTier) have.forTier = g.forTier; ids.push(have.id); return; }
    const goal = { id: newGoalId(), ...g };
    state.goals.push(goal);
    ids.push(goal.id);
  };
  add({ type: "ca", tier: caPick.tier });
  const { whole, singles } = caSplit(plan);
  for (const b of whole) add({ type: "caboss", monster: b.monster, tier: caPick.maxTier, forTier: caPick.tier });
  // Single tasks, same shape as a goal made from a task's card. A boss goal this plan made earlier
  // for the same boss gives way to the tasks picked now.
  const partial = new Set(singles.map((s) => s.boss.monster));
  state.goals = state.goals.filter((g) => !(g.type === "caboss" && g.forTier === caPick.tier && g.tier === caPick.maxTier && partial.has(g.monster)));
  for (const { task: t } of singles) add(caTaskGoal(t, caPick.tier));
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
  $("#cadlg").close();
  openPlanner(ids);
}

$("#cadlg").addEventListener("change", (e) => {
  const sel = e.target.closest("[data-ca]");
  if (sel?.dataset.ca === "tier") caReset(sel.value);
  else if (sel?.dataset.ca === "max") caReset(caPick.tier, sel.value);
  const box = e.target.closest("[data-ca-boss]");
  const one = e.target.closest("[data-ca-task]");
  if (box) {
    const b = caTierPlan(state.snap, caPick.tier, { maxTier: caPick.maxTier }).bosses.find((x) => x.monster === box.dataset.caBoss);
    for (const id of b ? caIds(b) : []) { if (box.checked) caPick.tasks.add(id); else caPick.tasks.delete(id); }
  }
  if (one) { if (one.checked) caPick.tasks.add(one.dataset.caTask); else caPick.tasks.delete(one.dataset.caTask); }
  if (sel || box || one) renderCaPlannerKeepScroll();
});

/** Redraw the planner without the boss list jumping back to the top. */
function renderCaPlannerKeepScroll() {
  const top = $("#cadlg .cabosses")?.scrollTop;
  renderCaPlanner();
  if (top != null && $("#cadlg .cabosses")) $("#cadlg .cabosses").scrollTop = top;
}
$("#cadlg").addEventListener("click", (e) => {
  const act = e.target.closest("[data-ca-act]")?.dataset.caAct;
  if (act === "suggest") {
    const plan = caTierPlan(state.snap, caPick.tier, { maxTier: caPick.maxTier });
    caPick.tasks = new Set(plan.suggested.flatMap((m) => caIds(plan.bosses.find((b) => b.monster === m))));
    renderCaPlanner();
    return;
  }
  if (act === "clear") { caPick.tasks.clear(); renderCaPlanner(); return; }
  const toggle = e.target.closest("[data-ca-open]")?.dataset.caOpen;
  if (toggle != null) {
    const opening = !caPick.open.has(toggle);
    // One boss open at a time: opening another folds the rest.
    caPick.open = opening ? new Set([toggle]) : new Set();
    renderCaPlannerKeepScroll();
    // Opening a boss starts at its top, not wherever the list happened to be scrolled.
    if (opening) {
      const btn = [...$("#cadlg").querySelectorAll("[data-ca-open]")].find((b) => b.dataset.caOpen === toggle);
      btn?.closest("li")?.scrollIntoView({ block: "start" });
    }
    return;
  }
  if (act === "add") { addCaGoals(); return; }
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) caClose();
});
// Escape asks too.
$("#cadlg").addEventListener("cancel", (e) => { if (caDirty() && !confirm(CA_LEAVE)) e.preventDefault(); });

$("#gtype").addEventListener("change", renderGoalFields);
// Picking another supply category re-lists its suggestions.
$("#gfields").addEventListener("change", (e) => { if (e.target.name === "cat") renderGoalFields(); });
$("#goalform").addEventListener("submit", (e) => {
  e.preventDefault();
  if (isReadOnly()) return;
  const f = new FormData(e.target);
  const type = f.get("type") ?? $("#gtype").value;
  const g = { id: newGoalId(), type };
  if (type === "skill") Object.assign(g, { skill: f.get("skill"), level: Math.max(2, Math.min(99, +f.get("level") || 99)) });
  else if (type === "xp") {
    const n = parseAmount(f.get("xp"));
    if (!n || n > 200e6) return alert("Try an XP target like 50m (200m max).");
    Object.assign(g, { skill: f.get("skill"), xp: n });
  }
  else if (type === "quest") { const q = typeaheadValue("quest", f.get("quest")); if (!q) return alert("Pick a quest from the suggestions."); g.quest = q.key; }
  else if (type === "diary") Object.assign(g, { region: f.get("region"), tier: f.get("tier") });
  else if (type === "ca") g.tier = f.get("tier");
  else if (type === "clog") { const p = typeaheadValue("page", f.get("page")); if (!p) return alert("Pick a page from the suggestions."); g.page = p.key; }
  else if (type === "pet") { const p = typeaheadValue("pet", f.get("pet")); if (!p) return alert("Pick a pet from the suggestions."); g.pet = p.key; }
  else if (type === "supply") {
    const item = typeaheadValue("item", f.get("item"))?.key, qty = Math.round(+f.get("qty"));
    if (!SUPPLY_ITEMS[item]) return alert("Pick an item from the suggestions.");
    if (!(qty >= 1 && qty <= 1e6)) return;
    Object.assign(g, supplyGoal(item, qty, f.get("mode") === "obtain" ? "obtain" : "maintain"), { id: g.id });
  }
  else if (type === "item") {
    const raw = String(f.get("item") || "").trim();
    if (!raw) return;
    // Use the game's spelling when it matches a collection log item, so it tracks automatically.
    const known = itemIndex(state.snap).get(raw.toLowerCase());
    g.item = known ? known.name : raw;
    if (!known) g.done = false;
  }
  else { const t = String(f.get("text") || "").trim(); if (!t) return; g.text = t; g.done = false; }
  if (Object.values(g).some((v) => v == null)) return;
  state.goals.push(g);
  saveGoals();
  renderGoals();
  renderGoalFields();
  renderCards(true);
});

$("#goals").addEventListener("click", (e) => {
  const pick = e.target.closest("[data-ca-goal]");
  if (pick && !isReadOnly()) { openCaPlanner(pick.dataset.caGoal); return; }
  const del = e.target.closest("[data-del]");
  if (del && !isReadOnly()) {
    state.goals = state.goals.filter((g) => g.id !== del.dataset.del);
    saveGoals(); renderGoals(); renderCards(true);
  }
});
// Remember whether the combat achievement goals are open ("toggle" doesn't bubble: capture it).
$("#goals").addEventListener("toggle", (e) => {
  if (!e.target.matches?.("details[data-goalgroup=ca]")) return;
  state.caGoalsOpen = e.target.open;
  store.set("tm.caGoalsOpen", state.caGoalsOpen ? "1" : "0");
}, true);
$("#goals").addEventListener("change", (e) => {
  const c = e.target.closest("[data-check]");
  if (!c || isReadOnly()) return;
  const g = state.goals.find((x) => x.id === c.dataset.check);
  if (g) { g.done = c.checked; saveGoals(); renderGoals(); renderCards(true); }
});

// Collection log accordion: remember the open page and keep only one open at a time
// (also for browsers that ignore <details name>).
$("#tabbody").addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d.matches?.("details.clogpage")) return;
  if (d.open) {
    // A tray the player just opened (not one redrawn already open) starts at its top, after the
    // previous tray has closed and the page has settled.
    const justOpened = state.clogOpen !== d.dataset.page;
    state.clogOpen = d.dataset.page;
    document.querySelectorAll("details.clogpage[open]").forEach((o) => { if (o !== d) o.open = false; });
    if (justOpened) {
      // Scroll only the account window, not the whole page. (If it isn't scrolling itself, the
      // page is, so fall back to that.)
      const box = $("#tabbody");
      if (box.scrollHeight > box.clientHeight + 1) {
        box.scrollTo({ top: box.scrollTop + d.getBoundingClientRect().top - box.getBoundingClientRect().top });
      } else d.scrollIntoView({ block: "start" });
    }
  } else if (state.clogOpen === d.dataset.page) {
    state.clogOpen = null;
  }
}, true);

// Combat tab: hiding finished tasks (the boss field is a typed filter, see account.js). Viewing only, so it works on shared pages too.
$("#tabbody").addEventListener("change", (e) => {
  const f = e.target.closest?.("[data-ca-filter]");
  if (!f) return;
  const which = f.dataset.caFilter;
  state.caHideDone = f.checked;
  store.set("tm.caHideDone", f.checked ? "1" : "0");
  renderTabs();
  $(`#tabbody [data-ca-filter="${which}"]`)?.focus();
});

$("#tabbody").addEventListener("click", (e) => {
  if (isReadOnly()) return;
  if (e.target.closest("[data-ca-plan]")) return openCaPlanner();
  const addTask = e.target.closest("[data-ca-goal-task]");
  if (addTask) {
    const t = (state.snap.combatAchievements?.tasks ?? []).find((x) => String(x.id) === addTask.dataset.caGoalTask);
    if (t && !state.goals.some((g) => g.type === "catask" && g.task === t.id)) {
      state.goals.push({ id: newGoalId(), ...caTaskGoal(t) });
      saveGoals(); renderGoals(); renderReach(); renderCards(true); renderTabs();
    }
    return;
  }
  const ig = e.target.closest("[data-itemgoal]");
  if (ig) return toggleItemGoal(ig.dataset.itemgoal);
  const b = e.target.closest("[data-star]");
  if (b) setShowcase(b.dataset.star, b.dataset.key);
});
$("#showcasedlg").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) return e.currentTarget.close();
  if (e.target.closest("[data-showcase-back]")) return showcaseOverview();
  const slot = e.target.closest("[data-showcase-slot]");
  if (slot) return showcaseSlot(slot.dataset.showcaseSlot);
  const clear = e.target.closest("[data-showcase-clear]");
  if (clear) return setShowcase(clear.dataset.showcaseClear, "");
  // Picking keeps the picker open, so several slots can be set in one go.
  const pick = e.target.closest("[data-showcase-pick]");
  if (pick) setShowcase(state.showcaseTab, pick.dataset.showcasePick);
});
$("#showcasefilter").addEventListener("input", renderShowcasePicker);

// Clear all goals, after a confirmation saying what goes with them and where it's kept.
$("#cleargoals").addEventListener("click", () => {
  if (isReadOnly() || !state.goals.length) return;
  const n = state.goals.length;
  const where = state.name === SAMPLE ? "from this sample in this browser"
    : state.source?.kind === "sync" ? "from your uploaded profile, on every browser and in the RuneLite panel"
    : "from this browser";
  $("#clearbody").textContent = `This removes all ${n} goal${n === 1 ? "" : "s"} ${where}${state.route ? ", and unpins your route" : ""}. It can't be undone.`;
  $("#cleardlg").showModal();
});
$("#cleardlg").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) return e.currentTarget.close();
  if (!e.target.closest("#clearconfirm")) return;
  e.currentTarget.close();
  if (isReadOnly()) return;
  state.goals = [];
  if (state.route) saveRoute(null);
  saveGoals(); renderGoals(); renderCards(true);
});

$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (!b) return;
  state.tab = b.dataset.tab;
  renderTabs();
});

// Marking by hand: the toggle in the summary, and every "Mark done" control on cards and tabs.
$("#summary").addEventListener("click", async (e) => {
  // The owner previewing the visitor view, or back again. Nothing is saved while previewing.
  if (e.target.closest("#visitorbtn") && state.source?.edit) {
    state.viewAsVisitor = !state.viewAsVisitor;
    renderAll();
    return;
  }
  // Owners share a view-only link (the id only), never their own link with the edit token.
  const share = e.target.closest("#sharebtn");
  if (share && state.source?.kind === "sync") {
    // A public profile is shared by player name; only a private one needs its id (it can't be found by name).
    const link = `${location.origin}${location.pathname}${addressFor({ source: state.source, name: state.name, byName: true })}`;
    try {
      await navigator.clipboard.writeText(link);
      share.textContent = "Copied: view-only link";
    } catch {
      prompt("Copy this view-only link:", link);
    }
    setTimeout(() => { share.textContent = "Copy share link"; }, 2500);
    return;
  }
  // Only the owner changes the showcase: on a view-only page it is just shown.
  const open = e.target.closest("[data-showcase-open], #showcaseedit");
  if (open && !isReadOnly()) return openShowcase(open.dataset.showcaseOpen);
  if (!e.target.closest("#manualbtn")) return;
  state.manualMode = !state.manualMode;
  store.set("tm.manualMode", state.manualMode ? "1" : "0");
  renderAll();
});
$("#summary").addEventListener("change", (e) => {
  if (e.target.id === "sampletype") setSampleType(e.target.value);
});
$("#app").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-mark]");
  if (!b || !state.raw || isReadOnly()) return;
  setMark(b.dataset.mark, b.dataset.key, b.getAttribute("aria-pressed") !== "true");
});

$("#reach").addEventListener("click", (e) => {
  const nav = e.target.closest("[data-reach-scroll]");
  if (nav) {
    const track = $("#reach .track");
    const step = track.querySelector(".card")?.getBoundingClientRect().width ?? 280;
    track.scrollBy({ left: +nav.dataset.reachScroll * (step + 14), behavior: "smooth" });
    return;
  }
  const g = e.target.closest("[data-reach-goal]");
  if (g) addGoalFrom(state.reach[+g.dataset.reachGoal]);
});
