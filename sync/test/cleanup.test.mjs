// The three-month clean-up: the profile goes, the hiscores record stays, and a player who comes back
// carries on from it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP_PROFILE_MS } from "../src/cleanup.js";
import { DAY, api, cron, newKey, player, scratch, script, sql, upload } from "./helpers.mjs";

const quest = { quests: [{ name: "Cook's Assistant", state: "FINISHED" }] };
const TABLES = ["profiles", "hiscores", "hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags"];
const old = (p, days) => `UPDATE profiles SET updated_at = ${Date.now() - days * DAY} WHERE id = '${p.id}';`;
/** Paid points, as if earned with TaskMaster: a task worth `pts`. */
const paid = (p, pts) => `INSERT INTO hiscore_tasks (id, task, pts) VALUES ('${p.id}', 'xp:attack:${pts}', ${pts});
  UPDATE hiscores SET pts = ${pts}, tasks = 1 WHERE id = '${p.id}'; UPDATE hiscore_alltime SET pts = pts + ${pts}, tasks = tasks + 1 WHERE id = '${p.id}';`;
const rows = (p) => sql(`SELECT ${TABLES.map((t) => `(SELECT COUNT(*) FROM ${t} WHERE id = '${p.id}') AS ${t}`).join(", ")}`)[0];
const listed = async (p, by = "pts") => {
  const r = await api("GET", `/v1/hiscores?by=${by}&player=${p.name}`);
  assert.equal(r.status, 200, r.text);
  return r.data.player === null ? null : r.data.players.find((x) => x.name === p.name);
};

test("clean-up: three months is never less than three calendar months", () => {
  assert.ok(KEEP_PROFILE_MS >= 92 * DAY && KEEP_PROFILE_MS <= 93 * DAY);
});

test("clean-up: old profiles go, hiscores records stay without a link, and coming back carries on", scratch, async () => {
  const [ranked, plain, fresh, left] = await Promise.all([player(), player(), player(), player()]);
  for (const r of await Promise.all([
    upload(ranked, { public: true, hiscore: true, account: ranked.name, extra: quest }), upload(plain, { public: true, account: plain.name }),
    upload(fresh, { hiscore: true, account: fresh.name }), upload(left, { hiscore: true, account: left.name })])) assert.equal(r.status, 200, r.text);
  await api("PUT", `/v1/goals/${ranked.id}`, { edit: ranked.edit, body: [{ id: "g", type: "quest", quest: "B" }] });
  sql(`${paid(ranked, 400)} ${paid(fresh, 300)} ${paid(left, 200)} UPDATE hiscores SET joined = 0, listed = 0 WHERE id = '${left.id}';
    INSERT INTO upload_flags (id, reason) VALUES ('${left.id}', 'level'), ('${fresh.id}', 'level');
    ${old(ranked, 93)} ${old(plain, 93)} ${old(fresh, 91)} ${old(left, 93)} SELECT 1`);
  const before = await listed(ranked, "alltime");
  assert.ok(before.pts > 400, "the quest counts too");
  assert.equal((await listed(ranked)).public, true);

  assert.equal(rows(left).upload_flags, 1);
  await cron();
  await cron(); // nothing more to do: the same result
  for (const p of [ranked, plain, left]) assert.equal((await api("GET", `/v1/profile/${p.id}`)).status, 404);
  assert.equal((await api("GET", `/v1/public/${ranked.name}`)).status, 404);
  assert.equal((await api("GET", `/v1/profile/${fresh.id}`)).status, 200, "91 days is not three months");
  assert.deepEqual(rows(ranked), { profiles: 0, hiscores: 1, hiscore_tasks: 1, hiscore_alltime: 1, hiscore_names: 1, upload_flags: 0 });
  assert.deepEqual(rows(plain), { profiles: 0, hiscores: 0, hiscore_tasks: 0, hiscore_alltime: 0, hiscore_names: 0, upload_flags: 0 }, "never joined: nothing is left");
  assert.deepEqual(rows(left), { profiles: 0, hiscores: 1, hiscore_tasks: 1, hiscore_alltime: 1, hiscore_names: 0, upload_flags: 0 }, "left the hiscores: points kept, name not");
  assert.equal(rows(fresh).upload_flags, 1, "a flag only goes with its profile");

  assert.deepEqual(await listed(ranked, "alltime"), { ...before, public: false }, "still listed as they were, only without a link");
  assert.equal((await listed(ranked)).pts, 400);
  assert.equal(await listed(left), null);

  // Back again: the same points, and All-time doesn't drop although the profile was gone.
  const back = await upload(ranked, { public: true, hiscore: true, account: ranked.name, extra: quest });
  assert.equal(back.data.hiscore.pts, 400);
  assert.equal(back.data.hiscore.listed, true);
  assert.deepEqual(await listed(ranked, "alltime"), before);
  assert.equal(rows(ranked).hiscore_names, 0, "the profile has the name again");
  const rejoined = await upload(left, { hiscore: true, account: left.name });
  assert.equal(rejoined.data.hiscore.pts, 200, "and so do points from before leaving");
});

