// "Nothing new" (GET /v1/profile/:id?known=<mark>): a page that has the latest gets a few bytes instead of the
// whole profile, and anything that changed what it may see gets the usual whole reply (or 404) at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { api, newKey, player, scratch, script, sql, upload } from "./helpers.mjs";

const NOTHING_NEW = '{"unchanged":true}';
const BANK = { supplies: { asOf: 5, counts: { Coal: 98_762 } } };
const supplyGoal = (base) => ({ id: "s", type: "supply", item: "Coal", qty: 500, mode: "obtain", base });
const view = (p, { edit, known } = {}) => api("GET", `/v1/profile/${p.id}${known === undefined ? "" : `?known=${known}`}`, { edit });
/** The marks the owner's page and a visitor's page have after opening the profile. */
async function marks(p) {
  const [owner, visitor] = [await view(p, { edit: p.edit }), await view(p)];
  for (const r of [owner, visitor]) assert.match(r.data.mark, /^[0-9a-f]{32}$/);
  return { owner: owner.data.mark, visitor: visitor.data.mark };
}
const again = async (p, m) => [(await view(p, { edit: p.edit, known: m.owner })).text === NOTHING_NEW, (await view(p, { known: m.visitor })).text === NOTHING_NEW];
/** Uploads again as if the 30 seconds between two uploads were over. */
async function uploadAgain(p, settings) {
  sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${p.id}'`);
  assert.equal((await upload(p, settings)).status, 200);
}

test("nothing new: a few bytes while nothing changed, the whole profile without a mark or with a wrong one", scratch, async () => {
  const p = await player();
  await upload(p, { public: true, extra: BANK });
  const m = await marks(p);
  assert.deepEqual(await again(p, m), [true, true]);
  assert.deepEqual(await marks(p), m, "the same as long as nothing changes");
  assert.equal((await api("GET", `/v1/public/${p.name}`)).data.mark, m.visitor, "opened by name: the same page, by id from then on");
  for (const known of ["", "0", "x".repeat(5_000), "%00", m.owner.slice(1), m.owner.toUpperCase()]) {
    assert.equal((await view(p, { edit: p.edit, known })).data.profile?.player.name, p.name, known.slice(0, 40));
  }
});

test("nothing new: the owner's answer and a visitor's are never each other's", scratch, async () => {
  for (const extra of [BANK, {}]) { // also when both are sent the same profile
    const p = await player();
    await upload(p, { public: true, extra });
    const m = await marks(p);
    assert.notEqual(m.owner, m.visitor);
    for (const edit of [undefined, "x".repeat(32), "short"]) {
      const r = await view(p, { edit, known: m.owner });
      assert.equal(r.data.profile.player.name, p.name, "a visitor with the owner's mark gets the visitor's reply");
      assert.doesNotMatch(r.text, /supplies/);
      assert.equal(r.data.mark, m.visitor);
    }
    const mine = await view(p, { edit: p.edit, known: m.visitor });
    assert.equal(mine.data.mark, m.owner);
    assert.deepEqual(mine.data.profile.supplies, extra.supplies);
    // Another player's mark is nobody else's.
    const other = await player();
    await upload(other, { public: true, extra });
    assert.ok((await view(other, { known: m.visitor })).data.profile);
  }
});

test("nothing new: a new upload, goals, picks and the public setting all count as new", scratch, async () => {
  const p = await player();
  await upload(p, { public: true });
  let m = await marks(p);
  const changes = {
    goals: () => api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: [{ id: "a", type: "skill", skill: "magic", level: 80 }] }),
    picks: () => api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: { tiers: { Quick: [{ id: "x", title: "X", goal: { type: "quest", quest: "Cook's Assistant" } }] } } }),
    "a goal from the panel": () => api("POST", `/v1/goals/${p.id}`, { edit: p.edit, body: { pick: "x" } }),
    "the same goals in another order": async () => {
      const { goals } = (await view(p, { edit: p.edit })).data;
      assert.equal(goals.length, 2);
      return api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: goals.reverse() });
    },
    upload: async () => { await uploadAgain(p, { public: true }); return { status: 200 }; },
    "no longer public": async () => { await uploadAgain(p, { public: false }); return { status: 200 }; },
  };
  for (const [what, change] of Object.entries(changes)) {
    assert.equal((await change()).status, 200, what);
    assert.deepEqual(await again(p, m), [false, false], what);
    m = await marks(p);
    assert.deepEqual(await again(p, m), [true, true], `${what}: until the next change`);
  }
});

