// The made-up hiscores players (scripts/sample-hiscores.mjs) can only go in a local database, and
// only their own rows are touched. Runs nothing against a database; api.test.mjs does that.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PREFIX, clearSql, fillSql, players, wranglerArgs } from "../scripts/sample-hiscores.mjs";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(sync, "scripts", "sample-hiscores.mjs");

test("sample hiscores: only ever the local database", () => {
  for (const args of [["--remote"], ["--clear", "--remote"], ["--remote=true"], ["--env", "x"], ["--persist-to"]]) {
    const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, `${args.join(" ")}: refused, nothing run`);
  }
  assert.ok(wranglerArgs("x.sql").includes("--local"));
  assert.ok(!wranglerArgs("x.sql").some((a) => a.includes("remote")));
  assert.equal(wranglerArgs("x.sql")[5], join(sync, ".wrangler", "state"));
  assert.match(readFileSync(join(sync, "../scripts/Start-LocalTaskMaster.ps1"), "utf8"), /\$State = Join-Path \$Sync "\.wrangler\\state"/, "the database Local-TaskMaster Testing.bat uses");
});

test("sample hiscores: every change is limited to its own rows", () => {
  const list = players();
  assert.equal(new Set(list.map((p) => p.id)).size, 60);
  assert.equal(new Set(list.map((p) => p.name)).size, 60);
  for (const p of list) {
    assert.match(p.id, /^sample-hiscore-\d{7}$/);
    assert.match(p.name, /^[A-Za-z0-9 _-]{1,12}$/, "a name the service accepts");
    assert.ok(p.pts >= p.tasks, "every task is worth something");
  }
  assert.deepEqual(clearSql().split("\n"), ["hiscore_tasks", "hiscore_alltime", "hiscore_names", "hiscores", "profiles"].map((t) => `DELETE FROM ${t} WHERE id LIKE '${PREFIX}%';`));
  for (const line of fillSql().split("\n").filter((l) => /^(DELETE|UPDATE)/.test(l))) assert.ok(/ WHERE (public = 1 AND )?id LIKE 'sample-hiscore-%';$/.test(line), line.slice(-120));
  assert.ok(fillSql().split("\n").every((l) => Buffer.byteLength(l) < 100_000), "D1's limit for one statement");
  const order = (score) => [...list].sort((a, b) => score(b) - score(a)).map((p) => p.name).slice(0, 25).join();
  assert.equal(new Set([order((p) => p.pts), order((p) => p.tasks), order((p) => p.ever.pts)]).size, 3, "the three tabs differ");
  assert.ok(list.every((p) => p.ever.pts >= p.pts && p.ever.tasks >= p.tasks), "All-time is the full total");
  assert.ok(list.every((p) => p.paid.every(([key, pts]) => pts > 0 && key.includes(":")) && new Set(p.paid.map((t) => t[0])).size === p.tasks), "real tasks, each once");
  assert.ok(list.filter((p) => p.ever.tasks > p.tasks).length > 50, "most had done something before joining");
  for (const [n, hiscore] of [[3, "alltime"], [6, "pts"], [9, "tasks"]]) {
    assert.ok(list[n - 1].open && list[n - 1].tasks > 0, "a public profile, on every list");
    assert.ok(fillSql().split("\n").some((l) => l.includes(list[n - 1].id) && l.includes(`"hiscore":"${hiscore}"`)), "with that badge in its showcase");
  }
  const same = (a, b, score) => assert.equal(score(list[a - 1]), score(list[b - 1]));
  same(10, 11, (p) => p.ever.pts);
  same(20, 21, (p) => p.pts);
  assert.equal(list.filter((p) => !p.tasks && p.ever.pts).length, 1, "one with nothing finished with TaskMaster");
});
