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

// A hiscores record can outlive its profile (the three-month clean-up), so those are found by their own name.
const onlyHiscores = `SELECT id FROM hiscores WHERE name_key = '${nameKey}' AND id NOT IN (SELECT id FROM profiles)`;

console.log(`Profiles with the name "${nameKey}" (public = 1 is listed by name; no last_upload: only a hiscores record is left):`);
run(`SELECT p.id, p.name, p.public, COALESCE(h.listed, 0) AS on_hiscores, datetime(p.updated_at / 1000, 'unixepoch') AS last_upload
  FROM profiles p LEFT JOIN hiscores h ON h.id = p.id WHERE p.name_key = '${nameKey}'
  UNION ALL SELECT id, name_key, 0, listed, NULL FROM hiscores WHERE id IN (${onlyHiscores})`);
if (del) {
  console.log("Deleting them (profile, goals, picks and hiscores entry):");
  const ids = `SELECT id FROM profiles WHERE name_key = '${nameKey}' UNION ${onlyHiscores}`;
  // hiscores and then profiles last: the others are found through them.
  run(["hiscore_tasks", "hiscore_alltime", "hiscore_names", "hiscores"].map((t) => `DELETE FROM ${t} WHERE id IN (${ids});`).join(" ")
    + ` DELETE FROM profiles WHERE name_key = '${nameKey}';`);
} else {
  console.log("Taking them off the public lookup and the hiscores (private links keep working):");
  run(`UPDATE hiscores SET listed = 0 WHERE name_key = '${nameKey}' AND listed = 1;
    DELETE FROM hiscore_names WHERE id IN (SELECT id FROM hiscores WHERE name_key = '${nameKey}');
    UPDATE profiles SET public = 0 WHERE name_key = '${nameKey}' AND public = 1;`);
}
console.log("Done.");
