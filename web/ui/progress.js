// Recent progress: what changed since the last sync, and error messages.

import { store } from "../storage.js";
import { compactProfile, profileIssues } from "../recommender.js";
import { keyOf } from "./data.js";
import { $ } from "./dom.js";

export const RECENT_HOURS = 8;
const HISTORY_GAP_MS = 30 * 60e3;
const HISTORY_MAX = 40;

/** Record this sync in the history; returns the profile to compare with (or null). */
export function trackPrevious(name, raw, goals) {
  const k = keyOf(name);
  const key = `tm.history:${k}`;
  let hist = store.json(key, []);
  // First run after this change: start from the copies kept before (previous and latest sync).
  if (!hist.length) {
    for (const old of ["prev", "seen"]) {
      const c = store.json(`tm.${old}:${k}`, null);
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
    store.set(key, JSON.stringify(hist));
    store.remove(`tm.prev:${k}`);
    store.remove(`tm.seen:${k}`);
  } catch { /* storage full: recent progress just won't show */ }
  // Compare with the profile from 8 hours back, or the oldest one seen if it's all more recent.
  const base = hist[0];
  return base && base.syncedAt < cur.syncedAt ? base : null;
}

export function showError(msg) {
  const el = $("#error");
  el.hidden = !msg;
  el.textContent = msg ?? "";
  if (msg) { $("#intro").hidden = false; $("#app").hidden = true; }
}


// Share links and public profiles show the owner's own view: their grind style, category filters,
// opt-in content, the suggestions they hid with Not for me and their showcase (saved with the panel's picks, see
// publishPicks). Visitors can't change it (tiers, Shuffle, Swap, filters, goals); they can still
// open wiki links and the account tabs. A visitor's own settings for their own profiles are set
// aside while it shows and come back afterwards. The owner's "See it as others do" preview is the
// same view, locked.
