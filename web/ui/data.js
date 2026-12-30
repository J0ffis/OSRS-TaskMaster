// Getting profiles: the upload service and this browser's stores, and opening a profile.

import { store } from "../storage.js";
import { SYNC_API, UPLOAD_LIVE } from "../config.js";
import { cleanServerText } from "../server-text.js";
import { cleanProfile } from "../clean-profile.js";
import { leagueBadgesToShare, showcaseToShare } from "../recommender.js";
import { addressFor } from "../address.js";
import { applyFocus, keepUpload, saveGoals, unchangedUpload, withoutWealth } from "./publish.js";
import { SAMPLE, sampleAccount, state, storeName } from "./state.js";
import { showError, trackPrevious } from "./progress.js";
import { loadMarks } from "./marks.js";
import { loadHidden } from "./hidden.js";
import { loadRoute } from "./route.js";
import { loadMissingRank, loadShowcase, showcaseKey } from "./showcase.js";
import { leagueBadgeKey, loadLeagueBadges, loadLeagueChoices, rebuildSnap } from "./league.js";
import { refreshKnown } from "./import.js";
import { loadSharedView, renderAll } from "./summary.js";
import { $ } from "./dom.js";

export async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw Object.assign(new Error(await r.text().catch(() => r.statusText)), { status: r.status });
  return r.status === 204 ? null : r.json();
}

// Pasted profiles: the plugin's Copy my profile, pasted or dropped here. They and their goals are
// kept in this browser's localStorage only; nothing is uploaded anywhere. (Uploaded profiles,
// opened from a link, are below.) The site is the same plain files everywhere: GitHub Pages, or
// scripts\Start-LocalServer.ps1 on this PC.
export const keyOf = (name) => String(name).trim().toLowerCase().replace(/[\s_-]+/g, " ");
export const local = {
  names: () => store.json("tm.profileNames", []),
  // Cleaned here too, for profiles kept from before pasted ones were cleaned.
  get: (name) => cleanServerText(cleanProfile(store.json(`tm.profile:${keyOf(name)}`, null))),
  put(snap) {
    const name = snap.player.name;
    // Throws when the browser refuses it (storage full or blocked): the caller says so.
    if (!store.set(`tm.profile:${keyOf(name)}`, JSON.stringify(snap))) throw new Error("storage unavailable");
    const names = local.names().filter((n) => keyOf(n) !== keyOf(name));
    store.set("tm.profileNames", JSON.stringify([name, ...names]));
  },
  has: (name) => store.get(`tm.profile:${keyOf(name)}`) !== null,
  forget(name) {
    for (const k of ["profile", "goals", "marks", "hidden", "history", "seen", "prev", "route", "showcase", "leagueBadges", "leagueXp", "leagueRegions", "source"]) store.remove(`tm.${k}:${keyOf(name)}`);
    store.set("tm.profileNames", JSON.stringify(local.names().filter((n) => keyOf(n) !== keyOf(name))));
  },
  goals: (name) => store.json(`tm.goals:${keyOf(name)}`, []),
  saveGoals: (name, goals) => store.set(`tm.goals:${keyOf(name)}`, JSON.stringify(goals)),
};

// Automatic upload: profiles the plugin uploads are opened with a link, #id=<id>&edit=<token>.
// The id is read-only and safe to share; the edit token (only in the owner's link) lets goals
// be saved. Both stay after the # so they never reach the website's host. Links opened in this
// browser are remembered so the player can come back by name.
export const links = {
  all: () => store.json("tm.links", []),
  save: (list) => store.set("tm.links", JSON.stringify(list)),
  put(link) {
    const old = links.byId(link.id);
    // Never downgrade: keep a known edit token if this visit came from a view-only link.
    const merged = { ...old, ...link, edit: link.edit ?? old?.edit ?? null };
    links.save([merged, ...links.all().filter((l) => l.id !== link.id)]);
  },
  byId: (id) => links.all().find((l) => l.id === id),
  // Two profiles can share a name (a league account and its main, or somebody else using it): the
  // player's own, the one this browser can edit, comes first.
  byName(name) {
    const named = links.all().filter((l) => keyOf(l.name) === keyOf(name));
    return named.find((l) => l.edit) ?? named[0];
  },
  remove: (id) => links.save(links.all().filter((l) => l.id !== id)),
};

// A name can be in this browser twice: pasted, and as a link to its upload. Opening it by name
// (coming back to the site, the known list) opens whichever was used last: "local" or "sync".
const lastSource = {
  get: (name) => store.get(`tm.source:${keyOf(name)}`),
  set: (name, kind) => store.set(`tm.source:${keyOf(name)}`, kind),
};
const pasteWasLast = (name) => lastSource.get(name) === "local" && local.has(name);

export async function syncApi(path, opts) {
  let r;
  try { r = await fetch(SYNC_API + path, opts); } catch { throw Object.assign(new Error("offline"), { status: 0, sync: true }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? r.statusText), { status: r.status, sync: true });
  // Anyone can upload anything under their own key, and other people see it (public profiles,
  // share links): markup characters are removed from every string before the page uses it.
  // The profile's damaged parts go first: one uploaded before the service did that may still have some.
  if (data?.profile) cleanProfile(data.profile);
  return cleanServerText(data);
}

