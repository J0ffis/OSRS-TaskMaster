// Automatic upload switched off (POST /v1/profile/off), and the league trophies visitors get.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, api, cron, player, scratch, sql, upload } from "./helpers.mjs";

const SUPPLIES = { asOf: 1_700_000_000_000, counts: { Shark: 61_999 } };
const GOALS = [{ id: "g1", type: "supply", item: "Shark", qty: 100, mode: "gather", base: 61_999 }];
const PICKS = {
  tiers: { Quick: [{ id: "goal:g1", title: "Shark", detail: "61,999/62,099, as of last bank visit", category: "supply" }, { id: "quest:a", title: "Cook's Assistant", detail: "", category: "quest", pts: 5 }] },
  visitorRoute: "same",
};
const off = (p, body = {}) => api("POST", "/v1/profile/off", { key: p.key, body });
const mine = (p) => api("GET", `/v1/profile/${p.id}`, { edit: p.edit });
const onList = async (p) => {
  const r = await api("GET", `/v1/hiscores?by=alltime&player=${p.name}`);
  return r.data.player === null ? null : r.data.players.find((x) => x.name === p.name);
};
const DONE = { quests: [{ name: "Cook's Assistant", state: "FINISHED" }] };

test("switching uploads off: not public, no bank counts anywhere, still on the hiscores without a link", async () => {
  const p = await player();
  assert.equal((await upload(p, { public: true, hiscore: true, extra: { ...DONE, supplies: SUPPLIES } })).data.public, true);
  assert.equal((await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: GOALS })).status, 200);
  assert.equal((await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: PICKS })).status, 200);
  assert.equal((await onList(p)).public, true);
  const before = (await mine(p)).data;
  assert.equal(before.profile.supplies.counts.Shark, 61_999);

  const r = await off(p, { hiscore: true });
  assert.deepEqual([r.status, r.data], [200, { ok: true, found: true, listed: true }]);

  assert.equal((await api("GET", `/v1/public/${p.name}`)).status, 404);
  assert.equal((await onList(p)).public, false, "listed, with no link");
  const after = await mine(p);
  assert.equal(after.data.public, false);
  assert.equal(after.data.updatedAt, before.updatedAt, "not an upload: the three months go on");
  const picks = await api("GET", `/v1/picks/${p.id}`, { edit: p.edit });
  assert.doesNotMatch(after.text + picks.text, /61,?999|supplies|last bank visit/);
  assert.equal(picks.data.picks.tiers.Quick[0].title, "Cook's Assistant");
  assert.equal(after.data.goals[0].base, null);
  assert.equal((await api("GET", `/v1/profile/${p.id}`)).status, 200, "private links still work");

  // A page still open can't bring the counts back, and asking again is fine.
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: GOALS });
  assert.equal((await mine(p)).data.goals[0].base, null);
  assert.equal((await off(p)).data.listed, true);
});

test("Join the hiscores off as well: the name comes off and the points are kept", async () => {
  const p = await player();
  await upload(p, { hiscore: true, extra: DONE });
  assert.ok(await onList(p));
  assert.equal((await off(p, { hiscore: false })).data.listed, false);
  assert.equal(await onList(p), null);
  const kept = await api("GET", `/v1/hiscores/${p.id}`, { edit: p.edit });
  assert.equal(kept.data.state, "out");
});

test("nothing uploaded: nothing is made, and only the key holder can ask", async () => {
  const p = await player();
  const r = await off(p, { hiscore: false });
  assert.deepEqual([r.status, r.data], [200, { ok: true, found: false, listed: false }]);
  assert.equal((await mine(p)).status, 404);
  assert.equal((await api("POST", "/v1/profile/off", { body: {} })).status, 401);
});

test("only a hiscores record left after three months: leaving takes the name off, the points stay", scratch, async () => {
  const p = await player();
  await upload(p, { hiscore: true, extra: DONE });
  sql(`UPDATE profiles SET updated_at = ${Date.now() - 100 * DAY} WHERE id = '${p.id}'`);
  await cron();
  assert.ok(await onList(p));
  assert.deepEqual((await off(p, { hiscore: true })).data, { ok: true, found: true, listed: true });
  assert.ok(await onList(p));
  assert.equal((await off(p, { hiscore: false })).data.listed, false);
  assert.equal(await onList(p), null);
  const [row] = sql(`SELECT (SELECT COUNT(*) FROM hiscore_names WHERE id = '${p.id}') AS names, (SELECT pts FROM hiscore_alltime WHERE id = '${p.id}') AS pts, (SELECT COUNT(*) FROM profiles WHERE id = '${p.id}') AS profiles`);
  assert.equal(row.names, 0);
  assert.ok(row.pts > 0);
  assert.equal(row.profiles, 0);
});

test("visitors get only the league trophies the player chose to show", async () => {
  const p = await player();
  const trophies = [{ league: "Demonic Pacts", tier: "dragon" }, { league: "Raging Echoes", tier: "rune" }];
  await upload(p, { public: true, extra: { leagueTrophies: trophies } });
  const visitor = async () => [(await api("GET", `/v1/profile/${p.id}`)).data.profile.leagueTrophies, (await api("GET", `/v1/public/${p.name}`)).data.profile.leagueTrophies];
  assert.deepEqual(await visitor(), [undefined, undefined], "none chosen yet, no picks saved");
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: { tiers: {}, view: { leagueBadges: ["Raging Echoes", "Never played"] } } });
  assert.deepEqual(await visitor(), [[trophies[1]], [trophies[1]]]);
  assert.deepEqual((await mine(p)).data.profile.leagueTrophies, trophies, "the owner gets all of them");
});
