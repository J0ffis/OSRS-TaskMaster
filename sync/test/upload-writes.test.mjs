// How an upload uses the database (src/uploads.js): few questions, and all or nothing. Runs the service's code here on
// a database in memory, so a question can be made to fail, or something else to happen just before it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import service from "../src/index.js";
import { sampleAccount } from "../../tests/test-account.mjs";
import { player } from "./helpers.mjs";

const migrations = new URL("../migrations/", import.meta.url);
const TABLES = ["profiles", "hiscores", "hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags"];
const QUESTS = ["A Kingdom Divided", "A New Leaf"]; // 50 and 15 points

/** The service on its own database. `before(statements)` runs before each question to it; `failAt`: the write in a batch that fails. */
function memoryService() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(migrations).sort()) db.exec(readFileSync(new URL(f, migrations), "utf8"));
  const w = { db, questions: 0, before: () => {}, failAt: null };
  const run = ({ sql, args }) => {
    const values = /\?\d/.test(sql) ? [Object.fromEntries(args.map((v, i) => [`?${i + 1}`, v]))] : args;
    const s = db.prepare(sql);
    return /^\s*SELECT/.test(sql) ? { results: s.all(...values), meta: { changes: 0 } } : { results: [], meta: { changes: Number(s.run(...values).changes) } };
  };
  const ask = async (list, answer) => { w.questions++; w.before(list); return answer(); };
  const make = (sql, args = []) => {
    const s = { sql, args, bind: (...a) => make(sql, a) };
    return { ...s, first: () => ask([s], () => run(s).results[0] ?? null), all: () => ask([s], () => run(s)), run: () => ask([s], () => run(s)) };
  };
  const batch = (list) => ask(list, () => {
    db.exec("BEGIN");
    try {
      const out = list.map((s, i) => { if (i === w.failAt) throw new Error("D1_ERROR: made to fail"); return run(s); });
      db.exec("COMMIT");
      return out;
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  });
  const env = { DB: { prepare: make, batch }, ADMIN_TOKEN: "test" };
  w.call = async (method, path, { key, edit, body }) => {
    w.questions = 0;
    const r = await service.fetch(new Request(`https://service.test${path}`, { method, headers: { Authorization: `Bearer ${key}`, "X-Edit-Token": edit }, body: JSON.stringify(body) }), env);
    return { status: r.status, data: await r.json() };
  };
  w.upload = (p, done = [], extra = {}) => {
    const profile = { ...sampleAccount("main"), ...extra };
    profile.player = { ...profile.player, name: p.name };
    profile.quests = profile.quests.map((q) => ({ ...q, state: done.includes(q.name) ? "FINISHED" : "NOT_STARTED" }));
    return w.call("PUT", "/v1/profile", { key: p.key, body: { profile, public: true, hiscore: true, account: p.tag ?? p.key } });
  };
  /** As if the last uploads were a minute earlier. */
  w.later = () => db.exec("UPDATE profiles SET updated_at = updated_at - 60000");
  w.stored = () => Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r, created_at: 0, updated_at: 0, picks_at: r.picks_at && 1 }))]));
  w.points = (p) => { const r = db.prepare("SELECT pts, tasks FROM hiscores WHERE id = ?").get(p.id); return [r.pts, r.tasks]; };
  return w;
}

const [mine, before] = [await player("Newname"), await player("Newname")];
before.tag = mine.key; // an older profile of the same account, which has the name
/** A player with two quests on their list and bank counts, about to finish both, stop sharing the counts and take a name. */
async function ready() {
  const w = memoryService();
  await w.upload(before);
  await w.upload({ ...mine, name: "Oldname" }, [], { supplies: { asOf: 5, counts: { Coal: 7 } } });
  const Quick = QUESTS.map((quest) => ({ id: `quest:${quest}`, title: quest, detail: "1/2, as of last bank visit", pts: 10, goal: { type: "quest", quest } }));
  assert.equal((await w.call("PUT", `/v1/picks/${mine.id}`, { ...mine, body: { tiers: { Quick } } })).status, 200);
  assert.equal((await w.call("PUT", `/v1/goals/${mine.id}`, { ...mine, body: [{ id: "s", type: "supply", item: "Coal", qty: 9, base: 3 }] })).status, 200);
  w.later();
  return w;
}

test("upload: two questions to the database, a third for a new player or a finished task", async () => {
  const w = await ready();
  assert.equal((await w.upload(mine, QUESTS)).status, 200);
  assert.deepEqual([w.questions, w.points(mine)], [3, [65, 2]]);
  w.later();
  assert.equal((await w.upload(mine, QUESTS)).status, 200);
  assert.deepEqual([w.questions, w.points(mine)], [2, [65, 2]], "nothing counts twice");
  await w.upload(await player());
  assert.equal(w.questions, 3);
  await w.upload(mine);
  assert.equal(w.questions, 1, "too soon: refused after the first");
});

test("upload: one that fails anywhere changes nothing, and sent again it counts in full, once", async () => {
  const good = await ready();
  await good.upload(mine, QUESTS);
  const quiet = console.error;
  console.error = () => {};
  try {
    let failed = 0;
    const fails = async (what, arrange) => {
      const w = await ready();
      const was = w.stored();
      arrange(w);
      const r = await w.upload(mine, QUESTS);
      if (r.status === 200) return false;
      assert.equal(r.status, 503);
      assert.deepEqual(w.stored(), was, what);
      Object.assign(w, { failAt: null, before: () => {} });
      assert.equal((await w.upload(mine, QUESTS)).status, 200);
      assert.deepEqual(w.stored(), good.stored(), `${what}, then again`);
      return !!++failed;
    };
    for (let n = 1; await fails(`question ${n}`, (w) => { w.before = () => { if (w.questions === n) throw new Error("D1_ERROR: made to fail"); }; }); n++);
    for (let i = 0; await fails(`statement ${i}`, (w) => { w.failAt = i; }); i++);
    assert.ok(failed > 10, `${failed} places`);
  } finally { console.error = quiet; }
});

test("upload: refused because another one got in first, even in the same millisecond, it stores nothing", async (t) => {
  const w = await ready();
  t.mock.method(Date, "now", () => 1_900_000_000_000);
  w.db.exec("UPDATE profiles SET updated_at = 1800000000000");
  const was = w.stored();
  w.before = (list) => { if (list.some((s) => /^INSERT INTO profiles/.test(s.sql))) w.db.prepare("UPDATE profiles SET updated_at = ? WHERE id = ?").run(Date.now(), mine.id); };
  const r = await w.upload(mine, QUESTS);
  assert.deepEqual([r.status, r.data.retryAfter], [429, 30]);
  assert.deepEqual(w.stored(), was);
});
