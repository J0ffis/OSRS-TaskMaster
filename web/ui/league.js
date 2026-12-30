// League trophy badges: the highest trophy tier the account owns in each league, shown next to the
// name only for the leagues the player chose. Nothing is shown by default. The trophies come from
// the game (the plugin reads the League Trophies screen), so they can't be claimed by hand.

import { store } from "../storage.js";
import {
  applyManual, leagueBadgePicks, leagueRuleNames, withLeagueRules, leagueBadgesToShare, leagueInfo, leagueRegionList, leagueRegions, leagueRules, leagueTrophies,
  LEAGUE_XP_CHOICES, regionHiddenContent, withLeagueMultiplier, withLeagueRegions,
} from "../recommender.js";
import { isReadOnly, keyOf } from "./data.js";
import { SAMPLE, state, storeName } from "./state.js";
import { renderAll, renderSummary } from "./summary.js";
import { renderShowcasePicker } from "./showcase.js";
import { $, cap, esc } from "./dom.js";
import { iconImg, leagueTrophyUrl } from "../game-icons.js";
import { schedulePicks } from "./publish.js";

export const leagueBadgeKey = (name) => `tm.leagueBadges:${keyOf(name)}`;
export function loadLeagueBadges(name) {
  try {
    return leagueBadgesToShare(JSON.parse(store.get(leagueBadgeKey(name))));
  } catch {
    return [];
  }
}

// The league XP multiplier picked on this page for a profile (this browser only), instead of the
// one the plugin sent: TaskMaster can't read it from the game, and it changes with relics.
export const leagueXpKey = (name) => `tm.leagueXp:${keyOf(name)}`;
/** The profile as the page works with it: hand marks, then the league choices (XP multiplier, regions). */
export function rebuildSnap() {
  const played = state.name === SAMPLE ? withLeagueRules(state.raw, state.sampleLeague) : state.raw;
  state.snap = withLeagueRegions(withLeagueMultiplier(applyManual(played, state.marks), state.leagueXp), state.leagueRegions);
}

// The regions picked for a league profile (this browser only): null until picked, so nothing is hidden
// before the player says what their league lets them use.
export const leagueRegionsKey = (name) => `tm.leagueRegions:${keyOf(name)}`;
function loadLeagueRegions(name) {
  try {
    const v = JSON.parse(store.get(leagueRegionsKey(name)) ?? "null");
    return Array.isArray(v) ? v.filter((r) => typeof r === "string") : null;
  } catch { return null; }
}
/** Load this profile's league choices into state (call before rebuildSnap). */
export function loadLeagueChoices(name) {
  state.leagueXp = loadLeagueXp(name);
  // The regions picked in this browser, else the ones the profile came with (the sample's).
  state.leagueRegions = loadLeagueRegions(name) ?? (Array.isArray(state.raw?.player?.league?.regions) ? state.raw.player.league.regions : null);
}

/** Tick or untick a region ("" clears the picks, so nothing is restricted again), then redo the suggestions and the route. */
export function toggleRegion(region) {
  const k = leagueRegionsKey(storeName(state.name));
  if (!region) state.leagueRegions = null;
  else {
    const cur = new Set(state.leagueRegions ?? []);
    if (!cur.delete(region)) cur.add(region);
    state.leagueRegions = leagueRegionList(state.snap).filter((r) => cur.has(r));
  }
  if (state.leagueRegions) store.set(k, JSON.stringify(state.leagueRegions)); else store.remove(k);
  rebuildSnap();
  renderAll();
}

export function loadLeagueXp(name) {
  const n = Math.floor(Number(store.get(leagueXpKey(name))));
  return n >= 1 && n <= 100 ? n : null;
}

/** Pick a league XP multiplier ("" goes back to the plugin's), then redo every time estimate and the route with it. */
export function setLeagueXp(value) {
  const n = Math.floor(Number(value));
  state.leagueXp = n >= 1 && n <= 100 ? n : null;
  const k = leagueXpKey(storeName(state.name));
  if (state.leagueXp) store.set(k, String(state.leagueXp)); else store.remove(k);
  rebuildSnap();
  renderAll();
}

/**
 * The XP multiplier switch, on a league profile only and never on someone else's view-only page:
 * the level times and the route follow it. The plugin's own value is the starting point.
 */
