// PUT /v1/profile: checks an uploaded profile, stores it, settles who may show the name, and has the
// hiscores count what it finished (hiscores.js).
//
// Each question to the database takes a while when the player is far from it, so everything is read in one go and
// written in one go. The writes are one transaction: an upload that is refused or fails halfway changes nothing.

import { cleanProfile } from "../../web/clean-profile.js";
import { allTime, finishedEver } from "./alltime.js";
import { MAY_HOLD_BANK, withoutOldBank } from "./bank.js";
import { BLOCKED_HELP, GOES_IN, LISTED, NOTED, OWN_TOTALS, hiscoreReply, hiscoreWrites, newlyFinished } from "./hiscores.js";
import { HttpError, json, readBody } from "./http.js";
import { bearer, deriveIds, normName, sha256Hex } from "./keys.js";
import { countNewProfile } from "./limits.js";
import { implausible } from "./plausible.js";
import { progressOf } from "./progress.js";

// About twice the largest a real one gets: 297 KB on 2026-12-29, with every quest, combat task, log slot,
// kill count, timed pace and supply filled in (real full accounts are around 250 KB).
const MAX_PROFILE_BYTES = 600_000;
const MIN_UPLOAD_GAP_MS = 30_000;            // uploads closer together than this are refused (429, Retry-After)
const NAME_HOLD_MS = 30 * 24 * 3600 * 1000;  // a public name stays with its account this long after its last upload

export async function upload(request, env) {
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
  // A league account has its main account's name, which keeps the public name: leagues stay link-only.
  let isPublic = body.public === true && !league;

  // An upload without bank counts (the option is off, or was never on) also takes out what earlier
  // counts left in the goals and picks. They are only read when there may be something to take out.
  const clean = !profile.supplies;
  // Joined the hiscores: the last upload's levels and XP too, to compare with, and what newlyFinished needs.
  const found = await readAll(env, {
    existing: env.DB.prepare(
      `SELECT updated_at, picks_at, ${joined ? "json_extract(profile, '$.skills')" : "NULL"} AS skills, ${clean ? `CASE WHEN ${MAY_HOLD_BANK} THEN goals END AS goals, CASE WHEN ${MAY_HOLD_BANK} THEN picks END AS picks` : "NULL AS goals, NULL AS picks"} FROM profiles WHERE id = ?`,
    ).bind(id),
    record: env.DB.prepare("SELECT joined FROM hiscores WHERE id = ?").bind(id),
    ...(isPublic || joined ? nameReads(env, { id, nameKey, accountTag }) : {}),
    ...(joined ? { saved: env.DB.prepare(LISTED).bind(id), noted: env.DB.prepare(NOTED).bind(id) } : {}),
  });
  const existing = found.existing[0];
  // Too soon: refused, not quietly dropped, so the plugin sends it again when Retry-After says.
  // (A dropped one used to leave an older profile here while the plugin said "Uploaded", and a
  // "Show my profile publicly" switched on right after another upload never took effect.)
  if (existing && now - existing.updated_at < MIN_UPLOAD_GAP_MS) {
    return tooSoon(Math.max(1, Math.ceil((MIN_UPLOAD_GAP_MS - (now - existing.updated_at)) / 1000)));
  }

  // Nothing uploaded with this key: a new player, or one whose profile the clean-up deleted. Only the
  // new ones are counted. `reason` lets the plugin say what is going on instead of "busy".
  const known = existing || found.record.length > 0;
  if (!known) {
    const wait = await countNewProfile(env, request, sha256Hex, now);
    if (wait) {
      return json({ error: "Too many new players have uploaded from your internet connection in the last hour. Yours will go through later.", reason: "new-profiles", retryAfter: wait }, 429, { "Retry-After": String(wait) });
    }
  }

  // Public names: one account per name. Another account can take a name only once the
  // current holder hasn't uploaded for NAME_HOLD_MS (e.g. after a name change).
  // The hiscores show the name too, so they follow the same rule, and one covers the other.
  let publicNote = null;
  const refused = isPublic || joined ? nameRefused(found, { accountTag, now }) : null;
  if (isPublic && refused) {
    isPublic = false;
    publicNote = refused === "blocked"
      ? `This name was reported, so your profile can't show it publicly and stays private. ${BLOCKED_HELP}`
      : "Another account is already showing this name publicly, so your profile stays private for now.";
  }
  // Before the write below replaces the last profile: which tasks this upload finishes.
  // One whose XP can't be right finishes nothing, and leaves the All-time total as it was.
  const flag = joined ? implausible(profile.skills, lastSkills(existing)) : null;
  const progress = joined && !flag ? progressOf(profile) : null;
  const { finished, paid } = progress
    ? await newlyFinished(env, id, profile, progress, { saved: found.saved[0], noted: found.noted, wasJoined: found.record[0]?.joined === 1 }) : { finished: [] };

  // The gap is checked again inside the write (the WHERE below), so two uploads that both passed
  // the read above can't both go through: the second changes no row and is refused like the first. The
  // writes before it ask the same of the same row (GOES_IN), so then they change nothing either.
  const cutoff = now - MIN_UPLOAD_GAP_MS;
  const listed = joined && !refused;
  const cleaning = withoutOldBank(env, id, existing, now, existing?.updated_at); // only while the last upload is still the one read
  const before = [
    ...cleaning.writes,
    ...(refused ? [] : (found.holders ?? []).flatMap((h) => giveUpName(env, id, cutoff, h.id))),
    // Back after the clean-up: the profile has the name again.
    ...(known && !existing ? [env.DB.prepare(`DELETE FROM hiscore_names WHERE id = ?1 AND ${GOES_IN}`).bind(id, cutoff)] : []),
    ...(flag ? [env.DB.prepare(`INSERT INTO upload_flags (id, reason) SELECT ?1, ?3 WHERE ${GOES_IN} ON CONFLICT(id) DO UPDATE SET reason = excluded.reason, n = n + 1`).bind(id, cutoff, flag)] : []),
    ...hiscoreWrites(env, { id, cutoff, nameKey, joined, listed, finished, ever: progress ? allTime(finishedEver(profile, progress), [...paid, ...finished]) : null }),
  ];
  const results = await env.DB.batch([...before, env.DB.prepare(
    `INSERT INTO profiles (id, edit_hash, account_tag, name, name_key, public, profile, goals, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
     ON CONFLICT(id) DO UPDATE SET edit_hash = excluded.edit_hash, account_tag = COALESCE(excluded.account_tag, profiles.account_tag),
       name = excluded.name, name_key = excluded.name_key, public = excluded.public, profile = excluded.profile,
       updated_at = excluded.updated_at
     WHERE profiles.updated_at <= ?`,
  ).bind(id, editHash, accountTag, name, nameKey, isPublic ? 1 : 0, profileJson, now, now, cutoff),
  ...(joined ? [env.DB.prepare(OWN_TOTALS).bind(id)] : [])]);
  if ((results[before.length].meta?.changes ?? 0) === 0) return tooSoon(Math.ceil(MIN_UPLOAD_GAP_MS / 1000));

  const hiscore = joined ? hiscoreReply(results.at(-1).results[0], { listed, blocked: refused === "blocked", flag }) : null;
  // picksAt: when the website last saved its suggestions, so the plugin asks for them only if that
  // changed (one request fewer per upload).
  const newPicks = cleaning.picks && results[0].meta?.changes > 0;
  return json({ ok: true, id, public: isPublic, note: publicNote, hiscore, picksAt: newPicks ? now : existing?.picks_at ?? 0 }, 200);
}

