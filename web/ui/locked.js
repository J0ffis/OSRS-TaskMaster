// "Hidden until unlocked" and the list of hidden suggestions.

import { goalTitle } from "../recommender.js";
import { state } from "./state.js";
import { isReadOnly } from "./data.js";
import { hasGoal, newGoalId } from "./goals.js";
import { $, esc } from "./dom.js";
import { TIER_LABEL } from "./suggestions.js";

// Goal ids added since the dialog opened, by row (content name), for Undo and so closing it can
// offer a route for them.
export const lockedAdded = new Map();
export const lockedIds = () => new Set([...lockedAdded.values()].flat());

export function renderLockedList() {
  const rows = state.locked ?? [];
  const action = (l, i) => {
    // View-only pages can't change goals.
    if (!l.goals?.length || isReadOnly()) return "";
    const adds = l.goals.map(goalTitle).join(", ");
    const ids = lockedAdded.get(l.content) ?? [];
    if (state.goals.some((g) => ids.includes(g.id))) return `<span class="lockgoal">Added ✓ <button type="button" class="link small" data-lock-undo="${i}">Undo</button></span>`;
    if (l.goals.every(hasGoal)) return `<span class="muted small">On your goals</span>`;
    return `<button type="button" class="btn tiny ghost" data-lock-goal="${i}" title="Adds: ${esc(adds)}">Make it a goal</button>`;
  };
  $("#lockedbody").innerHTML = `<table class="list"><thead><tr><th>Content</th><th>Needs</th><th></th></tr></thead><tbody>${rows.map((l, i) =>
    `<tr><td>${esc(l.content)}</td><td>${l.needs.map(esc).join(", ")}</td><td class="lockact">${action(l, i)}</td></tr>`).join("")}</tbody></table>`;
  renderLockedAsk();
}

/** The "plan a route?" question at the foot of the dialog, shown once goals were added and it's closing. */
export function renderLockedAsk(asking = false) {
  const el = $("#lockedask");
  const ids = lockedIds();
  const added = state.goals.filter((g) => ids.has(g.id));
  el.hidden = !asking || !added.length;
  if (el.hidden) return;
  const n = added.length;
  el.innerHTML = `
    <p><b>You added ${n} goal${n === 1 ? "" : "s"}</b>: ${esc(added.map(goalTitle).join(", "))}. Plan a route to ${n === 1 ? "it" : "them"}?</p>
    <div class="planfoot">
      <button type="button" class="btn primary" data-lock-plan>Plan a route</button>
      <button type="button" class="btn ghost" data-lock-skip>Not now</button>
    </div>`;
  el.querySelector("[data-lock-plan]").focus();
}

export function openLocked() {
  lockedAdded.clear();
  renderLockedList();
  $("#lockeddlg").showModal();
}

/** Close the dialog, first asking about a route when goals were added (and not asked yet). */
export function closeLocked() {
  const asked = !$("#lockedask").hidden;
  const ids = lockedIds();
  if (!asked && state.goals.some((g) => ids.has(g.id))) {
    renderLockedAsk(true);
    $("#lockedask").scrollIntoView({ block: "nearest" });
    return;
  }
  $("#lockeddlg").close();
}

export function addLockedGoals(l) {
  const ids = [];
  for (const t of l.goals) {
    const have = state.goals.find((x) => goalTitle(x) === goalTitle(t)); // as hasGoal, but the goal itself
    if (have) {
      // Already a goal: note what it unlocks too, so the hint says so.
      if (!(have.unlocks ?? []).includes(l.content)) have.unlocks = [...(have.unlocks ?? []), l.content];
      continue;
    }
    // A quest that's itself the locked content needs no "unlocks" note.
    const g = { id: newGoalId(), ...t, ...(t.quest === l.content ? {} : { unlocks: [l.content] }) };
    state.goals.push(g);
    ids.push(g.id);
  }
  lockedAdded.set(l.content, ids);
}

// "N hidden by you": the suggestions marked "Not for me", each with a way to bring it back.
export function renderHiddenList() {
  const rows = Object.entries(state.hidden).filter(([, e]) => !e.until || e.until > Date.now())
    .sort(([, a], [, b]) => (a.until || Infinity) - (b.until || Infinity));
  const btn = $("#hiddenbtn");
  btn.hidden = !rows.length;
  btn.textContent = `${rows.length} hidden by you`;
  if (!rows.length && $("#hiddendlg").open) $("#hiddendlg").close();
  const when = (e) => (e.until ? `Until ${new Date(e.until).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "For good");
  $("#hiddenbody").innerHTML = `<table class="list"><thead><tr><th>Suggestion</th><th>Tier</th><th>Hidden</th><th></th></tr></thead><tbody>${rows.map(([id, e]) =>
    `<tr><td>${esc(e.title)}</td><td>${esc(TIER_LABEL[e.effort] ?? e.effort ?? "")}</td><td class="muted">${when(e)}</td>
      <td><button type="button" class="link small" data-unhide="${esc(id)}">Show again</button></td></tr>`).join("")}</tbody></table>
    ${rows.length > 1 ? `<p class="small"><button type="button" class="link small" data-unhide-all>Show them all again</button></p>` : ""}`;
}