export function leagueXpHTML() {
  const l = leagueInfo(state.snap);
  if (!l || isReadOnly()) return "";
  const choices = [...new Set([...LEAGUE_XP_CHOICES, l.xpMultiplier])].sort((a, b) => a - b);
  const fromPlugin = leagueInfo(state.raw)?.xpMultiplier ?? 1;
  return `${regionsHTML(l)}<div class="leaguexp"><label class="muted small" title="Training times and your route divide by this. The plugin's League XP multiplier setting fills it in; change it here to see what a different multiplier does.">${esc(l.name)} XP multiplier
    <select id="leaguexp">${choices.map((m) => `<option value="${m}"${m === l.xpMultiplier ? " selected" : ""}>${m}x${m === fromPlugin ? " (from the plugin)" : ""}</option>`).join("")}</select></label>${state.leagueXp ? '<button type="button" id="leaguexpreset" class="link small">Use the plugin\'s</button>' : ""}</div>`;
}

/**
 * The league region chips: tick the regions your league lets you use and suggestions and the route
 * leave out what sits in the others. Regions the league always opens are ticked and fixed. Nothing is
 * hidden until you tick one.
 */
/** The region toggles themselves: one chip per region of this league, the always-open ones fixed on. */
export function regionChipsHTML() {
  const regions = leagueRegionList(state.snap);
  const rules = leagueRules(state.snap);
  const picked = state.leagueRegions ?? [];
  return regions.map((x) => {
    const always = rules.always.includes(x);
    const on = always || picked.includes(x);
    return `<button type="button" class="toggle regionchip" data-region="${esc(x)}" aria-pressed="${on}"${always ? " disabled" : ""} title="${always ? "Always open in this league" : on ? "Click to lock this region" : "Click to unlock this region"}">${esc(x)}</button>`;
  }).join("");
}

/** "2 of 4 picked." from the league's pick limit (a hint: nothing stops you ticking more). */
export function regionLimitText() {
  const limit = leagueRules(state.snap).limit;
  const n = (state.leagueRegions ?? []).length;
  return limit ? `${n} of ${limit} picked${n > limit ? " (more than the league allows)" : ""}.` : "";
}

function regionsHTML(l) {
  if (!leagueRegionList(state.snap).length) return "";
  const rules = leagueRules(state.snap);
  const r = leagueRegions(state.snap);
  const hidden = r ? regionHiddenContent(state.snap) : [];
  const limit = ` ${regionLimitText()}`;
  const chips = regionChipsHTML();
  // No league is running to copy, so the sample can play under any league's rules, or none.
  const names = leagueRuleNames();
  const rulesPick = state.name === SAMPLE
    ? `<label class="muted small">League rules <select id="leaguerules">${names.map((n) => `<option value="${esc(n)}"${n === l.name ? " selected" : ""}>${esc(n)}</option>`).join("")}<option value="Custom league"${names.includes(l.name) ? "" : " selected"}>Custom league (any regions)</option></select></label>`
    : "";
  const out = hidden.length
    ? `<details class="regionout"><summary>${hidden.length} quest${hidden.length === 1 ? "" : "s"}, boss${hidden.length === 1 ? "" : "es"} and log page${hidden.length === 1 ? "" : "s"} out of reach</summary><ul>${hidden.map((h) => `<li>${esc(h.content)} <span class="muted">needs ${esc(h.regions.join(h.either ? " or " : ", "))}</span></li>`).join("")}</ul></details>`
    : "";
  return `<div class="leagueregions">${rulesPick}<div class="muted small" title="${esc(rules.note)}">${esc(l.name)} regions you can use.${limit}${r ? "" : " Nothing is left out until you pick one."} ${state.leagueRegions ? '<button type="button" id="regionreset" class="link small">Clear</button>' : ""}</div><div class="regionchips">${chips}</div>${out}</div>`;
}

$("#summary").addEventListener("change", (e) => {
  if (e.target.id === "leaguexp" && !isReadOnly()) setLeagueXp(e.target.value);
  if (e.target.id === "leaguerules" && state.name === SAMPLE) {
    state.sampleLeague = e.target.value;
    store.set("tm.sampleLeague", state.sampleLeague);
    rebuildSnap();
    renderAll();
  }
});
$("#summary").addEventListener("click", (e) => {
  if (e.target.closest("#leaguexpreset") && !isReadOnly()) setLeagueXp("");
  const chip = e.target.closest("[data-region]");
  if (chip && !isReadOnly()) toggleRegion(chip.dataset.region);
  if (e.target.closest("#regionreset") && !isReadOnly()) toggleRegion("");
});

