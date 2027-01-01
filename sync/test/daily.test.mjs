// The owner's usage page: hiscores and service numbers, and the one row of totals saved a day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, api, cron, player, scratch, sql, upload } from "./helpers.mjs";

const stats = async () => {
  const r = await api("GET", "/v1/admin/stats", { key: process.env.ADMIN_TOKEN });
  assert.equal(r.status, 200, r.text);
  return r;
};
const today = () => new Date().toISOString().slice(0, 10);

test("usage numbers: the hiscores, the service, and one row of totals a day", scratch, async () => {
  const empty = (await stats()).data;
  assert.deepEqual([empty.history, empty.hiscores], [[], { ever: 0, joined: 0, listed: 0, blockedNames: 0 }], "nothing yet");
  assert.equal(empty.service.cleanup, true);
  assert.equal(empty.service.databaseLimit, 500e6);

  const [listed, left, old] = await Promise.all([player(), player(), player()]);
  for (const r of await Promise.all([upload(listed, { hiscore: true, account: listed.name }), upload(left, { hiscore: true, account: left.name }), upload(old)])) assert.equal(r.status, 200, r.text);
  sql(`UPDATE hiscores SET joined = 0, listed = 0 WHERE id = '${left.id}';
    INSERT INTO name_blocks (id, name_key, created_at) VALUES ('a', 'bad name', 1), ('b', 'bad name', 1);
    UPDATE profiles SET created_at = ${Date.now() - 9 * DAY}, updated_at = ${Date.now() - 2 * DAY} WHERE id = '${old.id}';
    UPDATE profiles SET created_at = ${Date.now() - 9 * DAY} WHERE id = '${left.id}'; SELECT 1`);
  await cron();
  const day = today();
  const r = await stats();
  assert.deepEqual(r.data.hiscores, { ever: 2, joined: 1, listed: 1, blockedNames: 1 });
  assert.ok(r.data.service.databaseBytes > 0);
  const row = { day, total: 3, newProfiles: 1, uploaded: 2, listed: 1 };
  assert.deepEqual(r.data.history, [row]);
  for (const p of [listed, left, old]) assert.ok(!r.text.includes(p.name) && !r.text.includes(p.id), "nothing about a player");
  assert.ok(!r.text.includes("bad name"));

  // A later run the same day changes nothing; a day it has no row for gets one, and they come oldest first.
  sql(`UPDATE daily_totals SET total = 77; INSERT INTO daily_totals VALUES ('2026-12-01', 1, 1, 1, 0); SELECT 1`);
  await cron();
  const again = (await stats()).data.history;
  if (day === today()) assert.deepEqual(again, [{ day: "2026-12-01", total: 1, newProfiles: 1, uploaded: 1, listed: 0 }, { ...row, total: 77 }]);
});

test("usage numbers: a clean-up that stopped running shows, and one that works isn't held up by the totals", scratch, async () => {
  sql("UPDATE service_times SET at = 1000; ALTER TABLE daily_totals RENAME TO away; SELECT 1");
  try { await cron(); } catch { /* the totals have nowhere to go */ }
  sql("ALTER TABLE away RENAME TO daily_totals; SELECT 1");
  assert.equal((await stats()).data.service.cleanup, true, "the clean-up was noted first");
  sql("UPDATE service_times SET at = 1000; SELECT 1");
  const { service } = (await stats()).data;
  assert.deepEqual([service.cleanup, service.lastCleanUp], [false, 1000]);
});
