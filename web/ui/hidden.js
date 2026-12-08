// Suggestions the player hid ("Not for me").

import { store } from "../storage.js";
import { keyOf } from "./data.js";
import { state, storeName } from "./state.js";
import { renderOptIns } from "./suggestions.js";
import { renderCards } from "./cards.js";

const hiddenKey = (name) => `tm.hidden:${keyOf(name)}`;

export function loadHidden(name) {
  const h = store.json(hiddenKey(name), {});
  for (const [id, e] of Object.entries(h)) if (e.until && e.until <= Date.now()) delete h[id];
  store.set(hiddenKey(name), JSON.stringify(h));
  return h;
}
function saveHidden() {
  store.set(hiddenKey(storeName(state.name)), JSON.stringify(state.hidden));
}
export const isHidden = (c) => {
  const e = state.hidden[c.id];
  return !!e && (!e.until || e.until > Date.now());
};
/** Hide a suggestion for `days` days, or for good when `days` is 0. */
export function hideSuggestion(c, days) {
  state.hidden[c.id] = { until: days ? Date.now() + days * 864e5 : 0, title: c.title, effort: c.effort };
  saveHidden();
}
export function unhide(ids) {
  for (const id of ids) delete state.hidden[id];
  saveHidden();
  renderOptIns();
  renderCards(true);
}

/** "5 min", "3 h", "2 days": how long `ms` is, for "Synced 5 min ago" and "Last 3 h". */
export const durationText = (ms) => (ms < 36e5 ? `${Math.max(1, Math.round(ms / 6e4))} min` : ms < 864e5 ? `${Math.round(ms / 36e5)} h` : `${Math.round(ms / 864e5)} days`);
