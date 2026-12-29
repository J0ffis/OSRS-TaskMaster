// Takes what bank counts left behind out of the stored goals and picks of players who don't share them
// (any more): see src/bank.js. The service does the same with each upload; this is for players who
// switched the option off before it did, and haven't uploaded since.
//
//   node scripts/clear-bank-counts.mjs --local              say how many profiles need it
//   node scripts/clear-bank-counts.mjs --local --apply      and change them
//
// One of --local (the test database; --persist-to <folder> for a scratch one) or --remote (the deployed
// database: needs `wrangler login` first) has to be given. It prints counts only, never a name, an id
// or what was stored. It can be run again: a profile already done isn't found any more, and one that
// changed while it ran is left for the next run.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HAS_BANK, MAY_HOLD_BANK, goalsWithoutBank, picksWithoutBank } from "../src/bank.js";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");
const args = process.argv.slice(2);
const [local, remote, apply] = ["--local", "--remote", "--apply"].map((a) => args.includes(a));
const persistAt = args.indexOf("--persist-to");
if (local === remote) {
  console.error("Usage: node scripts/clear-bank-counts.mjs --local|--remote [--apply] [--persist-to <folder>]");
  process.exit(2);
}
const PAGE = 20; // profiles read at a time: each can have 200 KB of picks

const tmp = mkdtempSync(join(tmpdir(), "taskmaster-clear-bank-"));
function d1(...what) {
  const r = spawnSync(process.execPath, [wrangler, "d1", "execute", "taskmaster", local ? "--local" : "--remote", "--json",
    ...(persistAt >= 0 ? ["--persist-to", args[persistAt + 1]] : []), ...what],
  { cwd: sync, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`wrangler failed:\n${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout)[0]?.results ?? [];
}

const text = (s) => `'${s.replace(/'/g, "''")}'`;
const json = (v) => `json(${text(JSON.stringify(v))})`;

/**
 * The statements that clean one row. Small ones: D1 takes at most 100 KB each, less than the picks can
 * be, so what goes is removed by its place in the list instead of writing the whole list again.
 */
function changes(row) {
  const goals = JSON.parse(row.goals || "[]");
  // Only if the row is still what was read: any write to it changes one of these.
  const where = `WHERE id = ${text(row.id)} AND updated_at = ${row.updated_at} AND picks_at IS ${row.picks_at ?? "NULL"} AND length(goals) = ${row.goals.length}`;
  const out = [];
  const picks = row.picks ? JSON.parse(row.picks) : null;
  if (picks) {
    const clean = picksWithoutBank(picks, goals, false);
    for (const [tier, list] of Object.entries(picks.tiers ?? {})) {
      const kept = new Set(clean.tiers[tier].map((p) => p.id));
      const gone = list.map((p, i) => [p.id, i]).filter(([id]) => !kept.has(id)).map(([, i]) => i).reverse();
      if (gone.length) out.push(`UPDATE profiles SET picks = json_remove(picks, ${gone.map((i) => text(`$.tiers.${tier}[${i}]`)).join(", ")}) ${where};`);
    }
    if (JSON.stringify(clean.route) !== JSON.stringify(picks.route ?? null)) out.push(`UPDATE profiles SET picks = json_set(picks, '$.route', ${json(clean.route)}) ${where};`);
    if (JSON.stringify(clean.view) !== JSON.stringify(picks.view)) out.push(`UPDATE profiles SET picks = json_set(picks, '$.view', ${json(clean.view)}) ${where};`);
    if (picks.visitorRoute !== "same") out.push(`UPDATE profiles SET picks = json_set(picks, '$.visitorRoute', 'same') ${where};`);
  }
  const based = goals.map((g, i) => [g, i]).filter(([g]) => goalsWithoutBank([g])[0]?.base !== g?.base).map(([, i]) => i);
  const newGoals = based.length ? `goals = json_set(goals, ${based.map((i) => `${text(`$[${i}].base`)}, NULL`).join(", ")})` : null;
  // Last, because it changes what `where` looks for: the time of the picks, so the panel and the website see new ones.
  const last = [newGoals, picks && out.length ? `picks_at = ${Date.now()}` : null].filter(Boolean);
  if (last.length) out.push(`UPDATE profiles SET ${last.join(", ")} ${where};`);
  return out;
}

let after = "", found = 0;
try {
  for (;;) {
    const rows = d1("--command", `SELECT id, goals, picks, picks_at, updated_at FROM profiles WHERE NOT ${HAS_BANK} AND ${MAY_HOLD_BANK} AND id > ${text(after)} ORDER BY id LIMIT ${PAGE}`);
    if (!rows.length) break;
    after = rows.at(-1).id;
    const todo = rows.map(changes).filter((c) => c.length);
    found += todo.length;
    if (apply && todo.length) {
      const file = join(tmp, "changes.sql");
      writeFileSync(file, todo.flat().join("\n"));
      d1("--file", file);
    }
  }
  console.log(`${found} profile${found === 1 ? "" : "s"} without bank counts ${found === 1 ? "has" : "have"} something left from them${apply ? ": taken out." : ". Nothing was changed (add --apply)."}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
