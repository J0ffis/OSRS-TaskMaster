// The suggestion cards: rendering, Challenge and Slayer, wiki links.

import {
  pickMix, pickThree, pickChallenge, accountKind, slayerTask, itemIndex, CATEGORIES, HUNT_CATEGORIES, questDetails,
} from "../recommender.js";
import { skullHTML, itemUrl, iconImg, spriteUrl } from "../game-icons.js";
import { SKILLS, CA_TIERS } from "../knowledge-base.js";
import { TIER_LABEL, TIER_METAL, TIER_PLURAL, currentList, isMix, visibleAll } from "./suggestions.js";
import { state } from "./state.js";
import { schedulePicks } from "./publish.js";
import { $, cap, esc, keepFocus } from "./dom.js";
import { barHTML, isMissing, missingWhy } from "./summary.js";
import { isReadOnly } from "./data.js";
import { toGoal } from "./goals.js";
import { markButton } from "./marks.js";

export function renderCards(fresh = false, keep = null) {
  keepFocus(() => drawCards(fresh, keep), "#cards [data-swap]", "#shuffle");
}
function drawCards(fresh, keep) {
  const list = currentList();
  if (fresh) state.picks = isMix()
    ? pickMix(list, { seed: state.seed, exclude: state.excluded, fastest: state.fastest })
    : pickThree(list, { seed: state.seed, exclude: state.excluded, fastest: state.fastest });
  else if (keep) state.picks = pickThree(list, { seed: state.seed, exclude: state.excluded, keep, fastest: state.fastest });
  if (fresh) state.challenge = pickChallenge(visibleAll(), { seed: state.seed, exclude: state.excluded, fastest: state.fastest });
  renderChallenge();
  schedulePicks();
  const el = $("#cards");
  el.classList.toggle("mix", isMix());
  if (!state.picks.length) {
    const tier = { quick: "Quick wins", balanced: "Balanced", long: "Long haul", mix: "Mixed" }[state.style];
    el.innerHTML = `<div class="emptycard">No ${esc(tier)} suggestions left with these filters. Try another tier or turn on more categories.</div>`;
    return;
  }
  const cards = state.picks.map((c, i) => cardHTML(c, i)).join("");
  if (!isMix()) { el.innerHTML = cards; finishSpin(el); return; }
  // Mixed: a ladder showing how the seven picks split across tiers, then a swipeable track.
  const count = (t) => state.picks.filter((c) => c.effort === t).length;
  el.innerHTML = `
    <div class="mixhead">
      <div class="ladder" role="group" aria-label="Picks by tier">${["Quick", "Medium", "Long"].filter(count).map((t) =>
        `<span class="rung t-${t}" style="flex:${count(t)}" title="${TIER_METAL[t]} tier"><b>${count(t)}</b> ${esc(count(t) > 1 ? TIER_PLURAL[t] : TIER_LABEL[t])}</span>`).join("")}</div>
      <div class="mixnav"><button type="button" class="btn tiny" data-scroll="-1" aria-label="Previous">‹</button><button type="button" class="btn tiny" data-scroll="1" aria-label="Next">›</button></div>
    </div>
    <div class="track" tabindex="0" role="group" aria-label="Seven suggested grinds">${cards}</div>`;
  if (spinner.mode === "all") el.querySelectorAll(".rung").forEach((r, k) => r.style.setProperty("--r", k));
  if (spinner.mode === "all") el.querySelector(".ladder")?.classList.add("pulse");
  finishSpin(el);
}

// Shuffle animation: "all" spins every card in, a number spins just that slot (Swap).
// The new picks are chosen instantly; the animation only reveals them.
export const spinner = { mode: null, turns: 0 };
function finishSpin(el) {
  spinner.mode = null;
  // Clear the animation classes afterwards (also a safety net if animations are paused).
  clearTimeout(finishSpin.t);
  finishSpin.t = setTimeout(() => {
    el.querySelectorAll(".card.spin").forEach((c) => c.classList.remove("spin"));
    el.querySelector(".ladder")?.classList.remove("pulse");
  }, 1000);
}

