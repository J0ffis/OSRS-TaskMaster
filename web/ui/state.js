// What the page is currently showing (one shared object) and the sample accounts.

import { store } from "../storage.js";
import { CATEGORIES } from "../recommender.js";

export const SAMPLE = "__sample__";
// The sample accounts, one per account type, each its own made-up profile in samples/<id>.json
// (made by tests/make-sample-profiles.mjs; samples/index.json has each one's starting goals).
export const SAMPLE_ACCOUNTS = [
  { id: "main", label: "Main account" },
  { id: "iron", label: "Ironman" },
  { id: "hcim", label: "Hardcore Ironman" },
  { id: "uim", label: "Ultimate Ironman" },
  { id: "gim", label: "Group Ironman" },
  { id: "hcgim", label: "Hardcore Group Ironman" },
  { id: "league", label: "League account" },
];
export const sampleAccount = (id) => SAMPLE_ACCOUNTS.find((a) => a.id === id) ?? SAMPLE_ACCOUNTS[1];
// "#sample=hcim" opens the sample as that account type, so testers can share a link to one.
// OSRS names can't contain "=", so this never clashes with a player's name.
// What a profile's browser storage (marks, Not for me, history) is kept under: each sample
// account has its own. Real names can't start with "_", so these never clash with a player.
export const storeName = (name) => (name === SAMPLE ? `${SAMPLE} ${state.sampleType}` : name);
export const sampleFromHash = (h) => (/^sample=\w+$/i.test(h) ? sampleAccount(h.slice(7).toLowerCase()).id : null);

// Everything the page is currently showing. Settings that should survive a reload are also kept
// in localStorage under "tm.*" keys.
export const state = {
  name: null, // the loaded player's name (SAMPLE for the sample data)
  sampleType: sampleAccount(store.get("tm.sampleType")).id, // which SAMPLE_ACCOUNTS the sample shows
  raw: null, // their profile ("snapshot") as the plugin wrote it
  snap: null, // the same with progress marked by hand laid over it; everything renders from this
  marks: { quests: {}, diaries: {}, ca: {} }, // progress marked by hand: { bucket: { key: time } }
  manualMode: store.get("tm.manualMode") === "1", // show the "mark done" controls
  prev: null, // compact copy of the profile from before the latest sync (for "Within reach")
  goals: [],
  route: null, // the pinned route: { goals: [goal ids], keys: [step keys when pinned], at }
  style: store.get("tm.style") || "balanced", // grind style: quick | balanced | long | mix
  // Remember the categories switched *off*, so new categories show up by default.
  cats: new Set(Object.keys(CATEGORIES).filter((k) => !store.json("tm.off", []).includes(k))),
  // Opt-in content (minigames, Wilderness, clues): off until the player switches it on.
  content: store.json("tm.content", {}),
  // "Fastest logs first": collection log and pet cards come quickest first (for clog hunters).
  fastest: store.get("tm.fastest") === "1",
  caGoalsOpen: store.get("tm.caGoalsOpen") === "1", // combat achievement goals block open (closed by default)
  seed: 0, // bumped by Shuffle; the same seed gives the same picks
  excluded: new Set(), // suggestion ids the player swapped away
  hidden: {}, // suggestions marked "Not for me": { id: { until (time, or 0 for good), title, effort } }
  picks: [], // the cards on screen now
  challenge: null, // the Challenge card on screen, if any
  challengeSeen: null, // Challenge ids already shown by "Another challenge" (a Set)
  reach: [], // the Within reach entries on screen
  locked: [], // content hidden until unlocked (lockedContent), for the dialog
  tab: "skills", // open tab in the Account panel
  // What is typed into the Account tabs' find fields (quests, collection log, Combat's boss). Empty = everything.
  tabFilter: { quests: "", clog: "", boss: "" },
  caHideDone: store.get("tm.caHideDone") === "1", // the Combat tab leaves out finished tasks
  clogOpen: null, // the collection log page (or CA tier) open in the Account panel
  // Where the open profile came from: sample | local (pasted) | sync (uploaded)
  source: null,
  showcase: {}, // what the player chose to show off: { item, boss, quest, skill, hiscore } (each optional)
  showcaseTab: null, // the slot open in the showcase dialog, or null for the slot list
  sampleLeague: store.get("tm.sampleLeague") || null, // the league rules the sample account plays under (null: its own league)
  leagueRegions: null, // the league regions picked on this page for this profile (null: none picked yet, nothing restricted)
  leagueXp: null, // the league XP multiplier picked on this page for this profile (null: the plugin's value)
  leagueBadges: [], // league names whose trophy badge the player chose to show (none by default)
};
