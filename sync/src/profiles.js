// Reading a profile: the owner's own page gets everything, anyone else what visitors see.

import { goalsWithoutBank } from "./bank.js";
import { badgeRank } from "./hiscores.js";
import { HttpError, jsonText } from "./http.js";
import { ID_RE, NAME_RE, isOwner, normName } from "./keys.js";

/** What the owner chose to show, from their saved view: the hiscores badge and the league trophies. */
const SHOWN = "json_extract(picks, '$.view.showcase.hiscore') AS badge, json_extract(picks, '$.view.leagueBadges') AS badges";
/**
 * The profile without what only its owner is shown: when each Slayer task was finished (which would show
 * when the player is online), the supply counts, and the league trophies, which come apart so that only
 * the chosen ones go back in (profileResponse). Done by the database: a visit then costs no parsing here.
 */
const FOR_VISITORS = "json_remove(profile, '$.supplies', '$.slayer.finished', '$.leagueTrophies') AS profile, profile -> '$.leagueTrophies' AS trophies";

export async function readById(request, env, id) {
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

export async function readPublic(env, name) {
  if (!NAME_RE.test(name)) throw new HttpError(404, "No public profile with that name");
  const row = await env.DB.prepare(`SELECT id, public, updated_at, ${FOR_VISITORS}, goals, picks_at, ${SHOWN} FROM profiles WHERE name_key = ? AND public = 1 ORDER BY updated_at DESC LIMIT 1`)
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