// Wilderness warning: other players can attack and take your items there. Hardcore accounts get a
// stronger one, since a death there also ends their Hardcore status.
const WILD_TIP = "Wilderness: other players can attack you here, and you can lose items you carry when you die. Bring only what you can afford to lose.";
const WILD_TIP_HC = "Hardcore: other players can attack you here, and dying here ends your Hardcore status as well as risking your items. Only go if you're prepared for that.";
const isHardcore = () => !!state.snap && accountKind(state.snap).hardcore;
export const wildTip = () => (isHardcore() ? WILD_TIP_HC : WILD_TIP);
export const wildBadge = (c) => c.wilderness
  ? `<span class="wildbadge${isHardcore() ? " hc" : ""}" title="${esc(wildTip())}" role="note">${skullHTML()} ${isHardcore() ? "Wilderness: risks your Hardcore status" : "Wilderness: PvP risk"}</span>`
  : "";

// The Challenge tier sits above Long haul: huge log completions that take weeks or months. It's
// never one of the regular picks or a grind style; one is offered on its own below them, as a
// long-term goal for players who want one.
export function renderChallenge() {
  const el = $("#challenge");
  const c = state.challenge;
  el.hidden = !c;
  if (!c) { el.innerHTML = ""; return; }
  el.innerHTML = `
    <article class="card challenge" style="--c:var(--t-Challenge)">
      <div class="challengehead">
        <span class="tierbadge t-Challenge" title="Third age tier: above Long haul">Challenge</span>
        <span class="muted small">A long-term goal: weeks to months of grinding, beyond Long haul.</span>
        ${pointsHTML(c)}
      </div>
      ${wildBadge(c)}${titleHTML(c)}
      <p class="detail">${esc(c.detail)}</p>
      ${barHTML(c)}
      <div class="actions">
        ${!isReadOnly() ? `<button class="btn tiny" data-challenge-swap type="button">Another challenge</button>` : ""}
        ${!isReadOnly() && toGoal(c) ? `<button class="btn tiny ghost" data-challenge-goal type="button">Take on this challenge</button>` : ""}
        ${!isReadOnly() ? `<button class="btn tiny ghost" data-challenge-notforme type="button" title="Hide this challenge for a week or for good">Not for me</button>` : ""}
        ${wikiLink(c)}
      </div>
    </article>`;
}

// The current Slayer assignment: its own card above the picks, since it's already been chosen for
// you by a Slayer master. Not affected by Shuffle, tiers or category filters.
// Bosses that count for the task: green when you can fight them, red with what's missing when not.
// Each opens the boss's wiki page.
function bossChips(bosses) {
  if (!bosses?.length) return "";
  return `<p class="bosses small"><span class="muted">Also counts:</span> ${bosses.map((b) => {
    const open = !b.needs.length;
    const tip = open ? `You can fight ${b.name} on this task` : `Needs ${b.needs.join(", ")}`;
    return `<a class="bosschip ${open ? "open" : "locked"}" href="${wikiPage(b.name)}" target="_blank" rel="noopener noreferrer" title="${esc(tip)}">${b.wilderness ? `${skullHTML()} ` : ""}${esc(b.name)}${open ? "" : ` <span class="need">(${esc(b.needs.join(", "))})</span>`}</a>`;
  }).join(" ")}</p>`;
}