test("nothing new: deletes, reset links and switching off apply at once", scratch, async () => {
  const p = await player();
  await upload(p, { public: true, extra: BANK });
  let m = await marks(p);
  // Automatic upload switched off: not public, and the bank counts are gone.
  assert.equal((await api("POST", "/v1/profile/off", { key: p.key, body: {} })).status, 200);
  assert.deepEqual(await again(p, m), [false, false]);
  const off = (await view(p, { edit: p.edit, known: m.owner })).data;
  assert.deepEqual([off.public, off.profile.supplies], [false, undefined]);

  // The same for one that wasn't public: only the owner's page had something to lose.
  const q = await player();
  await upload(q, { extra: BANK });
  m = await marks(q);
  await api("POST", "/v1/profile/off", { key: q.key, body: {} });
  assert.deepEqual(await again(q, m), [false, true]);

  // Taken off by hand after a report.
  const r = await player();
  await upload(r, { public: true, hiscore: true, account: r.name });
  m = await marks(r);
  assert.equal(script("remove-public.mjs", r.name).status, 0);
  assert.deepEqual(await again(r, m), [false, false]);

  // Off the hiscores, with nothing else to switch off: a badge's visitors see that too.
  const s = await player();
  await upload(s, { hiscore: true, account: s.name });
  const unbadged = await marks(s);
  await api("PUT", `/v1/picks/${s.id}`, { edit: s.edit, body: { tiers: {}, view: { showcase: { hiscore: "pts" } } } });
  m = await marks(s);
  assert.notEqual(m.visitor, unbadged.visitor);
  await api("POST", "/v1/profile/off", { key: s.key, body: { hiscore: false } });
  assert.deepEqual(await again(s, m), [false, false]);

  // Reset links: the old address is gone, and its marks mean nothing at the new one.
  m = await marks(r);
  const next = await player(r.name, newKey());
  assert.equal((await api("POST", "/v1/profile/rotate", { key: r.key, body: { newKey: next.key } })).status, 200);
  for (const o of [{ edit: r.edit, known: m.owner }, { known: m.visitor }]) assert.equal((await view(r, o)).status, 404);
  assert.deepEqual(await again(next, m), [false, false]);

  // Deleted.
  m = await marks(next);
  assert.equal((await api("DELETE", "/v1/profile", { key: next.key })).status, 200);
  for (const o of [{ edit: next.edit, known: m.owner }, { known: m.visitor }]) assert.equal((await view(next, o)).status, 404);
});

test("nothing new: a visitor's mark doesn't change with what only the owner sees", scratch, async () => {
  const p = await player();
  await upload(p, { public: true, extra: BANK });
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: [supplyGoal(98_763)] });
  const m = await marks(p);
  // Otherwise trying every number would find the count behind the mark.
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: [supplyGoal(5)] });
  assert.deepEqual(await again(p, m), [false, true]);
});

test("nothing new: only for the website's profile page; the plugin's calls answer as before", scratch, async () => {
  const p = await player();
  const sent = await upload(p, { public: true });
  assert.deepEqual(Object.keys(sent.data), ["ok", "id", "public", "note", "hiscore", "picksAt"]);
  const m = await marks(p);
  const whole = await api("GET", `/v1/picks/${p.id}`, { edit: p.edit });
  assert.deepEqual(Object.keys(whole.data), ["picks", "picksAt", "uploadedAt", "goals"]);
  assert.equal((await api("GET", `/v1/picks/${p.id}?known=${m.owner}`, { edit: p.edit })).text, whole.text);
});
