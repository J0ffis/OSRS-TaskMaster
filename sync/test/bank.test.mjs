// Bank counts never reach anyone but their owner, by any reply, whether the player shares them now or
// has stopped. Each count here is a number that appears nowhere else, so a stranger's replies can simply
// be searched for it. Needs a running service, like api.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { goalsWithoutBank, picksWithoutBank } from "../src/bank.js";

const BASE = process.env.SYNC_URL ?? "http://127.0.0.1:8789";
const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = { skip: !process.env.SYNC_STATE && "needs npm run test:local" };

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const sha = async (t) => new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
const newKey = () => b64url(webcrypto.getRandomValues(new Uint8Array(32)));
// Each call is its own visitor, so the per-address limits don't get in the way.
const address = () => `10.${[8, 8, 8].map(() => Math.floor(Math.random() * 256)).join(".")}`;

async function api(method, path, { key, edit, body } = {}) {
  // A connection per request: the scripts below block this process for longer than the service keeps an
  // idle one open, and the next request would go out on a connection that is already closed.
  const headers = { Connection: "close", "CF-Connecting-IP": address(), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(edit ? { "X-Edit-Token": edit } : {}) };
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, data: JSON.parse(text) };
}
const run = (script, ...args) => {
  const r = spawnSync(process.execPath, [join(sync, ...script), ...args, "--persist-to", process.env.SYNC_STATE], { cwd: sync, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const sql = (command) => JSON.parse(run(["node_modules", "wrangler", "bin", "wrangler.js"], "d1", "execute", "taskmaster", "--local", "--json", "--command", command))[0].results;
const clear = (...args) => run(["scripts", "clear-bank-counts.mjs"], "--local", ...args);

// What the counts are: 4243 doses, 71777 logs (from 61999), 8317 bars.
const COUNTS = { "Prayer potion": 4243, "Magic logs": 71777, "Steel bar": 8317 };
const NUMBERS = /4,?243|71,?777|61,?999|8,?317|9,?778|0\.471/; // 9,778: the logs since the goal was made; 0.471: the bar
const goals = [
  { id: "keep", type: "supply", item: "Prayer potion", qty: 9000, mode: "maintain" },
  { id: "more", type: "supply", item: "Magic logs", qty: 20000, mode: "obtain", base: 61999 },
  { id: "met", type: "supply", item: "Steel bar", qty: 50, mode: "maintain" },
  { id: "quest", type: "quest", quest: "A Kingdom Divided" },
];
const row = (id, detail, progress, extra = {}) => ({ id, title: id, detail, category: "goals", progress, icon: null, ...extra });
const asOf = "as of last bank visit, 3 days ago";
const step = (key, note = null, extra = {}) => ({ key, title: key, hours: null, for: ["B"], goal: false, note, ...extra });
const bankSteps = [
  step("iron:quest:A Kingdom Divided", `Ironman: 9000 × Steel bar [you hold 8317, as of last bank visit]: smelt them.`),
  step("quest:A Kingdom Divided", null, { pts: 50, goal: true }),
];
const picks = (route) => ({
  tiers: {
    Quick: [
      row("goal:keep", `Currently 4,243/9,000 doses, ${asOf}.`, 4243 / 9000),
      row("goal:more", `Currently 9,778/20,000 more (71,777 held, ${asOf}).`, 0.4889, { goal: { type: "supply", item: "Magic logs", qty: 20000, mode: "obtain", base: 61999 } }),
      { ...row("quest:Animal Magnetism", "A quest", null, { category: "quests", pts: 25 }), goal: { type: "quest", quest: "Animal Magnetism" } },
    ],
    Mix: [row("goal:waiting", `Currently counting from your next bank visit (71,777 now, ${asOf}).`, 0, { effort: "Quick" }), row("goal:quest", "Currently not started.", 0, { effort: "Medium" })],
  },
  view: { style: "mix", route: { goals: ["quest"], keys: ["quest:A Kingdom Divided"] } },
  goalPts: { quest: 50 },
  route: { goals: ["B"], done: 0, total: 2, left: 2, time: "", steps: bankSteps },
  ...route,
});
// The website's own copy of that route for visitors: every supply, held or not.
const visitorRoute = { goals: ["B"], done: 0, total: 3, left: 3, time: "About 5 hours", steps: [step("skill:woodcutting:1210421", "Ironman: to get your own magic logs for B."), step("iron:quest:A Kingdom Divided", "Ironman: 9000 × Steel bar: smelt them."), bankSteps[1]] };

async function player() {
  const key = newKey(), name = "B" + Math.random().toString(36).slice(2, 10);
  const id = b64url(await sha("tm-id:" + key)).slice(0, 22), edit = b64url(await sha("tm-edit:" + key)).slice(0, 32);
  const profile = (extra) => ({ schema: 1, player: { name }, skills: { attack: { level: 50, xp: 101333 } }, quests: ["A", "B"].map((q) => ({ name: q, state: "NOT_STARTED" })), ...extra });
  const upload = async (extra = {}, body = {}) => {
    const r = await api("PUT", "/v1/profile", { key, body: { profile: profile(extra), public: true, hiscore: true, account: "acct-" + name, ...body } });
    assert.equal(r.status, 200, r.text);
    if (process.env.SYNC_STATE) sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${id}'`);
    return r.data;
  };
  /** Everything anyone without the edit token can ask for about this player. */
  const stranger = async () => {
    const paths = [`/v1/profile/${id}`, `/v1/public/${name}`, `/v1/picks/${id}`, "/v1/hiscores?by=alltime", "/v1/hiscores"];
    const replies = await Promise.all(paths.flatMap((p) => [api("GET", p), api("GET", p, { edit: "x".repeat(32) })]));
    for (const r of replies) assert.equal(r.status, 200);
    return { text: replies.map((r) => r.text).join("\n"), profile: replies[0].data, picks: replies[4].data };
  };
  return { key, id, edit, name, upload, stranger, owner: (path) => api("GET", path, { edit }) };
}
const share = { supplies: { asOf: 1_700_000_000_000, counts: COUNTS } };

function nothingShown(seen, when) {
  // Without the times and ids: their digits can hold any number by chance.
  const text = seen.text.replace(/"(picksAt|updatedAt|uploadedAt)":\d+/g, "").replace(/"id":"[\w-]{22}"/g, "");
  assert.doesNotMatch(text, NUMBERS, `${when}: no number from the bank`);
  assert.doesNotMatch(seen.text, /bank visit|you hold|supplies":|visitorRoute/, `${when}: nor anything that says there is one`);
  assert.deepEqual(seen.picks.picks.tiers.Quick.map((p) => p.id), ["quest:Animal Magnetism"], `${when}: no supply goal rows, met or not; the others stay`);
  assert.equal(seen.picks.picks.tiers.Quick[0].pts, 25);
  assert.deepEqual(seen.picks.picks.tiers.Mix.map((p) => p.id), ["goal:quest"]);
  for (const list of [seen.profile.goals, seen.picks.goals]) assert.deepEqual(list, goals.map((g) => ("base" in g ? { ...g, base: null } : g)), `${when}: the goals themselves stay`);
}

test("bank counts: a stranger sees none of them, before or after they're switched off", scratch, async () => {
  const p = await player();
  await p.upload(share);
  assert.equal((await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } })).status, 200);
  assert.equal((await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks({ visitorRoute }) })).status, 200);

  // The owner, the website's and the plugin's requests, still gets all of it.
  const mine = (await p.owner(`/v1/picks/${p.id}`)).data;
  assert.deepEqual(mine.goals, goals);
  assert.deepEqual(mine.picks.tiers.Quick.map((x) => x.id), ["goal:keep", "goal:more", "quest:Animal Magnetism"]);
  assert.match(mine.picks.route.steps[0].note, /you hold 8317/);
  assert.equal("visitorRoute" in mine.picks, false);
  assert.deepEqual((await p.owner(`/v1/profile/${p.id}`)).data.profile.supplies.counts, COUNTS);

  const on = await p.stranger();
  nothingShown(on, "sharing");
  assert.deepEqual(on.picks.picks.route.steps.map((s) => s.key), visitorRoute.steps.map((s) => s.key), "the route planned without the counts");
  assert.equal(on.picks.picks.route.time, "About 5 hours");

  // Switched off: the next upload has no counts, and nothing of them is left in the database.
  const before = mine.picksAt;
  await p.upload();
  nothingShown(await p.stranger(), "after switching off");
  const [stored] = sql(`SELECT profile || goals || picks AS everything FROM profiles WHERE id = '${p.id}'`);
  assert.doesNotMatch(stored.everything, NUMBERS, "not stored either");
  const owner = (await p.owner(`/v1/picks/${p.id}`)).data;
  assert.ok(owner.picksAt > before, "a new time, so the panel and the website notice");
  assert.equal(owner.goals[1].base, null, "gather more counts from the next bank visit");
  assert.deepEqual(owner.picks.goalPts, { quest: 50 });

  // A page left open from before saves its old copies: still nothing comes back.
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } });
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks({ visitorRoute }) });
  nothingShown(await p.stranger(), "an old page saving");
  assert.doesNotMatch(sql(`SELECT goals || picks AS everything FROM profiles WHERE id = '${p.id}'`)[0].everything, NUMBERS);

  // The points were kept: B is on the route and a goal.
  const r = await p.upload({ quests: [{ name: "Animal Magnetism", state: "FINISHED" }, { name: "A Kingdom Divided", state: "FINISHED" }] });
  assert.deepEqual([r.hiscore.pts, r.hiscore.tasks], [75, 2]);
  await api("DELETE", "/v1/profile", { key: p.key });
});

