// Fills the hiscores on this PC with made-up players, to see the page with something on it.
//
//   npm run sample-hiscores          add them (again: replaces them)
//   npm run sample-hiscores:clear    take them off
//
// Only ever the local test database (the one Local-TaskMaster Testing.bat uses): made-up players
// must never reach the live service, so there is no option for it. --persist-to <folder> points
// at a scratch database instead (the tests do). The service can be running meanwhile. Every row
// it adds has an id starting with PREFIX, and those are the only rows it changes or removes.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MILESTONES } from "../../web/knowledge-base.js";
import { POINTS, taskPoints } from "../../web/points.js";
import { allTime, finishedEver } from "../src/alltime.js";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PREFIX = "sample-hiscore-"; // + 7 digits: as long as a real id (22)
const COUNT = 60;

const account = () => JSON.parse(readFileSync(join(sync, "..", "web", "samples", "main.json"), "utf8"));

/** Every task there is to finish: [[key, points]]. `game`: what All-time reads from a profile. `rest`: only TaskMaster gives it. */
function everyTask() {
  const p = account();
  for (const x of p.quests) x.state = "FINISHED";
  for (const region of Object.values(p.diaries)) for (const tier of Object.keys(region)) region[tier] = true;
  for (const t of p.combatAchievements.tasks) t.done = true;
  p.combatAchievements.points = p.combatAchievements.thresholds.Grandmaster;
  p.collectionLog.obtained = 5_000;
  const rest = new Map();
  const add = (key, about) => rest.set(key, taskPoints(key, about));
  for (const skill of Object.keys(p.skills).filter((x) => x !== "overall")) {
    for (const level of MILESTONES) add(`lvl:${skill}:${level}`);
    for (const xp of Object.keys(POINTS.xp)) add(`xp:${skill}:${xp}`);
  }
  for (const [page, { items }] of Object.entries(p.collectionLog.pages)) {
    add(`clogpage:${page}`, { slots: items.length });
    // Real ones go by the drop rate; here, by the item's number.
    for (const { id } of items) add(`clog:${id}`, { effort: ["Quick", "Medium", "Long"][id % 3] });
  }
  return { game: [...finishedEver(p)], rest: [...rest] };
}

/**
 * The made-up players: { id, name, paid, pts, tasks, ever, open }. Each has finished some of the
 * tasks above, some of them with TaskMaster (`paid`: [[key, points]]), and the totals follow from
 * that by the service's own rules. `ever`: the All-time { pts, tasks }. `open`: has a public profile.
 */
export function players() {
  const { game, rest } = everyTask();
  const list = [];
  // The same picks every run: does player n have task i, for a share of the tasks in 1000?
  const has = (n, i, salt, share) => ((n * 7919 + i * 104_729 + salt * 15_485_863) % 100_003) % 1_000 < share;
  for (let n = 1; n <= COUNT; n++) {
    const done = game.filter((_, i) => has(n, i, 1, 80 + ((n * 137) % 800)));
    // Many small tasks or a few big ones, so Points and Tasks done rank them differently.
    const small = n % 2 === 0;
    const paid = [...done.filter((_, i) => has(n, i, 2, 20 + ((n * 61) % 90))),
      ...rest.filter(([, pts], i) => (small ? pts <= 25 : pts >= 40) && has(n, i, 3, 4 + ((n * 29) % 50)))];
    list.push({ n, name: `Sample ${String(n).padStart(2, "0")}`, done, paid, open: n % 3 === 0 });
  }
  const set = (n, values) => Object.assign(list[n - 1], values);
  const worth = (pts, count) => rest.filter((t) => t[1] === pts).slice(0, count);
  set(1, { done: game, paid: [...game, ...rest] });       // the most there is: all of it, with TaskMaster
  set(2, { name: "Sample WWWWW", open: true });            // 12 wide letters, the longest a name can be
  set(11, { done: list[9].done, paid: list[9].paid });     // the same as 10 on every tab
  set(20, { paid: worth(75, 20) });                        // the same points, not the same tasks
  set(21, { paid: worth(25, 60) });
  set(60, { paid: [] });                                   // joined, nothing finished since: only on All-time
  return list.map(({ n, done, ...p }) => ({
    id: PREFIX + String(n).padStart(7, "0"), ...p, pts: p.paid.reduce((sum, t) => sum + t[1], 0), tasks: p.paid.length, ever: allTime(new Map(done), p.paid),
  }));
}

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const MINE = `LIKE '${PREFIX}%'`;

