// OSRS TaskMaster website: the page around the recommender. This file starts it up; the parts are in ui/.
// Gets profiles (paste, file drop, or an Automatic upload link), renders the suggestion cards, goals and
// tabs, and saves goals. Suggestions themselves come from recommender.js; game facts from knowledge-base.js.
// Pasted profiles stay in localStorage; uploaded ones are read from, and their goals and picks saved to,
// the sync service (config.js).

import { setDropRates, setLeagueRegions, setQuestReqs } from "./recommender.js";
import { loadGameIcons } from "./game-icons.js";
import { store } from "./storage.js";
import { HISCORES_URL } from "./config.js";
import { api, links, load, local, readHash, waitFor } from "./ui/data.js";
import { SAMPLE, sampleFromHash, state } from "./ui/state.js";
import { setSampleType } from "./ui/summary.js";
import { $ } from "./ui/dom.js";
import { goHome, refreshKnown, setupImport } from "./ui/import.js";
import "./ui/publish.js"; // registers the page's handlers
import "./ui/events.js"; // registers the page's handlers
import "./ui/route.js"; // registers the page's handlers
import "./ui/combat.js"; // registers the page's handlers

window.addEventListener("hashchange", () => {
  const h = readHash();
  const sample = h.name ? sampleFromHash(h.name) : null;
  if (sample) { if (state.name !== SAMPLE || sample !== state.sampleType) setSampleType(sample); return; }
  if (h.id && (h.id !== state.source?.id || h.focus)) load(null, h);
  else if (h.name && h.name !== state.name) { $("#name").value = h.name; load(h.name); }
});

/**
 * The game data every suggestion needs, all at once. Static files in this project (one-off wiki snapshots
 * and exports from the game cache); no outside calls. The page works without any of them.
 */
const loadGameData = () => Promise.all([
  api("data/drop-rates.json").then(setDropRates).catch(() => {}), // fall back to the hand-made rules
  api("data/quest-reqs.json").then(setQuestReqs).catch(() => {}), // fall back to the hand-made quest tables
  api("data/league-regions.json").then(setLeagueRegions).catch(() => {}), // no regions: leagues aren't restricted
  loadGameIcons(), // without them the page uses text
]);

(function boot() {
  $("#hiscoreslink").href = HISCORES_URL; // the local page on a local run
  waitFor(loadGameData()); // a profile is fetched meanwhile, and shown once both are here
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
  const last = h.name || store.get("tm.last");
  if (last) {
    $("#name").value = last;
    // Profiles this browser already has (pasted or linked) open straight away.
    if (h.name || local.has(last) || links.byName(last)) load(last);
  }
})();

