// The numbered database steps (migrations/, scripts/migrate.mjs): the first must leave a database that
// already has its tables, as the live one did, exactly as it is, and none may run twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sync } from "./helpers.mjs";

const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const run = (...args) => spawnSync(process.execPath, args, { cwd: sync, encoding: "utf8", env });

test("database steps: numbered from 1 without gaps", () => {
  const files = readdirSync(join(sync, "migrations")).sort();
  files.forEach((f, i) => assert.match(f, new RegExp(`^${String(i + 1).padStart(4, "0")}_[a-z0-9-]+\\.sql$`)));
});

test("database steps: a database from before them keeps its tables and rows, and each step runs once", () => {
  const state = mkdtempSync(join(tmpdir(), "taskmaster-steps-"));
  const d1 = (...command) => {
    const r = run(join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "taskmaster", "--local", "--json", "--persist-to", state, ...command);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return JSON.parse(r.stdout).map((q) => q.results);
  };
  const migrate = () => { const r = run(join(sync, "scripts", "migrate.mjs"), "--local", "--persist-to", state); assert.equal(r.status, 0, r.stderr); };
  const look = () => d1("--command", `SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name;
    SELECT * FROM profiles; SELECT * FROM hiscores; SELECT * FROM service_times`);
  try {
    // As the live database was made: the tables, by hand, and nothing noted about steps.
    d1("--file", join(sync, "migrations", "0001_tables.sql"));
    d1("--command", `INSERT INTO profiles (id, edit_hash, name, name_key, profile, created_at, updated_at) VALUES ('p', 'h', 'A', 'a', '{}', 1, 2);
      INSERT INTO hiscores (id, name_key, joined, pts) VALUES ('p', 'a', 1, 50); UPDATE service_times SET at = 7`);
    const before = look();
    assert.ok(before[0].length >= 15, "the tables and indexes");
    migrate();
    if (readdirSync(join(sync, "migrations")).length === 1) assert.deepEqual(look(), before);
    assert.deepEqual(look().slice(1).map((rows) => rows.length), [1, 1, 1]);
    const noted = () => d1("--command", "SELECT name FROM d1_migrations ORDER BY id")[0].map((r) => r.name);
    assert.deepEqual(noted(), readdirSync(join(sync, "migrations")).sort());
    migrate();
    assert.deepEqual(noted(), readdirSync(join(sync, "migrations")).sort(), "nothing runs again");
  } finally {
    rmSync(state, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