test("clean-up: someone else can take the name; a returning player keeps the points and is listed when it's free", scratch, async () => {
  const gone = await player();
  await upload(gone, { hiscore: true, account: gone.name });
  sql(`${paid(gone, 500)} ${old(gone, 100)} SELECT 1`);
  await cron();

  const other = { ...(await player()), name: gone.name };
  assert.equal((await upload(other, { hiscore: true, account: "another account" })).data.hiscore.listed, true, "30 days have passed, so the name is free");
  assert.deepEqual(rows(gone), { profiles: 0, hiscores: 1, hiscore_tasks: 1, hiscore_alltime: 1, hiscore_names: 0, upload_flags: 0 }, "points kept, name given up");
  const back = await upload(gone, { hiscore: true, account: gone.name });
  assert.deepEqual([back.data.hiscore.listed, back.data.hiscore.pts], [false, 500]);
  assert.equal((await api("DELETE", "/v1/profile", { key: other.key })).data.deleted, true);
  sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${gone.id}'`);
  assert.equal((await upload(gone, { hiscore: true, account: gone.name })).data.hiscore.listed, true, "free again");
});

test("clean-up: Reset my links moves a record that has no profile, and delete removes it", scratch, async () => {
  const p = await player();
  await upload(p, { hiscore: true, account: p.name });
  sql(`${paid(p, 600)} ${old(p, 100)} SELECT 1`);
  await cron();
  const moved = await player(p.name);
  assert.equal((await api("POST", "/v1/profile/rotate", { key: newKey(), body: { newKey: moved.key } })).status, 404, "a key nobody has");
  assert.equal((await api("POST", "/v1/profile/rotate", { key: p.key, body: { newKey: moved.key } })).status, 200);
  assert.deepEqual(rows(p), { profiles: 0, hiscores: 0, hiscore_tasks: 0, hiscore_alltime: 0, hiscore_names: 0, upload_flags: 0 });
  assert.deepEqual(rows(moved), { profiles: 0, hiscores: 1, hiscore_tasks: 1, hiscore_alltime: 1, hiscore_names: 1, upload_flags: 0 });
  assert.equal((await listed(p)).pts, 600, "still listed");
  const other = await player();
  await upload(other);
  assert.equal((await api("POST", "/v1/profile/rotate", { key: other.key, body: { newKey: moved.key } })).status, 409, "a record's key counts as in use");
  assert.equal((await api("DELETE", "/v1/profile", { key: moved.key })).data.deleted, true);
  assert.deepEqual(rows(moved), { profiles: 0, hiscores: 0, hiscore_tasks: 0, hiscore_alltime: 0, hiscore_names: 0, upload_flags: 0 });
});

test("clean-up: remove-public also handles a hiscores record without a profile", scratch, async () => {
  const p = await player();
  await upload(p, { hiscore: true, account: p.name });
  sql(`${paid(p, 700)} ${old(p, 100)} SELECT 1`);
  await cron();
  const hide = script("remove-public.mjs", p.name);
  assert.equal(hide.status, 0, hide.stderr);
  assert.ok(hide.stdout.includes(p.id), "it is shown first");
  assert.equal(await listed(p), null);
  assert.deepEqual(rows(p), { profiles: 0, hiscores: 1, hiscore_tasks: 1, hiscore_alltime: 1, hiscore_names: 0, upload_flags: 0 });
  assert.equal(script("remove-public.mjs", p.name, "--delete").status, 0);
  assert.deepEqual(rows(p), { profiles: 0, hiscores: 0, hiscore_tasks: 0, hiscore_alltime: 0, hiscore_names: 0, upload_flags: 0 });
});