export function clearSql() {
  return ["hiscore_tasks", "hiscore_alltime", "hiscore_names", "hiscores", "profiles"].map((t) => `DELETE FROM ${t} WHERE id ${MINE};`).join("\n");
}

export function fillSql(now = Date.now()) {
  // Public ones open the website's own made-up account under their name; nobody can open the rest.
  const sample = JSON.stringify(account());
  const profile = (p) => (p.open ? "" : JSON.stringify({ schema: 1, player: { name: p.name }, skills: {} }));
  // Three of the public ones have a showcase with a hiscores badge, a different one each.
  const badge = { 3: "alltime", 6: "pts", 9: "tasks" };
  const picks = (p) => {
    const hiscore = badge[Number(p.id.slice(PREFIX.length))];
    return hiscore ? q(JSON.stringify({ tiers: {}, filters: "", view: { style: "balanced", off: [], content: {}, hidden: [], showcase: { boss: "Vorkath", quest: "Dragon Slayer II", skill: "slayer", hiscore } }, route: null, goalPts: {} })) : "NULL";
  };
  const sql = [clearSql()];
  for (const p of players()) {
    sql.push(`INSERT INTO profiles (id, edit_hash, name, name_key, public, profile, picks, created_at, updated_at) VALUES (${q(p.id)}, 'sample', ${q(p.name)}, ${q(p.name.toLowerCase())}, ${p.open ? 1 : 0}, ${q(profile(p))}, ${picks(p)}, ${now}, ${now});`);
    sql.push(`INSERT INTO hiscores (id, name_key, joined, listed) VALUES (${q(p.id)}, ${q(p.name.toLowerCase())}, 1, 1);`);
    sql.push(`INSERT INTO hiscore_alltime (id, pts, tasks) VALUES (${q(p.id)}, ${p.ever.pts}, ${p.ever.tasks});`);
    // Also in pieces, for the same limit as the account below.
    for (let i = 0; i < p.paid.length; i += 1_000) {
      sql.push(`INSERT INTO hiscore_tasks (id, task, pts) SELECT ${q(p.id)}, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(${q(JSON.stringify(p.paid.slice(i, i + 1_000)))});`);
    }
  }
  // The account goes in by pieces, because D1 takes at most 100 KB per statement.
  for (let i = 0; i < sample.length; i += 60_000) {
    sql.push(`UPDATE profiles SET profile = profile || ${q(sample.slice(i, i + 60_000))} WHERE public = 1 AND id ${MINE};`);
  }
  sql.push(`UPDATE profiles SET profile = json_set(profile, '$.player.name', name, '$.syncedAt', ${now}) WHERE public = 1 AND id ${MINE};`);
  // The totals come from the tasks, the way the service works them out.
  sql.push(`UPDATE hiscores SET (pts, tasks) = (SELECT COALESCE(SUM(t.pts), 0), COUNT(*) FROM hiscore_tasks t WHERE t.id = hiscores.id AND t.pts > 0) WHERE id ${MINE};`);
  return sql.join("\n");
}

/** What wrangler is run with: always the local database. */
export function wranglerArgs(file, persist = join(sync, ".wrangler", "state")) {
  return ["d1", "execute", "taskmaster", "--local", "--persist-to", persist, `--file=${file}`];
}

function main(args) {
  const usage = (why) => { console.error(`${why}\nUsage: node scripts/sample-hiscores.mjs [--clear] [--persist-to <folder>]`); return 2; };
  let clear = false, persist;
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--remote")) return usage("Made-up players only go in the local test database, never the live one.");
    if (args[i] === "--clear") clear = true;
    else if (args[i] === "--persist-to" && args[i + 1] && !args[i + 1].startsWith("--")) persist = args[++i];
    else return usage(`Unknown option: ${args[i]}`);
  }
  const dir = mkdtempSync(join(tmpdir(), "taskmaster-sample-"));
  try {
    const file = join(dir, "sample.sql");
    writeFileSync(file, clear ? clearSql() : fillSql());
    const options = { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" };
    // The tables first, for a database made before the hiscores.
    for (const command of [[join(sync, "scripts", "migrate.mjs"), "--local", ...(persist ? ["--persist-to", persist] : [])],
      [join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), ...wranglerArgs(file, persist)]]) {
      const r = spawnSync(process.execPath, command, options);
      if (r.status !== 0) { console.error(`${r.stdout ?? ""}\n${r.stderr ?? ""}`); return 1; }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(clear ? "The made-up players are off the local hiscores."
    : `${COUNT} made-up players are on the local hiscores: http://127.0.0.1:8790/hiscores.html (while Local-TaskMaster Testing.bat runs)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