test("bank counts: picks saved by an older website are safe too, and its other rows stay", scratch, async () => {
  const p = await player();
  await p.upload(share);
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } });
  const old = picks();
  old.view.route = { goals: ["quest"], keys: ["iron:quest:A Kingdom Divided", "quest:A Kingdom Divided"], order: ["iron:quest:A Kingdom Divided", "quest:A Kingdom Divided"] };
  old.route.steps = [step("skill:woodcutting:1210421", "Ironman: to get your own magic logs for B."), ...bankSteps];
  old.route.total = old.route.left = 3;
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: old });
  for (const when of ["sharing", "after switching off"]) {
    const seen = await p.stranger();
    nothingShown(seen, when);
    assert.deepEqual(seen.picks.picks.route.steps.map((s) => s.key), ["quest:A Kingdom Divided"]);
    assert.deepEqual([seen.picks.picks.route.total, seen.picks.picks.route.left], [1, 1]);
    assert.deepEqual(seen.picks.picks.view.route, { goals: ["quest"], keys: ["quest:A Kingdom Divided"], order: ["quest:A Kingdom Divided"] });
    if (when === "sharing") await p.upload();
  }
  await api("DELETE", "/v1/profile", { key: p.key });
});

test("bank counts: an Ironman who never shared any keeps the whole route, for everyone", async () => {
  const p = await player();
  await p.upload();
  const plain = picks();
  plain.tiers = {};
  plain.route.steps = [step("iron:quest:A Kingdom Divided", "Ironman: 6 × Steel bar: smelt them."), bankSteps[1]];
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: plain });
  for (const edit of [undefined, p.edit]) {
    assert.deepEqual((await api("GET", `/v1/picks/${p.id}`, { edit })).data.picks.route.steps.map((s) => s.key), ["iron:quest:A Kingdom Divided", "quest:A Kingdom Divided"]);
  }
  await api("DELETE", "/v1/profile", { key: p.key });
});

