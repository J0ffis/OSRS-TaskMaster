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
  return `<div class="leaguebadges" aria-label="League trophies">${shown.slice(0, LEAGUE_BANNER_MAX).map((t) => badge(t, { preview })).join("")}${more}</div>`;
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
