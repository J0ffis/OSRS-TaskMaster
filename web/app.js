// OSRS TaskMaster website: the page around the recommender.
// Gets profiles (paste, file drop, or an Automatic upload link), renders the
// suggestion cards, goals and tabs, and saves goals. Suggestions themselves come from
// recommender.js; game facts from knowledge-base.js. Pasted profiles stay in localStorage;
// uploaded ones are read from, and their goals and picks saved to, the sync service (config.js).

import {
  CATEGORIES, CONTENT_TOGGLES, STYLE_EFFORT, setDropRates, setQuestReqs,
  CHALLENGE, candidates, lockedContent, pickThree, swapCandidate, pickMix, pickChallenge, fastestFirst, HUNT_CATEGORIES, slayerTask,
  goalProgress, goalTitle, analyse, completions, clogRank, petInfo, itemIndex, fmt, xpForLevel,
  applyManual, withinReach, compactProfile, sinceLast, accountKind, missingSections,
  planRoute, hoursRangeText, caTierPlan, isGeneralCa, SHOWCASE_KINDS, showcaseChoices, showcasePicks, showcaseSuggestion, showcaseToShare,
} from "./recommender.js";
import { SKILLS, DIARIES, CA_TIERS, CA_TIER_POINTS } from "./knowledge-base.js";
import { loadGameIcons, spriteUrl, itemUrl, iconImg, skullHTML, helmHTML } from "./game-icons.js";
import { SYNC_API, UPLOAD_LIVE, REPORT_URL } from "./config.js";
import { cleanServerText } from "./server-text.js";
import { addressFor } from "./address.js";
import { saveQueue } from "./save-queue.js";
// Data guards (tests/guards.test.mjs): values a profile can't really have.
import { profileIssues } from "./recommender.js";

// Small helpers used everywhere below.
/** The first element matching a CSS selector, e.g. $("#cards"). */
const $ = (s) => document.querySelector(s);
/** Makes text safe to put inside HTML (player names, item names...). Use it on anything not written here. */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** "slayer" -> "Slayer". */
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Collection log page names the way the game orders them: "The Whisperer" sorts under W and
// is shown as "Whisperer, The".
const pageSortKey = (n) => n.replace(/^the\s+/i, "");
const pageLabel = (n) => (/^the\s+/i.test(n) ? `${n.replace(/^the\s+/i, "")}, The` : n);
const byPageName = (a, b) => pageSortKey(a).localeCompare(pageSortKey(b));
const SAMPLE = "__sample__";
// The sample accounts, one per account type, each its own made-up profile in samples/<id>.json
// (made by tests/make-sample-profiles.mjs; samples/index.json has each one's starting goals).
const SAMPLE_ACCOUNTS = [
  { id: "main", label: "Main account" },
  { id: "iron", label: "Ironman" },
  { id: "hcim", label: "Hardcore Ironman" },
  { id: "uim", label: "Ultimate Ironman" },
  { id: "gim", label: "Group Ironman" },
  { id: "hcgim", label: "Hardcore Group Ironman" },
];
const sampleAccount = (id) => SAMPLE_ACCOUNTS.find((a) => a.id === id) ?? SAMPLE_ACCOUNTS[1];
// "#sample=hcim" opens the sample as that account type, so testers can share a link to one.
// OSRS names can't contain "=", so this never clashes with a player's name.
// What a profile's browser storage (marks, Not for me, history) is kept under: each sample
// account has its own. Real names can't start with "_", so these never clash with a player.
const storeName = (name) => (name === SAMPLE ? `${SAMPLE} ${state.sampleType}` : name);
const sampleFromHash = (h) => (/^sample=\w+$/i.test(h) ? sampleAccount(h.slice(7).toLowerCase()).id : null);

// Everything the page is currently showing. Settings that should survive a reload are also kept
// in localStorage under "tm.*" keys.
const state = {
  name: null, // the loaded player's name (SAMPLE for the sample data)
  sampleType: sampleAccount(localStorage.getItem("tm.sampleType")).id, // which SAMPLE_ACCOUNTS the sample shows
  raw: null, // their profile ("snapshot") as the plugin wrote it
  snap: null, // the same with progress marked by hand laid over it; everything renders from this
  marks: { quests: {}, diaries: {}, ca: {} }, // progress marked by hand: { bucket: { key: time } }
  manualMode: localStorage.getItem("tm.manualMode") === "1", // show the "mark done" controls
  prev: null, // compact copy of the profile from before the latest sync (for "Within reach")
  goals: [],
  route: null, // the pinned route: { goals: [goal ids], keys: [step keys when pinned], at }
  style: localStorage.getItem("tm.style") || "balanced", // grind style: quick | balanced | long | mix
  // Remember the categories switched *off*, so new categories show up by default.
  cats: new Set(Object.keys(CATEGORIES).filter((k) => !JSON.parse(localStorage.getItem("tm.off") || "[]").includes(k))),
  // Opt-in content (minigames, Wilderness, clues): off until the player switches it on.
  content: JSON.parse(localStorage.getItem("tm.content") || "{}"),
  // "Fastest logs first": collection log and pet cards come quickest first (for clog hunters).
  fastest: localStorage.getItem("tm.fastest") === "1",
  caGoalsOpen: localStorage.getItem("tm.caGoalsOpen") === "1", // combat achievement goals block open (closed by default)
  seed: 0, // bumped by Shuffle; the same seed gives the same picks
  excluded: new Set(), // suggestion ids the player swapped away
  hidden: {}, // suggestions marked "Not for me": { id: { until (time, or 0 for good), title, effort } }
  picks: [], // the cards on screen now
  challenge: null, // the Challenge card on screen, if any
  challengeSeen: null, // Challenge ids already shown by "Another challenge" (a Set)
  reach: [], // the Within reach entries on screen
  locked: [], // content hidden until unlocked (lockedContent), for the dialog
  tab: "skills", // open tab in the Account panel
  caBoss: "", // the Combat tab shows one boss's tasks only ("" = every boss)
  caHideDone: localStorage.getItem("tm.caHideDone") === "1", // the Combat tab leaves out finished tasks
  clogOpen: null, // the collection log page (or CA tier) open in the Account panel
  // Where the open profile came from: sample | local (pasted) | sync (uploaded)
  source: null,
  showcase: {}, // what the player chose to show off: { item, boss, quest, skill } (each optional)
  showcaseTab: "item", // the slot open in the showcase picker
};

// ---- Data -------------------------------------------------------------------------------

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw Object.assign(new Error(await r.text().catch(() => r.statusText)), { status: r.status });
  return r.status === 204 ? null : r.json();
}

// Pasted profiles: the plugin's Copy my profile, pasted or dropped here. They and their goals are
// kept in this browser's localStorage only; nothing is uploaded anywhere. (Uploaded profiles,
// opened from a link, are below.) The site is the same plain files everywhere: GitHub Pages, or
// scripts\Start-LocalServer.ps1 on this PC.
const keyOf = (name) => String(name).trim().toLowerCase().replace(/[\s_-]+/g, " ");
const local = {
  names: () => JSON.parse(localStorage.getItem("tm.profileNames") || "[]"),
  get: (name) => JSON.parse(localStorage.getItem(`tm.profile:${keyOf(name)}`) || "null"),
  put(snap) {
    const name = snap.player.name;
    localStorage.setItem(`tm.profile:${keyOf(name)}`, JSON.stringify(snap));
    const names = local.names().filter((n) => keyOf(n) !== keyOf(name));
    localStorage.setItem("tm.profileNames", JSON.stringify([name, ...names]));
  },
  has: (name) => localStorage.getItem(`tm.profile:${keyOf(name)}`) !== null,
  forget(name) {
    for (const k of ["profile", "goals", "marks", "hidden", "history", "seen", "prev", "route", "showcase", "source"]) localStorage.removeItem(`tm.${k}:${keyOf(name)}`);
    localStorage.setItem("tm.profileNames", JSON.stringify(local.names().filter((n) => keyOf(n) !== keyOf(name))));
  },
  goals: (name) => JSON.parse(localStorage.getItem(`tm.goals:${keyOf(name)}`) || "[]"),
  saveGoals: (name, goals) => localStorage.setItem(`tm.goals:${keyOf(name)}`, JSON.stringify(goals)),
};

// Automatic upload: profiles the plugin uploads are opened with a link, #id=<id>&edit=<token>.
// The id is read-only and safe to share; the edit token (only in the owner's link) lets goals
// be saved. Both stay after the # so they never reach the website's host. Links opened in this
// browser are remembered so the player can come back by name.
const links = {
  all: () => JSON.parse(localStorage.getItem("tm.links") || "[]"),
  save: (list) => localStorage.setItem("tm.links", JSON.stringify(list)),
  put(link) {
    const old = links.byId(link.id);
    // Never downgrade: keep a known edit token if this visit came from a view-only link.
    const merged = { ...old, ...link, edit: link.edit ?? old?.edit ?? null };
    links.save([merged, ...links.all().filter((l) => l.id !== link.id)]);
  },
  byId: (id) => links.all().find((l) => l.id === id),
  byName: (name) => links.all().find((l) => keyOf(l.name) === keyOf(name)),
  remove: (id) => links.save(links.all().filter((l) => l.id !== id)),
};

// A name can be in this browser twice: pasted, and as a link to its upload. Opening it by name
// (coming back to the site, the known list) opens whichever was used last: "local" or "sync".
const lastSource = {
  get: (name) => localStorage.getItem(`tm.source:${keyOf(name)}`),
  set: (name, kind) => localStorage.setItem(`tm.source:${keyOf(name)}`, kind),
};
const pasteWasLast = (name) => lastSource.get(name) === "local" && local.has(name);

async function syncApi(path, opts) {
  let r;
  try { r = await fetch(SYNC_API + path, opts); } catch { throw Object.assign(new Error("offline"), { status: 0, sync: true }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? r.statusText), { status: r.status, sync: true });
  // Anyone can upload anything under their own key, and other people see it (public profiles,
  // share links): markup characters are removed from every string before the page uses it.
  return cleanServerText(data);
}

// View only: opened without the edit token, or the owner previewing what visitors see.
const isReadOnly = () => state.source?.kind === "sync" && (!state.source.edit || state.viewAsVisitor);

/**
 * Open a profile. `name` is looked up in this order: a profile linked in this browser (unless
 * its pasted copy was used last), one pasted into this browser, then public profiles. `opts.id`
 * opens an uploaded profile directly (from a link).
 */
async function load(name, opts = {}) {
  showError(null);
  let source;
  let sameUpload = false; // opts.refresh: the same upload as on screen, only its goals or settings changed
  const link = opts.id ? { id: opts.id, edit: opts.edit ?? links.byId(opts.id)?.edit ?? null }
    : name !== SAMPLE && !opts.local && !pasteWasLast(name) ? links.byName(name) : null;
  try {
    if (name === SAMPLE) {
      const id = sampleAccount(state.sampleType).id;
      const [snap, index] = await Promise.all([api(`samples/${id}.json`), api("samples/index.json")]);
      state.snap = snap;
      state.goals = JSON.parse(localStorage.getItem(`tm.sampleGoals:${id}`) || "null")
        ?? index.accounts.find((a) => a.id === id)?.goals ?? [];
      source = { kind: "sample" };
    } else if (link) {
      const r = await syncApi(`/v1/profile/${encodeURIComponent(link.id)}`);
      // Back on the tab (opts.refresh) and nothing changed: the page stays exactly as it is.
      if (opts.refresh && unchangedUpload(r)) return keepUpload();
      sameUpload = opts.refresh && state.source?.id === link.id && r.updatedAt === state.source.updatedAt;
      state.snap = r.profile; state.goals = r.goals;
      // A share link (no edit token) opened in the owner's own browser still opens as the owner,
      // since this browser has their edit token; the page says so and offers the visitor view.
      source = { kind: "sync", id: link.id, edit: link.edit ?? null, public: r.public, picksAt: r.picksAt ?? null, updatedAt: r.updatedAt ?? null, ownerViaShare: opts.ownerViaShare ?? !!(opts.id && !opts.edit && link.edit) };
    } else if (local.has(name)) {
      state.snap = local.get(name);
      state.goals = local.goals(name);
      source = { kind: "local" };
    } else if (!UPLOAD_LIVE) {
      // Automatic upload isn't live yet, so there are no public profiles to look up.
      throw Object.assign(new Error("not found"), { status: 404 });
    } else {
      const r = await syncApi(`/v1/public/${encodeURIComponent(name)}`);
      state.snap = r.profile; state.goals = r.goals;
      source = { kind: "sync", id: r.id, edit: links.byId(r.id)?.edit ?? null, public: true, picksAt: r.picksAt ?? null, updatedAt: r.updatedAt ?? null };
    }
    // Samples keep SAMPLE as their name (storeName, the sample drop-down and #sample= rely on it).
    if (name !== SAMPLE) name = state.snap.player?.name ?? name;
    state.goals = withoutWealth(state.goals);
    state.goalsSeen = new Set(state.goals.map((g) => g.id));
    delete state.snap.wealth;
    state.raw = state.snap;
    const key = storeName(name);
    state.prev = trackPrevious(key, state.raw, state.goals);
    state.marks = loadMarks(key, state.raw);
    state.snap = applyManual(state.raw, state.marks);
    state.hidden = loadHidden(key);
    state.route = loadRoute(key);
    state.showcase = loadShowcase(key);
  } catch (e) {
    if (location.protocol === "file:") return showError("Open the site through a web server, not as a file: run .\\scripts\\Start-LocalServer.ps1, then open http://127.0.0.1:8787/.");
    // A name lookup that can't reach the upload service reads like "not found": pasting still works.
    if (e.sync && e.status === 0 && (opts.id || link)) return showError("Couldn't reach the OSRS TaskMaster upload service. Check your connection and try again.");
    if (e.sync && e.status === 0) e.status = 404;
    // Only a real "not found" from the service: being offline never forgets a link.
    if (e.sync && e.status === 404 && link) {
      // A dead link stays dead (deleted data or reset links): stop offering it by name.
      links.remove(link.id);
      refreshKnown();
      return showError("That link doesn't work any more: its owner reset their links or deleted their uploaded data. If it's yours, click Open website in the RuneLite panel for your current link.");
    }
    if (e.sync && e.status === 429) return showError("Too many name lookups from here in the last minute. Try again in a minute.");
    if (e.status === 404) return showError(`No profile for "${name}" yet. If it's yours: in RuneLite, open the OSRS TaskMaster panel and ${UPLOAD_LIVE ? "either click Copy my profile and paste it here, or switch on Automatic upload and click Open website" : "click Copy my profile, then paste it here"}.`);
    if (e.status === 400) return showError("That doesn't look like an OSRS name (1–12 letters, numbers, spaces, - or _).");
    return showError("Something went wrong loading that profile. Try again in a moment.");
  }
  // Leaving a view-only profile: bring back this browser's own settings (its hidden list was just
  // loaded for the new profile), then fetch the owner's view if this one is view-only too.
  if (state.ownView) {
    ({ style: state.style, cats: state.cats, content: state.content, fastest: state.fastest } = state.ownView);
    state.ownView = null;
  }
  state.sharedView = source.kind === "sync" && !source.edit ? await loadSharedView(source.id) : null;
  // The owner on a browser with no showcase saved yet (a new browser or PC): take the one visitors
  // see, so the next save from here doesn't blank it.
  if (source.kind === "sync" && source.edit && !Object.keys(state.showcase).length) {
    const kept = showcaseToShare((await loadSharedView(source.id))?.showcase);
    if (Object.keys(kept).length) {
      state.showcase = kept;
      localStorage.setItem(showcaseKey(storeName(name)), JSON.stringify(kept));
    }
  }
  // Visitors see the owner's pinned route (planned here from the owner's goals), never their own.
  if (source.kind === "sync" && !source.edit) state.route = state.sharedView?.route ?? null;
  state.name = name;
  state.source = source;
  state.viewAsVisitor = !!(opts.viewAsVisitor && source.edit);
  state.loadedAt = Date.now();
  // The same upload keeps its Shuffle and Swaps; a new upload or another profile starts over.
  if (!sameUpload) {
    state.seed = 0;
    state.excluded.clear();
  }
  state.picks = [];
  if (source.kind === "sync") links.put({ id: source.id, edit: source.edit, name });
  // The address bar keeps only what finds the profile again, never the edit token (so copying it
  // never shares goal editing). A public profile opened by name keeps that name: see address.js.
  // (A refresh opens it by id, and says whether the address was a name: opts.byName.)
  state.addressByName = opts.byName ?? !opts.id;
  history.replaceState(null, "", addressFor({ source, name, sampleType: state.sampleType, byName: state.addressByName }));
  if (name !== SAMPLE) localStorage.setItem("tm.last", name);
  if (source.kind === "local" || source.kind === "sync") lastSource.set(name, source.kind);
  refreshKnown();
  $("#name").value = name === SAMPLE ? "" : name;
  $("#intro").hidden = true;
  $("#app").hidden = false;
  renderAll();
  if (opts.focus) applyFocus(opts.focus);
}

