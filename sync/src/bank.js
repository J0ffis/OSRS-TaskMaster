// What the opt-in bank counts leave behind outside the profile's own `supplies` section, and how to
// take it out. Three places can show or hint at how many of something a player holds:
//   - goals: `base` on a "gather N more" supply goal is the count when the goal was made;
//   - picks: the row of a supply goal ("4,243/9,000 doses, as of last bank visit", and its bar), and
//     that there is no row once the goal is met;
//   - the pinned route: "[you hold N, as of last bank visit]", and the steps that aren't there
//     because the items are already in the bank.
// Only the owner (the edit token) is sent these; everyone else gets what the functions here return.
// They also clean what is stored once a player stops sharing the counts (withoutOldBank below, and
// scripts/clear-bank-counts.mjs).

/** Every text the website makes from the counts says this (supplyAsOf in web/recommender.js). */
const BANK_TEXT = /last bank visit/i;
const SUPPLY_STEP = /^iron:/;                             // "Get your own supplies for ..."
const SUPPLY_TRAINING = /Ironman: to get your own/;       // a training step for those supplies

/** The goals with every bank count taken out: a "gather more" goal waits for the next bank visit again. */
export const goalsWithoutBank = (goals) => (goals ?? []).map((g) => (g && typeof g === "object" && "base" in g ? { ...g, base: null } : g));

/**
 * Saved picks with everything that comes from bank counts taken out. All supply goal rows go, met or
 * not, so a missing one says nothing. The route is the one the website planned without the counts
 * (`visitorRoute`: that route, or "same" when no counts were used). Picks saved by a website from
 * before that existed have none: if the player shares counts (`bank`) or the picks mention them, their
 * supply steps, and training only listed for supplies, go. What the hiscores read (points on every
 * other row, quest and diary steps, goalPts) stays.
 */
export function picksWithoutBank(picks, goals, bank) {
  if (!picks) return picks;
  const { visitorRoute, ...rest } = picks;
  const supply = new Set((goals ?? []).filter((g) => g?.type === "supply").map((g) => `goal:${g.id}`));
  const tiers = Object.fromEntries(Object.entries(picks.tiers ?? {}).map(([tier, list]) => [tier, (list ?? [])
    .filter((p) => !supply.has(p?.id) && !BANK_TEXT.test(p?.detail ?? ""))
    .map((p) => (p.goal ? { ...p, goal: goalsWithoutBank([p.goal])[0] } : p))]));
  const known = visitorRoute !== undefined || (!bank && !BANK_TEXT.test(JSON.stringify(picks)));
  let route = known ? picks.route : oldRoute(picks.route, supply);
  if (visitorRoute !== undefined && visitorRoute !== "same") route = visitorRoute;
  return { ...rest, tiers, route: route ?? null, ...(rest.view && !known ? { view: oldView(rest.view) } : {}) };
}

/** A route saved before `visitorRoute`: without the steps that depend on what is in the bank. */
function oldRoute(route, supply) {
  if (!route) return null;
  const steps = route.steps.filter((s) => !SUPPLY_STEP.test(s.key) && !SUPPLY_TRAINING.test(s.note ?? "") && !BANK_TEXT.test(s.note ?? "") && !supply.has(s.key));
  const gone = route.steps.length - steps.length;
  if (!gone) return route;
  const less = (n) => Math.max(steps.length, n - gone);
  // The time was for all the steps, so it goes too.
  return { ...route, steps, total: less(route.total), left: less(route.left), time: "" };
}

function oldView(view) {
  if (!view.route) return view;
  const keep = (keys) => keys.filter((k) => !SUPPLY_STEP.test(k));
  const { keys, order } = view.route;
  return { ...view, route: { ...view.route, keys: keep(keys ?? []), ...(order ? { order: keep(order) } : {}) } };
}

/** In SQL, whether a stored profile has bank counts: cleanSupplies always writes it like this. */
export const HAS_BANK = `instr(profile, '"supplies":{"asOf"') > 0`;
/** In SQL, whether stored goals or picks may hold something made from bank counts. */
export const MAY_HOLD_BANK = `(${HAS_BANK} OR instr(goals, '"base":') > 0 OR instr(picks, 'last bank visit') > 0 OR instr(picks, '"visitorRoute":{') > 0)`;

/**
 * The writes that take bank counts out of the stored goals and picks (`stored`: { goals, picks }, null
 * when there is nothing to do). Each only applies if this upload went in and nobody saved a newer list
 * meanwhile; the next upload looks again. New picks get a new time, so the panel and the website see them.
 * `uploaded`: the profile's updated_at when they run (this upload's own time, unless given).
 * Returns { writes, picks }, `picks` true when the first of them is for the picks.
 */
export function withoutOldBank(env, id, stored, now, uploaded = now) {
  const writes = [];
  if (!stored?.goals) return { writes, picks: false };
  const goals = JSON.parse(stored.goals);
  if (stored.picks) {
    const picks = JSON.stringify(storedWithoutBank(JSON.parse(stored.picks), goals, true));
    if (picks !== stored.picks) {
      writes.push(env.DB.prepare("UPDATE profiles SET picks = ?, picks_at = ? WHERE id = ? AND updated_at = ? AND picks = ?").bind(picks, now, id, uploaded, stored.picks));
    }
  }
  const picks = writes.length > 0;
  const cleaned = JSON.stringify(goalsWithoutBank(goals));
  if (cleaned !== stored.goals) {
    writes.push(env.DB.prepare("UPDATE profiles SET goals = ? WHERE id = ? AND updated_at = ? AND goals = ?").bind(cleaned, id, uploaded, stored.goals));
  }
  return { writes, picks };
}

/** Picks to store for a player who doesn't share bank counts: nobody's copy has anything to hide. */
export const storedWithoutBank = (picks, goals, bank) => ({ ...picksWithoutBank(picks, goals, bank), visitorRoute: "same" });
