// League trophy badges: the highest trophy tier the account owns in each league, shown next to the
// name only for the leagues the player chose. Nothing is shown by default. The trophies come from
// the game (the plugin reads the League Trophies screen), so they can't be claimed by hand.

import { store } from "../storage.js";
import { leagueBadgePicks, leagueBadgesToShare, leagueTrophies } from "../recommender.js";
import { isReadOnly, keyOf } from "./data.js";
import { state, storeName } from "./state.js";
import { renderSummary } from "./summary.js";
import { renderShowcasePicker } from "./showcase.js";
import { $, cap, esc } from "./dom.js";
import { schedulePicks } from "./publish.js";

export const leagueBadgeKey = (name) => `tm.leagueBadges:${keyOf(name)}`;
export function loadLeagueBadges(name) {
  try {
    return leagueBadgesToShare(JSON.parse(store.get(leagueBadgeKey(name))));
  } catch {
    return [];
  }
}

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

/** "Demonic Pacts · Dragon", with the tier's colour. */
const badge = (t, extra = "") =>
  `<span class="leaguebadge tier-${t.tier}${extra}" title="${esc(`${t.league}: ${cap(t.tier)} trophy`)}"><span class="pip" aria-hidden="true"></span>${esc(t.league)} · ${esc(cap(t.tier))}</span>`;

/** How many league badges the banner shows before the rest collapse into a "+N" chip. */
export const LEAGUE_BANNER_MAX = 3;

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
    : preview || isReadOnly() ? `<span class="leaguebadge more" title="${esc(names)}">+${rest.length}</span>`
      : `<button type="button" class="leaguebadge more" data-showcase-open="league" title="${esc(`Also shown: ${names}. Click to change`)}">+${rest.length}</button>`;
  return `<div class="leaguebadges" aria-label="League trophies">${shown.slice(0, LEAGUE_BANNER_MAX).map((t) => badge(t)).join("")}${more}</div>`;
}

/** Whether this profile has any league trophy, so the showcase dialog has a League tab. */
export const hasLeagueTrophies = () => leagueTrophies(state.snap).length > 0;

/** The League tab of the showcase dialog: one switch per league the account has a trophy for. */
export function leaguePickerHTML() {
  const have = leagueTrophies(state.snap);
  const rows = have.map((t) => {
    const on = state.leagueBadges.includes(t.league);
    return `<li><button type="button" class="pick${on ? " on" : ""}" data-league-badge="${esc(t.league)}" aria-pressed="${on}">
      <span class="leaguebadge tier-${t.tier}"><span class="pip" aria-hidden="true"></span></span><span class="grow">${esc(t.league)}</span><span class="muted small">${esc(cap(t.tier))} trophy</span></button></li>`;
  }).join("");
  return `<p class="note">Read from your League Trophies screen in game, so only trophies you own are listed. Switch on the leagues whose badge you want next to your name.</p><ul class="showcaselist">${rows}</ul>`;
}

$("#showcasedlg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-league-badge]");
  if (b && !isReadOnly()) toggleLeagueBadge(b.dataset.leagueBadge);
});
