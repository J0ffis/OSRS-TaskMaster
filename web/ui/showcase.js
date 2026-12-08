// Showcase: favourites the player chose to show next to their name.

import { store } from "../storage.js";
import { showcasePicks, SHOWCASE_KINDS, showcaseChoices, showcaseSuggestion } from "../recommender.js";
import { iconImg, itemUrl, spriteUrl } from "../game-icons.js";
import { keyOf } from "./data.js";
import { state, storeName } from "./state.js";
import { renderSummary } from "./summary.js";
import { renderTabs } from "./account.js";
import { $, esc } from "./dom.js";
import { schedulePicks } from "./publish.js";

const SHOWCASE_LABEL = { item: "Item or pet", boss: "Boss", quest: "Quest", skill: "Skill" };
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
export const picks = () => showcasePicks(state.snap, state.showcase);
export const showcaseCount = () => Object.values(picks()).filter(Boolean).length;

/** The icon for a choice: an item from the game cache, or a skill/quest sprite. */
const choiceIcon = (c, cls = "gicon tiny") =>
  c.itemId != null ? iconImg(itemUrl(c.itemId), { cls: `${cls} item` }) : iconImg(spriteUrl(c.sprite), { cls });
/** "1/3,000 from Vorkath" for items; each other kind already has its own detail. */
const choiceDetail = (kind, c) => (kind !== "item" ? c.detail
  : c.rarity ? `${c.rarity}${c.from ? ` from ${c.from}` : ""}` : c.pet ? "Pet" : (c.page ?? ""));

export function showcaseItemHTML() {
  const o = picks().item;
  if (!o) return "";
  const icon = choiceIcon(o, "gicon");
  const detail = choiceDetail("item", o);
  return `<button type="button" class="showcase${o.pet ? " pet" : ""}" data-showcase-open="item" title="${esc(`${o.name}${detail ? ` (${detail})` : ""}. Click to change`)}" aria-label="${esc(`Showcase item: ${o.name}. Change it`)}">${icon || `<span class="name">${esc(o.name)}</span>`}</button>`;
}

export function showcaseChipsHTML() {
  const p = picks();
  const text = { boss: (c) => `${c.name}${c.kc ? ` · ${c.kc.toLocaleString()} KC` : ""}`, quest: (c) => c.name, skill: (c) => `${c.name} ${c.level}` };
  const chips = ["boss", "quest", "skill"].filter((k) => p[k]).map((k) =>
    `<button type="button" class="favchip ${k}${k === "skill" && p[k].level >= 99 ? " max" : ""}" data-showcase-open="${k}" title="${esc(`Favourite ${k}${k === "boss" && p[k].detail ? `: ${p[k].detail}` : ""}. Click to change`)}">${choiceIcon(p[k])}<span>${esc(text[k](p[k]))}</span></button>`);
  return chips.length ? `<div class="favs" aria-label="Favourites">${chips.join("")}</div>` : "";
}

export function openShowcase(kind) {
  state.showcaseTab = SHOWCASE_KINDS.includes(kind) ? kind : SHOWCASE_KINDS.find((k) => !picks()[k]) ?? "item";
  $("#showcasefilter").value = "";
  renderShowcasePicker();
  $("#showcasedlg").showModal();
}
export function renderShowcasePicker() {
  const kind = state.showcaseTab;
  const p = picks();
  const current = p[kind];
  const q = $("#showcasefilter").value.trim().toLowerCase();
  const all = showcaseChoices(state.snap, kind);
  const list = all.filter((c) => !q || c.name.toLowerCase().includes(q));
  const tip = showcaseSuggestion(state.snap, kind);
  const row = (c, extra = "") => {
    const on = current?.key === c.key;
    return `<li><button type="button" class="pick${on ? " on" : ""}" data-showcase-pick="${esc(c.key)}" aria-pressed="${on}">
      ${choiceIcon(c)}<span class="grow">${esc(c.name)}${extra}</span><span class="muted small">${esc(choiceDetail(kind, c))}</span></button></li>`;
  };
  const what = { item: "item or pet", boss: "boss", quest: "quest", skill: "skill" }[kind];
  $("#showcasetabs").innerHTML = SHOWCASE_KINDS.map((k) =>
    `<button type="button" role="tab" data-showcase-tab="${k}" aria-selected="${k === kind}">${SHOWCASE_LABEL[k]}${p[k] ? ' <span class="dot" aria-label="(chosen)">●</span>' : ""}</button>`).join("");
  $("#showcasefilter").placeholder = `Filter ${kind === "item" ? "what you own" : `${what}s`}`;
  $("#showcasebody").innerHTML = `
    <ul class="showcaselist">
      <li><button type="button" class="pick none${current ? "" : " on"}" data-showcase-pick="" aria-pressed="${!current}"><span class="grow">Don't show a ${what}</span></button></li>
      ${tip && !q ? row(tip, ' <span class="tag">Suggested</span>') : ""}
      ${list.filter((c) => q || c !== tip).map((c) => row(c)).join("")}
    </ul>
    ${!all.length ? `<p class="note">${kind === "item" ? "Nothing obtained in your collection log yet. Open it in-game and click Search, then sync."
      : kind === "boss" ? "No bosses in this profile yet. Open a boss's collection log page in-game, then sync." : "Nothing in this profile yet."}</p>`
      : q && !list.length ? `<p class="note">Nothing matches that.</p>` : ""}`;
}
