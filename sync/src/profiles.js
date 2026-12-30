// Reading a profile: the owner's own page gets everything, anyone else what visitors see.

import { HAS_BANK, goalsWithoutBank } from "./bank.js";
import { badgeRank } from "./hiscores.js";
import { HttpError, json, jsonText } from "./http.js";
import { ID_RE, NAME_RE, isOwner, normName, sha256Hex } from "./keys.js";

/** What the owner chose to show, from their saved view: the hiscores badge and the league trophies. */
const SHOWN = "json_extract(picks, '$.view.showcase.hiscore') AS badge, json_extract(picks, '$.view.leagueBadges') AS badges";
/**
 * The profile without what only its owner is shown: when each Slayer task was finished (which would show
 * when the player is online), the supply counts, and the league trophies, which come apart so that only
 * the chosen ones go back in (profileResponse). Done by the database: a visit then costs no parsing here.
 */
const FOR_VISITORS = "json_remove(profile, '$.supplies', '$.slayer.finished', '$.leagueTrophies') AS profile, profile -> '$.leagueTrophies' AS trophies";

/** What markOf needs besides the plain columns: whether there are bank counts, and the player's place on the hiscores (2 joined, 3 listed too). */
const MARKED = `${HAS_BANK} AS bank, (SELECT h.joined * 2 + h.listed FROM hiscores h WHERE h.id = profiles.id) AS ranked`;
/**
 * What a page can send back (?known=) to be told "nothing new" instead of the whole profile again: a hash of
 * everything a change to the profile, its goals, its picks or its settings touches. The owner's and a visitor's
 * always differ, and a visitor's is made only from what visitors are sent, so it gives nothing else away.
 */
async function markOf(row, owner) {
  const goals = JSON.parse(row.goals || "[]");
  const parts = owner ? ["owner", row.bank, row.ranked, goals] : ["visitor", !!row.badge && row.ranked === 3, goalsWithoutBank(goals)];
  return (await sha256Hex(JSON.stringify([row.id, row.public, row.updated_at, row.picks_at, ...parts]))).slice(0, 32);
}

/** Whether the page asking still has the latest. The database is asked every time, so a delete, reset links or a switched-off setting count at once. */
async function nothingNew(request, env, id, known) {
  const row = await env.DB.prepare(`SELECT id, public, updated_at, goals, picks_at, edit_hash, ${MARKED}, ${SHOWN} FROM profiles WHERE id = ?`).bind(id).first();
  return !!row && known === await markOf(row, await isOwner(request, row.edit_hash));
}

export async function readById(request, env, id, known = null) {
  if (!ID_RE.test(id)) throw new HttpError(404, "No profile here");
  if (known && await nothingNew(request, env, id, known)) return json({ unchanged: true });
  const read = async (all) => {
    const row = await env.DB.prepare(`SELECT id, public, updated_at, ${all ? "profile" : FOR_VISITORS}, goals, picks_at, edit_hash, ${MARKED}, ${SHOWN} FROM profiles WHERE id = ?`).bind(id).first();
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

export async function readPublic(env, name) {
  if (!NAME_RE.test(name)) throw new HttpError(404, "No public profile with that name");
  const row = await env.DB.prepare(`SELECT id, public, updated_at, ${FOR_VISITORS}, goals, picks_at, ${MARKED}, ${SHOWN} FROM profiles WHERE name_key = ? AND public = 1 ORDER BY updated_at DESC LIMIT 1`)
    .bind(normName(name)).first();
  if (!row) throw new HttpError(404, "No public profile with that name");
  return profileResponse(row, await badgeRank(env, row, false));
}

/** What FOR_VISITORS read, with the league trophies the owner chose to show (`badges`: those leagues, as JSON). */
function withChosenTrophies({ profile, trophies, badges }) {
  if (!trophies || !badges) return profile;
  const chosen = new Set(JSON.parse(badges)), all = JSON.parse(trophies);
  const shown = Array.isArray(all) ? all.filter((t) => chosen.has(t?.league)) : []; // older rows hold what was sent
  return shown.length ? `{"leagueTrophies":${JSON.stringify(shown)},${profile.slice(1)}` : profile;
}

async function profileResponse(row, hiscore, owner = false) {
  const goals = JSON.parse(row.goals || "[]");
  const rest = JSON.stringify({
    id: row.id,
    public: row.public === 1,
    updatedAt: row.updated_at,
    goals: owner ? goals : goalsWithoutBank(goals),
    // When the website last saved picks for this profile (null: none yet, e.g. after Delete my
    // uploaded data or on a fresh database), so a browser that sent the same list before sends it again.
    picksAt: row.picks_at ?? null,
    mark: await markOf(row, owner),
    ...(hiscore ? { hiscore } : {}),
  });
  // The profile is already JSON (up to 600 KB): it goes into the reply as it is, not parsed and
  // written out again, which would cost CPU on every read.
  return jsonText(`${rest.slice(0, -1)},"profile":${owner ? row.profile : withChosenTrophies(row)}}`, 200);
}
