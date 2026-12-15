// Progress the player marks done by hand.

import { store } from "../storage.js";
import { applyManual, withLeagueMultiplier } from "../recommender.js";
import { isReadOnly, keyOf } from "./data.js";
import { state, storeName } from "./state.js";
import { renderAll } from "./summary.js";
import { esc } from "./dom.js";

const marksKey = (name) => `tm.marks:${keyOf(name)}`;

export function loadMarks(name, raw) {
  const m = { quests: {}, diaries: {}, ca: {}, ...store.json(marksKey(name), {}) };
  const finished = new Set((raw.quests ?? []).filter((q) => q.state === "FINISHED").map((q) => q.name));
  const caDone = new Set((raw.combatAchievements?.tasks ?? []).filter((t) => t.done).map((t) => String(t.id)));
  for (const q of Object.keys(m.quests)) if (finished.has(q)) delete m.quests[q];
  for (const k of Object.keys(m.diaries)) { const [r, t] = k.split("|"); if (raw.diaries?.[r]?.[t]) delete m.diaries[k]; }
  for (const id of Object.keys(m.ca)) if (caDone.has(id)) delete m.ca[id];
  store.set(marksKey(name), JSON.stringify(m));
  return m;
}

export const markCount = () => Object.values(state.marks).reduce((n, b) => n + Object.keys(b).length, 0);

// Hidden for a week or for good, per player, in this browser. Week-long ones come back by
// themselves; the "hidden by you" list in the filters row brings any of them back sooner.

/** Mark something done (or undo a mark), then redraw everything from the updated profile. */
export function setMark(bucket, key, on) {
  const b = (state.marks[bucket] ??= {});
  if (on) b[key] = Date.now(); else delete b[key];
  store.set(marksKey(storeName(state.name)), JSON.stringify(state.marks));
  state.snap = withLeagueMultiplier(applyManual(state.raw, state.marks), state.leagueXp);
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
export const canMark = () => state.manualMode && !isReadOnly();
const isMarked = (mk) => !!mk && !!state.marks[mk.bucket]?.[mk.key];
export function markButton(c) {
  if (!canMark()) return "";
  const mk = markFor(c);
  if (!mk) return "";
  const on = isMarked(mk);
  return `<button class="btn tiny markbtn" type="button" data-mark="${mk.bucket}" data-key="${esc(mk.key)}" aria-pressed="${on}" title="${on ? "Undo: you marked this done by hand" : "Done it in-game? Mark it here until your next sync"}">${on ? "✓ Marked done" : "Mark done"}</button>`;
}

// "Since last time" and "Within reach" compare the profile with how it was about 8 hours earlier,
// so frequent syncs (Automatic upload sends one every few minutes) don't reset them. The page keeps
// a short history of compact profiles it has seen (tm.history:*): at most one every 30 minutes,
// plus the newest, and nothing older than the one that's 8 hours back.
