// What goes back to the service: the picks for the RuneLite panel, goals, and keeping uploads fresh.

import {
  itemIndex, pickThree, pickMix, HUNT_CATEGORIES, fastestFirst, CATEGORIES, showcaseToShare, leagueBadgesToShare, STYLE_EFFORT,
} from "../recommender.js";
import { SKILLS } from "../knowledge-base.js";
import { store } from "../storage.js";
import { saveQueue } from "../save-queue.js";
import { SAMPLE, state } from "./state.js";
import { currentList, listCache, renderControls, visibleAll } from "./suggestions.js";
import { renderGoals, toGoal } from "./goals.js";
import { estText, renderCards, renderChallenge } from "./cards.js";
import { routeToSend } from "./route.js";
import { load, local, syncApi } from "./data.js";
import { $ } from "./dom.js";
import { renderSummary } from "./summary.js";

// 15 per tier (the service's limit): the panel shows 5 at a time and its Refresh button steps
// through the rest.
const PANEL_TIERS = { Quick: 15, Medium: 15, Long: 15, Challenge: 5 };
const PANEL_MIX_QUOTA = { Quick: 4, Medium: 7, Long: 4 };
let picksTimer = null;

export function schedulePicks() {
  if (state.source?.kind !== "sync" || !state.source.edit) return;
  clearTimeout(picksTimer);
  picksTimer = setTimeout(publishPicks, 1500);
}

/** A RuneLite icon for a suggestion: an item id from the collection log, or a skill. */
function iconFor(c, snap) {
  const m = { ...(c.goal ?? {}), ...(c.meta ?? {}) };
  const items = itemIndex(snap);
  const itemId = (name) => (name ? items.get(String(name).toLowerCase())?.id ?? null : null);
  const pages = snap.collectionLog?.pages ?? {};
  const id = itemId(m.item) ?? itemId(m.pet) ?? itemId(m.items?.[0])
    ?? pages[m.page]?.items?.find((i) => !(i.quantity > 0))?.id
    // Combat achievements: the boss's own collection log page, e.g. its pet or first unique.
    ?? pages[m.monster]?.items?.[0]?.id ?? null;
  if (id) return { item: id };
  if (m.skill && SKILLS.includes(m.skill)) return { skill: m.skill };
  return null;
}

