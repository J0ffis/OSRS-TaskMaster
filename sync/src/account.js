// What else the plugin does with its upload key: delete everything, switch Automatic upload off, reset links.

import { HAS_BANK, MAY_HOLD_BANK, withoutOldBank } from "./bank.js";
import { HttpError, json, readBody } from "./http.js";
import { KEY_RE, bearer, deriveIds } from "./keys.js";

/** Every table with something about a player, under their profile id (and name_blocks, which a delete leaves). */
const PLAYER_TABLES = ["profiles", "hiscores", "hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags"];

export async function remove(request, env) {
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
export async function switchedOff(request, env) {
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
export async function rotate(request, env) {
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
