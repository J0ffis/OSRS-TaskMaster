// A reported name taken off by hand and blocked (scripts/remove-public.mjs --block, --unblock).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, api, cron, newKey, player, script, scratch, sql, uniq, upload } from "./helpers.mjs";

const SHOW = { public: true, hiscore: true, extra: { quests: [{ name: "Cook's Assistant", state: "FINISHED" }] } };
const again = (...ids) => sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id IN (${ids.map((i) => `'${i}'`).join()})`);
const isPublic = async (p) => (await api("GET", `/v1/public/${p.name}`)).data.id === p.id;
const listed = async (p) => (await api("GET", `/v1/hiscores?by=alltime&player=${p.name}`)).data.player !== null;
const run = (...args) => { const r = script("remove-public.mjs", ...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };

test("blocks: a reported player can't show the name again, by a reset, a new key or waiting; its owner can", scratch, async () => {
  const thief = await player(), owner = await player(thief.name);
  await upload(thief, { ...SHOW, account: "thief" });
  assert.equal((await upload(owner, { ...SHOW, account: "owner" })).data.public, false, "the thief was first");
  assert.ok(await isPublic(thief) && await listed(thief));

  const out = run(thief.name, "--block");
  assert.ok(out.includes(thief.id));
  assert.equal(sql(`SELECT id FROM name_blocks WHERE name_key = '${thief.name.toLowerCase()}'`).length, 1, "not the private one with the same name");
  assert.ok(!(await isPublic(thief)) && !(await listed(thief)));

  // The next upload, before the owner's: still private, and told why.
  again(thief.id, owner.id);
  const back = await upload(thief, { ...SHOW, account: "thief" });
  assert.equal(back.data.public, false);
  assert.match(back.data.note, /was reported.*reports@taskmasterhq\.app/);
  assert.equal(back.data.hiscore.listed, false);
  assert.match(back.data.hiscore.note, /was reported/);
  assert.equal((await api("GET", `/v1/hiscores/${thief.id}`, { edit: thief.edit })).data.state, "blocked");

  // Reset my links, then Delete my uploaded data and the same key, then a new key for the same account.
  const moved = await player(thief.name, newKey());
  assert.equal((await api("POST", "/v1/profile/rotate", { key: thief.key, body: { newKey: moved.key } })).status, 200);
  again(moved.id);
  assert.equal((await upload(moved, { ...SHOW, account: "other" })).data.public, false, "the block moved with the key");
  assert.equal((await api("DELETE", "/v1/profile", { key: moved.key })).status, 200);
  assert.equal((await upload(moved, { ...SHOW, account: "other" })).data.public, false, "after deleting");
  assert.equal((await upload(await player(thief.name), { ...SHOW, account: "thief" })).data.public, false, "a new key, the same account");

  const theirs = await upload(owner, { ...SHOW, account: "owner" });
  assert.equal(theirs.data.public, true, "the real owner has the name now");
  assert.ok(await isPublic(owner) && await listed(owner));

  // Another name is no problem for the thief.
  again(moved.id);
  assert.equal((await upload({ ...moved, name: uniq() }, { ...SHOW, account: "thief" })).data.public, true);
});

test("blocks: hold after the clean-up, and --unblock lifts them", scratch, async () => {
  const p = await player();
  await upload(p, { ...SHOW, account: "a" });
  run(p.name, "--block");
  sql(`UPDATE profiles SET updated_at = ${Date.now() - 100 * DAY} WHERE id = '${p.id}'`);
  await cron();
  assert.equal((await api("GET", `/v1/profile/${p.id}`)).status, 404);
  assert.equal((await upload(p, { ...SHOW, account: "a" })).data.public, false);
  assert.ok(run(p.name, "--unblock").includes(p.id));
  again(p.id);
  const r = await upload(p, { ...SHOW, account: "a" });
  assert.equal(r.data.public, true);
  assert.equal(r.data.hiscore.listed, true);
});

test("blocks: --id deals with one profile only, showing the name or not", scratch, async () => {
  const a = await player(), b = await player(a.name);
  await upload(a, { ...SHOW, account: "a" });
  await upload(b, { ...SHOW, account: "b" });
  run(a.name, "--block", "--id", b.id);
  assert.ok(await isPublic(a) && await listed(a), "the other one is left alone");
  run(a.name, "--delete", "--id", a.id);
  assert.equal((await api("GET", `/v1/profile/${a.id}`)).status, 404);
  assert.equal((await api("GET", `/v1/profile/${b.id}`)).status, 200);
  again(b.id);
  assert.equal((await upload(b, { ...SHOW, account: "b" })).data.public, false);
  run(a.name, "--unblock", "--id", b.id);
  assert.deepEqual(sql(`SELECT * FROM name_blocks WHERE id = '${b.id}'`), []);
});

test("blocks: the script refuses what it doesn't understand, and changes nothing", () => {
  for (const args of [["Zezima", "--blok"], ["Zezima", "--block", "--unblock"], ["Zezima", "--unblock", "--delete"], ["Zezima", "--id", "x' OR 1=1 --"], ["Zezima", "--id"], ["--block"]]) {
    assert.equal(script("remove-public.mjs", ...args).status, 2, args.join(" "));
  }
});
