// Showcase: favourites and league badges the player chose to show next to their name. The dialog
// opens on a short list of slots with a live preview of the banner; "Change" opens a search-first
// picker for one slot, and "All slots" goes back.

import { store } from "../storage.js";
import { showcasePicks, SHOWCASE_KINDS, showcaseChoices, showcaseSuggestion, leagueBadgePicks, hiscoreBadges, hiscoreRankUrl, HISCORE_BADGES, leagueInfo } from "../recommender.js";
import { HISCORES_URL, REPORT_EMAIL } from "../config.js";
import { iconImg, itemUrl, spriteUrl } from "../game-icons.js";
import { isReadOnly, keyOf, syncApi } from "./data.js";
import { state, storeName } from "./state.js";
import { renderSummary } from "./summary.js";
import { renderTabs } from "./account.js";
import { $, esc } from "./dom.js";
import { schedulePicks } from "./publish.js";
import { hasLeagueTrophies, leagueBadgesHTML, leaguePickerHTML } from "./league.js";

const SLOT_LABEL = { item: "Item or pet", boss: "Boss", quest: "Quest", skill: "Skill", hiscore: "Hiscores", league: "League badges" };
const SLOT_WHAT = { item: "item or pet", boss: "boss", quest: "quest", skill: "skill" };
/** The slots, in the order the dialog lists them: the four favourites, the hiscores badge, then League badges when the profile has a trophy. */
const slots = () => [...SHOWCASE_KINDS, "hiscore", ...(hasLeagueTrophies() ? ["league"] : [])];
/** How many rows a picker shows before the player types: the rest is a search away (skills are few, so all show). */
const PICKER_FIRST = 8;
const PICKER_MAX = 40;

export const showcaseKey = (name) => `tm.showcase:${keyOf(name)}`;
export function loadShowcase(name) {
  const raw = store.get(showcaseKey(name));
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === "object") return v;
  } catch { /* the first version saved just the item's name */ }
  return raw && raw !== "-" ? { item: raw } : {};
}
/** Pick `key` for a slot, or clear it with "" / null. */
export function setShowcase(kind, key) {
  const next = { ...state.showcase };
  if (key) next[kind] = key; else delete next[kind];
  state.showcase = next;
  const k = showcaseKey(storeName(state.name));
  if (Object.keys(next).length) store.set(k, JSON.stringify(next)); else store.remove(k);
  renderSummary();
  renderTabs();
  if ($("#showcasedlg").open) renderShowcasePicker();
  schedulePicks(); // visitors of the share link see it too
}
/** The hiscores badges there are to pick: only for an uploaded profile, with the ranks the service sent. */
const badges = () => hiscoreBadges(state.source?.kind === "sync" ? state.source.hiscore?.ranks : null);
/** What shows: each slot's choice, or null when it's empty or doesn't apply (any more). */
export const picks = () => ({ ...showcasePicks(state.snap, state.showcase), hiscore: badges().find((b) => b.key === state.showcase.hiscore) ?? null });

