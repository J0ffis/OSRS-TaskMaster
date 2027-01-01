// One row of totals a day (daily_totals), so the owner's usage page can show whether TaskMaster is growing:
// a profile only keeps the time of its last upload, so the past can't be counted afterwards.
// Numbers only, nothing about any one player.

const DAY_MS = 24 * 3600_000;
/** How many of the saved days the usage page gets. */
export const DAYS_SHOWN = 90;

export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Save today's row if there is none yet. The hourly cron calls it, so that is the first run after midnight
 * UTC, or a later one if that failed. Reads little: the counts come from indexes, and only profiles uploaded
 * to in the last day are opened (a new one is always one of those).
 */
export async function saveDailyTotals(env, now) {
  const day = utcDay(now);
  if (await env.DB.prepare("SELECT 1 FROM daily_totals WHERE day = ?").bind(day).first()) return false;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO daily_totals (day, total, new, uploaded, listed) SELECT ?1,
       (SELECT COUNT(*) FROM profiles),
       (SELECT COUNT(*) FROM profiles WHERE updated_at > ?2 AND created_at > ?2),
       (SELECT COUNT(*) FROM profiles WHERE updated_at > ?2),
       (SELECT COUNT(*) FROM hiscores WHERE listed = 1)`,
  ).bind(day, now - DAY_MS).run();
  return true;
}

/** The query for the saved days, newest first. */
export const savedDays = (env) => env.DB.prepare(
  "SELECT day, total, new AS newProfiles, uploaded, listed FROM daily_totals ORDER BY day DESC LIMIT ?",
).bind(DAYS_SHOWN);
