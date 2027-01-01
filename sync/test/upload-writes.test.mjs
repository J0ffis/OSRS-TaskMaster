// How an upload uses the database (src/uploads.js): few questions, and all or nothing. Runs the service's code here on
// a database in memory, so a question can be made to fail, or something else to happen just before it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import service from "../src/index.js";
import { sampleAccount } from "../../tests/test-account.mjs";
import { LOG_PAGES } from "../src/game-tasks.js";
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

test("hiscores: a collection log that hadn't been read before doesn't count as newly finished", async () => {
  const [barrows, zulrah] = [LOG_PAGES["Barrows Chests"], LOG_PAGES.Zulrah];
  const everything = Object.values(LOG_PAGES).flat(), pet = LOG_PAGES["All Pets"][0];
  const log = (obtained, ids, total = 1700) => ({ collectionLog: { obtained, total, pages: {}, items: Object.fromEntries(ids.map((id) => [id, 1])) } });
  const old = [...new Set([...barrows, pet, ...everything])].slice(0, 420);
  const fresh = everything.find((id) => !old.includes(id));
  const listed = [{ id: "clogrank:Bronze", pts: 25 }, { id: "clogrank:Steel", pts: 75 }, { id: `clog:${barrows[0]}`, pts: 75 }, { id: `clog:${fresh}`, pts: 25 }, { id: `pet:${pet}`, pts: 100 }, { id: "clogpage:Barrows Chests", pts: 75 }]
    .map((t) => ({ ...t, title: t.id, category: "clog" }));
  /** What each upload pays, one after another by a player who has all of `listed`. */
  const paid = async (...logs) => {
    const s = memoryService(), p = await player();
    const put = async (l) => { s.db.exec("UPDATE profiles SET updated_at = updated_at - 60000"); return (await s.upload(p, [], l)).data.hiscore.pts; };
    const first = await put(logs[0]);
    assert.equal((await s.call("PUT", `/v1/picks/${p.id}`, { ...p, body: { tiers: { Quick: listed } } })).status, 200);
    const out = [];
    for (const l of logs.slice(1)) out.push(await put(l));
    return out.map((n, i) => n - (out[i - 1] ?? first));
  };
  const all = log(420, old), rank = log(500, old);

  // The count came late, with the items known or not.
  assert.deepEqual(await paid(log(0, old, 0), all), [0]);
  assert.deepEqual(await paid(log(0, old), all), [0], "0 counted with items logged");
  assert.deepEqual(await paid(log(0, [], 0), all), [0]);
  assert.deepEqual(await paid(log(0, []), all), [0], "only the total had come");
  assert.deepEqual(await paid({ collectionLog: undefined }, all), [0]);
  // The first time the log is opened on a PC: all at once, or after a page of it.
  assert.deepEqual(await paid(log(420, []), all), [0]);
  assert.deepEqual(await paid(log(420, zulrah), all), [0]);

  // What comes after that counts as ever, and so does everything else.
  assert.deepEqual(await paid(log(0, [], 0), all, rank, log(501, [...old, fresh])), [0, 75, 25]);
  assert.deepEqual(await paid(log(420, []), log(421, [fresh])), [25], "a new item the game counted too");
  assert.deepEqual(await paid(log(419, old.slice(1)), all), [75 + 75]);
  assert.deepEqual(await paid(log(421, old), log(421, [...old, fresh])), [25], "seen on the log's page later than the game counted it");
  assert.deepEqual(await paid(log(0, []), log(1, [barrows[0]]), log(100, [barrows[0], fresh])), [75, 25 + 25], "a new account");
});