// ---- Picks for the RuneLite panel ---------------------------------------------------------
// The plugin can't run this engine, so when the owner has their own profile open, the site
// saves its current top picks per tier to the upload service; the plugin's panel shows them.
// Picks follow the site's filters and goals, and are only sent when they change.

// 15 per tier (the service's limit): the panel shows 5 at a time and its Refresh button steps
// through the rest.
const PANEL_TIERS = { Quick: 15, Medium: 15, Long: 15, Challenge: 5 };
const PANEL_MIX_QUOTA = { Quick: 4, Medium: 7, Long: 4 };
let picksTimer = null;

function schedulePicks() {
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
  if (state.route) view.route = { goals: state.route.goals, keys: state.route.keys ?? [] };
  // The showcase (favourite item or pet, boss, quest, skill) is names only: visitors look them up
  // in the same profile.
  const showcase = showcaseToShare(state.showcase);
  if (Object.keys(showcase).length) view.showcase = showcase;
  const body = JSON.stringify({ tiers, filters, view, route: routeForPanel() });
  // Skip if nothing changed since the last save from this browser, and that save is still the
  // one the service holds. (It may hold none: Delete my uploaded data, or a fresh database, keeps
  // the same id but drops the picks; another browser may have saved since.)
  const sentKey = `tm.picksSent:${state.source.id}`;
  let hash = 7;
  for (let i = 0; i < body.length; i++) hash = (hash * 31 + body.charCodeAt(i)) | 0;
  const sig = `${body.length}:${hash}`;
  if (state.source.picksAt && localStorage.getItem(sentKey) === `${sig}@${state.source.picksAt}`) return;
  try {
    const r = await syncApi(`/v1/picks/${encodeURIComponent(state.source.id)}`, {
      method: "PUT", headers: { "Content-Type": "application/json", "X-Edit-Token": state.source.edit }, body,
    });
    state.source.picksAt = r.picksAt ?? null;
    if (state.source.picksAt) localStorage.setItem(sentKey, `${sig}@${state.source.picksAt}`);
  } catch { /* the panel keeps its previous picks; next visit tries again */ }
}

