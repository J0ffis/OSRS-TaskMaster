// OSRS TaskMaster sync service (Cloudflare Worker + D1).
//
// Players opt in from the RuneLite plugin. The plugin keeps one secret upload key per account
// and derives everything else from it, the same way this file does:
//   profile id  = base64url(SHA-256("tm-id:" + key))[0..22]    -> read-only link, safe to share
//   edit token  = base64url(SHA-256("tm-edit:" + key))[0..32]  -> lets the website save goals
// The server stores only SHA-256 hashes of the edit token and of an account tag (the plugin sends a
// one-way tag, never the RuneLite account hash itself, and only for a public profile).
// It never stores the upload key, and it doesn't log or store IP addresses (src/limits.js).
//
// A profile nobody uploads to for three months is deleted by the hourly clean-up (src/cleanup.js); its
// hiscores record stays.
//
//   PUT    /v1/profile            Authorization: Bearer <key>   upload { profile, public, hiscore, account }
//                                                               (429 + Retry-After within 30 s of the last)
//   DELETE /v1/profile            Authorization: Bearer <key>   delete everything for this key (*)
//   POST   /v1/profile/rotate     Authorization: Bearer <old key>  { newKey }: move the profile,
//                                                               goals and picks to a new key, so
//                                                               every old link stops working (*)
//   POST   /v1/profile/off        Authorization: Bearer <key>   { hiscore }: Automatic upload was switched
//                                                               off: no longer public, bank counts gone (*)
//   GET    /v1/profile/:id                                      profile + goals (anyone with the id; the
//                                                               owner's X-Edit-Token adds the bank counts
//                                                               and when Slayer tasks were finished)
//   GET    /v1/public/:name                                     same, for profiles marked public (*)
//   GET    /v1/hiscores           ?by=pts|tasks|alltime&page=1  the opt-in hiscores: names, points, tasks (*)
//   GET    /v1/hiscores/:id       X-Edit-Token: <token>          the owner's own ranks on all three lists, for
//                                                               the showcase's hiscores badge picker
//   GET    /v1/admin/stats        Authorization: Bearer <ADMIN_TOKEN>  the owner's small, anonymous counts
//                                                               (no names, ids or profiles; 404 until the
//                                                               ADMIN_TOKEN secret is set)
//   GET    /v1                                                  that it runs, and the commit it was deployed from
//   GET    /v1/health                                           whether the database and the hourly clean-up work (*)
//   (*) rate limited more tightly per network (see tooMany): 429 + Retry-After when over
//   PUT    /v1/goals/:id          X-Edit-Token: <token>          replace the goals list ({ goals, known }
//                                                               keeps goals added elsewhere meanwhile)
//   POST   /v1/goals/:id          X-Edit-Token: <token>          { pick }: add the goal that saved pick
//                                                               would make (the panel's Make it a goal)
//   PUT    /v1/picks/:id          X-Edit-Token: <token>          the website's current suggestions,
//                                                               the pinned route and the owner's
//                                                               view (for visitors)
//   GET    /v1/picks/:id                                        those suggestions and the goals (the RuneLite panel;
//                                                               without the X-Edit-Token, nothing that
//                                                               comes from bank counts: src/bank.js)
//                                                               tiers: Quick, Medium, Long, Challenge,
//                                                               Mix (the Mixed view: picks from every
//                                                               tier, each keeping its own tier),
//                                                               and Clog (log and pet rows, quickest
//                                                               first) under "Fastest logs first"
//
// Suggestions are worked out by the website (web/recommender.js), not here: the engine needs more
// CPU than the free Workers plan allows per request. The owner's browser saves its picks, and
// the plugin shows them.

import { allTime, finishedEver } from "./alltime.js";
import { HAS_BANK, MAY_HOLD_BANK, goalsWithoutBank, picksWithoutBank } from "./bank.js";
import { cleanUp, lastCleanUp } from "./cleanup.js";
import { callerOf, countNewProfile } from "./limits.js";
import { cleanProfile } from "../../web/clean-profile.js";
import { implausible } from "./plausible.js";
import { progressOf, storedProgress } from "./progress.js";
import { cleanTaskPoints, finishedTasks, isDone, listedTasks } from "./tasks.js";

// About twice the largest a real one gets: 297 KB on 2026-12-29, with every quest, combat task, log slot,
// kill count, timed pace and supply filled in (real full accounts are around 250 KB).
const MAX_PROFILE_BYTES = 600_000;
const MAX_GOALS_BYTES = 64_000;
const MAX_PICKS_BYTES = 200_000; // 80 picks, each with the goal it would make, plus a route
const MAX_ROUTE_STEPS = 30;
const MAX_GOALS = 200;
// Clog: collection log and pet picks only, quickest first, sent while "Fastest logs first" is on.
// Mix: the Mixed view's picks across Quick, Medium and Long; each keeps its own tier.
const PICK_TIERS = ["Quick", "Medium", "Long", "Challenge", "Mix", "Clog"];
// The Challenge tier used to be called "Bonus"; picks saved or sent under the old name still count.
const withChallenge = (tiers) => (tiers && tiers.Bonus && !tiers.Challenge ? { ...tiers, Challenge: tiers.Bonus } : tiers);
const MIN_UPLOAD_GAP_MS = 30_000;            // uploads closer together than this are refused (429, Retry-After)
const NAME_HOLD_MS = 30 * 24 * 3600 * 1000;  // a public name stays with its account this long after its last upload
const CLEANUP_LATE_MS = 3 * 3600 * 1000;     // it runs every hour: /v1/health complains after this long without
const KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;
const ID_RE = /^[A-Za-z0-9_-]{22}$/;