// View only: opened without the edit token, or the owner previewing what visitors see.
export const isReadOnly = () => state.source?.kind === "sync" && (!state.source.edit || state.viewAsVisitor);

let gameData = null;
/** Profiles are only shown once this is done (app.js: the game data). */
export const waitFor = (promise) => { gameData = promise; };

/**
 * Open a profile. `name` is looked up in this order: a profile linked in this browser (unless
 * its pasted copy was used last), one pasted into this browser, then public profiles. `opts.id`
 * opens an uploaded profile directly (from a link).
 */
export async function load(name, opts = {}) {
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
      state.goals = store.json(`tm.sampleGoals:${id}`, null)
        ?? index.accounts.find((a) => a.id === id)?.goals ?? [];
      source = { kind: "sample" };
    } else if (link) {
      // The owner's token (if this browser has it) gets the whole profile; anyone else's request
      // comes back without the times each Slayer task was finished.
      // A refresh says what the page has, and gets a short "unchanged" back if that is still the latest.
      const known = opts.refresh && state.source?.id === link.id && state.source.mark ? `?known=${encodeURIComponent(state.source.mark)}` : "";
      const r = await syncApi(`/v1/profile/${encodeURIComponent(link.id)}${known}`, link.edit ? { headers: { "X-Edit-Token": link.edit } } : undefined);
      // Back on the tab (opts.refresh) and nothing changed: the page stays exactly as it is.
      if (opts.refresh && (r.unchanged || unchangedUpload(r))) return keepUpload(r.mark);
      sameUpload = opts.refresh && state.source?.id === link.id && r.updatedAt === state.source.updatedAt;
      state.snap = r.profile; state.goals = r.goals;
      // A share link (no edit token) opened in the owner's own browser still opens as the owner,
      // since this browser has their edit token; the page says so and offers the visitor view.
      source = { kind: "sync", id: link.id, edit: link.edit ?? null, public: r.public, mark: r.mark ?? null, picksAt: r.picksAt ?? null, updatedAt: r.updatedAt ?? null, hiscore: r.hiscore ?? null, ownerViaShare: opts.ownerViaShare ?? !!(opts.id && !opts.edit && link.edit) };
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
      source = { kind: "sync", id: r.id, edit: links.byId(r.id)?.edit ?? null, public: true, mark: r.mark ?? null, picksAt: r.picksAt ?? null, updatedAt: r.updatedAt ?? null, hiscore: r.hiscore ?? null };
    }
    await gameData;
    // Samples keep SAMPLE as their name (storeName, the sample drop-down and #sample= rely on it).
    if (name !== SAMPLE) name = state.snap.player?.name ?? name;
    state.goals = withoutWealth(state.goals);
    state.goalsSeen = new Set(state.goals.map((g) => g.id));
    delete state.snap.wealth;
    state.raw = state.snap;
    const key = storeName(name);
    state.prev = trackPrevious(key, state.raw, state.goals);
    state.marks = loadMarks(key, state.raw);
    loadLeagueChoices(key);
    rebuildSnap();
    state.hidden = loadHidden(key);
    state.route = loadRoute(key);
    state.showcase = loadShowcase(key);
    state.leagueBadges = loadLeagueBadges(key);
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
    if (e.sync && e.status === 429) return showError("Too many requests from here in the last minute. Try again in a minute.");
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
      store.set(showcaseKey(storeName(name)), JSON.stringify(kept));
    }
  }
  // Same for the league badges the owner chose.
  if (source.kind === "sync" && source.edit && !state.leagueBadges.length) {
    const kept = leagueBadgesToShare((await loadSharedView(source.id))?.leagueBadges);
    if (kept.length) {
      state.leagueBadges = kept;
      store.set(leagueBadgeKey(storeName(name)), JSON.stringify(kept));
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
  if (name !== SAMPLE) store.set("tm.last", name);
  if (source.kind === "local" || source.kind === "sync") lastSource.set(name, source.kind);
  refreshKnown();
  $("#name").value = name === SAMPLE ? "" : name;
  $("#intro").hidden = true;
  $("#app").hidden = false;
  renderAll();
  loadMissingRank();
  if (opts.focus) applyFocus(opts.focus);
}

// The plugin can't run this engine, so when the owner has their own profile open, the site
// saves its current top picks per tier to the upload service; the plugin's panel shows them.
// Picks follow the site's filters and goals, and are only sent when they change.

/** The address after #: either a profile link (id=…&edit=…) or a player name. */
export function readHash() {
  const raw = location.hash.slice(1);
  if (/^id=/.test(raw)) {
    const p = new URLSearchParams(raw);
    return { id: p.get("id"), edit: p.get("edit"), focus: p.get("focus") };
  }
  // A broken address (#%E0) opens the page as if it had none.
  try { return { name: decodeURIComponent(raw) }; } catch { return {}; }
}
