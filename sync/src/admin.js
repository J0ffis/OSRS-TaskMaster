// The owner's usage numbers.

import { HttpError, json } from "./http.js";
import { sha256Hex, timingSafeEqualHex } from "./keys.js";

/**
 * The owner's usage numbers: counts only. No names, ids, goals or profile contents ever leave the
 * database through this. Guarded by the ADMIN_TOKEN secret (`npx wrangler secret put ADMIN_TOKEN`);
 * with no secret set, or a short one, the route doesn't exist (404). Days are UTC. "Last upload"
 * is each profile's most recent upload, so the per-day series shows when profiles were last
 * active, not every upload ever made (the service keeps no history, on purpose).
 */
const DAY_MS = 24 * 3600 * 1000;
const STATS_DAYS = 30;

export async function adminStats(request, env) {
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