test("bank counts: the clean-up script clears stored rows of players who don't share, and only those", scratch, async () => {
  const [gone, sharing] = [await player(), await player()];
  for (const p of [gone, sharing]) {
    await p.upload(share);
    await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } });
    await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks() });
  }
  // As the service from before this left it: the counts gone from the profile, the rest still there.
  sql(`UPDATE profiles SET profile = json_remove(profile, '$.supplies') WHERE id = '${gone.id}'`);
  const stored = (p) => sql(`SELECT goals, picks, picks_at FROM profiles WHERE id = '${p.id}'`)[0];
  const [was, other] = [stored(gone), stored(sharing)];
  assert.match(was.goals + was.picks, NUMBERS);

  assert.match(clear(), /1 profile without bank counts has something left.*Nothing was changed/);
  assert.deepEqual(stored(gone), was, "without --apply it only looks");
  assert.match(clear("--apply"), /taken out/);
  const now = stored(gone);
  assert.doesNotMatch(now.goals + now.picks, NUMBERS);
  assert.deepEqual(JSON.parse(now.goals), goalsWithoutBank(goals));
  assert.deepEqual(JSON.parse(now.picks), { ...picksWithoutBank(JSON.parse(was.picks), goals, false), visitorRoute: "same" }, "the same as the service does");
  assert.ok(now.picks_at > was.picks_at);
  assert.deepEqual(stored(sharing), other, "a player who shares counts keeps theirs");
  assert.match(clear("--apply"), /^0 profiles/, "nothing left to do");
  for (const p of [gone, sharing]) await api("DELETE", "/v1/profile", { key: p.key });
});

test("bank counts: the clean-up script needs to be told which database", () => {
  const r = spawnSync(process.execPath, [join(sync, "scripts", "clear-bank-counts.mjs"), "--apply"], { encoding: "utf8" });
  assert.equal(r.status, 2);
});