/** Show or hide one league's badge (the owner's choice; visitors of a share link see it too). */
export function toggleLeagueBadge(league) {
  const on = state.leagueBadges.includes(league);
  state.leagueBadges = on ? state.leagueBadges.filter((l) => l !== league) : leagueBadgesToShare([...state.leagueBadges, league]);
  const k = leagueBadgeKey(storeName(state.name));
  if (state.leagueBadges.length) store.set(k, JSON.stringify(state.leagueBadges)); else store.remove(k);
  renderSummary();
  if ($("#showcasedlg").open) renderShowcasePicker();
  schedulePicks();
}

/**
 * One league badge: the trophy's own icon in a frame, like the showcase pet (tinted by tier), with
 * "Demonic Pacts: Dragon trophy" as its tooltip. A button for the owner (opens the League slot);
 * a trophy whose icon wasn't exported shows as a text pill instead.
 */
function badge(t, { preview = false } = {}) {
  const label = `${t.league}: ${cap(t.tier)} trophy`;
  const icon = iconImg(leagueTrophyUrl(t.league, t.tier), { cls: "gicon item" });
  const inner = icon || `<span class="name">${esc(t.league)} · ${esc(cap(t.tier))}</span>`;
  const cls = `showcase leaguetrophy tier-${t.tier}`;
  if (preview || isReadOnly()) return `<span class="${cls}" title="${esc(label)}" role="img" aria-label="${esc(label)}">${inner}</span>`;
  return `<button type="button" class="${cls}" data-showcase-open="league" title="${esc(`${label}. Click to change`)}" aria-label="${esc(`${label}. Change your league badges`)}">${inner}</button>`;
}

/** How many league badges the banner shows before the rest collapse into a "+N" chip. */
export const LEAGUE_BANNER_MAX = 5;

/**
 * The badges the player chose, as one small cluster next to the name, for everyone who sees the
 * profile. Past LEAGUE_BANNER_MAX the rest become "+N" (a button for the owner, opening the League
 * slot; a plain chip naming them for visitors). `preview` is the dialog's copy: nothing clickable.
 */
export function leagueBadgesHTML({ preview = false } = {}) {
  const shown = leagueBadgePicks(state.snap, state.leagueBadges);
  if (!shown.length) return "";
  const rest = shown.slice(LEAGUE_BANNER_MAX);
  const names = rest.map((t) => `${t.league} (${cap(t.tier)})`).join(", ");
  const more = !rest.length ? ""
    : preview || isReadOnly() ? `<span class="showcase leaguetrophy more" title="${esc(names)}"><span class="name">+${rest.length}</span></span>`
      : `<button type="button" class="showcase leaguetrophy more" data-showcase-open="league" title="${esc(`Also shown: ${names}. Click to change`)}"><span class="name">+${rest.length}</span></button>`;
  return `<div class="leaguebadges" role="group" aria-label="League trophies">${shown.slice(0, LEAGUE_BANNER_MAX).map((t) => badge(t, { preview })).join("")}${more}</div>`;
}

/** Whether this profile has any league trophy, so the showcase dialog has a League tab. */
export const hasLeagueTrophies = () => leagueTrophies(state.snap).length > 0;

/** The League tab of the showcase dialog: one switch per league the account has a trophy for. */
export function leaguePickerHTML() {
  const have = leagueTrophies(state.snap);
  const rows = have.map((t) => {
    const on = state.leagueBadges.includes(t.league);
    return `<li><button type="button" class="pick${on ? " on" : ""}" data-league-badge="${esc(t.league)}" aria-pressed="${on}">
      ${iconImg(leagueTrophyUrl(t.league, t.tier), { cls: "gicon tiny item" }) || `<span class="leaguebadge tier-${t.tier}"><span class="pip" aria-hidden="true"></span></span>`}<span class="grow">${esc(t.league)}</span><span class="muted small">${esc(cap(t.tier))} trophy</span></button></li>`;
  }).join("");
  return `<p class="note">Read from your League Trophies screen in game, so only trophies you own are listed. Switch on the leagues whose badge you want next to your name.</p><ul class="showcaselist">${rows}</ul>`;
}

$("#showcasedlg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-league-badge]");
  if (b && !isReadOnly()) toggleLeagueBadge(b.dataset.leagueBadge);
});
