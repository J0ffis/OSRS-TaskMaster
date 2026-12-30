// Going back to an earlier copy of the database also brings back what players have deleted or made
// private since. This puts that right. The steps around it are in README.md, "Restoring the database".
//
//   node scripts/keep-deletes.mjs save  --remote           before the restore: note which profiles there
//                                                          are and what they show, in before-restore.json
//   node scripts/keep-deletes.mjs apply --remote           after it: say what it would change
//   node scripts/keep-deletes.mjs apply --remote --yes     and change it
//
// --local instead of --remote is the test database (--persist-to <folder> for a scratch one), and
// --file <path> another file. The file holds profile ids, which open private profiles: Git ignores it,
// and it should be deleted when everything is done. Only counts are printed.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HAS_BANK } from "../src/bank.js";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");
const [what, ...args] = process.argv.slice(2);
const [local, remote, yes] = ["--local", "--remote", "--yes"].map((a) => args.includes(a));
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const file = valueOf("--file") ?? join(sync, "before-restore.json");
if (!["save", "apply"].includes(what) || local === remote) {
  console.error("Usage: node scripts/keep-deletes.mjs save|apply --local|--remote [--yes] [--file <path>] [--persist-to <folder>]");
  process.exit(2);
}

function d1(...command) {
  const r = spawnSync(process.execPath, [wrangler, "d1", "execute", "taskmaster", local ? "--local" : "--remote", "--json",
    ...(valueOf("--persist-to") ? ["--persist-to", valueOf("--persist-to")] : []), ...command],
  { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`wrangler failed:\n${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout).map((q) => q.results ?? []);
}

/** Every player there is and what they show, and the blocked names. */
function state() {
  const [profiles, hiscores, blocks] = d1("--command", `SELECT id, public, ${HAS_BANK} AS bank FROM profiles;
    SELECT id, joined, listed FROM hiscores; SELECT id, name_key, account_tag, created_at FROM name_blocks`);
  return { profiles, hiscores, blocks };
}

const text = (s) => (s === null ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
/** One statement per 500 ids: D1 takes at most 100 KB each. */
const each = (ids, statement) => Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => statement(ids.slice(i * 500, (i + 1) * 500).map(text).join(", ")));
const TABLES = ["hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags", "hiscores", "profiles"];

function changes(before, now) {
  const profiles = new Map(before.profiles.map((r) => [r.id, r])), hiscores = new Map(before.hiscores.map((r) => [r.id, r]));
  // A deleted player was in neither. (One the clean-up took out is still in hiscores; it does that again by itself.)
  const gone = [...new Set([...now.profiles, ...now.hiscores].map((r) => r.id))].filter((id) => !profiles.has(id) && !hiscores.has(id));
  const since = (rows, old, field) => rows.filter((r) => r[field] === 1 && old.get(r.id)?.[field] === 0).map((r) => r.id);
  const hidden = since(now.profiles, profiles, "public"), bank = since(now.profiles, profiles, "bank");
  const left = since(now.hiscores, hiscores, "joined"), unlisted = since(now.hiscores, hiscores, "listed");
  const key = (b) => `${b.name_key}|${b.id}`;
  const blocked = new Set(before.blocks.map(key)), blockedNow = new Set(now.blocks.map(key));
  const newBlocks = before.blocks.filter((b) => !blockedNow.has(key(b))), lifted = now.blocks.filter((b) => !blocked.has(key(b)));
  return {
    counts: [[gone.length, "deleted again"], [hidden.length, "made private again"], [bank.length, "bank counts taken out again"],
      [new Set([...left, ...unlisted]).size, "taken off the hiscores again"], [newBlocks.length, "names blocked again"], [lifted.length, "blocks lifted again"]],
    sql: [
      ...TABLES.flatMap((t) => each(gone, (ids) => `DELETE FROM ${t} WHERE id IN (${ids});`)),
      ...each(hidden, (ids) => `UPDATE profiles SET public = 0 WHERE id IN (${ids});`),
      ...each(bank, (ids) => `UPDATE profiles SET profile = json_remove(profile, '$.supplies') WHERE id IN (${ids});`),
      ...each(left, (ids) => `UPDATE hiscores SET joined = 0 WHERE id IN (${ids});`),
      ...each(unlisted, (ids) => `UPDATE hiscores SET listed = 0 WHERE id IN (${ids});`),
      ...each(unlisted, (ids) => `DELETE FROM hiscore_names WHERE id IN (${ids});`),
      ...newBlocks.map((b) => `INSERT INTO name_blocks (id, name_key, account_tag, created_at) VALUES (${text(b.id)}, ${text(b.name_key)}, ${text(b.account_tag)}, ${Number(b.created_at)});`),
      ...lifted.map((b) => `DELETE FROM name_blocks WHERE id = ${text(b.id)} AND name_key = ${text(b.name_key)};`),
    ],
  };
}

try {
  if (what === "save") {
    if (existsSync(file)) throw new Error(`${file} is already there. Finish that restore first, or delete the file.`);
    const s = state();
    writeFileSync(file, JSON.stringify(s));
    console.log(`Noted ${s.profiles.length} profiles and ${s.hiscores.length} hiscores records in ${file}. Restore the database now.`);
  } else {
    const now = state();
    const { counts, sql } = changes(JSON.parse(readFileSync(file, "utf8")), now);
    console.log(`The database has ${now.profiles.length} profiles.`);
    for (const [n, did] of counts) console.log(`  ${n} ${yes ? "" : "to be "}${did}`);
    if (yes && sql.length) {
      const tmp = mkdtempSync(join(tmpdir(), "taskmaster-keep-deletes-"));
      try {
        writeFileSync(join(tmp, "changes.sql"), sql.join("\n"));
        d1("--file", join(tmp, "changes.sql"));
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    console.log(yes ? `Done. Delete ${file}.` : "Nothing was changed (add --yes).");
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
