// The opt-in hiscores: what an upload finished, a player's ranks, and the lists.

import { json } from "./http.js";
import { NAME_RE, normName, requireEditToken } from "./keys.js";
import { logWasRead, storedProgress } from "./progress.js";
import { finishedTasks, isDone, listedTasks } from "./tasks.js";

export const BLOCKED_HELP = "If it's your name, write to reports@taskmasterhq.app.";

/** What newlyFinished needs, read by the upload with everything else. */
export const LISTED = "SELECT picks, goals FROM profiles WHERE id = ?";
export const NOTED = "SELECT task, pts FROM hiscore_tasks WHERE id = ?";

/**
 * Tasks TaskMaster listed for this player that the new profile shows finished, not yet noted:
 * [[task, points]]. One counts only if the last upload showed it unfinished while the player had
 * joined; otherwise it's noted with 0 points, so old progress (or a goal set for something already
 * done) never counts. Nor does a collection log the last upload hadn't read (logWasRead). Of the last
 * profile, only what those tasks need is read (progress.js), and only when there are any. `progress`: what the new profile shows.
 * `finished`: those tasks; `paid`: the ones noted before, with their points. Both [[task, points]].
 * `saved`, `noted`: what LISTED and NOTED read. `wasJoined`: at the last upload. With only a hiscores record (the
 * clean-up deleted the profile) nothing is newly finished, but what was paid before still counts.
 */
export async function newlyFinished(env, id, profile, progress, { saved, noted, wasJoined }) {
  const paid = noted.map((r) => [r.task, r.pts]);
  if (!saved?.picks) return { finished: [], paid };
  const listed = listedTasks(JSON.parse(saved.picks), JSON.parse(saved.goals || "[]"));
  const done = finishedTasks(listed, profile, progress);
  for (const r of noted) done.delete(r.task);
  if (!done.size) return { finished: [], paid };
  if (!wasJoined) return { finished: [...done.keys()].map((task) => [task, 0]), paid };
  const before = await storedProgress(env, id, done.keys());
  const read = {};
  const isNew = (task) => {
    const kind = task.slice(0, task.indexOf(":"));
    return !isDone(task, before) && (read[kind] ??= logWasRead(kind, before, progress));
  };
  return { finished: [...done].map(([task, pts]) => [task, isNew(task) ? pts : 0]), paid };
}

/**
 * In SQL, for an upload's writes that come before the profile's own: only if it isn't too soon after the last
 * one. ?1 is the profile's id, ?2 the time the last one has to be at or before.
 */
export const GOES_IN = "NOT EXISTS (SELECT 1 FROM profiles WHERE id = ?1 AND updated_at > ?2)";

/** The writes that note the finished tasks and the totals, and the All-time ones (`ever`, null to leave them). */
export function hiscoreWrites(env, { id, cutoff, nameKey, joined, listed, finished, ever }) {
  const write = (sql, ...values) => env.DB.prepare(sql).bind(id, cutoff, ...values);
  // Points already earned are kept for if they join again; Delete my uploaded data removes them.
  if (!joined) return [write(`UPDATE hiscores SET joined = 0, listed = 0 WHERE id = ?1 AND joined = 1 AND ${GOES_IN}`)];
  return [
    ...(finished.length ? [write(
      `INSERT OR IGNORE INTO hiscore_tasks (id, task, pts)
       SELECT ?1, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?3) WHERE ${GOES_IN}`, JSON.stringify(finished))] : []),
    write(
      `INSERT INTO hiscores (id, name_key, joined, listed) SELECT ?1, ?3, 1, ?4 WHERE ${GOES_IN}
       ON CONFLICT(id) DO UPDATE SET name_key = excluded.name_key, joined = 1, listed = excluded.listed`, nameKey, listed ? 1 : 0),
    ...(finished.length ? [write(
      `UPDATE hiscores SET (pts, tasks) = (SELECT COALESCE(SUM(pts), 0), COUNT(*) FROM hiscore_tasks WHERE id = ?1 AND pts > 0) WHERE id = ?1 AND ${GOES_IN}`)] : []),
    // The All-time tab: only written when it changed.
    ...(ever ? [write(
      `INSERT INTO hiscore_alltime (id, pts, tasks) SELECT ?1, ?3, ?4 WHERE ${GOES_IN}
       ON CONFLICT(id) DO UPDATE SET pts = excluded.pts, tasks = excluded.tasks
         WHERE hiscore_alltime.pts != excluded.pts OR hiscore_alltime.tasks != excluded.tasks`, ever.pts, ever.tasks)] : []),
  ];
}

/** The player's points now, and their rank: read after hiscoreWrites. */
export const OWN_TOTALS = "SELECT pts, tasks, (SELECT COUNT(*) + 1 FROM hiscores o WHERE o.listed = 1 AND o.pts > h.pts) AS rank FROM hiscores h WHERE id = ?";

/** The upload reply's `hiscore` part. `me`: what OWN_TOTALS read; `flag`: why this upload counts for nothing (plausible.js), or null. */
export function hiscoreReply(me, { listed, blocked, flag }) {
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
export const HISCORE_LISTS = ["alltime", "pts", "tasks"];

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
export async function readOwnRanks(request, env, id) {
  await requireEditToken(request, env, id);
  return json(await hiscoreRanks(env, id, HISCORE_LISTS));
}

/**
 * The `hiscore` part of a profile: the rank on the list the owner's badge shows (row.badge, from
 * their saved showcase). The owner also gets `state`, so the page can say how to join. Visitors get
 * it only while there is a badge to show, and never why there isn't one.
 */
export async function badgeRank(env, row, owner) {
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
export async function readHiscores(env, params) {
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