export function renderSlayer() {
  const el = $("#slayer");
  if (isMissing("slayer")) {
    el.hidden = false;
    el.innerHTML = `<article class="card slayer nodata" style="--c:var(--c-slayer)"><div class="slayerhead"><span class="tierbadge t-Slayer">Slayer</span></div>
      <h3>Slayer task not in this profile</h3><p class="muted small">${esc(missingWhy())}</p></article>`;
    return;
  }
  const c = slayerTask(state.snap, state.goals);
  el.hidden = !c;
  if (!c) { el.innerHTML = ""; return; }
  const storedLine = !c.stored ? "" : c.stored.name
    ? `<p class="muted small">In storage: <b>${esc(c.stored.amount)} ${esc(c.stored.name)}</b>.${isReadOnly() ? "" : " Swap it in at any Slayer master when you want it."}</p>`
    : `<p class="muted small">${isReadOnly() ? "They also have a task in storage." : "You also have a task in storage. Open the Slayer rewards shop once so TaskMaster can see which one."}</p>`;
  if (!c.task) {
    el.innerHTML = `<article class="card slayer" style="--c:var(--c-slayer)"><div class="slayerhead"><span class="tierbadge t-Slayer">Slayer</span></div>
      <h3>No active Slayer task</h3>${storedLine}</article>`;
    return;
  }
  const pct = c.progress != null ? Math.round(c.progress * 100) : null;
  el.innerHTML = `
    <article class="card slayer" style="--c:var(--c-slayer)">
      <div class="slayerhead">
        <span class="tierbadge t-Slayer">Current Slayer task</span>
        <span class="tierbadge t-${esc(c.effort)}">${esc(TIER_LABEL[c.effort])}</span>
      </div>
      ${wildBadge(c)}${titleHTML({ meta: { skill: "slayer" } }, c.title)}
      <p class="detail">${esc(c.detail)}</p>
      ${pct != null ? `<div class="bar" title="${pct}%"><i style="width:${pct}%"></i></div>` : ""}
      ${c.why.length ? `<ul>${c.why.slice(0, 4).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      ${bossChips(c.bosses)}
      ${storedLine}
      <div class="actions">${wikiLink({ meta: { monster: c.task.name } })}</div>
    </article>`;
}

// Pages live at /w/Page_name (spaces as underscores). Names that don't always match a page title
// (collection log pages, combat achievement tasks) use the wiki's "Go" search, which jumps to the
// page when one matches and lists results otherwise. Links only open when clicked.

const WIKI = "https://oldschool.runescape.wiki";
const wikiTitle = (t) => String(t).replace(/\u00a0/g, " ").trim();
export const wikiPage = (title, section) => `${WIKI}/w/${encodeURIComponent(wikiTitle(title).replace(/ /g, "_"))}${section ? `#${encodeURIComponent(section)}` : ""}`;
export const wikiGo = (term) => `${WIKI}/w/Special:Search?search=${encodeURIComponent(wikiTitle(term))}&go=Go`;

/** The wiki page for a suggestion or goal: { url, name }, or null if there's nothing sensible. */
function wikiFor(c) {
  const m = { ...(c.goal ?? {}), ...(c.meta ?? {}) };
  const type = c.goal?.type;
  if (m.item) return { url: wikiPage(m.item), name: m.item };
  if (m.pet) return { url: wikiPage(m.pet), name: m.pet };
  if (m.items?.length) return { url: wikiGo(m.page ?? m.items[0]), name: m.page ?? m.items[0] };
  if (m.page) return { url: wikiGo(m.page), name: m.page };
  if (m.quest) return { url: wikiPage(m.quest), name: m.quest };
  if (m.region) return { url: wikiPage(`${m.region} Diary`, m.tier ? cap(m.tier) : null), name: `${m.region} Diary` };
  if (m.skill) return { url: wikiPage(cap(m.skill)), name: cap(m.skill) };
  if (m.taskName ?? m.name) return { url: wikiGo(m.taskName ?? m.name), name: m.taskName ?? m.name };
  if (m.monster && m.monster !== "Other") return { url: wikiPage(m.monster), name: m.monster };
  if (c.id === "quest:cape") return { url: wikiPage("Quest point cape"), name: "Quest point cape" };
  if (c.category === "combat" || type === "ca") return { url: wikiPage("Combat Achievements"), name: "Combat Achievements" };
  if (c.category === "clog") return { url: wikiPage("Collection log"), name: "Collection log" };
  return null;
}

export function wikiLink(c, cls = "btn tiny ghost wiki") {
  const w = wikiFor(c);
  return w ? `<a class="${cls}" href="${esc(w.url)}" target="_blank" rel="noopener noreferrer" title="Open ${esc(w.name)} on the OSRS Wiki">Wiki ↗</a>` : "";
}

/**
 * The game icon for a suggestion, goal or Within reach entry: the item itself for collection log
 * and pet cards (the first missing item for a page or a group of items), the skill for levels,
 * the quest or diary icon, or the combat achievement tier's sword. Empty when there's none.
 */
export function cardIcon(c) {
  const m = { ...(c.goal ?? {}), ...(c.meta ?? {}) };
  const snap = state.snap;
  const items = itemIndex(snap);
  const idOf = (name) => (name ? items.get(String(name).toLowerCase())?.id ?? null : null);
  const page = m.page ? snap.collectionLog?.pages?.[m.page] : null;
  const firstMissing = (names) => (names ?? []).map((n) => items.get(String(n).toLowerCase())).find((it) => it && !it.owned)?.id;
  const itemId = idOf(m.item) ?? idOf(m.pet)
    ?? firstMissing(m.items)
    ?? page?.items?.find((i) => !(i.quantity > 0))?.id ?? page?.items?.[0]?.id ?? null;
  const name = m.item ?? m.pet ?? m.page ?? "";
  if (itemId && itemUrl(itemId)) return iconImg(itemUrl(itemId), { cls: "gicon item", title: name });
  if (m.skill && SKILLS.includes(m.skill)) return iconImg(spriteUrl(`skill-${m.skill}`), { cls: "gicon sprite", title: cap(m.skill) });
  if (m.quest || c.category === "quests" || c.kind === "quest") return iconImg(spriteUrl("cat-quests"), { cls: "gicon sprite" });
  if (m.region || c.category === "diaries") return iconImg(spriteUrl("cat-diaries"), { cls: "gicon sprite" });
  if (m.tier && CA_TIERS.includes(m.tier)) return iconImg(spriteUrl(`ca-${m.tier.toLowerCase()}`), { cls: "gicon sprite", title: `${m.tier} combat achievement` });
  if (c.category === "combat" || c.goal?.type === "ca") return iconImg(spriteUrl(`ca-${String(c.goal?.tier ?? "elite").toLowerCase()}`), { cls: "gicon sprite" });
  if (c.category === "clog" || c.category === "pets") return iconImg(spriteUrl("cat-clog"), { cls: "gicon sprite" });
  return "";
}

/** A card title with its game icon in front. */
export const titleHTML = (c, title = c.title) => {
  const icon = cardIcon(c);
  return icon ? `<div class="titlerow">${icon}<h3>${esc(title)}</h3></div>` : `<h3>${esc(title)}</h3>`;
};

/** "Rewards & unlocks" for a quest suggestion or quest goal: opens out under the card's list. */
function questMoreHTML(c) {
  const name = c.meta?.quest ?? (c.goal?.type === "quest" ? c.goal.quest : null);
  const d = name ? questDetails(name, state.snap) : null;
  if (!d) return "";
  const more = (list, n = 6) => (list.length > n ? `${list.slice(0, n).join(", ")} and ${list.length - n} more` : list.join(", "));
  const rows = [
    d.points ? `<li><b>Quest points:</b> ${d.points}${d.length ? ` · <b>Length:</b> ${esc(d.length)}` : ""}</li>` : d.length ? `<li><b>Length:</b> ${esc(d.length)}</li>` : "",
    d.rewards ? `<li><b>Experience:</b> ${esc(d.rewards)}</li>` : "",
    d.unlocksSkills.length ? `<li><b>Unlocks training:</b> ${esc(d.unlocksSkills.join(", "))}</li>` : "",
    d.opensContent.length ? `<li><b>Opens up:</b> ${esc(more(d.opensContent))}</li>` : "",
    d.opensQuests.length ? `<li><b>Needed for quests:</b> ${esc(more(d.opensQuests))}</li>` : "",
  ].join("");
  return rows ? `<details class="qmore"><summary>Rewards &amp; unlocks</summary><ul>${rows}</ul><p class="muted small">From the OSRS Wiki. Item and area rewards are on the quest's wiki page.</p></details>` : "";
}

function cardHTML(c, i) {
  const spinning = spinner.mode === "all" || spinner.mode === i;
  // Mixed view: colour means tier (matching the tier bar); the category becomes a small dot.
  // Single-tier views: colour means category, as before.
  const colour = isMix() ? `--c:var(--t-${c.effort}); --cat:var(--c-${c.category})` : `--c:var(--c-${c.category})`;
  return `
    <article class="card t-${c.effort}${spinning ? " spin" : ""}" style="${colour}; --i:${spinner.mode === "all" ? i : 0}">
      <div class="cat"><span class="catname">${esc(CATEGORIES[c.category])}</span>${isMix()
        ? `<span class="tierbadge t-${c.effort}" title="${TIER_METAL[c.effort]} tier">${esc(TIER_LABEL[c.effort])}</span>`
        : `<span class="effort">${esc(c.effort)}</span>`}</div>
      ${metaHTML(c)}${wildBadge(c)}${titleHTML(c)}
      <p class="detail">${esc(c.detail)}</p>
      ${barHTML(c)}
      <ul>${c.why.slice(0, 3).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
      ${questMoreHTML(c)}
      <div class="actions">${actionsHTML(c, i)}</div>
    </article>`;
}

/** The line under the category and size: the time estimate and the points, when there are any. */
function metaHTML(c) {
  const parts = estHTML(c) + pointsHTML(c);
  return parts ? `<div class="cardmeta">${parts}</div>` : "";
}

const PTS_TIP = "What this task is worth on the hiscores, for players who switch on Join the hiscores in the RuneLite plugin's settings";
const pointsTag = (n, whose, cls, tip) => (n > 0
  ? `<span class="ptag ${cls}" title="${tip}"><b>${n.toLocaleString()}</b> ${whose}<span class="sr"> point${n === 1 ? "" : "s"}</span></span>` : "");
/**
 * What finishing this is worth (points.js), for the hiscores. Combat achievements also have the game's own
 * points, so theirs are two tags that say whose points they are.
 */
function pointsHTML(c) {
  if (!(c.caPts > 0) && c.goal?.type !== "ca") return c.pts > 0 ? `<span class="pts" title="${PTS_TIP}">${c.pts} pts</span>` : "";
  return pointsTag(c.pts, "TaskMaster", "tm", PTS_TIP) + pointsTag(c.caPts, "Combat Achievement", "ca", "The game's own Combat Achievement points");
}

/** Under "Fastest logs first", the rough time a log or pet card takes, so the order makes sense. */
function estHTML(c) {
  const text = estText(c);
  const tip = c.timeGuess
    ? "TaskMaster's rough guess: the OSRS Wiki gives no drop rate or kill rate to work it out from. What Fastest logs first orders by"
    : "Average time from the OSRS Wiki's drop rates: at your own pace where the plugin has timed your kills, otherwise at the kill rates the wiki's money making guides assume. What Fastest logs first orders by";
  return text ? `<span class="est" title="${tip}">${esc(text)}</span>` : "";
}
/**
 * "~12 h", "20+ h" or "under 1 h" for a log or pet suggestion under Fastest logs first, with
 * " (guess)" when it's TaskMaster's rough guess rather than worked out from the wiki; else null.
 * The RuneLite panel shows the same text.
 */
export function estText(c) {
  if (!state.fastest || c.hours == null || !HUNT_CATEGORIES.has(c.category)) return null;
  const h = c.hours;
  // At its tier's floor (the drop rates alone say quicker): "20+ h" rather than a precise-looking number.
  const text = c.hoursRaw < h ? `${fmtHours(h)}+ h` : h < 1 ? "under 1 h" : `~${fmtHours(h)} h`;
  return c.timeGuess ? `${text} (guess)` : text;
}
const fmtHours = (h) => Math.round(h).toLocaleString();

export function actionsHTML(c, i) {
  return `
        ${!isReadOnly() ? `<button class="btn tiny" data-swap="${i}" type="button">Swap</button>` : ""}
        ${c.category !== "goals" && !isReadOnly() && toGoal(c) ? `<button class="btn tiny ghost" data-goal="${i}" type="button">Make it a goal</button>` : ""}
        ${markButton(c)}
        ${c.category !== "goals" && !isReadOnly() ? `<button class="btn tiny ghost" data-notforme="${i}" type="button" title="Hide this suggestion for a week or for good">Not for me</button>` : ""}
        ${wikiLink(c)}`;
}

/** Shown in place of a card's buttons after "Not for me": how long to hide it. */
export function hideChoicesHTML(i) {
  return `<span class="hideask small">Hide it:</span>
        <button class="btn tiny" data-hide="${i}" data-days="7" type="button">For a week</button>
        <button class="btn tiny" data-hide="${i}" data-days="0" type="button">For good</button>
        <button class="btn tiny ghost" data-hide-cancel="${i}" type="button">Cancel</button>`;
}