async function publishPicks() {
  if (state.source?.kind !== "sync" || !state.source.edit || state.viewAsVisitor || !listCache.all?.length) return;
  const snap = state.snap;
  const toPick = (c) => {
    // The goal this suggestion would make, so the panel's "Make it a goal" adds exactly what the
    // button here would (the service gives it an id when it's used).
    const { id: _, ...goal } = (c.category !== "goals" && toGoal(c)) || {};
    return {
      id: c.id, title: c.title, detail: c.detail, category: c.category,
      progress: typeof c.progress === "number" ? c.progress : null,
      wilderness: !!c.wilderness, icon: iconFor(c, snap),
      goal: goal.type ? goal : null,
      // Under "Fastest logs first", the rough time the panel shows on log and pet rows ("~12 h").
      est: estText(c),
      pts: c.pts ?? 0,
    };
  };
  const tiers = {};
  for (const [tier, n] of Object.entries(PANEL_TIERS)) {
    // Suggestions hidden with "Not for me" stay out of the panel too.
    // "Fastest logs first" orders the panel's log and pet rows the same way as the cards here.
    tiers[tier] = pickThree(visibleAll().filter((c) => c.effort === tier), { seed: 0, n, fastest: state.fastest }).map(toPick);
  }
  // The Mixed view for the panel: picks across every tier (the website's 2/3/2 split, scaled to
  // 15), quickest tier first, each row keeping its own tier so the panel can colour it.
  tiers.Mix = pickMix(visibleAll(), { seed: 0, quota: PANEL_MIX_QUOTA, fastest: state.fastest }).map((c) => ({ ...toPick(c), effort: c.effort }));
  // Under "Fastest logs first", the panel also gets a Collection log list: log and pet rows from
  // every tier, quickest first.
  if (state.fastest) {
    const hunt = visibleAll().filter((c) => HUNT_CATEGORIES.has(c.category) && c.hours != null);
    tiers.Clog = fastestFirst(pickThree(hunt, { seed: 0, n: 15, fastest: true })).map((c) => ({ ...toPick(c), effort: c.effort }));
  }
  const off = Object.keys(CATEGORIES).filter((k) => !state.cats.has(k));
  const on = Object.entries(state.content).filter(([, v]) => v).map(([k]) => k);
  const filters = [off.length ? `hiding ${off.join(", ")}` : "", on.length ? `including ${on.join(", ")}` : "",
    state.fastest ? "fastest logs first" : ""].filter(Boolean).join("; ");
  // The owner's view, which visitors of a share link or public profile see (read-only).
  const hidden = Object.entries(state.hidden).filter(([, e]) => !e.until || e.until > Date.now()).map(([id]) => id).sort();
  const view = { style: state.style, off, content: Object.fromEntries(on.map((k) => [k, true])), hidden, fastest: state.fastest };
  // The pinned route: its next steps for the panel, and its goals for visitors (who plan it from
  // the owner's goals themselves).
  const { route, visitorRoute, view: routeView } = routeToSend();
  if (routeView) view.route = routeView;
  // The showcase (favourite item or pet, boss, quest, skill) is names only: visitors look them up
  // in the same profile. For the hiscores badge, only which list: the service adds the rank.
  const showcase = showcaseToShare(state.showcase);
  if (Object.keys(showcase).length) view.showcase = showcase;
  // League trophy badges the player chose to show: league names only (visitors look the tier up in the same profile).
  const leagueBadges = leagueBadgesToShare(state.leagueBadges);
  if (leagueBadges.length) view.leagueBadges = leagueBadges;
  // What each open goal is worth, for the hiscores: a goal can be finished without being on a list.
  const goalPts = Object.fromEntries(listCache.all.filter((c) => c.category === "goals" && c.pts > 0).map((c) => [c.goal.id, c.pts]));
  const body = JSON.stringify({ tiers, filters, view, route, visitorRoute, goalPts });
  // Skip if nothing changed since the last save from this browser, and that save is still the
  // one the service holds. (It may hold none: Delete my uploaded data, or a fresh database, keeps
  // the same id but drops the picks; another browser may have saved since.)
  const sentKey = `tm.picksSent:${state.source.id}`;
  let hash = 7;
  for (let i = 0; i < body.length; i++) hash = (hash * 31 + body.charCodeAt(i)) | 0;
  const sig = `${body.length}:${hash}`;
  if (state.source.picksAt && store.get(sentKey) === `${sig}@${state.source.picksAt}`) return;
  try {
    const r = await syncApi(`/v1/picks/${encodeURIComponent(state.source.id)}`, {
      method: "PUT", headers: { "Content-Type": "application/json", "X-Edit-Token": state.source.edit }, body,
    });
    state.source.picksAt = r.picksAt ?? null;
    if (state.source.picksAt) store.set(sentKey, `${sig}@${state.source.picksAt}`);
  } catch { /* the panel keeps its previous picks; next visit tries again */ }
}

/** Open on one suggestion (from the RuneLite panel): show its tier with it as the first card. */
export function applyFocus(focusId) {
  currentList();
  const c = listCache.all.find((x) => x.id === focusId);
  if (!c) {
    $("#tierhint").textContent = "That suggestion isn't on the list any more: it may be done already. Here are your current picks.";
    return;
  }
  if (c.effort === "Challenge") {
    state.challenge = c;
    renderChallenge();
    flash($("#challenge .card"));
    return;
  }
  const style = Object.keys(STYLE_EFFORT).find((k) => STYLE_EFFORT[k] === c.effort);
  if (style && style !== state.style) { state.style = style; renderControls(); }
  renderCards(false, [c]);
  flash($("#cards .card"));
}

function flash(card) {
  if (!card) return;
  card.classList.add("focus");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => card.classList.remove("focus"), 2600);
}

/** Wealth tracking was removed; drop any old net-worth goals. */
export const withoutWealth = (goals) => (goals ?? []).filter((g) => g.type !== "wealth");

/**
 * Uploaded profiles: fetch the latest when the player comes back to the tab. If nothing changed,
 * the page stays as it is; the same upload with other goals keeps its Shuffle and Swaps.
 */
