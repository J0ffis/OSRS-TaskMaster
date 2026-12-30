// Within reach and the suggestion controls (style, categories, opt-ins).

import {
  withinReach, completions, CATEGORIES, candidates, STYLE_EFFORT, CONTENT_TOGGLES, lockedContent,
  HUNT_CATEGORIES,
} from "../recommender.js";
import { skullHTML } from "../game-icons.js";
import { $, esc, keepFocus } from "./dom.js";
import { state } from "./state.js";
import { isReadOnly } from "./data.js";
import { hasGoal, toGoal } from "./goals.js";
import { titleHTML, wikiLink, wildBadge, wildTip } from "./cards.js";
import { barHTML } from "./summary.js";
import { markButton } from "./marks.js";
import { isHidden } from "./hidden.js";
import { renderHiddenList, renderLockedList } from "./locked.js";

export function renderReach() {
  keepFocus(drawReach, "#reach .track");
}
function drawReach() {
  const el = $("#reach");
  state.reach = withinReach(state.snap, { prev: state.prev, marks: state.marks });
  el.hidden = !state.reach.length;
  if (!state.reach.length) { el.innerHTML = ""; return; }
  const ready = state.reach.filter((e) => e.ready).length;
  el.innerHTML = `
    <div class="reachhead">
      <div>
        <h2>Within reach</h2>
        <p class="muted small">${ready ? `${ready} ready to do now` : "Nothing fully unlocked yet"}${state.reach.length > ready ? ` · ${state.reach.length - ready} a requirement or two away` : ""}. Requirements are from the OSRS Wiki; some levels can be boosted.</p>
      </div>
      ${state.reach.length > 3 ? `<div class="mixnav"><button type="button" class="btn tiny" data-reach-scroll="-1" aria-label="Previous">‹</button><button type="button" class="btn tiny" data-reach-scroll="1" aria-label="Next">›</button></div>` : ""}
    </div>
    <div class="track" tabindex="0" role="group" aria-label="Quests and diaries within reach">${state.reach.map(reachHTML).join("")}</div>`;
}

function reachHTML(e, i) {
  const met = e.reqs.filter((r) => r.met && !r.unknown);
  const unknown = e.reqs.filter((r) => r.unknown);
  const status = e.ready ? `<span class="reachstate ready">Ready now</span>`
    : `<span class="reachstate close">${e.missing.length} to go</span>`;
  const need = (r) => {
    const have = r.kind === "skill" || r.kind === "combat" || r.kind === "questPoints" ? ` <span class="have">${isReadOnly() ? "they" : "you"}: ${esc(r.have ?? "?")}</span>`
      : r.kind === "quest" ? ` <span class="have">${esc(String(r.have ?? "").replace("_", " ").toLowerCase())}</span>` : "";
    return `<li class="no"><span aria-hidden="true">✗</span> ${esc(r.label)}${have}</li>`;
  };
  const metLine = met.length
    ? `<li class="yes" title="${esc(met.map((r) => r.label).join(", "))}"><span aria-hidden="true">✓</span> ${esc(met.slice(0, 3).map((r) => r.label).join(", "))}${met.length > 3 ? ` and ${met.length - 3} more` : ""}</li>` : "";
  const unknownLine = unknown.length
    ? `<li class="unk" title="Not in your synced quest list, so TaskMaster can't check it"><span aria-hidden="true">?</span> ${esc(unknown.map((r) => r.label).join(", "))}</li>` : "";
  const goal = toGoal(e);
  const isGoal = goal && hasGoal(goal);
  return `
    <article class="card reach ${e.ready ? "ready" : ""}" style="--c:var(--c-${e.category})">
      <div class="cat"><span class="catname">${e.kind === "quest" ? (e.inProgress ? "Quest · started" : "Quest") : "Achievement diary"}</span>${status}</div>
      ${e.triggers.length ? `<p class="trigger"><span aria-hidden="true">✦</span> ${esc(e.triggers.slice(0, 2).join(" · "))}</p>` : ""}
      ${e.meta.region === "Wilderness" ? wildBadge({ wilderness: true }) : ""}${titleHTML(e)}
      ${e.why ? `<p class="detail">${esc(e.why)}</p>` : ""}
      ${barHTML(e)}
      <ul class="reqs">${e.missing.map(need).join("")}${metLine}${unknownLine}</ul>
      <div class="actions">
        ${goal && !isGoal && !isReadOnly() ? `<button class="btn tiny ghost" data-reach-goal="${i}" type="button">Make it a goal</button>` : ""}
        ${markButton(e)}
        ${wikiLink(e)}
      </div>
    </article>`;
}

