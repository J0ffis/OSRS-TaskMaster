// The hourly clean-up (the cron in wrangler.toml): deletes a profile, with its goals and picks, once
// nothing has been uploaded to it for three months. The hiscores record (hiscores, hiscore_tasks,
// hiscore_alltime) is never deleted here: the player stays on the lists, without a link, and carries on
// from the same points if they upload again.

const DAY_MS = 24 * 3600_000;
/** Three months, as the longest three can be: nobody loses a profile earlier than they were told. */
export const KEEP_PROFILE_MS = 92 * DAY_MS;
/** It runs every hour: something is wrong after this long without. */
export const CLEANUP_LATE_MS = 3 * 3600_000;
const BATCH = 25;       // profiles per batch: each can hold most of a megabyte
const MAX_BATCHES = 15; // per run, well inside what one run may do on the free plan; the next hour goes on

/** Returns how many profiles were deleted. Safe to run again at any time. */
export async function cleanUp(env, now) {
  const due = "SELECT id FROM profiles WHERE updated_at < ?1 ORDER BY updated_at, id LIMIT ?2";
  const before = now - KEEP_PROFILE_MS;
  let deleted = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    // One batch is one transaction: the name is kept for the hiscores and the profile deleted, or neither.
    const [, , gone] = await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO hiscore_names (id, name, account_tag, updated_at)
         SELECT p.id, p.name, p.account_tag, p.updated_at FROM profiles p JOIN hiscores h ON h.id = p.id
         WHERE h.listed = 1 AND p.id IN (${due})`,
      ).bind(before, BATCH),
      env.DB.prepare(`DELETE FROM upload_flags WHERE id IN (${due})`).bind(before, BATCH),
      env.DB.prepare(`DELETE FROM profiles WHERE id IN (${due})`).bind(before, BATCH),
    ]);
    const n = gone.meta?.changes ?? 0;
    deleted += n;
    if (n < BATCH) break;
  }
  await env.DB.prepare("DELETE FROM new_profiles WHERE ends <= ?").bind(now).run();
  // Last, so a run that failed on the way doesn't count.
  await env.DB.prepare("INSERT OR REPLACE INTO service_times (what, at) VALUES ('cleanup', ?)").bind(now).run();
  return deleted;
}

/** When the clean-up last finished (or the table was made, before the first one); null when neither. */
export const lastCleanUp = async (env) => (await env.DB.prepare("SELECT at FROM service_times WHERE what = 'cleanup'").first())?.at ?? null;
