// The owner's usage numbers.

import { CLEANUP_LATE_MS } from "./cleanup.js";
import { savedDays, utcDay } from "./daily.js";
import { HttpError, json } from "./http.js";
import { sha256Hex, timingSafeEqualHex } from "./keys.js";

/**
 * The owner's usage numbers: counts only. No names, ids, goals or profile contents ever leave the
 * database through this. Guarded by the ADMIN_TOKEN secret (`npx wrangler secret put ADMIN_TOKEN`);
 * with no secret set, or a short one, the route doesn't exist (404). Days are UTC. "Last upload"
 * is each profile's most recent upload, so perDay shows when profiles were last active, not every
 * upload ever made. `history` is the totals saved once a day (daily.js), oldest first.
 */
const DAY_MS = 24 * 3600 * 1000;
const STATS_DAYS = 30;
/** The most one database may hold on Cloudflare's free plan (developers.cloudflare.com/d1/platform/limits, read 2027-01-01). */
const FREE_PLAN_BYTES = 500e6;

export async function adminStats(request, env) {
  const secret = env.ADMIN_TOKEN;
  if (typeof secret !== "string" || secret.length < 16) throw new HttpError(404, "Not found");
  const given = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(\S+)$/)?.[1] ?? "";
  if (!(await timingSafeEqualHex(await sha256Hex("tm-admin:" + given), await sha256Hex("tm-admin:" + secret)))) {
    throw new HttpError(401, "Wrong admin token");
  }
  const now = Date.now();
  const since = (days) => now - days * DAY_MS;
  const bucket = (col) => env.DB.prepare(
    `SELECT CAST(${col} / ? AS INTEGER) AS d, COUNT(*) AS n FROM profiles WHERE ${col} > ? GROUP BY d`,
  ).bind(DAY_MS, since(STATS_DAYS));
  // All in one question to the database.
  const [totals, created, updated, hiscores, blocked, cleanup, history] = await env.DB.batch([env.DB.prepare(
    `SELECT COUNT(*) AS total,
       COALESCE(SUM(public), 0) AS public_profiles,
       COALESCE(SUM(goals != '[]'), 0) AS with_goals,
       COALESCE(SUM(picks IS NOT NULL), 0) AS with_picks,
       (SELECT COUNT(*) FROM upload_flags) AS flagged,
       COALESCE(SUM(updated_at - created_at > ?), 0) AS came_back,
       COALESCE(SUM(created_at > ?), 0) AS new_1, COALESCE(SUM(created_at > ?), 0) AS new_7, COALESCE(SUM(created_at > ?), 0) AS new_30,
       COALESCE(SUM(updated_at > ?), 0) AS active_1, COALESCE(SUM(updated_at > ?), 0) AS active_7, COALESCE(SUM(updated_at > ?), 0) AS active_30
     FROM profiles`,
  ).bind(DAY_MS, since(1), since(7), since(30), since(1), since(7), since(30)),
  bucket("created_at"),
  bucket("updated_at"),
  env.DB.prepare("SELECT COUNT(*) AS ever, COALESCE(SUM(joined), 0) AS joined, COALESCE(SUM(listed), 0) AS listed FROM hiscores"),
  env.DB.prepare("SELECT COUNT(DISTINCT name_key) AS n FROM name_blocks"),
  env.DB.prepare("SELECT at FROM service_times WHERE what = 'cleanup'"),
  savedDays(env)]);
  const t = totals.results[0];
  const byDay = (r) => new Map(r.results.map((x) => [x.d, x.n]));
  const made = byDay(created), last = byDay(updated);
  const cleanedAt = cleanup.results[0]?.at ?? null;
  const today = Math.floor(now / DAY_MS);
  const perDay = [];
  for (let d = today - STATS_DAYS + 1; d <= today; d++) {
    perDay.push({ day: utcDay(d * DAY_MS), newProfiles: made.get(d) ?? 0, lastUpload: last.get(d) ?? 0 });
  }
  return json({
    generatedAt: now,
    total: t.total, publicProfiles: t.public_profiles, withGoals: t.with_goals, withPicks: t.with_picks, flagged: t.flagged,
    returning: t.came_back,
    newProfiles: { d1: t.new_1, d7: t.new_7, d30: t.new_30 },
    active: { d1: t.active_1, d7: t.active_7, d30: t.active_30 },
    perDay,
    hiscores: { ...hiscores.results[0], blockedNames: blocked.results[0].n },
    service: {
      commit: env.COMMIT ?? null,
      cleanup: cleanedAt !== null && now - cleanedAt < CLEANUP_LATE_MS, lastCleanUp: cleanedAt,
      databaseBytes: totals.meta?.size_after ?? null, databaseLimit: FREE_PLAN_BYTES,
    },
    history: history.results.reverse(),
  });
}