function refreshUpload(minAgeMs) {
  if (document.visibilityState !== "visible" || state.source?.kind !== "sync" || Date.now() - (state.loadedAt ?? 0) <= minAgeMs) return;
  // Same link as before: keep the edit token, how the page was opened, and the owner's preview of
  // the visitor view (otherwise the owner's page would claim it came from a share link).
  const { id, edit, ownerViaShare } = state.source;
  load(state.name, { id, edit, ownerViaShare, viewAsVisitor: state.viewAsVisitor, refresh: true, byName: state.addressByName });
}
document.addEventListener("visibilitychange", () => refreshUpload(60_000));

// Also while the tab stays open and visible: every 10 minutes (the plugin uploads at most that
// often by default), so new progress shows without a manual refresh. One small GET per tab (a few
// bytes back when nothing changed); hidden tabs make none, and a pop-up being open is never interrupted.
const AUTO_REFRESH_MS = 10 * 60_000;
setInterval(() => {
  if (document.querySelector("dialog[open]")) return;
  refreshUpload(AUTO_REFRESH_MS - 5_000);
}, AUTO_REFRESH_MS);

/**
 * The reply to a refresh (GET /v1/profile/:id) has nothing the page doesn't: the same upload,
 * goals and public setting, the same saved picks (a visitor's view comes with them), and bank counts and a
 * place on the hiscores or none, as before (both can be switched off without an upload).
 */
export function unchangedUpload(r) {
  const s = state.source;
  return s?.kind === "sync" && r.id === s.id && r.updatedAt === s.updatedAt && r.public === s.public
    && !r.profile?.supplies === !state.raw?.supplies && onHiscores(r) === onHiscores(s)
    && (r.picksAt ?? null) === s.picksAt && JSON.stringify(withoutWealth(r.goals)) === JSON.stringify(state.goals);
}

/** The owner's reply says how they stand on the hiscores; a visitor's only has a rank or not. */
const onHiscores = (r) => r.hiscore?.state ?? !!r.hiscore;

/** Nothing new: the cards stay put, and only "Uploaded … ago" moves on. `mark`: from a whole reply, for the next refresh. */
export function keepUpload(mark) {
  if (mark) state.source.mark = mark;
  state.loadedAt = Date.now();
  renderSummary();
}

// Goal saves for uploaded profiles go one at a time, newest last (save-queue.js says why).
const goalSaves = saveQueue(({ id, edit, body }) => syncApi(`/v1/goals/${encodeURIComponent(id)}`, {
  method: "PUT", headers: { "Content-Type": "application/json", "X-Edit-Token": edit }, body,
}));

export async function saveGoals() {
  if (state.name === SAMPLE) return store.set(`tm.sampleGoals:${state.sampleType}`, JSON.stringify(state.goals));
  if (state.source?.kind === "sync") {
    if (!state.source.edit) return;
    state.source.mark = null; // the page no longer has what the service sent, so the next refresh asks for everything
    // `known`: every goal this page has seen, so the service keeps goals added meanwhile from the
    // RuneLite panel instead of this (older) list wiping them.
    for (const g of state.goals) state.goalsSeen.add(g.id);
    const { id, edit } = state.source;
    const body = JSON.stringify({ goals: state.goals, known: [...state.goalsSeen] });
    const r = await goalSaves(id, { id, edit, body });
    // Skipped or overtaken: a newer change was made meanwhile, and its own save follows.
    if (!r.current) return;
    if (r.error) return alert("Couldn't save goals: the OSRS TaskMaster upload service didn't respond. Your change will be lost when you leave this page.");
    // Goals the service kept that this page hadn't seen (added from the RuneLite panel meanwhile).
    const goals = r.reply?.goals;
    if (state.source?.id !== id || !Array.isArray(goals) || goals.length === state.goals.length) return;
    state.goals = goals;
    for (const g of goals) state.goalsSeen.add(g.id);
    renderGoals();
    renderCards(true);
    return;
  }
  local.saveGoals(state.name, state.goals);
}

// For players who don't sync after every session: quests, diary tiers and combat achievements can
// be ticked off here. Marks are kept in this browser (pasted and uploaded profiles alike) and dropped once a sync shows
// the same thing done, so the game always wins.