/** Fetch the owner's rank on all three lists: a profile only comes with the one its saved badge shows. */
async function loadRanks() {
  const source = state.source;
  if (source?.kind !== "sync" || !source.edit || isReadOnly()) return;
  try {
    source.hiscore = await syncApi(`/v1/hiscores/${encodeURIComponent(source.id)}`, { headers: { "X-Edit-Token": source.edit } });
  } catch { return; /* an older or unreachable service: the page stays as it was */ }
  if (state.source !== source) return; // another profile was opened meanwhile
  renderSummary();
  if ($("#showcasedlg").open) renderShowcasePicker();
}
/** On load: this browser's badge isn't the one saved with the profile (picked just now, or elsewhere). */
export function loadMissingRank() {
  const want = state.showcase.hiscore;
  if (HISCORE_BADGES.includes(want) && state.source?.hiscore?.state === "listed" && !state.source.hiscore.ranks[want]) loadRanks();
}
/** Why there is no hiscores badge to pick. */
function noBadgeText() {
  if (leagueInfo(state.snap)) return "League accounts aren't on the hiscores.";
  const at = state.source?.kind === "sync" ? state.source.hiscore?.state : "out";
  if (at === "listed") return "You're on the hiscores, but there's nothing to rank yet. Open this page again after your next upload.";
  if (at === "blocked") return `This name was reported, so it isn't shown on the hiscores. If it's your name, write to ${REPORT_EMAIL}.`;
  if (at === "taken") return "Another account is showing this name on the hiscores, so there's no rank to show.";
  if (at === "out") return "Join the hiscores to show your rank: in RuneLite, open the OSRS TaskMaster plugin's settings and switch on Automatic upload and Join the hiscores. It's here after your next upload.";
  return "Your hiscores rank isn't available right now. Try again later.";
}
export const showcaseCount = () => Object.values(picks()).filter(Boolean).length + leagueBadgePicks(state.snap, state.leagueBadges).length;

/** The icon for a choice: an item from the game cache, or a skill/quest sprite. */
const choiceIcon = (c, cls = "gicon tiny") =>
  c.itemId != null ? iconImg(itemUrl(c.itemId), { cls: `${cls} item` }) : iconImg(spriteUrl(c.sprite), { cls });
/** "1/3,000 from Vorkath" for items; each other kind already has its own detail. */
const choiceDetail = (kind, c) => (kind !== "item" ? c.detail
  : c.rarity ? `${c.rarity}${c.from ? ` from ${c.from}` : ""}` : c.pet ? "Pet" : (c.page ?? ""));

/** The showcase item next to the name. In the dialog's preview it is plain (`preview`), not a button. */
export function showcaseItemHTML(preview = false) {
  const o = picks().item;
  if (!o) return "";
  const icon = choiceIcon(o, "gicon");
  const detail = choiceDetail("item", o);
  const inner = icon || `<span class="name">${esc(o.name)}</span>`;
  const cls = `showcase${o.pet ? " pet" : ""}`;
  if (preview) return `<span class="${cls}">${inner}</span>`;
  return `<button type="button" class="${cls}" data-showcase-open="item" title="${esc(`${o.name}${detail ? ` (${detail})` : ""}. Click to change`)}" aria-label="${esc(`Showcase item: ${o.name}. Change it`)}">${inner}</button>`;
}

/** The favourite boss, quest and skill and the hiscores badge, one line under the name (at most four
 * chips). On someone else's page the hiscores badge is a link to their row on the hiscores. */
export function showcaseChipsHTML(preview = false) {
  const p = picks();
  const text = { boss: (c) => `${c.name}${c.kc ? ` · ${c.kc.toLocaleString()} KC` : ""}`, quest: (c) => c.name, skill: (c) => `${c.name} ${c.level}`, hiscore: (c) => c.text };
  const chips = ["boss", "quest", "skill", "hiscore"].filter((k) => p[k]).map((k) => {
    const cls = `favchip ${k}${k === "skill" && p[k].level >= 99 ? " max" : ""}`;
    const inner = `${choiceIcon(p[k])}<span>${esc(text[k](p[k]))}</span>`;
    if (!preview && k === "hiscore" && isReadOnly()) {
      return `<a class="${cls}" href="${esc(hiscoreRankUrl(HISCORES_URL, p[k].key, state.snap.player.name))}" title="See their place on the hiscores">${inner}</a>`;
    }
    return preview ? `<span class="${cls}">${inner}</span>`
      : `<button type="button" class="${cls}" data-showcase-open="${k}" title="${esc(`${k === "hiscore" ? "Hiscores rank" : `Favourite ${k}`}${k === "boss" && p[k].detail ? `: ${p[k].detail}` : ""}. Click to change`)}">${inner}</button>`;
  });
  return chips.length ? `<div class="favs" role="group" aria-label="Favourites">${chips.join("")}</div>` : "";
}