/** Open on one suggestion (from the RuneLite panel): show its tier with it as the first card. */
function applyFocus(focusId) {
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
const withoutWealth = (goals) => (goals ?? []).filter((g) => g.type !== "wealth");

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

// Also while the tab stays open and visible: every 5 minutes, so new progress shows without a
// manual refresh. One small GET per tab (no-op reply when nothing changed); hidden tabs make none,
// and a pop-up being open is never interrupted.
const AUTO_REFRESH_MS = 5 * 60_000;
setInterval(() => {
  if (document.querySelector("dialog[open]")) return;
  refreshUpload(AUTO_REFRESH_MS - 5_000);
}, AUTO_REFRESH_MS);

/**
 * The reply to a refresh (GET /v1/profile/:id) has nothing the page doesn't: the same upload,
 * goals and public setting, and the same saved picks (a visitor's view comes with them).
 */
function unchangedUpload(r) {
  const s = state.source;
  return s?.kind === "sync" && r.id === s.id && r.updatedAt === s.updatedAt && r.public === s.public
    && (r.picksAt ?? null) === s.picksAt && JSON.stringify(withoutWealth(r.goals)) === JSON.stringify(state.goals);
}

/** Nothing new: the cards stay put, and only "Uploaded … ago" moves on. */
function keepUpload() {
  state.loadedAt = Date.now();
  renderSummary();
}

// Goal saves for uploaded profiles go one at a time, newest last (save-queue.js says why).
const goalSaves = saveQueue(({ id, edit, body }) => syncApi(`/v1/goals/${encodeURIComponent(id)}`, {
  method: "PUT", headers: { "Content-Type": "application/json", "X-Edit-Token": edit }, body,
}));

async function saveGoals() {
  if (state.name === SAMPLE) return localStorage.setItem(`tm.sampleGoals:${state.sampleType}`, JSON.stringify(state.goals));
  if (state.source?.kind === "sync") {
    if (!state.source.edit) return;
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

// ---- Progress marked by hand ---------------------------------------------------------------
// For players who don't sync after every session: quests, diary tiers and combat achievements can
// be ticked off here. Marks are kept in this browser (pasted and uploaded profiles alike) and dropped once a sync shows
// the same thing done, so the game always wins.

const marksKey = (name) => `tm.marks:${keyOf(name)}`;

function loadMarks(name, raw) {
  const m = { quests: {}, diaries: {}, ca: {}, ...JSON.parse(localStorage.getItem(marksKey(name)) || "{}") };
  const finished = new Set((raw.quests ?? []).filter((q) => q.state === "FINISHED").map((q) => q.name));
  const caDone = new Set((raw.combatAchievements?.tasks ?? []).filter((t) => t.done).map((t) => String(t.id)));
  for (const q of Object.keys(m.quests)) if (finished.has(q)) delete m.quests[q];
  for (const k of Object.keys(m.diaries)) { const [r, t] = k.split("|"); if (raw.diaries?.[r]?.[t]) delete m.diaries[k]; }
  for (const id of Object.keys(m.ca)) if (caDone.has(id)) delete m.ca[id];
  localStorage.setItem(marksKey(name), JSON.stringify(m));
  return m;
}

const markCount = () => Object.values(state.marks).reduce((n, b) => n + Object.keys(b).length, 0);

// ---- Suggestions hidden by the player ("Not for me") -----------------------------------------
// Hidden for a week or for good, per player, in this browser. Week-long ones come back by
// themselves; the "hidden by you" list in the filters row brings any of them back sooner.

const hiddenKey = (name) => `tm.hidden:${keyOf(name)}`;

function loadHidden(name) {
  const h = JSON.parse(localStorage.getItem(hiddenKey(name)) || "{}");
  for (const [id, e] of Object.entries(h)) if (e.until && e.until <= Date.now()) delete h[id];
  localStorage.setItem(hiddenKey(name), JSON.stringify(h));
  return h;
}
function saveHidden() {
  localStorage.setItem(hiddenKey(storeName(state.name)), JSON.stringify(state.hidden));
}
const isHidden = (c) => {
  const e = state.hidden[c.id];
  return !!e && (!e.until || e.until > Date.now());
};
/** Hide a suggestion for `days` days, or for good when `days` is 0. */
function hideSuggestion(c, days) {
  state.hidden[c.id] = { until: days ? Date.now() + days * 864e5 : 0, title: c.title, effort: c.effort };
  saveHidden();
}
function unhide(ids) {
  for (const id of ids) delete state.hidden[id];
  saveHidden();
  renderOptIns();
  renderCards(true);
}

/** "5 min", "3 h", "2 days": how long `ms` is, for "Synced 5 min ago" and "Last 3 h". */
const durationText = (ms) => (ms < 36e5 ? `${Math.max(1, Math.round(ms / 6e4))} min` : ms < 864e5 ? `${Math.round(ms / 36e5)} h` : `${Math.round(ms / 864e5)} days`);

/** Mark something done (or undo a mark), then redraw everything from the updated profile. */
function setMark(bucket, key, on) {
  const b = (state.marks[bucket] ??= {});
  if (on) b[key] = Date.now(); else delete b[key];
  localStorage.setItem(marksKey(storeName(state.name)), JSON.stringify(state.marks));
  state.snap = applyManual(state.raw, state.marks);
  renderAll();
}

/** What a card would mark done: { bucket, key, label } for quests, diary tiers and CA tasks. */
function markFor(c) {
  const m = { ...(c.goal ?? {}), ...(c.meta ?? {}) };
  const raw = state.raw;
  if (m.quest && (raw.quests ?? []).some((q) => q.name === m.quest && q.state !== "FINISHED")) return { bucket: "quests", key: m.quest };
  if (m.region && m.tier && raw.diaries?.[m.region] && !raw.diaries[m.region][m.tier]) return { bucket: "diaries", key: `${m.region}|${m.tier}` };
  if (m.task != null && (raw.combatAchievements?.tasks ?? []).some((t) => t.id === m.task && !t.done)) return { bucket: "ca", key: String(m.task) };
  return null;
}
/** Marking controls show when the toggle is on, and never on someone else's (view-only) profile. */
const canMark = () => state.manualMode && !isReadOnly();
const isMarked = (mk) => !!mk && !!state.marks[mk.bucket]?.[mk.key];
function markButton(c) {
  if (!canMark()) return "";
  const mk = markFor(c);
  if (!mk) return "";
  const on = isMarked(mk);
  return `<button class="btn tiny markbtn" type="button" data-mark="${mk.bucket}" data-key="${esc(mk.key)}" aria-pressed="${on}" title="${on ? "Undo: you marked this done by hand" : "Done it in-game? Mark it here until your next sync"}">${on ? "✓ Marked done" : "Mark done"}</button>`;
}

// ---- Recent progress -------------------------------------------------------------------------
// "Since last time" and "Within reach" compare the profile with how it was about 8 hours earlier,
// so frequent syncs (Automatic upload sends one every few minutes) don't reset them. The page keeps
// a short history of compact profiles it has seen (tm.history:*): at most one every 30 minutes,
// plus the newest, and nothing older than the one that's 8 hours back.

const RECENT_HOURS = 8;
const HISTORY_GAP_MS = 30 * 60e3;
const HISTORY_MAX = 40;

/** Record this sync in the history; returns the profile to compare with (or null). */
function trackPrevious(name, raw, goals) {
  const k = keyOf(name);
  const key = `tm.history:${k}`;
  let hist = JSON.parse(localStorage.getItem(key) || "[]");
  // First run after this change: start from the copies kept before (previous and latest sync).
  if (!hist.length) {
    for (const old of ["prev", "seen"]) {
      const c = JSON.parse(localStorage.getItem(`tm.${old}:${k}`) || "null");
      if (c && !hist.some((h) => h.syncedAt === c.syncedAt)) hist.push(c);
    }
  }
  const cur = compactProfile(raw, goals);
  hist = hist.filter((h) => h.syncedAt <= cur.syncedAt).sort((x, y) => x.syncedAt - y.syncedAt);
  const last = hist[hist.length - 1];
  // A profile with values that can't be right (profileIssues: e.g. one taken before the game had
  // sent everything after a hop) isn't kept: compared with later, it would show progress that
  // didn't happen ("+3 quests"). The page still shows it, with its warning.
  const sound = !profileIssues(raw).length;
  if (sound && (!last || last.syncedAt < cur.syncedAt)) {
    // Keep the newest sync, but don't let one every few minutes crowd the history: replace the
    // newest entry when it's less than 30 minutes after the one before it.
    const before = hist[hist.length - 2];
    if (last && before && last.syncedAt - before.syncedAt < HISTORY_GAP_MS) hist[hist.length - 1] = cur;
    else hist.push(cur);
  }
  // Drop everything older than the newest entry that's at least 8 hours old (the baseline).
  const cutoff = cur.syncedAt - RECENT_HOURS * 36e5;
  const baseIdx = hist.reduce((b, h, i) => (h.syncedAt <= cutoff ? i : b), -1);
  if (baseIdx > 0) hist = hist.slice(baseIdx);
  if (hist.length > HISTORY_MAX) hist = [hist[0], ...hist.slice(-(HISTORY_MAX - 1))];
  try {
    localStorage.setItem(key, JSON.stringify(hist));
    localStorage.removeItem(`tm.prev:${k}`);
    localStorage.removeItem(`tm.seen:${k}`);
  } catch { /* storage full: recent progress just won't show */ }
  // Compare with the profile from 8 hours back, or the oldest one seen if it's all more recent.
  const base = hist[0];
  return base && base.syncedAt < cur.syncedAt ? base : null;
}

function showError(msg) {
  const el = $("#error");
  el.hidden = !msg;
  el.textContent = msg ?? "";
  if (msg) { $("#intro").hidden = false; $("#app").hidden = true; }
}

// ---- Rendering ---------------------------------------------------------------------------

// ---- View only ------------------------------------------------------------------------------
// Share links and public profiles show the owner's own view: their grind style, category filters,
// opt-in content, the suggestions they hid with Not for me and their showcase (saved with the panel's picks, see
// publishPicks). Visitors can't change it (tiers, Shuffle, Swap, filters, goals); they can still
// open wiki links and the account tabs. A visitor's own settings for their own profiles are set
// aside while it shows and come back afterwards. The owner's "See it as others do" preview is the
// same view, locked.

const DEFAULT_VIEW = { style: "balanced", off: [], content: {}, hidden: [], fastest: false, showcase: {} };

function applyViewMode() {
  const ro = isReadOnly();
  const visitor = ro && !state.source?.edit;
  if (visitor && !state.ownView) {
    const v = state.sharedView ?? DEFAULT_VIEW;
    state.ownView = { style: state.style, cats: new Set(state.cats), content: { ...state.content }, seed: state.seed, hidden: state.hidden, fastest: state.fastest };
    state.style = v.style ?? "balanced";
    state.fastest = v.fastest === true;
    state.cats = new Set(Object.keys(CATEGORIES).filter((k) => !(v.off ?? []).includes(k)));
    if (!state.cats.size) state.cats = new Set(Object.keys(CATEGORIES));
    state.content = { ...(v.content ?? {}) };
    state.hidden = Object.fromEntries((v.hidden ?? []).map((id) => [id, { until: 0 }]));
    state.seed = 0;
    state.excluded.clear();
    // The owner's showcase, not whatever this browser saved under the same name.
    state.showcase = showcaseToShare(v.showcase);
  } else if (!visitor && state.ownView) {
    ({ style: state.style, cats: state.cats, content: state.content, seed: state.seed, hidden: state.hidden, fastest: state.fastest } = state.ownView);
    state.ownView = null;
    state.excluded.clear();
    state.showcase = loadShowcase(storeName(state.name));
  }
  $("#app").classList.toggle("readonly", ro);
}

/** The owner's saved view for a profile opened view-only, or null (then a default view shows). */
async function loadSharedView(id) {
  try {
    const r = await syncApi(`/v1/picks/${encodeURIComponent(id)}`);
    return r?.picks?.view ?? null;
  } catch {
    return null;
  }
}

function renderAll() {
  applyViewMode();
  renderSummary();
  renderReach();
  renderControls();
  renderSlayer();
  renderCards(true);
  renderGoals();
  renderGoalTypes();
  renderTabs();
}

function renderSummary() {
  const s = state.snap;
  const a = analyse(s);
  const p = s.player ?? {};
  const age = Date.now() - (s.syncedAt ?? 0);
  const ago = `${durationText(age)} ago`;
  const log = s.collectionLog ?? {};
  const pets = petInfo(s);
  const rank = clogRank(s);
  const qDone = (s.quests ?? []).filter((q) => q.state === "FINISHED").length;
  const diaryDone = Object.values(s.diaries ?? {}).reduce((n, d) => n + Object.values(d).filter(Boolean).length, 0);
  const diaryTotal = Object.keys(s.diaries ?? {}).length * 4;
  const { badges } = completions(s);
  $("#summary").innerHTML = `
    <div class="who">
      <h2>${helmHTML(p.accountType)}${esc(p.name)}${showcaseItemHTML()}</h2>
      ${showcaseChipsHTML()}
      ${sampleTypeHTML()}
      <div class="muted">${esc(p.accountType ?? "")} · Combat ${esc(p.combatLevel ?? "?")} · ${state.name === SAMPLE ? "Sample data" : `${state.source.kind === "sync" ? "Uploaded" : "Synced"} <span class="${age > 864e5 ? "stale" : ""}">${ago}</span>`}${isReadOnly() ? ` · <span class="viewonly" title="Opened from a share link or public profile: you can see the suggestions but not change the goals">View only</span>` : ""}${ownerToggleHTML()}</div>
      ${publicNoteHTML()}
      ${isReadOnly() ? "" : `<div class="manualrow">
        <button type="button" id="manualbtn" class="toggle" aria-pressed="${state.manualMode}" title="Haven't ${state.source.kind === "sync" ? "uploaded" : "synced"} since playing? Turn this on to tick off quests, diary tiers and combat achievements here. Marks stay in this browser until your profile shows them done.">Mark progress by hand</button>
        <button type="button" id="showcaseedit" class="toggle showcaseedit" title="Show off a favourite item or pet, boss, quest and skill next to your name. All optional.">${showcaseCount() ? "Edit showcase" : "Showcase"}</button>
        ${markCount() ? `<span class="muted small">${markCount()} marked by hand, waiting for a sync</span>` : ""}
        ${state.source.kind === "sync" ? `<button type="button" id="sharebtn" class="link small" title="Copies a link that shows your suggestions and goals but can't change anything. Your own link (with editing) never leaves this browser.">Copy share link</button>` : ""}
      </div>`}
      ${sinceLastHTML()}
      ${missingHTML()}
    </div>
    <div class="stats">
      ${stat(a.total, "Total level")}
      ${stat(`${s.questPoints ?? 0}`, `Quest pts · ${qDone}/${(s.quests ?? []).length}`)}
      ${stat(`${diaryDone}/${diaryTotal}`, "Diary tiers")}
      ${stat(s.combatAchievements?.points ?? 0, `CA pts · ${a.caRank}`)}
      ${stat(log.total ? `${log.obtained}/${log.total}` : "—", `Collection log${rank.current ? ` · ${rank.current.name}` : ""}`)}
      ${stat(pets.pets.length ? `${pets.owned}/${pets.pets.length}` : "—", "Pets")}
    </div>
    ${badges.length ? `<div class="badges" aria-label="Milestones reached">${badges.map((b) =>
      `<span class="badge" title="${esc(b.detail)}"><span aria-hidden="true">✦</span> ${esc(b.label)}</span>`).join("")}</div>` : ""}`;
}
// ---- Showcase: favourites the player chose to show next to their name -------------------
// An item or pet from the collection log (a framed icon after the name), and a boss, quest and
// skill (small chips under it). All optional: nothing shows until the player picks it, and the
// picker only suggests. Kept per profile in this browser, and (as plain names, in the saved view)
// on the upload service for uploaded profiles, so a share link or public profile shows it too.

const SHOWCASE_LABEL = { item: "Item or pet", boss: "Boss", quest: "Quest", skill: "Skill" };
const showcaseKey = (name) => `tm.showcase:${keyOf(name)}`;
function loadShowcase(name) {
  const raw = localStorage.getItem(showcaseKey(name));
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === "object") return v;
  } catch { /* the first version saved just the item's name */ }
  return raw && raw !== "-" ? { item: raw } : {};
}
/** Pick `key` for a slot, or clear it with "" / null. */
function setShowcase(kind, key) {
  const next = { ...state.showcase };
  if (key) next[kind] = key; else delete next[kind];
  state.showcase = next;
  const k = showcaseKey(storeName(state.name));
  if (Object.keys(next).length) localStorage.setItem(k, JSON.stringify(next)); else localStorage.removeItem(k);
  renderSummary();
  renderTabs();
  if ($("#showcasedlg").open) renderShowcasePicker();
  schedulePicks(); // visitors of the share link see it too
}
const picks = () => showcasePicks(state.snap, state.showcase);
const showcaseCount = () => Object.values(picks()).filter(Boolean).length;

/** The icon for a choice: an item from the game cache, or a skill/quest sprite. */
const choiceIcon = (c, cls = "gicon tiny") =>
  c.itemId != null ? iconImg(itemUrl(c.itemId), { cls: `${cls} item` }) : iconImg(spriteUrl(c.sprite), { cls });
/** "1/3,000 from Vorkath" for items; each other kind already has its own detail. */
const choiceDetail = (kind, c) => (kind !== "item" ? c.detail
  : c.rarity ? `${c.rarity}${c.from ? ` from ${c.from}` : ""}` : c.pet ? "Pet" : (c.page ?? ""));

function showcaseItemHTML() {
  const o = picks().item;
  if (!o) return "";
  const icon = choiceIcon(o, "gicon");
  const detail = choiceDetail("item", o);
  return `<button type="button" class="showcase${o.pet ? " pet" : ""}" data-showcase-open="item" title="${esc(`${o.name}${detail ? ` (${detail})` : ""}. Click to change`)}" aria-label="${esc(`Showcase item: ${o.name}. Change it`)}">${icon || `<span class="name">${esc(o.name)}</span>`}</button>`;
}

function showcaseChipsHTML() {
  const p = picks();
  const text = { boss: (c) => `${c.name}${c.kc ? ` · ${c.kc.toLocaleString()} KC` : ""}`, quest: (c) => c.name, skill: (c) => `${c.name} ${c.level}` };
  const chips = ["boss", "quest", "skill"].filter((k) => p[k]).map((k) =>
    `<button type="button" class="favchip ${k}${k === "skill" && p[k].level >= 99 ? " max" : ""}" data-showcase-open="${k}" title="${esc(`Favourite ${k}${k === "boss" && p[k].detail ? `: ${p[k].detail}` : ""}. Click to change`)}">${choiceIcon(p[k])}<span>${esc(text[k](p[k]))}</span></button>`);
  return chips.length ? `<div class="favs" aria-label="Favourites">${chips.join("")}</div>` : "";
}

function openShowcase(kind) {
  state.showcaseTab = SHOWCASE_KINDS.includes(kind) ? kind : SHOWCASE_KINDS.find((k) => !picks()[k]) ?? "item";
  $("#showcasefilter").value = "";
  renderShowcasePicker();
  $("#showcasedlg").showModal();
}
function renderShowcasePicker() {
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

const stat = (v, l) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`;

/**
 * For the owner of an uploaded profile: a switch to the view-only page visitors get. Opening
 * your own share link in your own browser shows your owner view (this browser has your edit
 * token), so the page says so here rather than looking like the link didn't work.
 */
/**
 * A public profile seen by a visitor (not the owner): the service can't check that a profile
 * belongs to the name on it, so the page says so, and says where to report one that isn't theirs.
 */
function publicNoteHTML() {
  const s = state.source;
  if (s?.kind !== "sync" || !s.public || !isReadOnly()) return "";
  return `<p class="publicnote muted small" role="note">Public profile, uploaded by a player. The name isn't verified: anyone can upload under any name. `
    + `<a href="${esc(REPORT_URL)}" target="_blank" rel="noopener noreferrer">Report this profile</a></p>`;
}

function ownerToggleHTML() {
  const s = state.source;
  if (s?.kind !== "sync" || !s.edit) return "";
  if (state.viewAsVisitor) {
    return ` · <button type="button" id="visitorbtn" class="link small" title="Back to your own view, where you can change goals">Back to owner view</button>`;
  }
  const why = s.ownerViaShare
    ? "You opened your share link in your own browser, so it shows your owner view. Anyone else with the link sees a view-only page."
    : "Your own profile: only this browser (and Open website in RuneLite) can change it.";
  return ` · <span class="ownerpill" title="${esc(why)}">${s.ownerViaShare ? "Your profile (owner view)" : "Owner"}</span>
    <button type="button" id="visitorbtn" class="link small" title="Preview the view-only page your share link shows other people">See it as others do</button>`;
}

/** On the sample data: a drop-down to view it as another account type. */
function sampleTypeHTML() {
  if (state.name !== SAMPLE) return "";
  return `<label class="sampletype muted small">View the sample as
    <select id="sampletype">${SAMPLE_ACCOUNTS.map((a) =>
      `<option value="${a.id}"${a.id === state.sampleType ? " selected" : ""}>${esc(a.label)}</option>`).join("")}</select></label>`;
}

/** Switch the sample to another account type (goals and settings stay as they are). */
function setSampleType(id) {
  state.sampleType = sampleAccount(id).id;
  localStorage.setItem("tm.sampleType", state.sampleType);
  return load(SAMPLE);
}

// "Since last time": progress over the last 8 hours of syncs (see trackPrevious), from the raw profile
// (progress marked by hand isn't counted until a sync confirms it). Hover a part for details.
function sinceLastHTML() {
  if (!state.prev || state.name === SAMPLE) return "";
  const parts = sinceLast(state.raw, state.prev, state.goals);
  if (!parts.length) return "";
  // A rolling 8 hours when there's a profile that old; otherwise since the oldest one seen.
  const span = (state.raw.syncedAt ?? 0) - (state.prev.syncedAt ?? 0);
  const full = span >= RECENT_HOURS * 36e5;
  const ago = durationText(span);
  const label = full && span < 2 * RECENT_HOURS * 36e5 ? `Last ${RECENT_HOURS} hours:` : `Last ${ago}:`;
  return `<p class="since small"><span class="muted" title="Progress over the last ${RECENT_HOURS} hours of syncs this browser has seen (compared with your profile from ${ago} before this sync).">${label}</span> ${parts.map((p) =>
    `<span class="sincepart k-${p.kind}"${p.detail ? ` title="${esc(p.detail)}"` : ""}>${esc(p.text)}</span>`).join('<span class="muted"> · </span>')}</p>`;
}

// Sections the site knows about but this profile doesn't have (see PROFILE_SECTIONS). The same
// wording everywhere, whether the profile was pasted or uploaded automatically.
const missingWhy = (n = 1) => `Profiles from older versions of the TaskMaster plugin don't include ${n > 1 ? "these. They fill" : "this. It fills"} in once a profile from a newer version comes in.`;
const isMissing = (key) => missingSections(state.raw).some((m) => m.key === key);

function missingHTML() {
  if (state.name === SAMPLE) return "";
  const m = missingSections(state.raw);
  // Values that can't be right: say so, rather than quietly suggesting things from them.
  const issues = profileIssues(state.raw);
  return (m.length ? `<p class="missing small"><span aria-hidden="true">ⓘ</span> Not in this profile: ${m.map((x) =>
    `<b title="${esc(cap(x.detail))}">${esc(x.label)}</b>`).join(", ")}. <span class="muted">${esc(missingWhy(m.length))}</span></p>` : "")
    + (issues.length ? `<p class="missing small"><span aria-hidden="true">⚠</span> Some of this profile doesn't add up, so a few suggestions may be off: ${esc(issues.map((i) => i.text).join("; "))}. <span class="muted">Sync or copy a fresh profile from the plugin to fix it.</span></p>` : "");
}

/** A progress bar with an optional short counter ("30/50 kills") beside it. */
function barHTML(c) {
  if (c.progress == null) return "";
  const pct = Math.round(Math.max(0, Math.min(1, c.progress)) * 100);
  const tip = c.counterTip ?? `${pct}%`;
  return `<div class="barrow" title="${esc(tip)}"><div class="bar"><i style="width:${pct}%"></i></div>${c.counter ? `<span class="counter">${esc(c.counter)}</span>` : ""}</div>`;
}

// ---- Within reach ---------------------------------------------------------------------------
// A carousel under the summary: quests and diary tiers you can do now, or are one or two
// requirements from, with what's still missing. Progress since the last sync (or marked by hand)
// that opened one up is called out and ranks first.

function renderReach() {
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
    <div class="track" tabindex="0" aria-label="Quests and diaries within reach">${state.reach.map(reachHTML).join("")}</div>`;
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
const TIER_LABEL = { Quick: "Quick win", Medium: "Balanced", Long: "Long haul" };
const TIER_PLURAL = { Quick: "Quick wins", Medium: "Balanced", Long: "Long hauls" };
const TIER_METAL = { Quick: "Bronze", Medium: "Mithril", Long: "Dragon" };
const isMix = () => state.style === "mix";

function renderControls() {
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.style === state.style)));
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
let listCache = { key: null, all: [] };
function currentList() {
  const key = JSON.stringify([state.name, state.snap?.syncedAt, state.goals, [...state.cats].sort(), state.content]);
  if (listCache.key !== key || listCache.snap !== state.snap) {
    listCache = { key, snap: state.snap, all: candidates(state.snap, state.goals, { categories: state.cats, content: state.content }) };
  }
  const effort = STYLE_EFFORT[state.style];
  const all = visibleAll();
  return effort ? all.filter((c) => c.effort === effort) : all;
}
/** Every tier's suggestions minus the ones hidden with "Not for me" (call currentList first). */
const visibleAll = () => listCache.all.filter((c) => !isHidden(c));

function renderOptIns() {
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

// ---- "Hidden until unlocked": make what unlocks a row a goal, then offer to plan a route --------
// Goal ids added since the dialog opened, by row (content name), for Undo and so closing it can
// offer a route for them.
const lockedAdded = new Map();
const lockedIds = () => new Set([...lockedAdded.values()].flat());

function renderLockedList() {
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
function renderLockedAsk(asking = false) {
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

function openLocked() {
  lockedAdded.clear();
  renderLockedList();
  $("#lockeddlg").showModal();
}

/** Close the dialog, first asking about a route when goals were added (and not asked yet). */
function closeLocked() {
  const asked = !$("#lockedask").hidden;
  const ids = lockedIds();
  if (!asked && state.goals.some((g) => ids.has(g.id))) {
    renderLockedAsk(true);
    $("#lockedask").scrollIntoView({ block: "nearest" });
    return;
  }
  $("#lockeddlg").close();
}

function addLockedGoals(l) {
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
function renderHiddenList() {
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

function renderCards(fresh = false, keep = null) {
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
      <div class="ladder" aria-label="Picks by tier">${["Quick", "Medium", "Long"].filter(count).map((t) =>
        `<span class="rung t-${t}" style="flex:${count(t)}" title="${TIER_METAL[t]} tier"><b>${count(t)}</b> ${esc(count(t) > 1 ? TIER_PLURAL[t] : TIER_LABEL[t])}</span>`).join("")}</div>
      <div class="mixnav"><button type="button" class="btn tiny" data-scroll="-1" aria-label="Previous">‹</button><button type="button" class="btn tiny" data-scroll="1" aria-label="Next">›</button></div>
    </div>
    <div class="track" tabindex="0" aria-label="Seven suggested grinds">${cards}</div>`;
  if (spin === "all") el.querySelectorAll(".rung").forEach((r, k) => r.style.setProperty("--r", k));
  if (spin === "all") el.querySelector(".ladder")?.classList.add("pulse");
  finishSpin(el);
}

// Shuffle animation: "all" spins every card in, a number spins just that slot (Swap).
// The new picks are chosen instantly; the animation only reveals them.
let spin = null;
let spinTurns = 0;
function finishSpin(el) {
  spin = null;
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
const wildTip = () => (isHardcore() ? WILD_TIP_HC : WILD_TIP);
const wildBadge = (c) => c.wilderness
  ? `<span class="wildbadge${isHardcore() ? " hc" : ""}" title="${esc(wildTip())}" role="note">${skullHTML()} ${isHardcore() ? "Wilderness: risks your Hardcore status" : "Wilderness: PvP risk"}</span>`
  : "";

// The Challenge tier sits above Long haul: huge log completions that take weeks or months. It's
// never one of the regular picks or a grind style; one is offered on its own below them, as a
// long-term goal for players who want one.
function renderChallenge() {
  const el = $("#challenge");
  const c = state.challenge;
  el.hidden = !c;
  if (!c) { el.innerHTML = ""; return; }
  el.innerHTML = `
    <article class="card challenge" style="--c:var(--t-Challenge)">
      <div class="challengehead">
        <span class="tierbadge t-Challenge" title="Third age tier: above Long haul">Challenge</span>
        <span class="muted small">A long-term goal: weeks to months of grinding, beyond Long haul.</span>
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

function renderSlayer() {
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

// ---- OSRS Wiki quick links -------------------------------------------------------------------
// Pages live at /w/Page_name (spaces as underscores). Names that don't always match a page title
// (collection log pages, combat achievement tasks) use the wiki's "Go" search, which jumps to the
// page when one matches and lists results otherwise. Links only open when clicked.

const WIKI = "https://oldschool.runescape.wiki";
const wikiTitle = (t) => String(t).replace(/ /g, " ").trim();
const wikiPage = (title, section) => `${WIKI}/w/${encodeURIComponent(wikiTitle(title).replace(/ /g, "_"))}${section ? `#${encodeURIComponent(section)}` : ""}`;
const wikiGo = (term) => `${WIKI}/w/Special:Search?search=${encodeURIComponent(wikiTitle(term))}&go=Go`;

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

function wikiLink(c, cls = "btn tiny ghost wiki") {
  const w = wikiFor(c);
  return w ? `<a class="${cls}" href="${esc(w.url)}" target="_blank" rel="noopener noreferrer" title="Open ${esc(w.name)} on the OSRS Wiki">Wiki ↗</a>` : "";
}

/**
 * The game icon for a suggestion, goal or Within reach entry: the item itself for collection log
 * and pet cards (the first missing item for a page or a group of items), the skill for levels,
 * the quest or diary icon, or the combat achievement tier's sword. Empty when there's none.
 */
function cardIcon(c) {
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
const titleHTML = (c, title = c.title) => {
  const icon = cardIcon(c);
  return icon ? `<div class="titlerow">${icon}<h3>${esc(title)}</h3></div>` : `<h3>${esc(title)}</h3>`;
};

function cardHTML(c, i) {
  const spinning = spin === "all" || spin === i;
  // Mixed view: colour means tier (matching the tier bar); the category becomes a small dot.
  // Single-tier views: colour means category, as before.
  const colour = isMix() ? `--c:var(--t-${c.effort}); --cat:var(--c-${c.category})` : `--c:var(--c-${c.category})`;
  return `
    <article class="card t-${c.effort}${spinning ? " spin" : ""}" style="${colour}; --i:${spin === "all" ? i : 0}">
      <div class="cat"><span class="catname">${esc(CATEGORIES[c.category])}</span><span class="catright">${estHTML(c)}${isMix()
        ? `<span class="tierbadge t-${c.effort}" title="${TIER_METAL[c.effort]} tier">${esc(TIER_LABEL[c.effort])}</span>`
        : `<span class="effort">${esc(c.effort)}</span>`}</span></div>
      ${wildBadge(c)}${titleHTML(c)}
      <p class="detail">${esc(c.detail)}</p>
      ${barHTML(c)}
      <ul>${c.why.slice(0, 3).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
      <div class="actions">${actionsHTML(c, i)}</div>
    </article>`;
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
function estText(c) {
  if (!state.fastest || c.hours == null || !HUNT_CATEGORIES.has(c.category)) return null;
  const h = c.hours;
  // At its tier's floor (the drop rates alone say quicker): "20+ h" rather than a precise-looking number.
  const text = c.hoursRaw < h ? `${fmtHours(h)}+ h` : h < 1 ? "under 1 h" : `~${fmtHours(h)} h`;
  return c.timeGuess ? `${text} (guess)` : text;
}
const fmtHours = (h) => Math.round(h).toLocaleString();

function actionsHTML(c, i) {
  return `
        ${!isReadOnly() ? `<button class="btn tiny" data-swap="${i}" type="button">Swap</button>` : ""}
        ${c.category !== "goals" && !isReadOnly() && toGoal(c) ? `<button class="btn tiny ghost" data-goal="${i}" type="button">Make it a goal</button>` : ""}
        ${markButton(c)}
        ${c.category !== "goals" && !isReadOnly() ? `<button class="btn tiny ghost" data-notforme="${i}" type="button" title="Hide this suggestion for a week or for good">Not for me</button>` : ""}
        ${wikiLink(c)}`;
}

/** Shown in place of a card's buttons after "Not for me": how long to hide it. */
function hideChoicesHTML(i) {
  return `<span class="hideask small">Hide it:</span>
        <button class="btn tiny" data-hide="${i}" data-days="7" type="button">For a week</button>
        <button class="btn tiny" data-hide="${i}" data-days="0" type="button">For good</button>
        <button class="btn tiny ghost" data-hide-cancel="${i}" type="button">Cancel</button>`;
}

/** A goal id that's unique even when several goals are added in the same millisecond. */
let goalSeq = 0;
const newGoalId = () => "g" + Date.now().toString(36) + (goalSeq++ % 1296).toString(36).padStart(2, "0");

function toGoal(c) {
  const m = c.meta ?? {};
  const id = newGoalId();
  if (m.skill && m.target) return { id, type: "skill", skill: m.skill, level: m.target };
  if (m.skill && m.xpTarget) return { id, type: "xp", skill: m.skill, xp: m.xpTarget };
  if (m.pet) return { id, type: "pet", pet: m.pet };
  if (m.item) return { id, type: "item", item: m.item };
  if (m.quest) return { id, type: "quest", quest: m.quest };
  if (m.region) return { id, type: "diary", region: m.region, tier: m.tier };
  // Keep the suggestion's own scope, so the goal reads (and tracks) like the card did.
  if (m.family) return { id, type: "family", page: m.page, family: m.family, title: m.familyTitle, items: m.items, effort: c.effort };
  if (m.page) return { id, type: "clog", page: m.page };
  if (m.task != null) return { id, type: "catask", task: m.task, name: m.taskName, tier: m.tier, effort: c.effort };
  if (m.monster && m.tier) return { id, type: "cabundle", monster: m.monster, tier: m.tier, effort: c.effort };
  if (c.category === "combat") {
    const next = analyse(state.snap).caNext;
    return next ? { id, type: "ca", tier: next.tier } : null;
  }
  return null;
}

/** Is there already a goal for the same thing? Goals are compared by what they ask for (their title). */
const hasGoal = (g) => state.goals.some((x) => goalTitle(x) === goalTitle(g));

/** Add a goal made from a card ("Make it a goal"), unless it's already one, and redraw. */
function addGoalFrom(c) {
  const goal = toGoal(c);
  if (!goal || hasGoal(goal)) return;
  state.goals.push(goal);
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
}

// Which category's icon a goal gets when it has no item, skill or tier of its own.
const CA_GOAL_TYPES = new Set(["ca", "catask", "cabundle", "caboss"]);
const GOAL_CATEGORY = { quest: "quests", diary: "diaries", ca: "combat", catask: "combat", cabundle: "combat", caboss: "combat", clog: "clog", pet: "pets", item: "clog", family: "clog" };

/**
 * Completed goals leave the pinned list by themselves. Only on pages the player can edit (view-only
 * pages never change the owner's goals), and not while the profile looks wrong (profileIssues), so a
 * half-sent sync can't wipe goals that aren't really done.
 */
function dropDoneGoals() {
  if (isReadOnly() || !state.goals.length || profileIssues(state.raw ?? state.snap).length) return false;
  const keep = state.goals.filter((g) => !goalProgress(g, state.snap).done);
  if (keep.length === state.goals.length) return false;
  state.goals = keep;
  saveGoals();
  return true;
}

function renderGoals() {
  const el = $("#goals");
  const ro = isReadOnly();
  if (dropDoneGoals()) { renderReach(); renderCards(true); }
  $("#goalform").hidden = ro;
  // The planner only reads goals (so view-only pages can use it too).
  $("#planbtn").hidden = !openGoals().length;
  $("#cleargoals").hidden = ro || !state.goals.length;
  if ($("#plandlg").open) renderPlan();
  renderRoute();
  if (!state.goals.length) {
    el.innerHTML = `<li class="muted small">${ro ? "No goals set." : `No goals yet. Add one below, or press "Make it a goal" on a suggestion.`}</li>`;
    return;
  }
  const item = (g, p) => {
    const custom = g.type === "custom" || p.manual;
    return `<li class="goal">
      <span class="t ${p.done ? "done" : ""}">${custom ? `<label><input type="checkbox" data-check="${esc(g.id)}" ${g.done ? "checked" : ""}${ro ? " disabled" : ""}> ` : cardIcon({ goal: g, category: GOAL_CATEGORY[g.type] })}${esc(goalTitle(g))}${custom ? "</label>" : ""}${p.done ? " ✓" : ""}</span>
      <span class="l"${p.counterTip ? ` title="${esc(p.counterTip)}"` : ""}>${esc(p.label)} ${g.type === "ca" && !p.done && !ro ? `<button type="button" class="link small" data-ca-goal="${esc(g.tier)}" title="Choose the bosses that get you to ${esc(g.tier)}">Pick bosses</button> ` : ""}${wikiLink({ goal: g }, "wikimini")}${ro ? "" : `<button class="x" data-del="${esc(g.id)}" aria-label="Remove goal" title="Remove">×</button>`}</span>
      ${!p.done && goalHint(g) ? `<span class="gd">${esc(goalHint(g))}</span>` : ""}
      <div class="bar" style="--c:${p.done ? "var(--good)" : "var(--c-goals)"}"><i style="width:${Math.round(p.progress * 100)}%"></i></div>
    </li>`;
  };
  const rows = state.goals.map((g) => ({ g, p: goalProgress(g, state.snap) }));
  // Combat achievement goals ("Pick bosses" adds one per boss) fold into one block that opens
  // and closes, so they don't push every other goal off the screen. Two or more only.
  const ca = rows.filter((r) => CA_GOAL_TYPES.has(r.g.type));
  if (ca.length < 2) { el.innerHTML = rows.map((r) => item(r.g, r.p)).join(""); return; }
  const done = ca.filter((r) => r.p.done).length;
  const avg = ca.reduce((s, r) => s + r.p.progress, 0) / ca.length;
  const tier = ca.find((r) => r.g.type === "ca")?.g.tier;
  const group = `<li class="goalgroup"><details data-goalgroup="ca"${state.caGoalsOpen ? " open" : ""}>
      <summary class="goal">
        <span class="t">${cardIcon({ goal: { type: "ca", tier }, category: "combat" })}Combat achievements</span>
        <span class="l">${ca.length} goals${done ? ` · ${done} done` : ""} <span class="chev" aria-hidden="true">▾</span></span>
        <div class="bar" style="--c:${done === ca.length ? "var(--good)" : "var(--c-goals)"}"><i style="width:${Math.round(avg * 100)}%"></i></div>
      </summary>
      <ul class="goals sub">${ca.map((r) => item(r.g, r.p)).join("")}</ul>
    </details></li>`;
  const first = rows.indexOf(ca[0]);
  el.innerHTML = rows.map((r, i) => (i === first ? group : CA_GOAL_TYPES.has(r.g.type) ? "" : item(r.g, r.p))).join("");
}

/**
 * A short reminder of what a goal actually asks, for goals whose title doesn't say it:
 * a combat achievement's requirement, the tasks left in a CA bundle, or the pieces that count
 * towards "any missing piece" goals. Null when the title already says it all.
 */
function goalHint(g) {
  const tasks = state.snap?.combatAchievements?.tasks ?? [];
  const list = (names) => `${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
  switch (g.type) {
    case "catask": {
      const t = tasks.find((x) => x.id === g.task);
      if (!t?.description) return null;
      return `${t.monster && t.monster !== "Other" ? `${t.monster}: ` : ""}${t.description}`;
    }
    case "cabundle": {
      const left = tasks.filter((t) => t.monster === g.monster && t.tier === g.tier && !t.done).map((t) => t.name);
      return left.length ? `Still to do: ${list(left)}` : null;
    }
    case "caboss": {
      const left = caTierPlan(state.snap, g.forTier ?? g.tier, { maxTier: g.tier }).bosses.find((b) => b.monster === g.monster);
      return left ? `Still to do: ${list(left.tasks.map((t) => t.name))}` : null;
    }
    case "family": {
      const items = itemIndex(state.snap);
      const missing = (g.items ?? []).filter((n) => !items.get(String(n).toLowerCase())?.owned);
      return missing.length ? `Any one of: ${list(missing)}` : null;
    }
    default:
      // Added from "Hidden until unlocked".
      return g.unlocks?.length ? `Unlocks ${list(g.unlocks)}` : null;
  }
}

/** Only offer goal types that still have something left to achieve. */
function renderGoalTypes() {
  const s = state.snap;
  const { done } = completions(s);
  const below99 = SKILLS.some((k) => s.skills?.[k] && s.skills[k].level < 99);
  const below200m = SKILLS.some((k) => s.skills?.[k] && (s.skills[k].xp ?? 0) < 200e6);
  const types = [
    ["skill", "Skill level", below99],
    ["xp", "Skill XP", below200m],
    ["quest", "Quest", !done.quests],
    ["diary", "Diary tier", !done.diaries],
    ["ca", "CA tier", !done.combat],
    ["clog", "Collection log page", !done.clog],
    ["pet", "Pet", petInfo(s).pets.some((p) => !p.owned)],
    ["item", "Item", true],
    ["custom", "Custom", true],
  ].filter(([, , ok]) => ok);
  const sel = $("#gtype");
  const prev = sel.value;
  sel.innerHTML = types.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  if (types.some(([v]) => v === prev)) sel.value = prev;
  renderGoalFields();
}

function renderGoalFields() {
  const s = state.snap;
  const t = $("#gtype").value;
  const opts = (arr) => arr.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  let html = "";
  if (t === "skill") {
    html = `<select name="skill" aria-label="Skill">${SKILLS.filter((k) => s.skills?.[k] && s.skills[k].level < 99).map((k) => `<option value="${k}">${cap(k)} (${s.skills[k].level})</option>`).join("")}</select>
            <input name="level" type="number" min="2" max="99" value="99" aria-label="Target level">`;
  } else if (t === "xp") {
    html = `<select name="skill" aria-label="Skill">${SKILLS.filter((k) => s.skills?.[k] && (s.skills[k].xp ?? 0) < 200e6).map((k) => `<option value="${k}">${cap(k)} (${fmt(s.skills[k].xp)})</option>`).join("")}</select>
            <input name="xp" placeholder="e.g. 50m" aria-label="Target XP" required style="width:96px">`;
  } else if (t === "quest") {
    const qs = (s.quests ?? []).filter((q) => q.state !== "FINISHED").map((q) => q.name).sort();
    html = `<select name="quest" class="grow" aria-label="Quest">${opts(qs)}</select>`;
  } else if (t === "diary") {
    html = `<select name="region" aria-label="Region">${opts(Object.keys(s.diaries ?? DIARIES))}</select>
            <select name="tier" aria-label="Tier">${opts(["easy", "medium", "hard", "elite"])}</select>`;
  } else if (t === "ca") {
    html = `<select name="tier" aria-label="Tier">${opts(CA_TIERS)}</select>`;
  } else if (t === "clog") {
    const pages = Object.keys(s.collectionLog?.pages ?? {}).sort(byPageName);
    html = pages.length ? `<select name="page" class="grow" aria-label="Page">${pages.map((v) => `<option value="${esc(v)}">${esc(pageLabel(v))}</option>`).join("")}</select>`
      : `<span class="muted small grow">Browse collection log pages in-game first.</span>`;
  } else if (t === "pet") {
    const missing = petInfo(s).pets.filter((p) => !p.owned).map((p) => p.name).sort();
    html = `<select name="pet" class="grow" aria-label="Pet">${opts(missing)}</select>`;
  } else if (t === "item") {
    // Suggest collection log items you don't have yet; any other item name works too (ticked off by hand).
    const pets = petInfo(s).ids;
    const missing = [...itemIndex(s).values()].filter((i) => !i.owned && !pets.has(i.id)).map((i) => i.name).sort();
    html = `<input name="item" class="grow" list="itemlist" placeholder="Item name, e.g. Dragon warhammer" maxlength="60" aria-label="Item" required>
            <datalist id="itemlist">${missing.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`;
  } else {
    html = `<input name="text" class="grow" placeholder="e.g. Get a Fire cape" maxlength="80" aria-label="Goal" required>`;
  }
  $("#gfields").innerHTML = html;
}

const parseAmount = (v) => {
  const m = String(v).trim().toLowerCase().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*([kmb]?)$/);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * { "": 1, k: 1e3, m: 1e6, b: 1e9 }[m[2]]);
};

// ---- Account tabs ------------------------------------------------------------------------

const TABS = { skills: "Skills", quests: "Quests", diaries: "Diaries", combat: "Combat", clog: "Collection log", pets: "Pets" };

function renderTabs() {
  $("#tabs").innerHTML = Object.entries(TABS).map(([k, l]) =>
    `<button type="button" role="tab" data-tab="${k}" aria-selected="${state.tab === k}">${l}</button>`).join("");
  $("#tabbody").innerHTML = TAB_RENDER[state.tab](state.snap);
}

const TAB_RENDER = {
  skills(s) {
    const shown = picks().skill;
    return `<div class="skillgrid">${SKILLS.filter((k) => s.skills?.[k]).map((k) => {
      const { level, xp } = s.skills[k];
      // At 99 the level can't move, so show XP instead.
      return `<div class="sk ${level >= 99 ? "max" : ""}" title="${xp.toLocaleString()} XP${level < 99 ? ` · ${fmt(xpForLevel(level + 1) - xp)} to ${level + 1}` : ""}"><span>${iconImg(spriteUrl(`skill-${k}`), { cls: "gicon tiny" })}${cap(k)}</span><span class="q">${starHTML("skill", k, shown, cap(k))}<b>${level >= 99 ? fmt(xp) : level}</b></span></div>`;
    }).join("")}</div>`;
  },
  quests(s) {
    const order = { IN_PROGRESS: 0, NOT_STARTED: 1, FINISHED: 2 };
    const shown = picks().quest;
    const qs = [...(s.quests ?? [])].sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
    // Marking by hand: every quest the last sync didn't show as finished gets a toggle.
    const mark = (q) => {
      if (!canMark() || (q.state === "FINISHED" && !q.manual)) return "";
      return `<button type="button" class="markmini" data-mark="quests" data-key="${esc(q.name)}" aria-pressed="${!!q.manual}" title="${q.manual ? "Undo your mark" : "Mark as finished until your next sync"}">${q.manual ? "Undo" : "Mark done"}</button>`;
    };
    return `${canMark() ? `<p class="note manualnote">Marking by hand: tick off quests you've finished since your last sync.</p>` : ""}
      <table class="list"><tbody>${qs.map((q) => `<tr><td><a class="plainlink" href="${esc(wikiPage(q.name))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(q.name)} on the OSRS Wiki">${esc(q.name)}</a></td><td class="num">${starHTML("quest", q.name, shown)}${mark(q)}<span class="pill ${q.state === "FINISHED" ? "ok" : q.state === "IN_PROGRESS" ? "mid" : ""}">${esc(q.manual ? "finished (marked)" : q.state.replace("_", " ").toLowerCase())}</span></td></tr>`).join("")}</tbody></table>`;
  },
  diaries(s) {
    // One column per tier; each square links to that tier on the wiki. A region counts as started
    // when the plugin saw any of its tasks done (older profiles don't say, so nothing is yellow).
    const tiers = ["easy", "medium", "hard", "elite"];
    const rows = Object.entries(s.diaries ?? {}).map(([region, done]) => {
      const nextTier = tiers.find((t) => !done[t]);
      const started = s.diaryStarted?.[region] === true;
      const cells = tiers.map((t) => {
        const marked = !!state.marks.diaries?.[`${region}|${t}`];
        const status = done[t] ? "done" : started && t === nextTier ? "started" : "todo";
        const label = `${region} ${cap(t)}: ${marked ? "complete (marked by hand)" : { done: "complete", started: "in progress", todo: "not started" }[status]}`;
        // Marking by hand: tiers the last sync didn't show as done become toggles.
        if (canMark() && (!done[t] || marked)) {
          return `<td class="tiercell"><button type="button" class="tierbox ${status}${marked ? " marked" : ""}" data-mark="diaries" data-key="${esc(`${region}|${t}`)}" aria-pressed="${marked}" title="${esc(label)}. Click to ${marked ? "undo your mark" : "mark it done until your next sync"}" aria-label="${esc(label)}"></button></td>`;
        }
        return `<td class="tiercell"><a class="tierbox ${status}${marked ? " marked" : ""}" href="${esc(wikiPage(`${region} Diary`, cap(t)))}" target="_blank" rel="noopener noreferrer" title="${esc(label)}. Open on the OSRS Wiki" aria-label="${esc(label)}"></a></td>`;
      }).join("");
      return `<tr><td><a class="plainlink" href="${esc(wikiPage(`${region} Diary`))}" target="_blank" rel="noopener noreferrer">${esc(region)}</a></td>${cells}</tr>`;
    }).join("");
    return `<table class="list diarytable"><thead><tr><th>Region</th>${tiers.map((t) => `<th class="tiercell">${cap(t)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <p class="note legend"><span class="tierbox done"></span> Complete <span class="tierbox started"></span> In progress <span class="tierbox todo"></span> Not started${markCount() ? ` <span class="tierbox done marked"></span> Marked by hand` : ""} · ${canMark()
        ? "Marking by hand: click a tier you've finished since your last sync."
        : "Click a square to open that tier on the wiki."}</p>
      ${isMissing("diaryStarted") ? `<p class="note missing"><span aria-hidden="true">ⓘ</span> Diaries in progress aren't in this profile, so none show as started. ${esc(missingWhy())}</p>` : ""}`;
  },
  combat(s) {
    const a = analyse(s);
    const ca = s.combatAchievements ?? {};
    const tierLink = (t) => `<a class="plainlink" href="${esc(wikiGo(`${t} Combat Achievements`))}" target="_blank" rel="noopener noreferrer" title="Open the ${t} combat achievements on the OSRS Wiki">${t}</a>`;
    const rows = CA_TIERS.map((t) => {
      const b = a.caByTier[t];
      return `<tr><td>${iconImg(spriteUrl(`ca-${t.toLowerCase()}`), { cls: "gicon tiny" })}${tierLink(t)}</td><td class="num">${b.total ? `${b.done}/${b.total}` : "—"}</td><td class="num">${ca.thresholds?.[t] ?? "—"}</td></tr>`;
    }).join("");
    // Every task, by tier: unfinished first, each linking to its wiki entry. One tier open at a
    // time, like the collection log pages.
    const tasks = ca.tasks ?? [];
    // One boss at a time, and optionally only what's left. A boss that's no longer in the profile
    // (a different profile was loaded) falls back to every boss.
    const bosses = caBossOptions(tasks);
    const boss = bosses.some((b) => b.value === state.caBoss) ? state.caBoss : "";
    const shown = tasks.filter((x) => (!boss || caBossKey(x) === boss) && (!state.caHideDone || !x.done));
    const lists = CA_TIERS.map((t) => {
      const list = shown.filter((x) => x.tier === t).sort((x, y) => Number(!!x.done) - Number(!!y.done) || String(x.monster).localeCompare(String(y.monster)) || x.name.localeCompare(y.name));
      if (!list.length) return "";
      // The count is for the boss picked (finished tasks included), however many are hidden.
      const ofTier = tasks.filter((x) => x.tier === t && (!boss || caBossKey(x) === boss));
      const done = ofTier.filter((x) => x.done).length;
      const key = `ca:${t}`;
      return `
        <details class="clogpage" name="clogpage" data-page="${esc(key)}" ${state.clogOpen === key ? "open" : ""}>
          <summary><span>${iconImg(spriteUrl(`ca-${t.toLowerCase()}`), { cls: "gicon tiny" })}${t} tasks</span>
            <span class="pill ${done === ofTier.length ? "ok" : ""}">${done}/${ofTier.length}</span></summary>
          <ul class="clogitems catasks">${list.map((x) => caTaskCard(x)).join("")}</ul>
        </details>`;
    }).join("");
    const filters = tasks.length ? `
      <div class="cafilters">
        <label>Boss <select data-ca-filter="boss"><option value="">All bosses</option>${bosses.map((b) => `<option value="${esc(b.value)}" ${b.value === boss ? "selected" : ""}>${esc(b.label)}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" data-ca-filter="hide" ${state.caHideDone ? "checked" : ""}> Hide completed tasks</label>
      </div>` : "";
    const empty = tasks.length && !lists
      ? `<p class="note">${boss ? `No ${state.caHideDone ? "unfinished " : ""}tasks at ${esc(bosses.find((b) => b.value === boss).label)}.` : "Every task is done. ✓"}</p>` : "";
    return `<table class="list"><thead><tr><th>Tier</th><th class="num">Tasks</th><th class="num">Points needed</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="note">${ca.points ?? 0} points · current reward tier: ${esc(a.caRank)}${a.caNext ? ` · ${a.caNext.gap} to ${a.caNext.tier}` : ""}${a.caNext && tasks.length && !isReadOnly() ? `<button id="cabtn" type="button" class="btn tiny" data-ca-plan>Plan a tier</button>` : ""}</p>
      ${filters}${empty}
      ${lists ? `<div class="clogpages">${lists}</div>` : ""}`;
  },
  clog(s) {
    const log = s.collectionLog ?? {};
    const cats = Object.entries(log.categories ?? {}).map(([c, v]) => `<tr><td>${esc(c)}</td><td class="num">${v.obtained}/${v.total}</td></tr>`).join("");
    // Pages A–Z; each expands to its item list. Only one page is open at a time.
    const pages = Object.entries(log.pages ?? {}).map(([n, p]) => {
      const got = p.items.filter((i) => i.quantity > 0).length;
      return { n, got, total: p.items.length, tab: p.tab, items: p.items };
    }).sort((a, b) => byPageName(a.n, b.n));
    const shown = picks().item;
    const rk = clogRank(s);
    const rankLine = log.total ? `<p class="note">${rk.current ? `Rank: <b>${esc(rk.current.name)}</b>. ` : "No rank yet. "}${rk.next
      ? `${rk.next.items - log.obtained} more logged items for ${esc(rk.next.name)} (${rk.next.items}).` : "Top rank reached."}</p>` : "";
    return `${rankLine}<table class="list"><thead><tr><th>Tab</th><th class="num">Slots</th></tr></thead><tbody>${cats}</tbody></table>
      ${pages.length ? `<div class="clogpages">${pages.map((p) => `
        <details class="clogpage" name="clogpage" data-page="${esc(p.n)}" ${state.clogOpen === p.n ? "open" : ""}>
          <summary><span>${esc(pageLabel(p.n))} <span class="muted small">${esc(p.tab)}</span></span>
            <span class="pill ${p.got === p.total ? "ok" : ""}">${p.got}/${p.total}</span></summary>
          <ul class="clogitems">${p.items.map((i) => i.quantity > 0
            ? `<li class="have"><span>${iconImg(itemUrl(i.id), { cls: "gicon tiny item" })}${esc(i.name)}</span><span class="q">${starHTML("item", i.name, shown)}${i.quantity > 1 ? `×${i.quantity.toLocaleString()}` : "✓"}</span></li>`
            : `<li class="need"><span>${iconImg(itemUrl(i.id), { cls: "gicon tiny item" })}${esc(i.name)}</span><span class="q">${itemGoalHTML(i.name)}not obtained</span></li>`).join("")}</ul>
        </details>`).join("")}</div>`
      : `<p class="note">No pages recorded yet. Open the collection log in-game and click Search, then sync.</p>`}`;
  },
  pets(s) {
    const { pets, owned } = petInfo(s);
    if (!pets.length) return `<p class="note">No pet data yet. Sync with the latest plugin to load the All Pets page.</p>`;
    const shown = picks().item;
    const sorted = [...pets].sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
    return `<p class="note" style="margin:0 0 10px">${owned} of ${pets.length} pets</p>
      <div class="petgrid">${sorted.map((p) =>
        `<div class="pet ${p.owned ? "owned" : ""}" title="${esc(p.source ? `From ${p.source}` : "")}"><span>${iconImg(itemUrl(p.id), { cls: "gicon tiny item" })}${esc(p.name)}</span><span class="q">${p.owned ? starHTML("item", p.name, shown) : ""}<i aria-label="${p.owned ? "Obtained" : "Missing"}">${p.owned ? "✓" : ""}</i></span></div>`).join("")}</div>`;
  },
};

/** The "Goal" button on a missing collection log item: adds "Obtain X" to the goals; pressed again, removes it. */
function itemGoalHTML(name) {
  if (isReadOnly()) return "";
  const on = hasGoal({ type: "item", item: name });
  return `<button type="button" class="itemgoal${on ? " on" : ""}" data-itemgoal="${esc(name)}" aria-pressed="${on}" title="${on ? "In your goals. Click to remove" : "Add to your goals"}" aria-label="${esc(`${on ? "Remove" : "Add"} ${name} ${on ? "from" : "to"} your goals`)}">${on ? "✓ Goal" : "+ Goal"}</button>`;
}

/** Add or remove the goal "Obtain <item>" from the collection log window. */
function toggleItemGoal(name) {
  const goal = { id: newGoalId(), type: "item", item: name };
  if (hasGoal(goal)) state.goals = state.goals.filter((x) => goalTitle(x) !== goalTitle(goal));
  else state.goals.push(goal);
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
  renderTabs();
}

/** The ☆ in the tabs: shows that item, quest or skill in the showcase; ★ when it is (click again to remove). */
function starHTML(kind, key, shown, label = key) {
  if (isReadOnly()) return "";
  const on = shown?.key.toLowerCase() === String(key).toLowerCase();
  return `<button type="button" class="star${on ? " on" : ""}" data-star="${kind}" data-key="${esc(on ? "" : key)}" aria-pressed="${on}" title="${on ? "In your showcase. Click to remove" : "Add to your showcase"}" aria-label="${esc(`Show ${label} in your showcase`)}">${on ? "★" : "☆"}</button>`;
}

// ---- Events --------------------------------------------------------------------------------

$("#lookup").addEventListener("submit", (e) => { e.preventDefault(); load($("#name").value.trim()); });
$("#sample").addEventListener("click", () => load(SAMPLE));

$("#shuffle").addEventListener("click", () => {
  if (isReadOnly()) return;
  state.seed = (state.seed + 1) * 7919 % 100003;
  // Never show the same cards twice in a row.
  for (const c of state.picks) state.excluded.add(c.id);
  // Once a tier has been cycled through, start over: avoid what's on screen if there's enough
  // else to fill the cards, otherwise allow repeats (pickThree never returns fewer than it can).
  const list = currentList();
  const want = Math.min(isMix() ? 7 : 3, list.length);
  if (list.filter((c) => !state.excluded.has(c.id)).length < want) {
    const shown = new Set(state.picks.map((c) => c.id));
    state.excluded = list.length - shown.size >= want ? shown : new Set();
  }
  spin = "all";
  spinTurns += 1;
  $("#shuffle .ico").style.transform = `rotate(${spinTurns * 90}deg)`;
  renderCards(true);
});

document.querySelector(".seg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-style]");
  if (!b || isReadOnly()) return;
  state.style = b.dataset.style;
  localStorage.setItem("tm.style", state.style);
  renderControls();
  renderCards(true);
});

$("#chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cat]");
  if (!b || isReadOnly()) return;
  const k = b.dataset.cat;
  if (state.cats.has(k)) { if (state.cats.size > 1) state.cats.delete(k); } else state.cats.add(k);
  localStorage.setItem("tm.off", JSON.stringify(Object.keys(CATEGORIES).filter((c) => !state.cats.has(c))));
  renderControls();
  renderCards(true);
});

/** Replace the card in slot `i` with another suggestion (Swap, and after "Not for me"). */
function swapAt(i) {
  const old = state.picks[i];
  // Mixed keeps the carousel's spread by replacing with another pick from the same tier.
  const list = isMix() ? currentList().filter((c) => c.effort === old.effort) : currentList();
  const { next, excluded } = swapCandidate(list, state.picks, i, { seed: state.seed, excluded: state.excluded, fastest: state.fastest });
  state.excluded = excluded;
  if (!next) {
    // Nothing else to show: a hidden card must still go; otherwise say so rather than do nothing.
    if (isHidden(old)) {
      state.picks = state.picks.filter((_, j) => j !== i);
      spin = null;
      renderCards();
    } else {
      const btn = $("#cards").querySelector(`[data-swap="${i}"]`);
      if (btn) {
        const was = btn.textContent;
        btn.textContent = "No others";
        setTimeout(() => { if (btn.isConnected) btn.textContent = was; }, 1500);
      }
    }
    return;
  }
  // Put the replacement back in the same slot.
  state.picks = state.picks.map((c, j) => (j === i ? next : c));
  spin = i;
  keepFastestOrder(next);
  renderCards();
}

/**
 * Under "Fastest logs first", a swapped-in log or pet card moves to its place in time order
 * (within its tier in Mixed), and the spin follows it there.
 */
function keepFastestOrder(added) {
  if (!state.fastest || !HUNT_CATEGORIES.has(added.category)) return;
  const tiers = [...new Set(state.picks.map((c) => c.effort))];
  state.picks = isMix()
    ? tiers.flatMap((t) => fastestFirst(state.picks.filter((c) => c.effort === t)))
    : fastestFirst(state.picks);
  spin = state.picks.indexOf(added);
}

$("#cards").addEventListener("click", (e) => {
  // View only: the carousel arrows still scroll; nothing else on the cards changes anything.
  if (isReadOnly() && !e.target.closest("[data-scroll]")) return;
  const swap = e.target.closest("[data-swap]");
  if (swap) { swapAt(+swap.dataset.swap); return; }
  // "Not for me": ask how long, then hide it and fill the slot like Swap does.
  const nfm = e.target.closest("[data-notforme]");
  if (nfm) { nfm.closest(".actions").innerHTML = hideChoicesHTML(+nfm.dataset.notforme); return; }
  const cancel = e.target.closest("[data-hide-cancel]");
  if (cancel) { const i = +cancel.dataset.hideCancel; cancel.closest(".actions").innerHTML = actionsHTML(state.picks[i], i); return; }
  const hide = e.target.closest("[data-hide]");
  if (hide) {
    const i = +hide.dataset.hide;
    hideSuggestion(state.picks[i], +hide.dataset.days);
    renderOptIns();
    swapAt(i);
    return;
  }
  const nav = e.target.closest("[data-scroll]");
  if (nav) {
    const track = $("#cards .track");
    const step = track.querySelector(".card")?.getBoundingClientRect().width ?? 280;
    track.scrollBy({ left: +nav.dataset.scroll * (step + 14), behavior: "smooth" });
    return;
  }
  const g = e.target.closest("[data-goal]");
  if (g) addGoalFrom(state.picks[+g.dataset.goal]);
});

$("#challenge").addEventListener("click", (e) => {
  if (!state.challenge || isReadOnly()) return;
  if (e.target.closest("[data-challenge-swap]")) {
    // Cycle through the challenges; when they've all been seen, start over.
    const { next, excluded } = swapCandidate(visibleAll().filter((c) => c.effort === CHALLENGE), [state.challenge], 0,
      { seed: ++state.seed, excluded: state.challengeSeen ?? new Set(), fastest: state.fastest });
    state.challengeSeen = excluded;
    if (!next) {
      const btn = $("#challenge [data-challenge-swap]");
      if (btn) {
        const was = btn.textContent;
        btn.textContent = "No others";
        setTimeout(() => { if (btn.isConnected) btn.textContent = was; }, 1500);
      }
      return;
    }
    state.challenge = next;
    renderChallenge();
    $("#challenge .card")?.classList.add("spin");
    return;
  }
  const actions = $("#challenge .actions");
  if (e.target.closest("[data-challenge-notforme]")) { actions.innerHTML = hideChoicesHTML("challenge"); return; }
  if (e.target.closest("[data-hide-cancel]")) { renderChallenge(); return; }
  const hide = e.target.closest("[data-hide]");
  if (hide) {
    hideSuggestion(state.challenge, +hide.dataset.days);
    currentList();
    state.challenge = pickChallenge(visibleAll(), { seed: ++state.seed, exclude: state.challengeSeen ?? new Set(), fastest: state.fastest })
      ?? pickChallenge(visibleAll(), { seed: state.seed });
    renderOptIns();
    renderChallenge();
    $("#challenge .card")?.classList.add("spin");
    return;
  }
  if (e.target.closest("[data-challenge-goal]")) addGoalFrom(state.challenge);
});

$("#optins").addEventListener("click", (e) => {
  const b = e.target.closest("[data-content]");
  if (!b || isReadOnly()) return;
  state.content[b.dataset.content] = !state.content[b.dataset.content];
  localStorage.setItem("tm.content", JSON.stringify(state.content));
  state.excluded.clear();
  renderControls();
  renderCards(true);
});
$("#fastest").addEventListener("click", () => {
  state.fastest = !state.fastest;
  localStorage.setItem("tm.fastest", state.fastest ? "1" : "0");
  state.excluded.clear();
  renderControls();
  renderCards(true);
});
$("#lockedbtn").addEventListener("click", openLocked);
$("#hiddenbtn").addEventListener("click", () => $("#hiddendlg").showModal());
$("#hiddendlg").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) return e.currentTarget.close();
  if (isReadOnly()) return;
  const one = e.target.closest("[data-unhide]");
  if (one) return unhide([one.dataset.unhide]);
  if (e.target.closest("[data-unhide-all]")) return unhide(Object.keys(state.hidden));
});
$("#lockeddlg").addEventListener("click", (e) => {
  const add = e.target.closest("[data-lock-goal]");
  const undo = e.target.closest("[data-lock-undo]");
  if ((add || undo) && !isReadOnly()) {
    const row = state.locked[+(add ? add.dataset.lockGoal : undo.dataset.lockUndo)];
    if (add) addLockedGoals(row);
    else {
      const ids = lockedAdded.get(row.content) ?? [];
      state.goals = state.goals.filter((g) => !ids.includes(g.id));
      lockedAdded.delete(row.content);
    }
    saveGoals(); renderGoals(); renderCards(true);
    const asking = !$("#lockedask").hidden;
    renderLockedList();
    if (asking) renderLockedAsk(true);
    return;
  }
  if (e.target.closest("[data-lock-plan]")) {
    const ids = lockedIds();
    $("#lockeddlg").close();
    openPlanner([...ids]);
    return;
  }
  if (e.target.closest("[data-lock-skip]")) { $("#lockeddlg").close(); return; }
  // Close on the × button or a click on the backdrop (asking about a route first).
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) closeLocked();
});
// Escape asks about a route too.
$("#lockeddlg").addEventListener("cancel", (e) => {
  if ($("#lockedask").hidden && state.goals.some((g) => lockedIds().has(g.id))) { e.preventDefault(); closeLocked(); }
});

// ---- Route planner ---------------------------------------------------------------------------
// Goals left out of the plan (unticked) while the planner is open.
const planOff = new Set();
// Whether the planner's goal list and step list are expanded (reset each time it opens). With a
// long list (lots of combat achievement goals, say) they start folded so the dialog stays readable.
let planGoalsOpen = false;
let planStepsOpen = false;
const PLAN_GOALS_SHOWN = 8;
const PLAN_STEPS_SHOWN = 10;
const openGoals = () => state.goals.filter((g) => g.type !== "custom" && !goalProgress(g, state.snap).done);

/** One step of a route: title (quests link to the wiki), time, which goals it's for, notes. */
function stepHTML(s, { showFor = true } = {}) {
  const quest = s.key.startsWith("quest:") ? s.key.slice(6) : null;
  const title = quest ? `<a href="${esc(wikiPage(quest))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(quest)} on the OSRS Wiki">${esc(s.title)}</a>` : esc(s.title);
  // What asks for this step directly ("Needed for The Hand in the Sand"), then the goals it's on
  // the way to when that doesn't already say so.
  const needed = (s.neededBy ?? []).filter((n) => !s.completes.includes(n));
  const neededText = needed.length && !needed.every((n) => s.forGoals.includes(n)) ? `Needed for ${needed.join(", ")}` : "";
  const forText = showFor && !(s.completes.length && s.forGoals.length === 1) && !(neededText && s.forGoals.every((g) => needed.includes(g))) ? `For: ${s.forGoals.join(", ")}` : "";
  // Ironman supply steps list their items (with what's still missing) instead of the one-line note.
  const items = s.items?.length ? `<ul class="pitems">${s.items.map(supplyHTML).join("")}</ul>` : "";
  // A training step for an Ironman's items: "Needed for Runite bar for Song of the Elves" already
  // says what its note says (the note is for the RuneLite panel, which doesn't show `neededBy`).
  const note = items ? "Ironman: you can't buy these, so make or gather them before you start"
    : s.iron && s.kind === "skill" && neededText ? null : s.note;
  const sub = [neededText, forText, note].filter(Boolean).join(". ");
  return `<span class="pt">${title}</span>${s.iron ? `<span class="ironstep" title="Only on Ironman routes: for quest items you can't buy">Ironman</span>` : ""}${s.completes.length ? " ✓ goal" : ""}${s.shared ? `<span class="shared" title="${esc(s.forGoals.join(", "))}">shared by ${s.forGoals.length}</span>` : ""}
    ${s.hours ? `<span class="ph">· ${esc(hoursRangeText(s.hours))}</span>` : ""}
    ${sub ? `<span class="pf">${esc(sub)}</span>` : ""}${items}`;
}

/** One item on an Ironman supply step: "12 × Magic logs: cut magic trees (Woodcutting 75, you need it), or ...". */
function supplyHTML(i) {
  // Each level or quest the usual way needs: bold while missing, ticked once you have it.
  const lv = [...Object.entries(i.skills ?? {}).map(([k, l]) => `${cap(k)} ${l}`), ...(i.quests ?? [])]
    .map((x) => (i.missing?.includes(x) ? `<b title="You don't have this yet">${esc(x)}</b>` : `${esc(x)} ✓`));
  const name = i.qty > 1 ? `${i.qty} × ${i.item}` : i.item;
  return `<li><a href="${esc(wikiPage(i.item))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(i.item)} on the OSRS Wiki">${esc(name)}</a>: ${esc(i.how ?? "make or gather it")}${lv.length ? ` (${lv.join(", ")})` : ""}${i.alt ? `, or ${esc(i.alt)}` : ""}</li>`;
}

/** "About 3–5 hours for the 2 training steps with a time; 7 steps without a time estimate". */
function planTimeText(plan) {
  const t = plan.total;
  const time = t.timed ? `${cap(hoursRangeText(t))} for the ${t.timed} training step${t.timed === 1 ? "" : "s"} with a time` : "";
  const untimed = t.untimed ? `${t.untimed} step${t.untimed === 1 ? "" : "s"} without a time estimate (quests, unlisted skills)` : "";
  return [time, untimed].filter(Boolean).join("; ");
}

/** The notes under a plan: what it couldn't plan, and where the times come from. */
function planNotes(plan) {
  return `
    ${plan.unchecked?.length ? `<p class="plannote">Not in this profile, so not planned (if you haven't done them, copy a fresh profile from the plugin): ${esc(plan.unchecked.join(", "))}.</p>` : ""}
    ${plan.unknown.length ? `<p class="plannote">Not in our requirement tables, so their own requirements aren't included (check the wiki): ${esc(plan.unknown.join(", "))}.</p>` : ""}
    ${plan.unordered?.length ? `<p class="plannote">Left out because our requirement tables have them waiting for each other, so they can't be put in order (check the wiki): ${esc(plan.unordered.join(", "))}.</p>` : ""}
    ${plan.skipped.length ? `<p class="plannote">Custom goals aren't planned: ${esc(plan.skipped.join(", "))}.</p>` : ""}
    <p class="plannote">Quest requirements are from the OSRS Wiki, down every prerequisite chain. Times use the wiki training guides' XP rates and assume you start each skill where you are now. Boosts, quest XP rewards and items you already own aren't counted.${accountKind(state.snap).iron ? " As an Ironman, quest and diary items you can't buy are steps of their own (only the quests and diary tiers we've checked so far)." : ""}</p>`;
}

function renderPlan() {
  const open = openGoals();
  const picked = open.filter((g) => !planOff.has(g.id));
  // Few goals: always listed. Many: a one-line summary until expanded.
  const foldable = open.length > PLAN_GOALS_SHOWN;
  const goalsOpen = !foldable || planGoalsOpen;
  $("#planpick").innerHTML = (foldable ? `<div class="planpickhead"><span>${picked.length} of ${open.length} goals ticked</span>
      <button type="button" class="btn tiny ghost" data-plantoggle="goals" aria-expanded="${goalsOpen}">${goalsOpen ? "Hide goals ▴" : "Show goals ▾"}</button></div>` : "")
    + (goalsOpen ? `<div class="planpicklist">${open.map((g) => `<label><input type="checkbox" data-plan="${esc(g.id)}" ${planOff.has(g.id) ? "" : "checked"}> ${esc(goalTitle(g))}</label>`).join("")}</div>` : "");
  const plan = planRoute(state.snap, picked);
  if (!plan.steps.length) {
    $("#planbody").innerHTML = `<p class="muted small">${open.length ? "Tick at least one goal." : "No unfinished goals to plan."}</p>`;
    return;
  }
  const goalsIn = plan.steps.reduce((n, s) => n + s.completes.length, 0);
  const ids = picked.map((g) => g.id);
  const pinned = state.route && sameIds(state.route.goals, ids);
  const stepsFold = plan.steps.length > PLAN_STEPS_SHOWN && !planStepsOpen;
  const stepsShown = stepsFold ? plan.steps.slice(0, PLAN_STEPS_SHOWN) : plan.steps;
  $("#planbody").innerHTML = `
    <p class="plansum"><b>${plan.steps.length} steps</b> for ${goalsIn} goal${goalsIn === 1 ? "" : "s"}. ${esc(planTimeText(plan))}.</p>
    <ol class="planlist">${stepsShown.map((s) => `<li class="${s.completes.length ? "goalstep" : ""}">${stepHTML(s)}</li>`).join("")}</ol>
    ${plan.steps.length > PLAN_STEPS_SHOWN ? `<p class="more"><button type="button" class="btn tiny ghost" data-plantoggle="steps" aria-expanded="${!stepsFold}">${stepsFold ? `Show all ${plan.steps.length} steps ▾` : "Show fewer steps ▴"}</button></p>` : ""}
    <div class="planfoot" ${isReadOnly() ? "hidden" : ""}>
      <button id="planpin" type="button" class="btn primary" ${pinned ? "disabled" : ""}>${pinned ? "Pinned to the page ✓" : state.route ? "Pin this route instead" : "Pin this route to the page"}</button>
      <span class="muted small">${pinned ? "It's shown above your goals and updates as you progress." : "Keeps it above your goals, updating as you progress."}</span>
    </div>
    ${planNotes(plan)}`;
}

// ---- The pinned route --------------------------------------------------------------------------
// The goals a pinned route plans for, kept per profile in this browser, plus the step keys it had
// when pinned (for "4 of 19 steps done"). Steps are worked out again on every render, so finished
// ones drop off by themselves and new requirements show up.
const routeKey = (name) => `tm.route:${keyOf(name)}`;
const loadRoute = (name) => JSON.parse(localStorage.getItem(routeKey(name)) || "null");
const sameIds = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const ROUTE_SHOWN = 4;

function saveRoute(route) {
  if (isReadOnly()) return;
  state.route = route;
  // Per sample account too, like marks and hidden suggestions (storeName).
  if (route) localStorage.setItem(routeKey(storeName(state.name)), JSON.stringify(route));
  else localStorage.removeItem(routeKey(storeName(state.name)));
  schedulePicks(); // the RuneLite panel shows the pinned route too
}

/** The pinned route as the RuneLite panel shows it (sent with the picks), or null. */
function routeForPanel() {
  const p = pinnedRoute();
  if (!p?.plan?.steps.length) return null;
  return {
    goals: p.goals.map(goalTitle), done: p.done, total: p.total, left: p.plan.steps.length, time: planTimeText(p.plan),
    steps: p.plan.steps.slice(0, 30).map((s) => ({
      key: s.key, title: s.title, hours: s.hours ? hoursRangeText(s.hours) : null,
      for: s.forGoals, goal: s.completes.length > 0, note: s.note,
    })),
  };
}

/**
 * Whether a step from when the route was pinned is done now, judged from the profile (so steps
 * that only dropped off because their goal was removed don't count). Quest point and combat level
 * steps have no target in their key: they count as done once they're no longer needed.
 */
function stepDone(key, stillPlanned) {
  const s = state.snap;
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  if (kind === "skill") return (s.skills?.[rest[0]]?.xp ?? 0) >= Number(rest[1]);
  if (kind === "quest") return (s.quests ?? []).some((q) => q.name === id && q.state === "FINISHED");
  if (kind === "goal") { const g = state.goals.find((x) => x.id === id); return !!g && goalProgress(g, s).done; }
  // An Ironman's supplies ("iron:quest:<name>", "iron:diary:<region>:<tier>"): done once the
  // quest or diary tier is.
  if (kind === "iron") return stepDone(id, stillPlanned);
  if (kind === "diary") return !!s.diaries?.[rest[0]]?.[rest[1]];
  return !stillPlanned.has(key);
}

/** The pinned route's current plan: { goals, plan, done, total }, or null when nothing's pinned. */
function pinnedRoute() {
  const r = state.route;
  if (!r) return null;
  const goals = state.goals.filter((g) => r.goals.includes(g.id));
  const plan = goals.length ? planRoute(state.snap, goals) : null;
  const planned = new Set((plan?.steps ?? []).map((s) => s.key));
  const done = (r.keys ?? []).filter((k) => !planned.has(k) && stepDone(k, planned)).length;
  return { goals, plan, done, total: done + planned.size };
}

/** Bullets the "For" list starts with while it's collapsed. */
const ROUTE_FOR_SHOWN = 3;
/** Whether the route's "For" list is expanded (this page view only). */
let routeForOpen = false;

/**
 * The goals a route is for, as bullets: "every task up to a tier" goals for two or more bosses
 * fold into one bullet ("Every task up to Elite at 42 bosses") whose boss names show when the
 * list is expanded. A toggle (bottom right) shows or hides the rest.
 */
function routeForHTML(goals) {
  const items = [];
  const groups = new Map();
  for (const g of goals) {
    if (g.type === "caboss" && !isGeneralCa(g.monster)) {
      const k = g.tier;
      if (!groups.has(k)) { groups.set(k, { tier: g.tier, bosses: [], goal: g }); items.push(groups.get(k)); }
      groups.get(k).bosses.push(g.monster);
    } else items.push({ goal: g });
  }
  const lines = items.map((it) => {
    if (!it.bosses || it.bosses.length === 1) return { text: esc(goalTitle(it.goal)) };
    const lead = it.tier === "Easy" ? "Every Easy task" : `Every task up to ${esc(it.tier)}`;
    return { text: `${lead} at ${it.bosses.length} bosses`, sub: it.bosses.map((b) => `<li>${esc(b)}</li>`).join("") };
  });
  const open = routeForOpen;
  const hidden = Math.max(0, lines.length - ROUTE_FOR_SHOWN);
  const canToggle = hidden > 0 || lines.some((l) => l.sub);
  const shown = open ? lines : lines.slice(0, ROUTE_FOR_SHOWN);
  return `<div class="routefor">
      <span class="muted small">For ${goals.length === 1 ? "1 goal" : `${goals.length} goals`}:</span>
      <ul>${shown.map((l) => `<li>${l.text}${open && l.sub ? `<ul class="rfsub">${l.sub}</ul>` : ""}</li>`).join("")}</ul>
      ${canToggle ? `<button type="button" class="btn tiny ghost rftoggle" data-route="for" aria-expanded="${open}">${open ? "Show less ▴" : hidden ? `+${hidden} more ▾` : "Show bosses ▾"}</button>` : ""}
    </div>`;
}

function renderRoute() {
  const el = $("#route");
  const p = pinnedRoute();
  el.hidden = !p;
  if (!p) return;
  const ro = isReadOnly();
  const head = (extra = "") => `
    <div class="panelhead">
      <h3 id="route-h">${ro ? "Their route" : "Your route"}</h3>
      <span class="routeacts">${ro ? "" : `${extra}<button type="button" class="btn tiny ghost" data-route="unpin">Unpin</button>`}</span>
    </div>
    ${p.goals.length ? routeForHTML(p.goals) : ""}`;
  if (!p.goals.length) {
    el.innerHTML = `${head()}<p class="muted small">The goals this route was for have been removed. Plan a new one from your goals.</p>`;
    return;
  }
  const steps = p.plan.steps;
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 100;
  if (!steps.length) {
    el.innerHTML = `${head()}<p class="routedone">Route complete: every goal on it is done. ✓</p>`;
    return;
  }
  const multi = p.goals.length > 1;
  el.innerHTML = `${head(`<button type="button" class="btn tiny" data-route="edit">Change goals</button>`)}
    <div class="routemeta">
      <span>${p.done} of ${p.total} steps done</span>
      <div class="bar" style="--c:var(--good)"><i style="width:${pct}%"></i></div>
      <span class="rt">${esc(planTimeText(p.plan))}.</span>
    </div>
    <ol class="planlist" start="1">${steps.slice(0, ROUTE_SHOWN).map((s, i) => `
      <li class="${i === 0 ? "next" : ""} ${s.completes.length ? "goalstep" : ""}">${i === 0 ? `<span class="nexttag">Next</span>` : ""}${stepHTML(s, { showFor: multi })}</li>`).join("")}
    </ol>
    ${steps.length > ROUTE_SHOWN ? `<p class="more"><button type="button" class="link" data-route="all">See all ${steps.length} steps</button></p>` : ""}`;
}

/**
 * Open the planner with the pinned route's goals ticked (or every goal when nothing's pinned).
 * With `withIds` (goals just added): those, plus the pinned route's goals if there is one.
 */
function openPlanner(withIds = null) {
  planOff.clear();
  planGoalsOpen = false;
  planStepsOpen = false;
  const on = (g) => withIds?.includes(g.id) || (state.route ? state.route.goals.includes(g.id) : !withIds);
  for (const g of openGoals()) if (!on(g)) planOff.add(g.id);
  renderPlan();
  $("#plandlg").showModal();
}

$("#planbtn").addEventListener("click", () => openPlanner());
$("#plandlg").addEventListener("click", (e) => {
  const tog = e.target.closest("[data-plantoggle]")?.dataset.plantoggle;
  if (tog) {
    if (tog === "goals") planGoalsOpen = !planGoalsOpen; else planStepsOpen = !planStepsOpen;
    renderPlan();
    return;
  }
  if (e.target.closest("#planpin")) {
    if (isReadOnly()) return;
    const picked = openGoals().filter((g) => !planOff.has(g.id));
    const plan = planRoute(state.snap, picked);
    saveRoute({ goals: picked.map((g) => g.id), keys: plan.steps.map((s) => s.key), at: Date.now() });
    renderRoute();
    e.currentTarget.close();
    $("#route").scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) e.currentTarget.close();
});
$("#route").addEventListener("click", (e) => {
  const b = e.target.closest("[data-route]");
  if (!b) return;
  if (b.dataset.route === "unpin") { if (!isReadOnly()) { saveRoute(null); renderRoute(); } return; }
  if (b.dataset.route === "for") { routeForOpen = !routeForOpen; renderRoute(); return; }
  openPlanner();
});
$("#plandlg").addEventListener("change", (e) => {
  const box = e.target.closest("[data-plan]");
  if (!box) return;
  if (box.checked) planOff.delete(box.dataset.plan); else planOff.add(box.dataset.plan);
  renderPlan();
});

// ---- Combat achievement task cards and boss filter ---------------------------------------------
/** The key a task files under for the boss filter: tasks not tied to a boss share "Other". */
const caBossKey = (t) => (isGeneralCa(t.monster) ? "Other" : t.monster);

/** Every boss that has a task in the profile, A to Z, with the general tasks last. */
function caBossOptions(tasks) {
  const keys = [...new Set(tasks.map(caBossKey))];
  return keys
    .map((value) => ({ value, label: value === "Other" ? "Tasks not tied to a boss" : value }))
    .sort((a, b) => Number(a.value === "Other") - Number(b.value === "Other") || a.label.localeCompare(b.label));
}

/**
 * One task as the Combat tab shows it, and the planner too, so the two read the same. With `pick`
 * (planner) the card gets a checkbox and says its tier and points where the tab says "to do".
 */
function caTaskCard(x, pick = null) {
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

// ---- Combat achievement planner ----------------------------------------------------------------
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
      b.locked ? `<span class="lock">Needs ${esc(b.locked.needs.join(", "))} (planned on the route)</span>` : "",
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
  else if (type === "quest") g.quest = f.get("quest");
  else if (type === "diary") Object.assign(g, { region: f.get("region"), tier: f.get("tier") });
  else if (type === "ca") g.tier = f.get("tier");
  else if (type === "clog") { if (!f.get("page")) return; g.page = f.get("page"); }
  else if (type === "pet") { if (!f.get("pet")) return; g.pet = f.get("pet"); }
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
  localStorage.setItem("tm.caGoalsOpen", state.caGoalsOpen ? "1" : "0");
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

// Combat tab filters: one boss, and hiding finished tasks. Viewing only, so they work on shared pages too.
$("#tabbody").addEventListener("change", (e) => {
  const f = e.target.closest?.("[data-ca-filter]");
  if (!f) return;
  const which = f.dataset.caFilter;
  if (which === "boss") state.caBoss = f.value;
  else {
    state.caHideDone = f.checked;
    localStorage.setItem("tm.caHideDone", f.checked ? "1" : "0");
  }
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
  const tab = e.target.closest("[data-showcase-tab]");
  if (tab) {
    state.showcaseTab = tab.dataset.showcaseTab;
    $("#showcasefilter").value = "";
    return renderShowcasePicker();
  }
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
  localStorage.setItem("tm.manualMode", state.manualMode ? "1" : "0");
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

// ---- Boot --------------------------------------------------------------------------------

/** The address after #: either a profile link (id=…&edit=…) or a player name. */
function readHash() {
  const raw = location.hash.slice(1);
  if (/^id=/.test(raw)) {
    const p = new URLSearchParams(raw);
    return { id: p.get("id"), edit: p.get("edit"), focus: p.get("focus") };
  }
  // A broken address (#%E0) opens the page as if it had none.
  try { return { name: decodeURIComponent(raw) }; } catch { return {}; }
}

window.addEventListener("hashchange", () => {
  const h = readHash();
  const sample = h.name ? sampleFromHash(h.name) : null;
  if (sample) { if (state.name !== SAMPLE || sample !== state.sampleType) setSampleType(sample); return; }
  if (h.id && (h.id !== state.source?.id || h.focus)) load(null, h);
  else if (h.name && h.name !== state.name) { $("#name").value = h.name; load(h.name); }
});

// ---- Importing a profile (browser mode) --------------------------------------------------

const importBoxHTML = () => `
  <div class="importbox">
    <textarea class="pastebox" rows="3" spellcheck="false" aria-label="Paste your profile here"
      placeholder="Click here and press Ctrl+V to paste the profile you copied in RuneLite"></textarea>
    <div class="importrow">
      <label class="btn tiny">Choose profile file<input type="file" accept=".json,application/json" hidden></label>
      <span class="muted small">or drag the file onto this page. RuneLite saves it in <code>.runelite\\osrs-taskmaster</code> (Show profile file in the panel).</span>
    </div>
    <p class="error importerr" role="alert" hidden></p>
  </div>`;

function importError(msg) {
  document.querySelectorAll(".importerr").forEach((el) => { el.hidden = !msg; el.textContent = msg ?? ""; });
}

/** Read a profile the plugin copied or saved, keep it in this browser, and show it. */
function importProfile(text) {
  importError(null);
  let snap;
  try { snap = JSON.parse(String(text).trim()); } catch { snap = null; }
  if (!snap || typeof snap !== "object" || typeof snap.player?.name !== "string" || !snap.skills) {
    return importError("That isn't an OSRS TaskMaster profile. In RuneLite, click Copy my profile in the OSRS TaskMaster panel, then paste here.");
  }
  delete snap.wealth; // never kept, even from an old plugin
  try { local.put(snap); } catch {
    return importError("This browser's storage is full. Remove a profile you no longer need (Update profile → Remove) and try again.");
  }
  document.querySelectorAll(".pastebox").forEach((t) => { t.value = ""; });
  $("#importdlg").close();
  refreshKnown();
  $("#name").value = snap.player.name;
  load(snap.player.name, { local: true });
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 20e6) return importError("That file is too big to be a profile.");
  importProfile(await file.text());
}

function refreshKnown() {
  // Profiles this browser knows about: pasted ones, plus opened links.
  const names = [];
  for (const n of [...local.names().map((n) => n.replace(/_/g, " ")), ...links.all().map((l) => l.name)]) {
    if (n && !names.some((m) => keyOf(m) === keyOf(n))) names.push(n);
  }
  $("#known").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  const list = $("#knownlist");
  if (names.length) {
    list.hidden = false;
    list.innerHTML = `Profiles in this browser: ${names.map((n) => `<button type="button" class="link" data-open="${esc(n)}">${esc(n)}</button>`).join(", ")}`;
  } else list.hidden = true;
}

/**
 * Back to the start page without reloading. The profile stays saved in this browser, and it's
 * listed on the start page so it's one click to open again.
 */
function goHome() {
  state.name = null;
  history.replaceState(null, "", location.pathname);
  showError(null);
  refreshKnown();
  $("#app").hidden = true;
  $("#intro").hidden = false;
  window.scrollTo(0, 0);
}

function setupImport() {
  $("#uploadhint").hidden = !UPLOAD_LIVE;
  $("#importslot").innerHTML = importBoxHTML();
  $("#importdlgslot").innerHTML = importBoxHTML();
  document.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text") ?? "";
    // In a paste box, or anywhere outside a text field.
    const field = e.target.closest?.("input, textarea, select");
    if (field && !field.classList.contains("pastebox")) return;
    // Outside a paste box, only react to something that looks like a profile.
    if (!field && !text.trim().startsWith("{")) return;
    e.preventDefault();
    importProfile(text);
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches(".importbox input[type=file]")) importFile(e.target.files[0]).finally(() => { e.target.value = ""; });
  });
  document.addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    importFile(e.dataTransfer.files[0]);
  });
  $("#importbtn").addEventListener("click", () => {
    importError(null);
    $("#forget").parentElement.hidden = !["local", "sync"].includes(state.source?.kind);
    $("#importdlg").showModal();
  });
  $("#importdlg").addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target === e.currentTarget) e.currentTarget.close();
  });
  $("#forget").addEventListener("click", () => {
    const synced = state.source?.kind === "sync";
    if (!state.name || !confirm(synced
      ? `Forget ${state.name}'s link in this browser? The uploaded profile itself stays on the server; delete it from the RuneLite plugin's panel.`
      : `Remove ${state.name}'s profile and goals from this browser?`)) return;
    if (synced) links.remove(state.source.id);
    else local.forget(state.name);
    state.source = null;
    localStorage.removeItem("tm.last");
    $("#importdlg").close();
    $("#name").value = "";
    goHome();
  });
  $("#knownlist").addEventListener("click", (e) => {
    const b = e.target.closest("[data-open]");
    if (b) { $("#name").value = b.dataset.open; load(b.dataset.open); }
  });
}

(async function boot() {
  // Drop rates are a static file in this project (a one-off wiki snapshot); no outside calls.
  try { setDropRates(await api("data/drop-rates.json")); } catch { /* fall back to the hand-made rules */ }
  try { setQuestReqs(await api("data/quest-reqs.json")); } catch { /* fall back to the hand-made quest tables */ }
  // Game icons are local files too (exported from the game cache); without them the page uses text.
  await loadGameIcons();
  setupImport();
  // The logo goes back to the start page. A plain click stays on this page; opening it in a new
  // tab (Ctrl/middle click) behaves like a normal link.
  $("#home").addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    goHome();
  });
  refreshKnown();
  const h = readHash();
  if (h.id) return load(null, h);
  const sample = h.name ? sampleFromHash(h.name) : null;
  if (sample) return setSampleType(sample);
  const last = h.name || localStorage.getItem("tm.last");
  if (last) {
    $("#name").value = last;
    // Profiles this browser already has (pasted or linked) open straight away.
    if (h.name || local.has(last) || links.byName(last)) load(last);
  }
})();
