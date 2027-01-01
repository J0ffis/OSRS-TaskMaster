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
//                                                               and when Slayer tasks were finished).
//                                                               ?known=<mark of an earlier reply>: only
//                                                               { unchanged: true } if nothing changed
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
//
// This file takes the requests, limits them and passes them on: uploads.js, account.js (delete, reset links,
// switched off), profiles.js (reading one), goals.js, picks.js, hiscores.js and admin.js. They share keys.js
// (who is asking) and http.js (bodies and replies).

import { remove, rotate, switchedOff } from "./account.js";
import { adminStats } from "./admin.js";
import { CLEANUP_LATE_MS, cleanUp, lastCleanUp } from "./cleanup.js";
import { saveDailyTotals } from "./daily.js";
import { addGoal, saveGoals } from "./goals.js";
import { readHiscores, readOwnRanks } from "./hiscores.js";
import { HttpError, json } from "./http.js";
import { decodeName } from "./keys.js";
import { callerOf } from "./limits.js";
import { readPicks, savePicks } from "./picks.js";
import { readById, readPublic } from "./profiles.js";
import { upload } from "./uploads.js";

export default {
  async scheduled(event, env) {
    const now = Date.now();
    await cleanUp(env, now);
    await saveDailyTotals(env, now); // after it, so a fault here never holds up the clean-up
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
  if ((p = path.match(/^\/v1\/profile\/([^/]+)$/)) && m === "GET") return readById(request, env, p[1], url.searchParams.get("known"));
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

/**
 * For the regular check (.github/workflows/service-check.yml): 200 when the database answers and the
 * hourly clean-up ran lately, else 503 (a database that doesn't answer: fetch above). Says nothing about players.
 */
async function health(env) {
  const at = await lastCleanUp(env);
  const cleanup = at !== null && Date.now() - at < CLEANUP_LATE_MS;
  return json({ ok: cleanup, database: true, cleanup, lastCleanUp: at === null ? null : new Date(at).toISOString() }, cleanup ? 200 : 503);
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