const TIER_HINT = {
  quick: "Quick wins: things you can finish in a session or two.",
  balanced: "Balanced: a few sessions of steady work. None of these appear under Quick wins or Long haul.",
  long: "Long haul: weeks of grinding, rare drops and pets.",
  mix: "Mixed: seven picks across every tier, from tonight's quick wins to this month's long hauls.",
};
export const TIER_LABEL = { Quick: "Quick win", Medium: "Balanced", Long: "Long haul" };
export const TIER_PLURAL = { Quick: "Quick wins", Medium: "Balanced", Long: "Long hauls" };
export const TIER_METAL = { Quick: "Bronze", Medium: "Mithril", Long: "Dragon" };
export const isMix = () => state.style === "mix";

export function renderControls() {
  keepFocus(drawControls);
}
function drawControls() {
  document.querySelectorAll(".seg button").forEach((b) => {
    const on = b.dataset.style === state.style;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1; // Tab stops at the chosen one; the arrow keys move between them (events.js)
  });
  $("#tierhint").textContent = isReadOnly()
    ? `View only: ${state.name ?? "this player"}'s ${{ quick: "Quick wins", balanced: "Balanced", long: "Long haul", mix: "Mixed" }[state.style] ?? "Balanced"} suggestions, as they've set them up. Only they can change goals or what's shown.`
    : TIER_HINT[state.style] ?? "";
  // On someone else's view-only page the heading talks about them, like the route panel ("Their route").
  const who = isReadOnly() ? "Their" : "Your";
  $("#gridtitle").textContent = `${who} next ${isMix() ? "seven" : "three"} grinds`;
  const { done } = completions(state.snap);
  $("#chips").innerHTML = Object.entries(CATEGORIES).map(([k, label]) => done[k]
    ? `<span class="chip complete" style="--c:var(--c-${k})" title="Complete: nothing left to grind here">✓ ${esc(label)}</span>`
    : `<button type="button" class="chip" style="--c:var(--c-${k})" data-cat="${k}" aria-pressed="${state.cats.has(k)}">${esc(label)}</button>`).join("");
  renderOptIns();
}

// Suggestions for every tier are built once per profile/goals/filters and reused; Shuffle and
// Swap only filter this list by tier and re-randomise, so they stay instant.
export let listCache = { key: null, all: [] };
export function currentList() {
  const key = JSON.stringify([state.name, state.snap?.syncedAt, state.goals, [...state.cats].sort(), state.content]);
  if (listCache.key !== key || listCache.snap !== state.snap) {
    listCache = { key, snap: state.snap, all: candidates(state.snap, state.goals, { categories: state.cats, content: state.content }) };
  }
  const effort = STYLE_EFFORT[state.style];
  const all = visibleAll();
  return effort ? all.filter((c) => c.effort === effort) : all;
}
/** Every tier's suggestions minus the ones hidden with "Not for me" (call currentList first). */
export const visibleAll = () => listCache.all.filter((c) => !isHidden(c));

export function renderOptIns() {
  keepFocus(drawOptIns);
}
function drawOptIns() {
  renderFastest();
  $("#optins").innerHTML = Object.entries(CONTENT_TOGGLES).map(([k, label]) =>
    `<button type="button" class="toggle" data-content="${k}" aria-pressed="${!!state.content[k]}"${k === "wilderness" ? ` title="${esc(wildTip())}"` : ""}>${k === "wilderness" ? `${skullHTML()} ` : ""}${esc(label)}</button>`).join("");
  // Count across every tier, so the number doesn't jump when switching tiers.
  const locked = lockedContent(state.snap, { categories: state.cats, content: state.content });
  const btn = $("#lockedbtn");
  btn.hidden = !locked.length;
  btn.textContent = `${locked.length} hidden until unlocked`;
  state.locked = locked;
  renderLockedList();
  renderHiddenList();
}

// "Fastest logs first": only offered while the collection log or pets are switched on.
function renderFastest() {
  const btn = $("#fastest");
  const relevant = [...HUNT_CATEGORIES].some((k) => state.cats.has(k));
  btn.closest(".optin").hidden = !relevant;
  btn.setAttribute("aria-pressed", String(state.fastest));
}
