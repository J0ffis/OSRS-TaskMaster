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

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PREFIX = "sample-hiscore-"; // + 7 digits: as long as a real id (22)
const COUNT = 60;

/** The made-up players: { id, name, pts, tasks, ever, open }. `ever`: the
 * All-time { pts, tasks }. `open`: has a public profile to click. */
export function players() {
  const list = [];
  // Never fewer tasks than they did with TaskMaster, and an order of its own.
  const ever = (n) => { const tasks = 130 + ((n * 53) % 700); return { tasks, pts: tasks * 20 + ((n * 97) % 1_000) }; };
  for (let n = 1; n <= COUNT; n++) {
    // Many small tasks or a few big ones, so Points and Tasks done rank them differently.
    const tasks = 3 + ((n * 37) % 118);
    list.push({ n, name: `Sample ${String(n).padStart(2, "0")}`, tasks, pts: tasks * (5 + ((n * 23) % 71)), ever: ever(n), open: n % 3 === 0 });
  }
  const set = (n, values) => Object.assign(list[n - 1], values);
  set(1, { pts: 184_250, tasks: 1_460, ever: { pts: 38_605, tasks: 1_462 } });           // a very large total
  set(2, { name: "Sample WWWWW", open: true });      // 12 wide letters, the longest a name can be
  set(10, { pts: 2_400, tasks: 48 });                // two the same in both
  set(11, { pts: 2_400, tasks: 48 });
  set(20, { pts: 1_500, tasks: 30 });                // the same points, not the same tasks
  set(21, { pts: 1_500, tasks: 75 });
  set(60, { pts: 0, tasks: 0 });                     // joined, nothing finished yet: only on All-time
  return list.map(({ n, ...p }) => ({ id: PREFIX + String(n).padStart(7, "0"), ...p }));
}

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const MINE = `LIKE '${PREFIX}%'`;

export function clearSql() {
  return ["hiscore_tasks", "hiscore_alltime", "hiscores", "profiles"].map((t) => `DELETE FROM ${t} WHERE id ${MINE};`).join("\n");
}

export function fillSql(now = Date.now()) {
  // Public ones open the website's own made-up account under their name; nobody can open the rest.
  const sample = JSON.stringify(JSON.parse(readFileSync(join(sync, "..", "web", "samples", "main.json"), "utf8")));
  const profile = (p) => (p.open ? "" : JSON.stringify({ schema: 1, player: { name: p.name }, skills: {} }));
  const sql = [clearSql()];
  for (const p of players()) {
    sql.push(`INSERT INTO profiles (id, edit_hash, name, name_key, public, profile, created_at, updated_at) VALUES (${q(p.id)}, 'sample', ${q(p.name)}, ${q(p.name.toLowerCase())}, ${p.open ? 1 : 0}, ${q(profile(p))}, ${now}, ${now});`);
    sql.push(`INSERT INTO hiscores (id, name_key, joined, listed) VALUES (${q(p.id)}, ${q(p.name.toLowerCase())}, 1, 1);`);
    sql.push(`INSERT INTO hiscore_alltime (id, pts, tasks) VALUES (${q(p.id)}, ${p.ever.pts}, ${p.ever.tasks});`);
    if (p.tasks) {
      // One row per task, adding up to the total.
      const each = Math.floor(p.pts / p.tasks), over = p.pts % p.tasks;
      sql.push(`WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < ${p.tasks}) INSERT INTO hiscore_tasks (id, task, pts) SELECT ${q(p.id)}, 'sample:' || n, ${each} + (n <= ${over}) FROM t;`);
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
    // The tables first, for a database made before the hiscores.
    writeFileSync(file, `${readFileSync(join(sync, "schema.sql"), "utf8")}\n${clear ? clearSql() : fillSql()}\n`);
    const r = spawnSync(process.execPath, [join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), ...wranglerArgs(file, persist)],
      { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" });
    if (r.status !== 0) { console.error(`${r.stdout ?? ""}\n${r.stderr ?? ""}`); return 1; }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(clear ? "The made-up players are off the local hiscores."
    : `${COUNT} made-up players are on the local hiscores: http://127.0.0.1:8790/hiscores.html (while Local-TaskMaster Testing.bat runs)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