/** The banner as the dialog's preview shows it: name, item and league badges, then the favourites. */
function previewHTML() {
  const name = esc(state.snap?.player?.name ?? state.name ?? "");
  const league = leagueBadgesHTML({ preview: true });
  const favs = showcaseChipsHTML(true);
  return `<div class="showcasepreview" role="group" aria-label="Preview of your banner"><span class="muted small">Preview</span>
    <div class="whohead"><strong class="pname">${name}</strong>${showcaseItemHTML(true)}${league}</div>${favs}
    ${!league && !favs && !picks().item ? '<span class="muted small">Nothing chosen yet: only your name shows.</span>' : ""}</div>`;
}

/** Open the dialog on the slot list, or straight on one slot (a click on a chip or badge). */
export function openShowcase(kind) {
  state.showcaseTab = slots().includes(kind) ? kind : null;
  $("#showcasefilter").value = "";
  renderShowcasePicker();
  $("#showcasedlg").showModal();
  if (state.showcaseTab === "hiscore") loadRanks();
}

/** Back to the slot list. */
export function showcaseOverview() {
  state.showcaseTab = null;
  $("#showcasefilter").value = "";
  renderShowcasePicker();
}

/** Open one slot's picker from the slot list. */
export function showcaseSlot(kind) {
  state.showcaseTab = slots().includes(kind) ? kind : null;
  $("#showcasefilter").value = "";
  renderShowcasePicker();
  if (state.showcaseTab === "hiscore") loadRanks();
}

/** The dialog: the preview, then either the slot list or one slot's picker. */
export function renderShowcasePicker() {
  const kind = slots().includes(state.showcaseTab) ? state.showcaseTab : null;
  $("#showcasepreview").innerHTML = previewHTML();
  const nav = $("#showcasenav");
  if (!kind) {
    nav.innerHTML = "";
    $("#showcasefilter").hidden = true;
    $("#showcasebody").innerHTML = slotListHTML();
    return;
  }
  nav.innerHTML = `<button type="button" class="link" data-showcase-back>← All slots</button><strong>${esc(SLOT_LABEL[kind])}</strong>`;
  if (kind === "league") {
    $("#showcasefilter").hidden = true;
    $("#showcasebody").innerHTML = leaguePickerHTML();
    return;
  }
  if (kind === "hiscore") {
    $("#showcasefilter").hidden = true;
    $("#showcasebody").innerHTML = badgePickerHTML();
    return;
  }
  $("#showcasefilter").hidden = false;
  $("#showcasebody").innerHTML = pickerHTML(kind);
}

/** One row per slot: what is shown now, and Change (or Choose), with Remove for a slot that has a pick. */
function slotListHTML() {
  const p = picks();
  const rows = slots().map((k) => {
    let value = "";
    if (k === "league") {
      const n = leagueBadgePicks(state.snap, state.leagueBadges).length;
      value = n ? `${n} badge${n === 1 ? "" : "s"} shown` : "";
    } else if (p[k]) {
      value = `${choiceIcon(p[k])}<span>${esc(p[k].text ?? p[k].name)}</span>`;
    }
    // A badge that doesn't apply right now is kept for later, and can still be taken off.
    const kept = k === "hiscore" && !value && HISCORE_BADGES.includes(state.showcase.hiscore);
    return `<li class="slotrow"><span class="slotname">${esc(SLOT_LABEL[k])}</span>
      <span class="slotval grow">${value || `<em class="muted">${kept ? "Not on the hiscores now" : "Not shown"}</em>`}</span>
      <button type="button" class="btn small" data-showcase-slot="${k}">${value ? "Change" : "Choose"}</button>
      ${(value || kept) && k !== "league" ? `<button type="button" class="btn small ghost" data-showcase-clear="${k}" aria-label="${esc(`Stop showing your ${SLOT_LABEL[k].toLowerCase()}`)}">Remove</button>` : ""}</li>`;
  }).join("");
  return `<ul class="slotlist">${rows}</ul>
    <p class="muted small">You can also click ☆ in the Skills, Quests, Collection log and Pets tabs. Every slot is optional. Kept in this browser, and shown to anyone you share your link with.</p>`;
}

