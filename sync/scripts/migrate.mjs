// Brings a database up to date: runs the numbered files in migrations/ that it hasn't had yet, in order,
// each once. The database remembers which ones in its own table (d1_migrations).
//
//   node scripts/migrate.mjs --remote                        the live database (npm run db:remote; npm run deploy
//                                                            does it first). Prints the way back before a change.
//   node scripts/migrate.mjs --local [--persist-to <folder>] the test database (npm run db:local)
//
// How to write the next one: README.md, "Changing the database".

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const remote = args[0] === "--remote";
const persist = args[1] === "--persist-to" && args[2] ? args.slice(1, 3) : [];
if (!(remote ? args.length === 1 : args[0] === "--local" && args.length === 1 + persist.length)) {
  console.error("Usage: node scripts/migrate.mjs --remote | --local [--persist-to <folder>]");
  process.exit(2);
}

function d1(...command) {
  const r = spawnSync(process.execPath, [join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", ...command],
    { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`${r.stdout ?? ""}\n${r.stderr ?? ""}`);
    console.error("The database steps didn't finish.");
    process.exit(1);
  }
  return r.stdout;
}

const where = [args[0], ...persist];
if (remote) {
  const waiting = [...new Set(d1("migrations", "list", "taskmaster", ...where).match(/\b\d{4}_[\w-]+\.sql\b/g) ?? [])];
  if (!waiting.length) { console.log("The database is up to date."); process.exit(0); }
  const bookmark = d1("time-travel", "info", "taskmaster").match(/[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}/)?.[0];
  if (!bookmark) { console.error("Couldn't note the way back, so nothing was changed."); process.exit(1); }
  console.log(`Database steps to run: ${waiting.join(", ")}\nThe way back (README.md, "Restoring the database"): bookmark ${bookmark}`);
}
d1("migrations", "apply", "taskmaster", ...where, "--force");
console.log("The database is up to date.");
