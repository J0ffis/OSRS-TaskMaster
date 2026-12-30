// The website's suggestions, pinned route and view: checked and saved for the owner, read by the panel.

import { HAS_BANK, goalsWithoutBank, picksWithoutBank, storedWithoutBank } from "./bank.js";
import { HISCORE_LISTS } from "./hiscores.js";
import { HttpError, json, readBody } from "./http.js";
import { ID_RE, isOwner, requireEditToken } from "./keys.js";
import { cleanTaskPoints } from "./tasks.js";

const MAX_PICKS_BYTES = 200_000; // 80 picks, each with the goal it would make, plus a route
const MAX_ROUTE_STEPS = 30;
export const MAX_GOALS = 200;
// Clog: collection log and pet picks only, quickest first, sent while "Fastest logs first" is on.
// Mix: the Mixed view's picks across Quick, Medium and Long; each keeps its own tier.
const PICK_TIERS = ["Quick", "Medium", "Long", "Challenge", "Mix", "Clog"];
// The Challenge tier used to be called "Bonus"; picks saved or sent under the old name still count.
export const withChallenge = (tiers) => (tiers && tiers.Bonus && !tiers.Challenge ? { ...tiers, Challenge: tiers.Bonus } : tiers);

export async function savePicks(request, env, id) {
  const { bank } = await requireEditToken(request, env, id);
  const raw = await readBody(request, MAX_PICKS_BYTES);
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Body isn't JSON"); }
  if (!body?.tiers || typeof body.tiers !== "object" || Array.isArray(body.tiers)) throw new HttpError(400, "Picks need a tiers object");
  const tiers = withChallenge(body.tiers);
  const clean = {};
  for (const tier of PICK_TIERS) {
    const list = tiers[tier] ?? [];
    if (!Array.isArray(list) || list.length > 15) throw new HttpError(400, `Up to 15 picks per tier (${tier})`);
    clean[tier] = list.map((p) => cleanPick(p, tier));
  }
  const now = Date.now();
  let picks = { tiers: clean, filters: cleanText(body.filters, 200), view: cleanView(body.view), route: cleanRoute(body.route), goalPts: cleanGoalPoints(body.goalPts) };
  // The same route planned without bank counts, for everyone but the owner ("same": none were used).
  if (body.visitorRoute !== undefined) picks.visitorRoute = body.visitorRoute === "same" ? "same" : cleanRoute(body.visitorRoute);
  if (!bank) {
    const row = await env.DB.prepare("SELECT goals FROM profiles WHERE id = ?").bind(id).first();
    picks = storedWithoutBank(picks, JSON.parse(row?.goals || "[]"), false);
  }
  await env.DB.prepare("UPDATE profiles SET picks = ?, picks_at = ? WHERE id = ?").bind(JSON.stringify(picks), now, id).run();
  return json({ ok: true, picksAt: now }, 200);
}

// The owner's chosen view, which visitors of a share link or public profile see (read-only):
// grind style, categories switched off, opt-in content, suggestions hidden with Not for me, and
// whether log cards come fastest first.
const VIEW_STYLES = ["quick", "balanced", "long", "mix"];
const VIEW_CONTENT = ["minigames", "wilderness", "clues"];
// The owner's showcase: a favourite item or pet, boss, quest and skill, as plain names. Visitors'
// pages look them up in the same profile, so nothing else is stored. (Same length as
// SHOWCASE_NAME_MAX in web/recommender.js.) And which hiscores list their badge shows: only which,
// because the figures always come from the service.
const SHOWCASE_SLOTS = ["item", "boss", "quest", "skill"];
const SHOWCASE_NAME_MAX = 80;

