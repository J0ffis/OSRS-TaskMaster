// Takes a public profile and its hiscores entry off the service by hand (the service can't check
// that a profile belongs to the name on it, so this is how a report is dealt with: see "Removing a
// public profile" in README.md).
//
//   node scripts/remove-public.mjs "<name>"            hide it from the public name lookup and the
//                                                      hiscores; the owner's private links keep
//                                                      working
//   node scripts/remove-public.mjs "<name>" --delete   delete the profile, goals, picks and points
//   node scripts/remove-public.mjs "<name>" --block    as the first, and whoever is showing the name now
//                                                      can't show it again (goes with --delete too)
//   node scripts/remove-public.mjs "<name>" --unblock  undo that: they can show it again from their next
//                                                      upload. Changes nothing else
//
// Add --id <profile id> (from the list it prints) to deal with only that profile. With --block it also
// works on one that isn't showing the name at the moment.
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
const VALUED = ["--persist-to", "--id"];
const name = args.find((a, i) => !a.startsWith("--") && !VALUED.includes(args[i - 1]));
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] ?? "" : null);
const del = args.includes("--delete");
const block = args.includes("--block");
const unblock = args.includes("--unblock");
const local = args.includes("--local");
const persist = valueOf("--persist-to");
const id = valueOf("--id");
const known = ["--delete", "--block", "--unblock", "--local", "--remote", ...VALUED];
const odd = args.find((a, i) => a.startsWith("--") && !known.includes(a) && !VALUED.includes(args[i - 1]));

// The same shape the service accepts for a player name (src/index.js), so nothing else can end up
// in the SQL below, and the same normalisation (normName there).
if (!name || !/^[A-Za-z0-9 _-]{1,12}$/.test(name) || (id !== null && !/^[A-Za-z0-9_-]{22}$/.test(id)) || odd || (unblock && (block || del))) {
  console.error('Usage: node scripts/remove-public.mjs "<player name>" [--delete] [--block | --unblock] [--id <profile id>] [--local] [--persist-to <folder>]');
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
const only = id ? ` AND id = '${id}'` : "";
const onlyHiscores = `SELECT id FROM hiscores WHERE name_key = '${nameKey}'${only} AND id NOT IN (SELECT id FROM profiles)`;
const showBlocks = `SELECT id, datetime(created_at / 1000, 'unixepoch') AS blocked_since FROM name_blocks WHERE name_key = '${nameKey}'`;

console.log(`Profiles with the name "${nameKey}" (public = 1 is listed by name; no last_upload: only a hiscores record is left):`);
run(`SELECT p.id, p.name, p.public, COALESCE(h.listed, 0) AS on_hiscores, datetime(p.updated_at / 1000, 'unixepoch') AS last_upload
  FROM profiles p LEFT JOIN hiscores h ON h.id = p.id WHERE p.name_key = '${nameKey}'${id ? ` AND p.id = '${id}'` : ""}
  UNION ALL SELECT id, name_key, 0, listed, NULL FROM hiscores WHERE id IN (${onlyHiscores})`);
if (unblock) {
  console.log("Blocks on this name, before they are removed:");
  run(showBlocks);
  run(`DELETE FROM name_blocks WHERE name_key = '${nameKey}'${only};`);
  console.log("Done. They can show the name again from their next upload, if nobody else has it.");
  process.exit(0);
}
if (block) {
  // First, while it can still be seen who is showing the name. A private profile that only has the
  // same name may be its real owner's, so without --id those are left alone.
  const showing = `SELECT id FROM profiles WHERE name_key = '${nameKey}' AND public = 1 UNION SELECT id FROM hiscores WHERE name_key = '${nameKey}' AND listed = 1`;
  const having = `SELECT id FROM profiles WHERE name_key = '${nameKey}'${only} UNION SELECT id FROM hiscores WHERE name_key = '${nameKey}'${only}`;
  run(`INSERT INTO name_blocks (id, name_key, account_tag, created_at)
    SELECT w.id, '${nameKey}', COALESCE(p.account_tag, n.account_tag), ${Date.now()}
    FROM (${id ? having : showing}) w LEFT JOIN profiles p ON p.id = w.id LEFT JOIN hiscore_names n ON n.id = w.id WHERE true
    ON CONFLICT (name_key, id) DO UPDATE SET account_tag = COALESCE(excluded.account_tag, account_tag);`);
  console.log("Blocked from showing this name (none listed: nobody was showing it, so say which with --id):");
  run(showBlocks);
}
if (del) {
  console.log("Deleting them (profile, goals, picks and hiscores entry):");
  const ids = `SELECT id FROM profiles WHERE name_key = '${nameKey}'${only} UNION ${onlyHiscores}`;
  // hiscores and then profiles last: the others are found through them.
  run(["hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags", "hiscores"].map((t) => `DELETE FROM ${t} WHERE id IN (${ids});`).join(" ")
    + ` DELETE FROM profiles WHERE name_key = '${nameKey}'${only};`);
} else {
  console.log("Taking them off the public lookup and the hiscores (private links keep working):");
  run(`UPDATE hiscores SET listed = 0 WHERE name_key = '${nameKey}' AND listed = 1${only};
    DELETE FROM hiscore_names WHERE id IN (SELECT id FROM hiscores WHERE name_key = '${nameKey}'${only});
    UPDATE profiles SET public = 0 WHERE name_key = '${nameKey}' AND public = 1${only};`);
}
console.log("Done.");
