// What the service says about itself: which commit is live, whether the database and the hourly clean-up
// work, and the headers every reply carries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commit } from "../scripts/deploy.mjs";
import { HOUR, api, cron, scratch, sql, sync } from "./helpers.mjs";

test("status: it names the commit it was deployed from", async () => {
  const r = await api("GET", "/v1");
  assert.deepEqual(r.data, { service: "osrs-taskmaster-sync", ok: true, commit: null }, "a local run has none");
  assert.match(commit(), /^[0-9a-f]{12}(\+changes)?$/);
  assert.match(readFileSync(join(sync, "scripts", "deploy.mjs"), "utf8"), /"--var", `COMMIT:\$\{from\}`/);
});

test("health: fine on a new database and after a clean-up, 503 when that hasn't run for three hours", scratch, async () => {
  const isFine = async (why) => {
    const r = await api("GET", "/v1/health");
    assert.equal(r.status, 200, `${why}: ${r.text}`);
    assert.deepEqual({ ...r.data, lastCleanUp: null }, { ok: true, database: true, cleanup: true, lastCleanUp: null }, "nothing about players");
    assert.ok(Math.abs(Date.now() - Date.parse(r.data.lastCleanUp)) < HOUR);
  };
  await isFine("new");
  sql(`UPDATE service_times SET at = ${Date.now() - 3.1 * HOUR} WHERE what = 'cleanup'`);
  const late = await api("GET", "/v1/health");
  assert.deepEqual([late.status, late.data.ok, late.data.database, late.data.cleanup], [503, false, true, false]);
  await cron();
  await isFine("it ran again");
  sql("ALTER TABLE service_times RENAME TO away");
  const broken = await api("GET", "/v1/health");
  sql("ALTER TABLE away RENAME TO service_times");
  assert.equal(broken.status, 503, "the database refuses");
  assert.doesNotMatch(broken.text, /service_times|SQL/i);
});

test("headers: every reply tells browsers to keep to the stated file type", async () => {
  for (const path of ["/v1", "/v1/hiscores", "/v1/profile/nope", "/nope"]) {
    assert.equal((await api("GET", path)).headers.get("X-Content-Type-Options"), "nosniff", path);
  }
});