function cleanView(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const off = Array.isArray(v.off) ? v.off.filter((k) => typeof k === "string" && /^[a-z]{2,12}$/.test(k)).slice(0, 12) : [];
  const content = {};
  if (v.content && typeof v.content === "object") for (const k of VIEW_CONTENT) if (v.content[k] === true) content[k] = true;
  const hidden = Array.isArray(v.hidden) ? v.hidden.filter((h) => typeof h === "string" && h.length <= 120).slice(0, 300) : [];
  // The pinned route, as goal ids (visitors plan it from the owner's goals) and the step keys it
  // had when pinned (for "4 of 19 steps done"), and the order the owner dragged it into (if any).
  const route = v.route && typeof v.route === "object" && Array.isArray(v.route.goals)
    ? { goals: strings(v.route.goals, 50, 60), keys: strings(v.route.keys, 300, 160), ...(Array.isArray(v.route.order) && v.route.order.length ? { order: strings(v.route.order, 300, 160) } : {}) } : null;
  const showcase = {};
  if (v.showcase && typeof v.showcase === "object" && !Array.isArray(v.showcase)) {
    for (const slot of SHOWCASE_SLOTS) {
      const name = cleanText(v.showcase[slot], SHOWCASE_NAME_MAX).trim();
      if (name) showcase[slot] = name;
    }
    if (HISCORE_LISTS.includes(v.showcase.hiscore)) showcase.hiscore = v.showcase.hiscore;
  }
  // League trophy badges the owner chose to show: league names only, matched to the profile's own trophies.
  const leagueBadges = Array.isArray(v.leagueBadges)
    ? [...new Set(v.leagueBadges.map((n) => cleanText(n, 40).replace(/[^A-Za-z0-9 '_-]/g, "").trim()).filter(Boolean))].slice(0, 20) : [];
  return {
    style: VIEW_STYLES.includes(v.style) ? v.style : "balanced", off, content, hidden,
    // "Fastest logs first": log and pet suggestions in time order, quickest first.
    ...(v.fastest === true ? { fastest: true } : {}),
    ...(route?.goals.length ? { route } : {}),
    ...(Object.keys(showcase).length ? { showcase } : {}),
    ...(leagueBadges.length ? { leagueBadges } : {}),
  };
}

/**
 * The owner's pinned route from the website's route planner, for the panel's "Your route": the
 * next steps in order (at most MAX_ROUTE_STEPS), how many are done, and the time left. Plain text
 * only; the panel shows it as it is.
 */
function cleanRoute(r) {
  if (!r || typeof r !== "object" || Array.isArray(r) || !Array.isArray(r.steps)) return null;
  const count = (v) => (Number.isInteger(v) && v >= 0 && v <= 10_000 ? v : 0);
  const steps = r.steps
    .filter((s) => s && typeof s === "object" && typeof s.key === "string" && typeof s.title === "string")
    .slice(0, MAX_ROUTE_STEPS)
    .map((s) => ({
      key: cleanText(s.key, 160), title: cleanText(s.title, 160), hours: cleanText(s.hours, 40) || null,
      for: strings(s.for, 6, 120), goal: s.goal === true, note: cleanText(s.note, 300) || null,
      pts: cleanTaskPoints(s.pts),
    }));
  return { goals: strings(r.goals, 20, 120), done: count(r.done), total: count(r.total), left: count(r.left), time: cleanText(r.time, 200), steps };
}

/** What each goal is worth: { goal id: points }, for the hiscores. */
function cleanGoalPoints(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).slice(0, MAX_GOALS)
    .map(([id, n]) => [id, cleanTaskPoints(n)]).filter(([id, n]) => id.length <= 40 && n > 0));
}

const strings = (a, n, max) => (Array.isArray(a) ? a.filter((s) => typeof s === "string").slice(0, n).map((s) => s.slice(0, max)) : []);

/** Keep only the fields the panel shows, with sane lengths, so nothing odd is stored or served. */
function cleanPick(p, tier) {
  if (!p || typeof p !== "object" || typeof p.id !== "string" || typeof p.title !== "string") {
    throw new HttpError(400, "Each pick needs an id and a title");
  }
  const icon = p.icon && typeof p.icon === "object"
    ? (Number.isInteger(p.icon.item) && p.icon.item > 0 ? { item: p.icon.item }
      : typeof p.icon.skill === "string" && /^[a-z]{3,12}$/.test(p.icon.skill) ? { skill: p.icon.skill } : null)
    : null;
  return {
    id: cleanText(p.id, 120),
    title: cleanText(p.title, 160),
    detail: cleanText(p.detail, 240),
    category: cleanText(p.category, 20),
    // A Clog or Mix pick keeps its own tier (Quick, Medium, ...); every other list is one tier.
    effort: (tier === "Clog" || tier === "Mix") && PICK_TIERS.includes(p.effort) ? p.effort : tier,
    progress: typeof p.progress === "number" && p.progress >= 0 && p.progress <= 1 ? Math.round(p.progress * 1000) / 1000 : null,
    wilderness: p.wilderness === true,
    icon,
    goal: cleanGoal(p.goal),
    // Rough time for a log or pet row under "Fastest logs first" ("~12 h", "20+ h"), or null.
    est: cleanText(p.est, 20) || null,
    // What it's worth on the hiscores (web/points.js).
    pts: cleanTaskPoints(p.pts),
  };
}

// The goal a pick would make (what the website's "Make it a goal" builds), for the panel's
// "Make it a goal". Only the website's goal kinds, small, and without an id (added when used).
const GOAL_TYPES = ["skill", "xp", "pet", "item", "quest", "diary", "family", "clog", "catask", "cabundle", "ca", "supply"];

function cleanGoal(g) {
  if (!g || typeof g !== "object" || Array.isArray(g) || !GOAL_TYPES.includes(g.type)) return null;
  const { id, ...rest } = g;
  const text = JSON.stringify(rest);
  return text.length <= 1_500 ? JSON.parse(text) : null;
}

const cleanText = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

export async function readPicks(request, env, id) {
  if (!ID_RE.test(id)) throw new HttpError(404, "No profile here");
  const row = await env.DB.prepare(`SELECT picks, picks_at, updated_at, goals, edit_hash, ${HAS_BANK} AS bank FROM profiles WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "No profile here");
  let picks = row.picks ? JSON.parse(row.picks) : null;
  if (picks) picks.tiers = withChallenge(picks.tiers);
  let goals = JSON.parse(row.goals || "[]");
  // The plugin sends its edit token here. Plugins from before 2026-12-29 don't: they are answered like
  // any visitor, with every row but the supply goals'.
  if (await isOwner(request, row.edit_hash)) {
    if (picks) delete picks.visitorRoute;
  } else {
    picks = picksWithoutBank(picks, goals, row.bank === 1);
    goals = goalsWithoutBank(goals);
  }
  // The goals too, so the panel can say "Goal completed" in game (GET /v1/profile/:id shows them anyway).
  return json({ picks, picksAt: row.picks_at ?? null, uploadedAt: row.updated_at, goals }, 200);
}