/** Several reads in one go: { name: statement } gives { name: rows }. */
async function readAll(env, reads) {
  const results = await env.DB.batch(Object.values(reads));
  return Object.fromEntries(Object.keys(reads).map((name, i) => [name, results[i].results]));
}

/** The skills the stored profile has, or null (nothing stored, or an odd shape from an older version). */
function lastSkills(existing) {
  try { return JSON.parse(existing?.skills ?? "null"); } catch { return null; }
}

/** What nameRefused needs: whether this name was taken off this player, and who else shows it. */
const nameReads = (env, { id, nameKey, accountTag }) => ({
  blocked: env.DB.prepare("SELECT 1 FROM name_blocks WHERE name_key = ?1 AND (id = ?2 OR account_tag = ?3)").bind(nameKey, id, accountTag),
  holders: env.DB.prepare(
    `SELECT id, account_tag, updated_at FROM profiles WHERE name_key = ?1 AND public = 1 AND id != ?2
     UNION SELECT h.id, COALESCE(p.account_tag, n.account_tag), COALESCE(p.updated_at, n.updated_at, 0)
       FROM hiscores h LEFT JOIN profiles p ON p.id = h.id LEFT JOIN hiscore_names n ON n.id = h.id
       WHERE h.name_key = ?1 AND h.listed = 1 AND h.id != ?2`,
  ).bind(nameKey, id),
});

/**
 * Whether this profile may show its name (public profile or hiscores). If another account shows
 * it, no. Older profiles of the same account, and names held by one that hasn't uploaded for
 * NAME_HOLD_MS, give it up (giveUpName). A holder on the hiscores may have no profile any more (the clean-up);
 * one with neither a profile nor a kept name has nothing to hold the name with.
 * Returns null when it may, "taken", or "blocked": this profile (or another of the same account) was
 * reported for this name and taken off by hand, which nothing but --unblock undoes.
 */
function nameRefused({ blocked, holders }, { accountTag, now }) {
  if (blocked.length) return "blocked";
  const keeps = (h) => !(accountTag && h.account_tag === accountTag) && now - h.updated_at <= NAME_HOLD_MS;
  return holders.some(keeps) ? "taken" : null;
}

/** The writes that take the name off `holder`, if the upload from `id` goes in. */
const giveUpName = (env, id, cutoff, holder) => [
  `UPDATE profiles SET public = 0 WHERE id = ?3 AND ${GOES_IN}`,
  `UPDATE hiscores SET listed = 0 WHERE id = ?3 AND ${GOES_IN}`,
  `DELETE FROM hiscore_names WHERE id = ?3 AND ${GOES_IN}`,
].map((sql) => env.DB.prepare(sql).bind(id, cutoff, holder));

function tooSoon(wait) {
  return json({ error: "Uploaded less than 30 seconds ago. Send it again shortly.", retryAfter: wait }, 429, { "Retry-After": String(wait) });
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
