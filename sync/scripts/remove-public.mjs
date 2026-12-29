// Takes a public profile and its hiscores entry off the service by hand (the service can't check
// that a profile belongs to the name on it, so this is how a report is dealt with: see "Removing a
// public profile" in README.md).
//
//   node scripts/remove-public.mjs "<name>"            hide it from the public name lookup and the
//                                                      hiscores; the owner's private links keep
//                                                      working
//   node scripts/remove-public.mjs "<name>" --delete   delete the profile, goals, picks and points
//
// Default is the deployed database (--remote: needs `wrangler login` first). Add --local to use the
// local test database, and --persist-to <folder> to point at a scratch database (the tests do).
// It prints what it is about to change and then changes it.

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--persist-to");
const del = args.includes("--delete");
const local = args.includes("--local");
const persistAt = args.indexOf("--persist-to");
const persist = persistAt >= 0 ? args[persistAt + 1] : null;

// The same shape the service accepts for a player name (src/index.js), so nothing else can end up
// in the SQL below, and the same normalisation (normName there).
if (!name || !/^[A-Za-z0-9 _-]{1,12}$/.test(name)) {
  console.error('Usage: node scripts/remove-public.mjs "<player name>" [--delete] [--local] [--persist-to <folder>]');
  process.exit(2);
}
const nameKey = name.trim().toLowerCase().replace(/[\s_-]+/g, " ");

function run(sql) {
  const flags = [local ? "--local" : "--remote"];
  if (persist) flags.push("--persist-to", persist);
  const r = spawnSync(process.execPath, [wrangler, "d1", "execute", "taskmaster", ...flags, "--command", sql],
    { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8" });
  process.stdout.write(r.stdout ?? "");
  if (r.status !== 0) {
    process.stderr.write(r.stderr ?? "");
    process.exit(r.status ?? 1);
  }
}

console.log(`Profiles with the name "${nameKey}" (public = 1 is listed by name):`);
run(`SELECT id, name, public, datetime(updated_at / 1000, 'unixepoch') AS last_upload FROM profiles WHERE name_key = '${nameKey}'`);
if (del) {
  console.log("Deleting them (profile, goals, picks and hiscores entry):");
  for (const t of ["hiscore_tasks", "hiscore_alltime", "hiscores"]) run(`DELETE FROM ${t} WHERE id IN (SELECT id FROM profiles WHERE name_key = '${nameKey}')`);
  run(`DELETE FROM profiles WHERE name_key = '${nameKey}'`);
} else {
  console.log("Taking them off the public lookup and the hiscores (private links keep working):");
  run(`UPDATE hiscores SET listed = 0 WHERE name_key = '${nameKey}' AND listed = 1`);
  run(`UPDATE profiles SET public = 0 WHERE name_key = '${nameKey}' AND public = 1`);
}
console.log("Done.");
