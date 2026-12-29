// Limits per network: who counts as one caller, new profiles an hour, and calls with an id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { network } from "../src/limits.js";
import { HOUR, api, clearOf, cron, player, scratch, sql, uniq, upload } from "./helpers.mjs";

test("limits: IPv6 callers count by their /64 network, IPv4 by address", () => {
  const one = network("2001:db8:12:34:aaaa:bbbb:cccc:dddd");
  assert.equal(one, "2001:db8:12:34::/64");
  for (const same of ["2001:db8:12:34::1", "2001:0DB8:0012:0034:0:0:0:1", "2001:db8:12:34:1::"]) assert.equal(network(same), one, same);
  assert.notEqual(network("2001:db8:12:35::1"), one);
  assert.equal(network("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(network("::1"), "0:0:0:0::/64");
  assert.equal(network("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(network("203.0.113.7"), "203.0.113.7");
  assert.equal(network("::ffff:203.0.113.7"), "203.0.113.7", "IPv4 written as IPv6");
  assert.equal(network("64:ff9b::192.0.2.1"), "64:ff9b:0:0::/64");
  for (const none of [null, undefined, ""]) assert.equal(network(none), "unknown");
});

test("limits: five new profiles an hour per network; players already known aren't counted", scratch, async () => {
  await clearOf(HOUR, 40_000);
  const net = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:7`;
  const from = (n) => `${net}::${n.toString(16)}`; // another address of the same network each time
  const first = await player();
  assert.equal((await upload(first, { ip: from(1), hiscore: true })).status, 200);
  for (let n = 2; n <= 5; n++) assert.equal((await upload(await player(), { ip: from(n) })).status, 200, `new profile ${n}`);

  const late = await player();
  const refused = await upload(late, { ip: from(6) });
  assert.equal(refused.status, 429);
  assert.equal(refused.data.reason, "new-profiles");
  const wait = Number(refused.headers.get("Retry-After"));
  assert.ok(wait >= 60 && wait <= 3600, `until the hour is over: ${wait}`);
  assert.equal(refused.data.retryAfter, wait);
  assert.equal((await api("GET", `/v1/profile/${late.id}`)).status, 404, "nothing was stored");
  assert.equal((await upload(late, { ip: "2001:db8:ffff:1::1" })).status, 200, "another network isn't affected");

  // Known players on the full network: one with a profile, and one the clean-up left only a hiscores record of.
  sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${first.id}'`);
  assert.equal((await upload(first, { ip: from(7), hiscore: true })).status, 200, "has a profile");
  sql(`DELETE FROM profiles WHERE id = '${first.id}'`);
  assert.equal((await upload(first, { ip: from(8), hiscore: true })).status, 200, "has a hiscores record");

  const rows = sql("SELECT * FROM new_profiles");
  assert.ok(rows.some((r) => r.n === 5));
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), ["ends", "n", "net"]);
    assert.match(r.net, /^[0-9a-f]{64}$/, "a hash, not an address");
    assert.ok(r.ends > Date.now() && r.ends <= Date.now() + 3600_000);
  }
  sql("UPDATE new_profiles SET ends = 1");
  await cron();
  assert.equal(sql("SELECT COUNT(*) AS n FROM new_profiles")[0].n, 0, "gone once their hour is over");
  assert.equal((await upload(await player(), { ip: from(9) })).status, 200, "and the network can add players again");
});

test("limits: calls with an id get 120 a minute per network, reading and saving apart", async () => {
  const p = await player(uniq());
  await upload(p);
  await clearOf(60_000, 10_000);
  const ip = "2001:db8:aaaa:1::5";
  const burst = async (method, path, body) => (await Promise.all(Array.from({ length: 130 }, () => api(method, path, { ip, body })))).map((r) => r.status);
  const reads = await burst("GET", `/v1/profile/${p.id}`);
  assert.ok(reads.filter((s) => s === 200).length >= 100, "well above what pages and the plugin use");
  assert.ok(reads.includes(429));
  const saves = await burst("PUT", `/v1/goals/${p.id}`, []);
  assert.ok(saves.filter((s) => s === 403).length >= 100, "saving has its own count");
  assert.ok(saves.includes(429));
  assert.equal((await api("GET", `/v1/picks/${p.id}`, { ip: "2001:db8:aaaa:1::6" })).status, 429, "the same network");
  assert.equal((await api("GET", `/v1/picks/${p.id}`)).status, 200, "anyone else");
});