/** The Hiscores picker: the player's rank on each list they're on, or why there is none. */
function badgePickerHTML() {
  const all = badges();
  if (!all.length) return `<p class="note">${esc(noBadgeText())}</p>`;
  const current = picks().hiscore;
  const row = (key, on, inner, cls = "") => `<li><button type="button" class="pick${cls}${on ? " on" : ""}" data-showcase-pick="${key}" aria-pressed="${on}">${inner}</button></li>`;
  return `<ul class="showcaselist">
      ${row("", !current, '<span class="grow">Don\'t show a hiscores rank</span>', " none")}
      ${all.map((b) => row(b.key, current?.key === b.key, `${choiceIcon(b)}<span class="grow">${esc(b.name)}</span><span class="muted small">${esc(b.detail)}</span>`)).join("")}
    </ul>
    <p class="note">Your rank and figures come from the hiscores, so they stay up to date by themselves.</p>`;
}

/** A slot's picker: a few suggested rows to start, the rest a search away. */
function pickerHTML(kind) {
  const p = picks();
  const current = p[kind];
  const q = $("#showcasefilter").value.trim().toLowerCase();
  const all = showcaseChoices(state.snap, kind);
  const tip = showcaseSuggestion(state.snap, kind);
  const what = SLOT_WHAT[kind];
  const row = (c, extra = "") => {
    const on = current?.key === c.key;
    return `<li><button type="button" class="pick${on ? " on" : ""}" data-showcase-pick="${esc(c.key)}" aria-pressed="${on}">
      ${choiceIcon(c)}<span class="grow">${esc(c.name)}${extra}</span><span class="muted small">${esc(choiceDetail(kind, c))}</span></button></li>`;
  };
  let shown, more = 0;
  if (q) {
    const hits = all.filter((c) => c.name.toLowerCase().includes(q));
    shown = hits.slice(0, PICKER_MAX);
    more = hits.length - shown.length;
  } else {
    // The current pick and the suggestion first, then the top of the list (all of it for skills).
    const first = [current, tip].filter(Boolean).filter((c, i, a) => a.findIndex((x) => x.key === c.key) === i);
    const rest = all.filter((c) => !first.some((f) => f.key === c.key));
    const room = kind === "skill" ? rest.length : Math.max(0, PICKER_FIRST - first.length);
    shown = [...first, ...rest.slice(0, room)];
    more = all.length - shown.length;
  }
  $("#showcasefilter").placeholder = all.length ? `Search ${all.length.toLocaleString()} ${kind === "item" ? "items you own" : `${what}s`}` : `Search ${what}s`;
  return `
    <ul class="showcaselist">
      <li><button type="button" class="pick none${current ? "" : " on"}" data-showcase-pick="" aria-pressed="${!current}"><span class="grow">Don't show ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}</span></button></li>
      ${shown.map((c) => row(c, !q && c === tip && c !== current ? ' <span class="tag">Suggested</span>' : "")).join("")}
    </ul>
    ${more > 0 ? `<p class="note">${more.toLocaleString()} more. ${q ? "Keep typing to narrow it." : "Type above to search."}</p>` : ""}
    ${!all.length ? `<p class="note">${kind === "item" ? "Nothing obtained in your collection log yet. Open it in-game and click Search, then sync."
      : kind === "boss" ? "No bosses in this profile yet. Open a boss's collection log page in-game, then sync." : "Nothing in this profile yet."}</p>`
      : q && !shown.length ? `<p class="note">Nothing matches that.</p>` : ""}`;
}