export default {
  async scheduled(event, env) {
    await cleanUp(env, Date.now());
  },
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(request, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      console.error("unhandled", e?.stack ?? e); // no request details: they could include IPs
      // The database refusing (its daily allowance used up, or overloaded) is "busy, try later",
      // not a bug: the plugin waits and tells the player their upload is queued.
      if (/D1_|D1 DB|storage operation|Network connection lost/i.test(String(e?.message ?? e))) {
        return json({ error: "The service is busy. Try again shortly." }, 503, { ...cors, "Retry-After": "120" });
      }
      return json({ error: "Server error" }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;

  const limited = m === "GET" && path.startsWith("/v1/public/") ? "lookup"
    : path === "/v1/profile" && m === "DELETE" ? "delete"
    : path === "/v1/profile/rotate" && m === "POST" ? "rotate"
    : path === "/v1/profile/off" && m === "POST" ? "off"
    : path === "/v1/hiscores" && m === "GET" ? "hiscores"
    : path === "/v1/health" && m === "GET" ? "health"
    : path === "/v1/admin/stats" && m === "GET" ? "admin" : null;
  if (limited && await tooMany(request, env, limited)) {
    return tooManyReply();
  }
  // What the website and the plugin do all the time gets a far higher limit: a page asks for its
  // profile every 10 minutes and the plugin for its picks every 5, so only a script gets near it.
  if (/^\/v1\/(profile|goals|picks|hiscores)\/[^/]+$/.test(path) && limited === null
    && await tooMany(request, env, m === "GET" ? "read" : "write", env.PAGE_LIMITS)) return tooManyReply();

  if (path === "/v1/profile" && m === "PUT") {
    // Before the body is read or the database touched: a script making up upload keys costs
    // almost nothing to refuse, and a real player (one upload every 10 minutes or more) never gets here.
    if (await tooMany(request, env, "upload", env.UPLOAD_LIMITS)) {
      return json({ error: "Too many uploads from here. Try again in a minute." }, 429, { "Retry-After": "60" });
    }
    return upload(request, env);
  }
  if (path === "/v1/profile" && m === "DELETE") return remove(request, env);
  if (path === "/v1/profile/rotate" && m === "POST") return rotate(request, env);
  if (path === "/v1/profile/off" && m === "POST") return switchedOff(request, env);
  let p;
  if ((p = path.match(/^\/v1\/profile\/([^/]+)$/)) && m === "GET") return readById(request, env, p[1]);
  if ((p = path.match(/^\/v1\/public\/([^/]+)$/)) && m === "GET") return readPublic(env, decodeName(p[1]));
  if ((p = path.match(/^\/v1\/goals\/([^/]+)$/)) && m === "PUT") return saveGoals(request, env, p[1]);
  if ((p = path.match(/^\/v1\/goals\/([^/]+)$/)) && m === "POST") return addGoal(request, env, p[1]);
  if ((p = path.match(/^\/v1\/picks\/([^/]+)$/)) && m === "PUT") return savePicks(request, env, p[1]);
  if ((p = path.match(/^\/v1\/picks\/([^/]+)$/)) && m === "GET") return readPicks(request, env, p[1]);
  if (path === "/v1/hiscores" && m === "GET") return readHiscores(env, url.searchParams);
  if ((p = path.match(/^\/v1\/hiscores\/([^/]+)$/)) && m === "GET") return readOwnRanks(request, env, p[1]);
  if (path === "/v1/admin/stats" && m === "GET") return adminStats(request, env);
  if (path === "/v1/health" && m === "GET") return health(env);
  // The commit it was deployed from (scripts/deploy.mjs); null for a local run.
  if (path === "" || path === "/v1") return json({ service: "osrs-taskmaster-sync", ok: true, commit: env.COMMIT ?? null });
  throw new HttpError(404, "Not found");
}

/**
 * Rate limits for what anyone can call without a token: the public name lookup (which could
 * otherwise list every public player), and deletes and link resets (refused without the right
 * key, but each still costs database reads). Counted per kind and per network (limits.js) by
 * Cloudflare's rate limiting binding (LIMITS in wrangler.toml). The address is only the counter's key
 * inside Cloudflare's limiter: this service doesn't store or log it. Uploads have their own limiter
 * (UPLOAD_LIMITS, 60 a minute), the 30 s gap per key and a limit on new profiles; calls with an id have
 * PAGE_LIMITS (120 a minute each for reading and saving). Without the binding (a plan that doesn't
 * offer it) nothing is limited, and a limiter that fails lets the request through.
 */
async function tooMany(request, env, kind, limiter = env.LIMITS) {
  if (typeof limiter?.limit !== "function") return false;
  try {
    return !(await limiter.limit({ key: `${kind}:${callerOf(request)}` })).success;
  } catch {
    return false;
  }
}

const tooManyReply = () => json({ error: "Too many requests from here. Try again in a minute." }, 429, { "Retry-After": "60" });

// ---- Handlers -------------------------------------------------------------------------------

/**
 * For the regular check (.github/workflows/service-check.yml): 200 when the database answers and the
 * hourly clean-up ran lately, else 503 (a database that doesn't answer: fetch above). Says nothing about players.
 */
async function health(env) {
  const at = await lastCleanUp(env);
  const cleanup = at !== null && Date.now() - at < CLEANUP_LATE_MS;
  return json({ ok: cleanup, database: true, cleanup, lastCleanUp: at === null ? null : new Date(at).toISOString() }, cleanup ? 200 : 503);
}

async function upload(request, env) {
  const key = bearer(request);
  const raw = await readBody(request, MAX_PROFILE_BYTES + 4_000);
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Body isn't JSON"); }
  const profile = body?.profile;
  const name = profile?.player?.name;
  if (typeof name !== "string" || !/^[A-Za-z0-9 _-]{1,12}$/.test(name) || typeof profile.skills !== "object") {
    throw new HttpError(400, "That isn't an OSRS TaskMaster profile");
  }
  // Wealth was never part of the profile; refuse anything that carries it.
  if ("wealth" in profile) throw new HttpError(400, "Profiles must not contain wealth data");
  // Damaged, absurdly big and unknown parts are dropped and the rest is stored. That includes the world
  // the player was on, which older plugin versions sent and which would show where they are.
  cleanProfile(profile);
  // A league account (its own RuneLite profile, so its own key): only a name and an XP multiplier are kept.
  const league = cleanLeague(profile.player?.league);
  if (league) profile.player.league = league; else if (profile.player) delete profile.player.league;
  const trophies = league ? null : cleanLeagueTrophies(profile.leagueTrophies);
  if (trophies) profile.leagueTrophies = trophies; else delete profile.leagueTrophies;
  // Supply counts (opt-in bank data): only a small { asOf, counts } of plain item counts is kept.
  if ("supplies" in profile) {
    const s = cleanSupplies(profile.supplies);
    if (s) profile.supplies = s; else delete profile.supplies;
  }
  const profileJson = JSON.stringify(profile);
  if (profileJson.length > MAX_PROFILE_BYTES) throw new HttpError(413, "Profile is too large");

  const { id, editHash } = await deriveIds(key);
  const accountTag = typeof body.account === "string" && body.account ? await sha256Hex("tm-acct:" + body.account) : null;
  const nameKey = normName(name);
  const now = Date.now();
  const joined = body.hiscore === true && !league;

  // An upload without bank counts (the option is off, or was never on) also takes out what earlier
  // counts left in the goals and picks. They are only read when there may be something to take out.
  const clean = !profile.supplies;
  // Joined the hiscores: the last upload's levels and XP too, to compare with.
  const existing = await env.DB.prepare(
    `SELECT updated_at, picks_at, ${joined ? "json_extract(profile, '$.skills')" : "NULL"} AS skills, ${clean ? `CASE WHEN ${MAY_HOLD_BANK} THEN goals END AS goals, CASE WHEN ${MAY_HOLD_BANK} THEN picks END AS picks` : "NULL AS goals, NULL AS picks"} FROM profiles WHERE id = ?`,
  ).bind(id).first();
  // Too soon: refused, not quietly dropped, so the plugin sends it again when Retry-After says.
  // (A dropped one used to leave an older profile here while the plugin said "Uploaded", and a
  // "Show my profile publicly" switched on right after another upload never took effect.)
  if (existing && now - existing.updated_at < MIN_UPLOAD_GAP_MS) {
    return tooSoon(Math.max(1, Math.ceil((MIN_UPLOAD_GAP_MS - (now - existing.updated_at)) / 1000)));
  }

  // Nothing uploaded with this key: a new player, or one whose profile the clean-up deleted. Only the
  // new ones are counted. `reason` lets the plugin say what is going on instead of "busy".
  const known = existing || await env.DB.prepare("SELECT 1 FROM hiscores WHERE id = ?").bind(id).first();
  if (!known) {
    const wait = await countNewProfile(env, request, sha256Hex, now);
    if (wait) {
      return json({ error: "Too many new players have uploaded from your internet connection in the last hour. Yours will go through later.", reason: "new-profiles", retryAfter: wait }, 429, { "Retry-After": String(wait) });
    }
  }

  // Public names: one account per name. Another account can take a name only once the
  // current holder hasn't uploaded for NAME_HOLD_MS (e.g. after a name change).
  // A league account has its main account's name, which keeps the public name: leagues stay link-only.
  let isPublic = body.public === true && !league;
  let publicNote = null;
  // The hiscores show the name too, so they follow the same rule, and one covers the other.
  let refused = null;
  if (isPublic || joined) {
    refused = await claimName(env, { id, nameKey, accountTag, now });
    if (isPublic && refused) {
      isPublic = false;
      publicNote = refused === "blocked"
        ? `This name was reported, so your profile can't show it publicly and stays private. ${BLOCKED_HELP}`
        : "Another account is already showing this name publicly, so your profile stays private for now.";
    }
  }
  // Before the write below replaces the last profile: which tasks this upload finishes.
  // One whose XP can't be right finishes nothing, and leaves the All-time total as it was.
  const flag = joined ? implausible(profile.skills, lastSkills(existing)) : null;
  const progress = joined && !flag ? progressOf(profile) : null;
  const { finished, paid } = progress ? await newlyFinished(env, id, profile, progress, !!known) : { finished: [] };

  // The gap is checked again inside the write (the WHERE below), so two uploads that both passed
  // the read above can't both go through: the second changes no row and is refused like the first.
  const cleaning = withoutOldBank(env, id, existing, now);
  const [written, ...cleaned] = await env.DB.batch([env.DB.prepare(
    `INSERT INTO profiles (id, edit_hash, account_tag, name, name_key, public, profile, goals, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
     ON CONFLICT(id) DO UPDATE SET edit_hash = excluded.edit_hash, account_tag = COALESCE(excluded.account_tag, profiles.account_tag),
       name = excluded.name, name_key = excluded.name_key, public = excluded.public, profile = excluded.profile,
       updated_at = excluded.updated_at
     WHERE profiles.updated_at <= ?`,
  ).bind(id, editHash, accountTag, name, nameKey, isPublic ? 1 : 0, profileJson, now, now, now - MIN_UPLOAD_GAP_MS), ...cleaning.writes,
  // Back after the clean-up: the profile has the name again.
  ...(known && !existing ? [env.DB.prepare("DELETE FROM hiscore_names WHERE id = ?").bind(id)] : []),
  ...(flag ? [env.DB.prepare("INSERT INTO upload_flags (id, reason) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET reason = excluded.reason, n = n + 1").bind(id, flag)] : [])]);
  if ((written.meta?.changes ?? 0) === 0) return tooSoon(Math.ceil(MIN_UPLOAD_GAP_MS / 1000));

  const hiscore = await saveHiscore(env, { id, nameKey, joined, listed: joined && !refused, blocked: refused === "blocked", flag, finished, ever: progress ? allTime(finishedEver(profile, progress), [...paid, ...finished]) : null });
  // picksAt: when the website last saved its suggestions, so the plugin asks for them only if that
  // changed (one request fewer per upload).
  const newPicks = cleaning.picks && cleaned[0].meta?.changes > 0;
  return json({ ok: true, id, public: isPublic, note: publicNote, hiscore, picksAt: newPicks ? now : existing?.picks_at ?? 0 }, 200);
}

/** The skills the stored profile has, or null (nothing stored, or an odd shape from an older version). */
function lastSkills(existing) {
  try { return JSON.parse(existing?.skills ?? "null"); } catch { return null; }
}

/**
 * The writes that take bank counts out of the stored goals and picks (`stored`: { goals, picks }, null
 * when there is nothing to do). Each only applies if this upload went in and nobody saved a newer list
 * meanwhile; the next upload looks again. New picks get a new time, so the panel and the website see them.
 * `uploaded`: the profile's updated_at when they run (this upload's own time, unless given).
 * Returns { writes, picks }, `picks` true when the first of them is for the picks.
 */
function withoutOldBank(env, id, stored, now, uploaded = now) {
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
const storedWithoutBank = (picks, goals, bank) => ({ ...picksWithoutBank(picks, goals, bank), visitorRoute: "same" });

/**
 * Whether this profile may show its name (public profile or hiscores). If another account shows
 * it, no. Older profiles of the same account, and names held by one that hasn't uploaded for
 * NAME_HOLD_MS, give it up. A holder on the hiscores may have no profile any more (the clean-up); one
 * with neither a profile nor a kept name has nothing to hold the name with.
 * Returns null when it may, "taken", or "blocked": this profile (or another of the same account) was
 * reported for this name and taken off by hand, which nothing but --unblock undoes.
 */
async function claimName(env, { id, nameKey, accountTag, now }) {
  if (await env.DB.prepare("SELECT 1 FROM name_blocks WHERE name_key = ?1 AND (id = ?2 OR account_tag = ?3)").bind(nameKey, id, accountTag).first()) return "blocked";
  const holders = (await env.DB.prepare(
    `SELECT id, account_tag, updated_at FROM profiles WHERE name_key = ?1 AND public = 1 AND id != ?2
     UNION SELECT h.id, COALESCE(p.account_tag, n.account_tag), COALESCE(p.updated_at, n.updated_at, 0)
       FROM hiscores h LEFT JOIN profiles p ON p.id = h.id LEFT JOIN hiscore_names n ON n.id = h.id
       WHERE h.name_key = ?1 AND h.listed = 1 AND h.id != ?2`,
  ).bind(nameKey, id).all()).results ?? [];
  const keeps = (h) => !(accountTag && h.account_tag === accountTag) && now - h.updated_at <= NAME_HOLD_MS;
  if (holders.some(keeps)) return "taken";
  if (holders.length) {
    await env.DB.batch(holders.flatMap((h) => [
      env.DB.prepare("UPDATE profiles SET public = 0 WHERE id = ?").bind(h.id),
      env.DB.prepare("UPDATE hiscores SET listed = 0 WHERE id = ?").bind(h.id),
      env.DB.prepare("DELETE FROM hiscore_names WHERE id = ?").bind(h.id),
    ]));
  }
  return null;
}
const BLOCKED_HELP = "If it's your name, write to reports@taskmasterhq.app.";

// ---- Hiscores (opt in) ------------------------------------------------------------------------

/**
 * Tasks TaskMaster listed for this player that the new profile shows finished, not yet noted:
 * [[task, points]]. One counts only if the last upload showed it unfinished while the player had
 * joined; otherwise it's noted with 0 points, so old progress (or a goal set for something already
 * done) never counts. Of the last profile, only what those tasks need is read (progress.js), and only
 * when there are any. `progress`: what the new profile shows.
 * `finished`: those tasks; `paid`: the ones noted before, with their points. Both [[task, points]].
 * `known`: there is a profile or a hiscores record. With only the record (the clean-up deleted the
 * profile) nothing is newly finished, but what was paid before still counts.
 */
async function newlyFinished(env, id, profile, progress, known) {
  if (!known) return { finished: [], paid: [] };
  const [saved, noted, row] = await env.DB.batch([
    env.DB.prepare("SELECT picks, goals FROM profiles WHERE id = ?").bind(id),
    env.DB.prepare("SELECT task, pts FROM hiscore_tasks WHERE id = ?").bind(id),
    env.DB.prepare("SELECT joined FROM hiscores WHERE id = ?").bind(id),
  ]);
  const paid = noted.results.map((r) => [r.task, r.pts]);
  if (!saved.results[0]?.picks) return { finished: [], paid };
  const listed = listedTasks(JSON.parse(saved.results[0].picks), JSON.parse(saved.results[0].goals || "[]"));
  const done = finishedTasks(listed, profile, progress);
  for (const r of noted.results) done.delete(r.task);
  if (!done.size) return { finished: [], paid };
  if (row.results[0]?.joined !== 1) return { finished: [...done.keys()].map((task) => [task, 0]), paid };
  const before = await storedProgress(env, id, done.keys());
  return { finished: [...done].map(([task, pts]) => [task, isDone(task, before) ? 0 : pts]), paid };
}

/**
 * Note the finished tasks and the totals, and the All-time ones (`ever`, null to leave them); the reply's
 * `hiscore` part (null when not joined). `flag`: why this upload counts for nothing (plausible.js), or null.
 */
async function saveHiscore(env, { id, nameKey, joined, listed, blocked, flag, finished, ever }) {
  if (!joined) {
    // Points already earned are kept for if they join again; Delete my uploaded data removes them.
    await env.DB.prepare("UPDATE hiscores SET joined = 0, listed = 0 WHERE id = ? AND joined = 1").bind(id).run();
    return null;
  }
  const stmts = [];
  if (finished.length) {
    stmts.push(env.DB.prepare(
      `INSERT OR IGNORE INTO hiscore_tasks (id, task, pts)
       SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
    ).bind(id, JSON.stringify(finished)));
  }
  stmts.push(env.DB.prepare(
    `INSERT INTO hiscores (id, name_key, joined, listed) VALUES (?, ?, 1, ?)
     ON CONFLICT(id) DO UPDATE SET name_key = excluded.name_key, joined = 1, listed = excluded.listed`,
  ).bind(id, nameKey, listed ? 1 : 0));
  if (finished.length) {
    stmts.push(env.DB.prepare(
      `UPDATE hiscores SET (pts, tasks) = (SELECT COALESCE(SUM(pts), 0), COUNT(*) FROM hiscore_tasks WHERE id = ?1 AND pts > 0) WHERE id = ?1`,
    ).bind(id));
  }
  // The All-time tab: only written when it changed.
  if (ever) stmts.push(env.DB.prepare(
    `INSERT INTO hiscore_alltime (id, pts, tasks) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET pts = excluded.pts, tasks = excluded.tasks
       WHERE hiscore_alltime.pts != excluded.pts OR hiscore_alltime.tasks != excluded.tasks`,
  ).bind(id, ever.pts, ever.tasks));
  await env.DB.batch(stmts);
  const me = await env.DB.prepare(
    `SELECT pts, tasks, (SELECT COUNT(*) + 1 FROM hiscores o WHERE o.listed = 1 AND o.pts > h.pts) AS rank FROM hiscores h WHERE id = ?`,
  ).bind(id).first();
  return {
    listed, pts: me.pts, tasks: me.tasks, rank: listed && me.tasks > 0 ? me.rank : null,
    note: listed ? (flag && FLAG_NOTES[flag]) : blocked ? `This name was reported, so you aren't on the hiscores. Your points still count. ${BLOCKED_HELP}`
      : "Another account is already showing this name, so you aren't on the hiscores. Your points still count.",
  };
}

const FLAG_NOTES = {
  "xp-down": "Your XP was lower than in your last upload, so this one didn't change your points. The next one counts as usual.",
  level: "A level didn't match its XP in this upload, so it didn't change your points.",
};

/** The hiscores lists, which are also what a showcase badge can show (HISCORE_BADGES in web/recommender.js). */
const HISCORE_LISTS = ["alltime", "pts", "tasks"];

/**
 * Where a profile is on the hiscores: { state, ranks }. `state`: "listed", "taken" (joined, but
 * another account shows the name) or "out". `ranks`: { list: { rank, pts, tasks } } for each of
 * `lists` it's on, the same as readHiscores shows. Finding a rank reads a row for each player above,
 * so only the lists asked for are looked at.
 */
async function hiscoreRanks(env, id, lists) {
  const me = await env.DB.prepare(
    "SELECT h.joined, h.listed, h.pts, h.tasks, t.pts AS allPts, t.tasks AS allTasks FROM hiscores h LEFT JOIN hiscore_alltime t ON t.id = h.id WHERE h.id = ?",
  ).bind(id).first();
  if (!me?.joined) return { state: "out", ranks: {} };
  if (!me.listed) {
    const blocked = await env.DB.prepare("SELECT 1 FROM name_blocks b JOIN hiscores h ON h.name_key = b.name_key WHERE h.id = ?1 AND (b.id = ?1 OR b.account_tag = (SELECT account_tag FROM profiles WHERE id = ?1))").bind(id).first();
    return { state: blocked ? "blocked" : "taken", ranks: {} };
  }
  const mine = { alltime: { pts: me.allPts, tasks: me.allTasks }, pts: { pts: me.pts, tasks: me.tasks }, tasks: { pts: me.pts, tasks: me.tasks } };
  const on = lists.filter((l) => mine[l].tasks > 0);
  if (!on.length) return { state: "listed", ranks: {} };
  const above = {
    alltime: "SELECT COUNT(*) + 1 AS rank FROM hiscore_alltime t JOIN hiscores h ON h.id = t.id WHERE t.pts > ? AND h.listed = 1",
    pts: "SELECT COUNT(*) + 1 AS rank FROM hiscores WHERE listed = 1 AND pts > ?",
    tasks: "SELECT COUNT(*) + 1 AS rank FROM hiscores WHERE listed = 1 AND tasks > ?",
  };
  const found = await env.DB.batch(on.map((l) => env.DB.prepare(above[l]).bind(l === "tasks" ? mine[l].tasks : mine[l].pts)));
  return { state: "listed", ranks: Object.fromEntries(on.map((l, i) => [l, { rank: found[i].results[0].rank, ...mine[l] }])) };
}

/** The owner's ranks on every list, asked for when they open the badge picker. */
async function readOwnRanks(request, env, id) {
  await requireEditToken(request, env, id);
  return json(await hiscoreRanks(env, id, HISCORE_LISTS));
}

/**
 * The `hiscore` part of a profile: the rank on the list the owner's badge shows (row.badge, from
 * their saved showcase). The owner also gets `state`, so the page can say how to join. Visitors get
 * it only while there is a badge to show, and never why there isn't one.
 */
async function badgeRank(env, row, owner) {
  const lists = HISCORE_LISTS.filter((l) => l === row.badge);
  if (!owner && !lists.length) return null;
  const h = await hiscoreRanks(env, row.id, lists);
  return owner ? h : Object.keys(h.ranks).length ? { ranks: h.ranks } : null;
}

const HISCORE_PAGE = 25;
/**
 * A page of the hiscores: names and totals only, never a profile id. `public`: the name can be
 * looked up; someone whose profile the clean-up deleted is listed without a link. With `player` it is the page that player is on, found now because a rank seen earlier
 * may be out of date and tied players share one. `player` in the reply is their name as listed, or
 * null when they aren't on this list, which is all it says about anyone who isn't (and it's page 1).
 */
async function readHiscores(env, params) {
  const by = ["tasks", "alltime"].includes(params.get("by")) ? params.get("by") : "pts";
  // h says who is listed; t is where this tab's totals are (h too, except for All-time).
  const [from, t, sort] = by === "alltime" ? ["hiscore_alltime t JOIN hiscores h ON h.id = t.id", "t", "pts"] : ["hiscores h", "h", by];
  const shown = `h.listed = 1 AND ${t}.tasks > 0`;
  const names = "LEFT JOIN profiles p ON p.id = h.id LEFT JOIN hiscore_names n ON n.id = h.id";
  const shownName = "COALESCE(p.name, n.name, h.name_key) AS name";
  let page = Math.max(1, Math.min(1_000, Math.floor(Number(params.get("page"))) || 1));
  const wanted = params.get("player");
  let player = null;
  if (wanted !== null) {
    const me = NAME_RE.test(wanted) ? await env.DB.prepare(
      `SELECT ${shownName}, h.name_key, ${t}.pts, ${t}.tasks FROM ${from} ${names} WHERE h.name_key = ? AND ${shown}`,
    ).bind(normName(wanted)).first() : null;
    player = me?.name ?? null;
    page = me ? Math.floor((await rowsAbove(env, { from, t, sort, shown }, me)) / HISCORE_PAGE) + 1 : 1;
  }
  const [rows, count] = await env.DB.batch([
    env.DB.prepare(
      `SELECT RANK() OVER (ORDER BY ${t}.${sort} DESC) AS rank, ${shownName}, ${t}.pts, ${t}.tasks, p.public
       FROM ${from} ${names} WHERE ${shown}
       ORDER BY ${t}.${sort} DESC, ${t}.pts DESC, ${t}.tasks DESC, h.name_key LIMIT ? OFFSET ?`,
    ).bind(HISCORE_PAGE, (page - 1) * HISCORE_PAGE),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${shown}`),
  ]);
  const total = count.results[0].n;
  return json({
    by, page, pages: Math.max(1, Math.ceil(total / HISCORE_PAGE)), total,
    ...(wanted !== null ? { player } : {}),
    players: rows.results.map((r) => ({ rank: r.rank, name: r.name, pts: r.pts, tasks: r.tasks, public: r.public === 1 })),
  });
}

/** How many rows the list puts before this one: the same order as readHiscores, ties included. */
async function rowsAbove(env, { from, t, sort, shown }, me) {
  const order = `(${t}.${sort}, ${t}.pts, ${t}.tasks)`;
  const mine = [me[sort], me.pts, me.tasks];
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM ${from} WHERE ${shown} AND ${t}.${sort} >= ?
     AND (${order} > (?, ?, ?) OR (${order} = (?, ?, ?) AND h.name_key < ?))`,
  ).bind(me[sort], ...mine, ...mine, me.name_key).first();
  return r.n;
}

function tooSoon(wait) {
  return json({ error: "Uploaded less than 30 seconds ago. Send it again shortly.", retryAfter: wait }, 429, { "Retry-After": String(wait) });
}

/** Every table with something about a player, under their profile id (and name_blocks, which a delete leaves). */
const PLAYER_TABLES = ["profiles", "hiscores", "hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags"];

async function remove(request, env) {
  const { id } = await deriveIds(bearer(request));
  const gone = await env.DB.batch(PLAYER_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE id = ?`).bind(id)));
  return json({ ok: true, deleted: gone.some((r) => (r.meta?.changes ?? 0) > 0) }, 200);
}

/**
 * Automatic upload was switched off: the profile is no longer public and its bank counts go, with what
 * they left in the goals and picks. The player stays on the hiscores, without a link, unless the body
 * says `hiscore: false` (Join the hiscores is off too): then the name comes off and the points are kept.
 * Only ever changes what is there, so it can't bring a deleted profile back, and it isn't an upload:
 * the three months still count from the last one. `found: false` when there was nothing.
 */
async function switchedOff(request, env) {
  const { id } = await deriveIds(bearer(request));
  let body;
  try { body = JSON.parse((await readBody(request, 1_000)) || "{}"); } catch { throw new HttpError(400, "Body isn't JSON"); }
  const leave = body?.hiscore === false;
  const [profile] = await env.DB.batch([
    env.DB.prepare(`UPDATE profiles SET public = 0, profile = CASE WHEN ${HAS_BANK} THEN json_remove(profile, '$.supplies') ELSE profile END WHERE id = ?`).bind(id),
    ...(leave ? [
      env.DB.prepare("UPDATE hiscores SET joined = 0, listed = 0 WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM hiscore_names WHERE id = ?").bind(id),
    ] : []),
  ]);
  // From here on the website can't save counts back (requireEditToken), so one more look is enough if
  // it saved a list in between.
  for (let i = 0; i < 3; i++) {
    const row = await env.DB.prepare(`SELECT updated_at, goals, picks FROM profiles WHERE id = ? AND ${MAY_HOLD_BANK}`).bind(id).first();
    const { writes } = row ? withoutOldBank(env, id, row, Date.now(), row.updated_at) : { writes: [] };
    if (!writes.length || (await env.DB.batch(writes)).every((r) => (r.meta?.changes ?? 0) > 0)) break;
  }
  const h = await env.DB.prepare("SELECT listed FROM hiscores WHERE id = ?").bind(id).first();
  return json({ ok: true, found: (profile.meta?.changes ?? 0) > 0 || !!h, listed: h?.listed === 1 }, 200);
}

/**
 * Reset links: the plugin makes a new upload key and the profile, goals and picks move to the id
 * and edit token derived from it. Every old link (owner's and shared) stops working, which is how
 * a leaked owner link is revoked. Only the holder of the current key can do this. A hiscores record
 * whose profile the clean-up deleted moves the same way, or a returning player would lose it.
 */
async function rotate(request, env) {
  const oldKey = bearer(request);
  const raw = await readBody(request, 1_000);
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Body isn't JSON"); }
  const newKey = body?.newKey;
  if (typeof newKey !== "string" || !KEY_RE.test(newKey)) throw new HttpError(400, "newKey must be a valid upload key");
  if (newKey === oldKey) throw new HttpError(400, "newKey must differ from the current key");
  const from = await deriveIds(oldKey);
  const to = await deriveIds(newKey);
  const has = async (id) => !!(await env.DB.prepare("SELECT 1 FROM profiles WHERE id = ?1 UNION ALL SELECT 1 FROM hiscores WHERE id = ?1").bind(id).first());
  if (!(await has(from.id))) throw new HttpError(404, "Nothing uploaded with this key");
  if (await has(to.id)) throw new HttpError(409, "That new key is already in use");
  await env.DB.batch([
    env.DB.prepare("UPDATE profiles SET id = ?, edit_hash = ? WHERE id = ?").bind(to.id, to.editHash, from.id),
    ...PLAYER_TABLES.filter((t) => t !== "profiles").map((t) => env.DB.prepare(`UPDATE ${t} SET id = ? WHERE id = ?`).bind(to.id, from.id)),
    env.DB.prepare("UPDATE OR REPLACE name_blocks SET id = ? WHERE id = ?").bind(to.id, from.id),
  ]);
  return json({ ok: true, id: to.id }, 200);
}

/** What the owner chose to show, from their saved view: the hiscores badge and the league trophies. */
const SHOWN = "json_extract(picks, '$.view.showcase.hiscore') AS badge, json_extract(picks, '$.view.leagueBadges') AS badges";

/**
 * The profile without what only its owner is shown: when each Slayer task was finished (which would show
 * when the player is online), the supply counts, and the league trophies, which come apart so that only
 * the chosen ones go back in (profileResponse). Done by the database: a visit then costs no parsing here.
 */
const FOR_VISITORS = "json_remove(profile, '$.supplies', '$.slayer.finished', '$.leagueTrophies') AS profile, profile -> '$.leagueTrophies' AS trophies";

async function readById(request, env, id) {
  if (!ID_RE.test(id)) throw new HttpError(404, "No profile here");
  const read = async (all) => {
    const row = await env.DB.prepare(`SELECT id, public, updated_at, ${all ? "profile" : FOR_VISITORS}, goals, picks_at, edit_hash, ${SHOWN} FROM profiles WHERE id = ?`).bind(id).first();
    if (!row) throw new HttpError(404, "No profile here");
    return row;
  };
  // The owner's own page sends the edit token and gets everything. Anyone else (a share link, a
  // public profile, a wrong token) gets what visitors see.
  let owner = request.headers.has("X-Edit-Token");
  let row = await read(owner);
  if (owner && !(await isOwner(request, row.edit_hash))) {
    owner = false;
    row = await read(false);
  }
  return profileResponse(row, await badgeRank(env, row, owner), owner);
}

async function readPublic(env, name) {
  if (!NAME_RE.test(name)) throw new HttpError(404, "No public profile with that name");
  const row = await env.DB.prepare(`SELECT id, public, updated_at, ${FOR_VISITORS}, goals, picks_at, ${SHOWN} FROM profiles WHERE name_key = ? AND public = 1 ORDER BY updated_at DESC LIMIT 1`)
    .bind(normName(name)).first();
  if (!row) throw new HttpError(404, "No public profile with that name");
  return profileResponse(row, await badgeRank(env, row, false));
}

/** Whether the request carries this profile's edit token. */
async function isOwner(request, editHash) {
  const token = request.headers.get("X-Edit-Token") ?? "";
  return !!token && await timingSafeEqualHex(await sha256Hex(token), editHash);
}

/**
 * Only the owner's link (with the edit token) may change goals or picks. `bank` in the reply: the
 * stored profile has bank counts. If not, a page still open from before they were switched off must
 * not save them back, so what it sends is stored without them.
 */
async function requireEditToken(request, env, id) {
  if (!ID_RE.test(id)) throw new HttpError(404, "No profile here");
  const row = await env.DB.prepare(`SELECT edit_hash, ${HAS_BANK} AS bank FROM profiles WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "No profile here");
  if (!(await isOwner(request, row.edit_hash))) throw new HttpError(403, "This link can view the profile but not change it");
  return row;
}

/**
 * Replace the goals list. Body: the list, or { goals, known } where `known` is every goal id the
 * website has seen since it loaded. Goals stored here that the website has never seen (added
 * meanwhile from the RuneLite panel) are kept, so a stale page can't wipe them. Replies with the
 * saved list.
 */
async function saveGoals(request, env, id) {
  const { bank } = await requireEditToken(request, env, id);
  const raw = await readBody(request, MAX_GOALS_BYTES);
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Body isn't JSON"); }
  let goals = Array.isArray(body) ? body : body?.goals;
  if (!Array.isArray(goals) || goals.length > MAX_GOALS || goals.some((g) => !g || typeof g !== "object" || typeof g.type !== "string")) {
    throw new HttpError(400, `Goals must be a list of up to ${MAX_GOALS} goals`);
  }
  if (Array.isArray(body) || !Array.isArray(body.known)) {
    if (!bank) goals = goalsWithoutBank(goals);
    await env.DB.prepare("UPDATE profiles SET goals = ? WHERE id = ?").bind(JSON.stringify(goals), id).run();
    return json({ ok: true, goals }, 200);
  }
  const known = new Set(body.known.filter((k) => typeof k === "string"));
  const sent = new Set(goals.map((g) => g.id));
  return changeGoals(env, id, "goals", (stored) => {
    const added = stored.filter((g) => g?.id && !known.has(g.id) && !sent.has(g.id));
    const all = [...goals, ...added].slice(0, MAX_GOALS);
    const saved = bank ? all : goalsWithoutBank(all);
    return { save: saved, reply: { ok: true, goals: saved } };
  });
}

/**
 * Change the stored goals without losing what someone else saves at the same moment (the website and the
 * RuneLite panel both write them): the write only counts if the list is still the one that was read, and
 * otherwise it starts again from the new one. `change(goals, row)` gives the list to save (none: nothing
 * to save) and the reply; `columns` is what it needs to read.
 */
async function changeGoals(env, id, columns, change) {
  for (let tries = 0; tries < 6; tries++) {
    const row = await env.DB.prepare(`SELECT ${columns} FROM profiles WHERE id = ?`).bind(id).first();
    if (!row) throw new HttpError(404, "No profile here");
    const { save, reply } = change(JSON.parse(row.goals || "[]"), row);
    if (!save) return json(reply, 200);
    const written = await env.DB.prepare("UPDATE profiles SET goals = ? WHERE id = ? AND goals = ?").bind(JSON.stringify(save), id, row.goals).run();
    if (written.meta?.changes) return json(reply, 200);
  }
  throw new HttpError(503, "Your goals are being changed somewhere else right now. Try again in a moment.");
}

/**
 * The RuneLite panel's "Make it a goal": body { pick: <suggestion id> }. The goal itself comes
 * from the picks the owner's website saved (each pick carries the goal it would make), so the
 * plugin never builds goals and only website-made goals are ever stored. Adding a goal that's
 * already there is a no-op ({ added: false }).
 */
async function addGoal(request, env, id) {
  await requireEditToken(request, env, id);
  let body;
  try { body = JSON.parse(await readBody(request, 1_000)); } catch { throw new HttpError(400, "Body isn't JSON"); }
  if (typeof body?.pick !== "string") throw new HttpError(400, "Say which suggestion: { pick: <id> }");
  return changeGoals(env, id, "goals, picks", (goals, row) => {
    const picks = row.picks ? JSON.parse(row.picks) : null;
    const pick = Object.values(withChallenge(picks?.tiers) ?? {}).flat().find((p) => p?.id === body.pick);
    if (!pick) throw new HttpError(404, "That suggestion isn't in your list any more. The list in the panel updates by itself; try again in a few minutes.");
    if (!pick.goal) throw new HttpError(400, "That suggestion can't be made into a goal.");
    const same = (g) => JSON.stringify({ ...g, id: undefined }) === JSON.stringify({ ...pick.goal, id: undefined });
    const existing = goals.find(same);
    if (existing) return { reply: { ok: true, added: false, goal: existing } };
    if (goals.length >= MAX_GOALS) throw new HttpError(400, `You already have ${MAX_GOALS} goals.`);
    const goal = { id: "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...pick.goal };
    return { save: [...goals, goal], reply: { ok: true, added: true, goal } };
  });
}

async function savePicks(request, env, id) {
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

async function readPicks(request, env, id) {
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

/**
 * The opt-in bank data ("Include certain bank data within uploads"): { asOf, counts: { item: n } }
 * with plain names and whole counts only, at most MAX_SUPPLY_ITEMS of them. Anything else is
 * dropped; null when nothing usable is left.
 */
const MAX_SUPPLY_ITEMS = 400;
/** `{ name, xpMultiplier }` for a league profile (name <= 40 characters, multiplier a whole number 1 to 100), else null. */
function cleanLeague(l) {
  if (!l || typeof l !== "object" || Array.isArray(l)) return null;
  const name = typeof l.name === "string" ? l.name.replace(/[^A-Za-z0-9 '_-]/g, "").trim().slice(0, 40) : "";
  const m = Math.floor(Number(l.xpMultiplier));
  return { name: name || "League", xpMultiplier: m >= 1 && m <= 100 ? m : 1, points: cleanPoints(l.points) };
}

/** League points as a whole number 0 to 10 million (what the plugin read from the game). */
function cleanPoints(p) {
  const n = Math.floor(Number(p));
  return n >= 0 && n <= 10_000_000 ? n : 0;
}

const LEAGUE_TIERS = ["bronze", "iron", "steel", "mithril", "adamant", "rune", "dragon"];

/**
 * A main profile's league trophies, as the plugin read them from the game's League Trophies screen:
 * up to 20 `{ league, tier }` rows, one per league (the highest tier if repeated), tier one of LEAGUE_TIERS.
 */
function cleanLeagueTrophies(rows) {
  if (!Array.isArray(rows)) return null;
  const best = new Map();
  for (const r of rows.slice(0, 40)) {
    const league = typeof r?.league === "string" ? r.league.replace(/[^A-Za-z0-9 '_-]/g, "").trim().slice(0, 40) : "";
    const tier = LEAGUE_TIERS.indexOf(r?.tier);
    if (!league || tier < 0) continue;
    best.set(league, Math.max(best.get(league) ?? -1, tier));
  }
  const out = [...best].slice(0, 20).map(([league, tier]) => ({ league, tier: LEAGUE_TIERS[tier] }));
  return out.length ? out : null;
}

function cleanSupplies(s) {
  if (!s || typeof s !== "object" || Array.isArray(s) || !s.counts || typeof s.counts !== "object" || Array.isArray(s.counts)) return null;
  const counts = {};
  for (const [name, n] of Object.entries(s.counts)) {
    if (Object.keys(counts).length >= MAX_SUPPLY_ITEMS) break;
    if (name.length >= 1 && name.length <= 60 && Number.isInteger(n) && n > 0) counts[name] = n;
  }
  const asOf = Number.isInteger(s.asOf) && s.asOf > 0 ? s.asOf : null;
  return asOf ? { asOf, counts } : null;
}

/** What FOR_VISITORS read, with the league trophies the owner chose to show (`badges`: those leagues, as JSON). */
function withChosenTrophies({ profile, trophies, badges }) {
  if (!trophies || !badges) return profile;
  const chosen = new Set(JSON.parse(badges)), all = JSON.parse(trophies);
  const shown = Array.isArray(all) ? all.filter((t) => chosen.has(t?.league)) : []; // older rows hold what was sent
  return shown.length ? `{"leagueTrophies":${JSON.stringify(shown)},${profile.slice(1)}` : profile;
}

function profileResponse(row, hiscore, owner = false) {
  const goals = JSON.parse(row.goals || "[]");
  const rest = JSON.stringify({
    id: row.id,
    public: row.public === 1,
    updatedAt: row.updated_at,
    goals: owner ? goals : goalsWithoutBank(goals),
    // When the website last saved picks for this profile (null: none yet, e.g. after Delete my
    // uploaded data or on a fresh database), so a browser that sent the same list before sends it again.
    picksAt: row.picks_at ?? null,
    ...(hiscore ? { hiscore } : {}),
  });
  // The profile is already JSON (up to 600 KB): it goes into the reply as it is, not parsed and
  // written out again, which would cost CPU on every read.
  return jsonText(`${rest.slice(0, -1)},"profile":${owner ? row.profile : withChosenTrophies(row)}}`, 200);
}

/**
 * The owner's usage numbers: counts only. No names, ids, goals or profile contents ever leave the
 * database through this. Guarded by the ADMIN_TOKEN secret (`npx wrangler secret put ADMIN_TOKEN`);
 * with no secret set, or a short one, the route doesn't exist (404). Days are UTC. "Last upload"
 * is each profile's most recent upload, so the per-day series shows when profiles were last
 * active, not every upload ever made (the service keeps no history, on purpose).
 */
const DAY_MS = 24 * 3600 * 1000;
const STATS_DAYS = 30;
async function adminStats(request, env) {
  const secret = env.ADMIN_TOKEN;
  if (typeof secret !== "string" || secret.length < 16) throw new HttpError(404, "Not found");
  const given = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(\S+)$/)?.[1] ?? "";
  if (!(await timingSafeEqualHex(await sha256Hex("tm-admin:" + given), await sha256Hex("tm-admin:" + secret)))) {
    throw new HttpError(401, "Wrong admin token");
  }
  const now = Date.now();
  const since = (days) => now - days * DAY_MS;
  const t = await env.DB.prepare(
    `SELECT COUNT(*) AS total,
       COALESCE(SUM(public), 0) AS public_profiles,
       COALESCE(SUM(goals != '[]'), 0) AS with_goals,
       COALESCE(SUM(picks IS NOT NULL), 0) AS with_picks,
       (SELECT COUNT(*) FROM upload_flags) AS flagged,
       COALESCE(SUM(updated_at - created_at > ?), 0) AS came_back,
       COALESCE(SUM(created_at > ?), 0) AS new_1, COALESCE(SUM(created_at > ?), 0) AS new_7, COALESCE(SUM(created_at > ?), 0) AS new_30,
       COALESCE(SUM(updated_at > ?), 0) AS active_1, COALESCE(SUM(updated_at > ?), 0) AS active_7, COALESCE(SUM(updated_at > ?), 0) AS active_30
     FROM profiles`,
  ).bind(DAY_MS, since(1), since(7), since(30), since(1), since(7), since(30)).first();
  const bucket = async (col) => {
    const rows = await env.DB.prepare(
      `SELECT CAST(${col} / ? AS INTEGER) AS d, COUNT(*) AS n FROM profiles WHERE ${col} > ? GROUP BY d`,
    ).bind(DAY_MS, since(STATS_DAYS)).all();
    return new Map((rows.results ?? []).map((r) => [r.d, r.n]));
  };
  const created = await bucket("created_at");
  const updated = await bucket("updated_at");
  const today = Math.floor(now / DAY_MS);
  const perDay = [];
  for (let d = today - STATS_DAYS + 1; d <= today; d++) {
    perDay.push({ day: new Date(d * DAY_MS).toISOString().slice(0, 10), newProfiles: created.get(d) ?? 0, lastUpload: updated.get(d) ?? 0 });
  }
  return json({
    generatedAt: now,
    total: t.total, publicProfiles: t.public_profiles, withGoals: t.with_goals, withPicks: t.with_picks, flagged: t.flagged,
    returning: t.came_back,
    newProfiles: { d1: t.new_1, d7: t.new_7, d30: t.new_30 },
    active: { d1: t.active_1, d7: t.active_7, d30: t.active_30 },
    perDay,
  });
}

// ---- Helpers --------------------------------------------------------------------------------

function bearer(request) {
  const m = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(\S+)$/);
  if (!m || !KEY_RE.test(m[1])) throw new HttpError(401, "Missing or invalid upload key");
  return m[1];
}

/** The body as text, refusing (413) once it passes `limit` bytes, even with no Content-Length (chunked). */
async function readBody(request, limit) {
  const len = Number(request.headers.get("Content-Length") ?? 0);
  if (len > limit) throw new HttpError(413, "Too large");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "Too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of chunks) { all.set(part, at); at += part.byteLength; }
  return new TextDecoder().decode(all);
}

/** Same derivation as the plugin (UploadKeys.deriveId / deriveEditToken). */
export async function deriveIds(key) {
  const id = (await sha256B64url("tm-id:" + key)).slice(0, 22);
  const editToken = (await sha256B64url("tm-edit:" + key)).slice(0, 32);
  return { id, editToken, editHash: await sha256Hex(editToken) };
}

const NAME_RE = /^[A-Za-z0-9 _-]{1,12}$/;
const normName = (n) => n.trim().toLowerCase().replace(/[\s_-]+/g, " ");

/** A name from the address; a broken %-escape ("%E0%A4%A") is no name at all (404, not a 500). */
function decodeName(s) {
  try { return decodeURIComponent(s); } catch { return ""; }
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
async function sha256Hex(text) {
  return [...(await sha256Bytes(text))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256B64url(text) {
  const bin = String.fromCharCode(...(await sha256Bytes(text)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = { "Vary": "Origin", "Cache-Control": "no-store" };
  // The plugin doesn't send an Origin header, so CORS only governs browsers.
  if (origin && allowed.includes(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    // Browsers only read and save goals/picks (and the owner's admin page reads the counts); uploads, deletes and link resets come from the plugin.
    h["Access-Control-Allow-Methods"] = "GET, PUT, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, X-Edit-Token, Authorization";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

function json(data, status = 200, extra = {}) {
  return jsonText(JSON.stringify(data), status, extra);
}

/** A reply whose JSON text is already made. */
function jsonText(text, status = 200, extra = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...extra },
  });
}
