// End-to-end tests against a running service: `npm run dev` in one terminal, then `npm test`.
// SYNC_URL overrides the address (default http://127.0.0.1:8789).
import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { players as samplePlayers } from "../scripts/sample-hiscores.mjs";
import { clearOf } from "./helpers.mjs";

const BASE = process.env.SYNC_URL ?? "http://127.0.0.1:8789";
const SITE = "https://j0ffis.github.io";

const b64url = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha = async (t) => new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
const newKey = () => b64url(webcrypto.getRandomValues(new Uint8Array(32)));
const ids = async (key) => ({ id: b64url(await sha("tm-id:" + key)).slice(0, 22), edit: b64url(await sha("tm-edit:" + key)).slice(0, 32) });
const uniq = () => "T" + Math.random().toString(36).slice(2, 10);
const profile = (name, extra = {}) => ({ schema: 1, syncedAt: Date.now(), player: { name }, skills: { attack: { level: 50, xp: 101333 } }, ...extra });

async function api(method, path, { key, body, headers = {} } = {}) {
  const h = { ...headers };
  if (key) h.Authorization = `Bearer ${key}`;
  if (body !== undefined) h["Content-Type"] = "application/json";
  // Everything is limited per address (new profiles to 5 an hour), and the tests need more: each call
  // is its own visitor, unless the test says who is calling.
  h["CF-Connecting-IP"] ??= `10.${[8, 8, 8].map(() => Math.floor(Math.random() * 256)).join(".")}`;
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, data, headers: r.headers };
}

test("upload, then read by id", async () => {
  const key = newKey(), name = uniq(), { id } = await ids(key);
  const up = await api("PUT", "/v1/profile", { key, body: { profile: profile(name), public: false } });
  assert.equal(up.status, 200);
  assert.equal(up.data.id, id, "server and client derive the same id");
  assert.equal(up.data.picksAt, 0, "the reply says when the website last saved suggestions (never), so the plugin can skip asking");
  const got = await api("GET", `/v1/profile/${id}`);
  assert.equal(got.status, 200);
  assert.equal(got.data.profile.player.name, name);
  assert.deepEqual(got.data.goals, []);
  assert.equal(got.data.public, false);
});

test("a league upload is its own profile, keeps a cleaned multiplier, and is never public", async () => {
  const name = uniq(), main = newKey(), league = newKey();
  const mainId = (await ids(main)).id, leagueId = (await ids(league)).id;
  assert.equal((await api("PUT", "/v1/profile", { key: main, body: { profile: profile(name), public: true, account: "acct-" + name } })).status, 200);
  const lp = profile(name);
  lp.player.league = { name: "Demonic Pacts League<script>", xpMultiplier: 8.9, extra: "dropped" };
  const up = await api("PUT", "/v1/profile", { key: league, body: { profile: lp, public: true, account: "acct-" + name } });
  assert.equal(up.status, 200);
  assert.equal(up.data.public, false, "a league never takes the public name");
  assert.notEqual(leagueId, mainId);
  const got = (await api("GET", `/v1/profile/${leagueId}`)).data.profile.player.league;
  assert.deepEqual(got, { name: "Demonic Pacts Leaguescript", xpMultiplier: 8, points: 0 });
  assert.equal((await api("GET", `/v1/profile/${mainId}`)).data.profile.player.league, undefined, "the main profile is untouched");
  assert.equal((await api("GET", `/v1/public/${name}`)).data.profile.player.name, name, "the main account still holds the public name");
  // The main account carries the trophies the plugin read from the game (cleaned; never from a league profile).
  const mk = newKey(), mp = profile(uniq());
  mp.leagueTrophies = [{ league: "Demonic Pacts", tier: "rune" }, { league: "Demonic Pacts", tier: "bronze" }, { league: "Raging Echoes", tier: "golden" }, { league: "<b>", tier: "iron" }, { league: "", tier: "dragon" }, "x"];
  assert.equal((await api("PUT", "/v1/profile", { key: mk, body: { profile: mp } })).status, 200);
  const mine = await ids(mk);
  assert.deepEqual((await api("GET", `/v1/profile/${mine.id}`, { headers: { "X-Edit-Token": mine.edit } })).data.profile.leagueTrophies, [{ league: "Demonic Pacts", tier: "rune" }, { league: "b", tier: "iron" }]);
  const lk = newKey(), lq = profile(uniq());
  lq.player.league = { name: "Demonic Pacts League", xpMultiplier: 2, points: 777 }; lq.leagueTrophies = [{ league: "X", tier: "bronze" }];
  assert.equal((await api("PUT", "/v1/profile", { key: lk, body: { profile: lq } })).status, 200);
  const lg = (await api("GET", `/v1/profile/${(await ids(lk)).id}`)).data.profile;
  assert.equal(lg.player.league.points, 777);
  assert.equal(lg.leagueTrophies, undefined, "a league profile carries no trophies of its own");
  const odd = profile(uniq()); odd.player.league = { xpMultiplier: 5000 };
  const k2 = newKey();
  assert.equal((await api("PUT", "/v1/profile", { key: k2, body: { profile: odd } })).status, 200);
  assert.deepEqual((await api("GET", `/v1/profile/${(await ids(k2)).id}`)).data.profile.player.league, { name: "League", xpMultiplier: 1, points: 0 });
});

test("the owner's league badge choices are saved cleaned with the picks", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } })).status, 200);
  const view = { style: "balanced", leagueBadges: ["Demonic Pacts", "Demonic Pacts", " Raging Echoes<b> ", 5, ""] };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { headers: { "X-Edit-Token": edit }, body: { tiers: {}, filters: "", view } })).status, 200);
  const got = (await api("GET", `/v1/picks/${id}`)).data.picks.view;
  assert.deepEqual(got.leagueBadges, ["Demonic Pacts", "Raging Echoesb"]);
});

test("your pace: the profile's pace section (totals only) is kept as uploaded", async () => {
  const key = newKey(), { id } = await ids(key);
  const pace = { bosses: { Zulrah: { perHour: 22.5, kills: 40, day: "2026-11-30" } }, slayer: { "Abyssal demons": { perHour: 150, kills: 30, day: "2026-11-30" } } };
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq(), { pace }) } })).status, 200);
  assert.deepEqual((await api("GET", `/v1/profile/${id}`)).data.profile.pace, pace);
});

test("the world an older plugin sent is never stored or served", async () => {
  const key = newKey(), { id } = await ids(key);
  const name = uniq();
  const p = profile(name);
  p.player.world = 337;
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: p, public: true, account: "acct-" + name } })).status, 200);
  for (const path of [`/v1/profile/${id}`, `/v1/public/${name}`]) {
    const got = await api("GET", path);
    assert.equal(got.status, 200);
    assert.equal(got.data.profile.player.name, name);
    assert.equal("world" in got.data.profile.player, false, `${path} has no world`);
  }
});

test("when each Slayer task was finished is shown to the owner only", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  const name = uniq();
  const slayer = { tasksDone: 3, finished: [{ at: 1_700_000_000_000, name: "Abyssal demons", size: 150 }] };
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(name, { slayer }), public: true, account: "acct-" + name } })).status, 200);
  const visitor = (await api("GET", `/v1/profile/${id}`)).data.profile;
  assert.equal(visitor.slayer.tasksDone, 3, "the count stays");
  assert.equal("finished" in visitor.slayer, false, "no finish times for visitors");
  assert.equal("finished" in (await api("GET", `/v1/public/${name}`)).data.profile.slayer, false, "nor on a public profile");
  assert.equal("finished" in (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": "x".repeat(32) } })).data.profile.slayer, false, "a wrong token is a visitor");
  const owner = (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": edit } })).data.profile;
  assert.deepEqual(owner.slayer, slayer, "the owner gets the profile as uploaded");
});

test("supply counts (opt-in bank data) are cleaned, shown to the owner only, and gone with the profile", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  const name = uniq();
  const supplies = { asOf: 1_700_000_000_000, counts: { Shark: 120, "Prayer potion": 16, Zero: 0, Fraction: 1.5, "": 4 }, coins: 5_000_000 };
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(name, { supplies }), public: true, account: "acct-" + name } })).status, 200);
  const owner = (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": edit } })).data.profile;
  assert.deepEqual(owner.supplies, { asOf: 1_700_000_000_000, counts: { Shark: 120, "Prayer potion": 16 } }, "only plain whole counts, nothing extra");
  assert.equal("supplies" in (await api("GET", `/v1/profile/${id}`)).data.profile, false, "not for a share link");
  assert.equal("supplies" in (await api("GET", `/v1/public/${name}`)).data.profile, false, "not on a public profile");
  assert.equal("supplies" in (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": "x".repeat(32) } })).data.profile, false, "a wrong token is a visitor");
  // Delete my uploaded data removes the profile, and the counts with it.
  assert.equal((await api("DELETE", "/v1/profile", { key })).status, 200);
  assert.equal((await api("GET", `/v1/profile/${id}`)).status, 404, "Delete my uploaded data removes the counts with the profile");
});

test("supply goals are saved with the goals", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq(), { supplies: { asOf: 1_700_000_000_000, counts: { Shark: 3 } } }) } })).status, 200);
  const goals = [{ id: "s1", type: "supply", item: "Shark", qty: 100, mode: "obtain", base: 3 }];
  assert.equal((await api("PUT", `/v1/goals/${id}`, { headers: { "X-Edit-Token": edit }, body: { goals, known: [] } })).status, 200);
  const got = (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": edit } })).data;
  assert.deepEqual(got.goals, goals);
  assert.deepEqual(got.profile.supplies.counts, { Shark: 3 });
});

test("supply counts without the time of a bank visit aren't kept, nor a goal's starting count then", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq(), { supplies: { counts: { Shark: 3 } } }) } })).status, 200);
  const goals = [{ id: "s1", type: "supply", item: "Shark", qty: 100, mode: "obtain", base: 3 }];
  assert.equal((await api("PUT", `/v1/goals/${id}`, { headers: { "X-Edit-Token": edit }, body: { goals, known: [] } })).status, 200);
  const got = (await api("GET", `/v1/profile/${id}`, { headers: { "X-Edit-Token": edit } })).data;
  assert.equal("supplies" in got.profile, false, "no time of the last bank visit, so no section");
  assert.deepEqual(got.goals, [{ ...goals[0], base: null }], "counted from the next bank visit");
});

test("private profiles can't be found by name", async () => {
  const key = newKey(), name = uniq();
  await api("PUT", "/v1/profile", { key, body: { profile: profile(name) } });
  assert.equal((await api("GET", `/v1/public/${name}`)).status, 404);
});

test("public profiles can be found by name, any capitalisation", async () => {
  const key = newKey(), name = uniq();
  await api("PUT", "/v1/profile", { key, body: { profile: profile(name), public: true, account: "acct-" + name } });
  const got = await api("GET", `/v1/public/${name.toLowerCase()}`);
  assert.equal(got.status, 200);
  assert.equal(got.data.profile.player.name, name);
});

test("a second account can't take a public name that's in use", async () => {
  const name = uniq();
  await api("PUT", "/v1/profile", { key: newKey(), body: { profile: profile(name), public: true, account: "owner" } });
  const other = await api("PUT", "/v1/profile", { key: newKey(), body: { profile: profile(name), public: true, account: "impostor" } });
  assert.equal(other.status, 200);
  assert.equal(other.data.public, false);
  assert.match(other.data.note, /already showing this name/);
});

test("the same account with a new key takes its own name over", async () => {
  const name = uniq();
  const first = newKey(), second = newKey();
  await api("PUT", "/v1/profile", { key: first, body: { profile: profile(name), public: true, account: "me" } });
  const r = await api("PUT", "/v1/profile", { key: second, body: { profile: profile(name, { questPoints: 7 }), public: true, account: "me" } });
  assert.equal(r.data.public, true);
  const got = await api("GET", `/v1/public/${name}`);
  assert.equal(got.data.profile.questPoints, 7);
});

test("goals need the edit token", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const goals = [{ id: "g1", type: "quest", quest: "Dragon Slayer II" }];
  assert.equal((await api("PUT", `/v1/goals/${id}`, { body: goals })).status, 403, "no token");
  assert.equal((await api("PUT", `/v1/goals/${id}`, { body: goals, headers: { "X-Edit-Token": "x".repeat(32) } })).status, 403, "wrong token");
  assert.equal((await api("PUT", `/v1/goals/${id}`, { body: goals, headers: { "X-Edit-Token": edit } })).status, 200);
  assert.deepEqual((await api("GET", `/v1/profile/${id}`)).data.goals, goals);
});

// Takes about 30 seconds: it waits out the gap between uploads, as the plugin does.
test("an upload within 30 s is refused with Retry-After; sent again then, it lands and keeps goals and picks", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  const name = uniq();
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(name) } })).status, 200);
  await api("PUT", `/v1/goals/${id}`, { body: [{ id: "g", type: "custom", text: "Fire cape" }], headers: { "X-Edit-Token": edit } });
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [{ id: "keep", title: "Do keep" }] } }, headers: { "X-Edit-Token": edit } });

  // "Show my profile publicly" switched on right after that upload: refused, not quietly dropped.
  const soon = await api("PUT", "/v1/profile", { key, body: { profile: profile(name, { questPoints: 9 }), public: true } });
  assert.equal(soon.status, 429);
  const wait = Number(soon.headers.get("Retry-After"));
  assert.ok(wait >= 1 && wait <= 30, `Retry-After ${wait}`);
  assert.equal(soon.data.retryAfter, wait);
  assert.equal((await api("GET", `/v1/public/${name}`)).status, 404, "still private");
  assert.equal((await api("GET", `/v1/profile/${id}`)).data.profile.questPoints, undefined, "the refused profile isn't stored");

  await new Promise((r) => setTimeout(r, wait * 1000 + 300));
  const again = await api("PUT", "/v1/profile", { key, body: { profile: profile(name, { questPoints: 9 }), public: true } });
  assert.equal(again.status, 200);
  assert.equal(again.data.public, true);
  const got = await api("GET", `/v1/public/${name}`);
  assert.equal(got.data.profile.questPoints, 9);
  assert.equal(got.data.goals.length, 1, "goals survive the upload");
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Quick[0].id, "keep", "picks survive the upload");
});

test("bad uploads are refused", async () => {
  assert.equal((await api("PUT", "/v1/profile", { body: { profile: profile("x") } })).status, 401, "no key");
  assert.equal((await api("PUT", "/v1/profile", { key: "short", body: { profile: profile("x") } })).status, 401, "malformed key");
  assert.equal((await api("PUT", "/v1/profile", { key: newKey(), body: "not json" })).status, 400);
  assert.equal((await api("PUT", "/v1/profile", { key: newKey(), body: { profile: { player: {} } } })).status, 400, "not a profile");
  assert.equal((await api("PUT", "/v1/profile", { key: newKey(), body: { profile: profile("x", { wealth: { total: 1 } }) } })).status, 400, "wealth");
  const big = profile("x", { pad: "a".repeat(604_000) });
  assert.equal((await api("PUT", "/v1/profile", { key: newKey(), body: { profile: big } })).status, 413, "too large");
});

test("a body sent in chunks with no Content-Length is refused once it passes the limit", async () => {
  // Just past the 604 KB a body may have. With megabytes still to send, the local dev server drops the
  // connection while the test is writing, and the 413 is sometimes lost.
  const chunk = new TextEncoder().encode("a".repeat(100_000));
  let sent = 0;
  const key = newKey();
  const body = new ReadableStream({ pull(controller) { if (sent++ < 7) controller.enqueue(chunk); else controller.close(); } });
  const r = await fetch(BASE + "/v1/profile", {
    method: "PUT", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body, duplex: "half",
  });
  assert.equal(r.status, 413, "700 KB in chunks is too large");
  await r.arrayBuffer();
  assert.equal((await api("GET", `/v1/profile/${(await ids(key)).id}`)).status, 404, "nothing was stored");
});

test("two uploads at the same moment: one lands, the other is told to wait", async () => {
  const key = newKey(), name = uniq();
  const send = () => api("PUT", "/v1/profile", { key, body: { profile: profile(name) } });
  const statuses = (await Promise.all([send(), send(), send()])).map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 429, 429]);
});

const pick = (id, extra = {}) => ({ id, title: `Do ${id}`, detail: "Because", category: "clog", progress: 0.5, icon: { item: 4151 }, ...extra });

test("picks: the owner's website saves them, anyone with the id reads them", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks, null, "none until the website saves some");
  const body = { tiers: { Quick: [pick("a"), pick("b", { icon: { skill: "attack" }, wilderness: true })], Long: [pick("c", { icon: null })] }, filters: "all" };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { body })).status, 403, "no token");
  const saved = await api("PUT", `/v1/picks/${id}`, { body, headers: { "X-Edit-Token": edit } });
  assert.equal(saved.status, 200);
  const got = await api("GET", `/v1/picks/${id}`);
  assert.equal(got.status, 200);
  assert.deepEqual(got.data.picks.tiers.Quick.map((p) => p.id), ["a", "b"]);
  assert.deepEqual(got.data.picks.tiers.Quick[1].icon, { skill: "attack" });
  assert.equal(got.data.picks.tiers.Quick[1].wilderness, true);
  assert.equal(got.data.picks.tiers.Quick[0].effort, "Quick", "tier comes from where the pick is listed");
  assert.deepEqual(got.data.picks.tiers.Medium, []);
  assert.ok(got.data.picksAt > 0);
});

test("picks: the reply carries the goals, for the plugin's completion alerts", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.goals, [], "no goals yet");
  const goals = [{ id: "g1", type: "skill", skill: "slayer", level: 85 }];
  assert.equal((await api("PUT", `/v1/goals/${id}`, { body: goals, headers: { "X-Edit-Token": edit } })).status, 200);
  assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.goals, goals);
});

test("picks: odd input is cleaned or refused", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const h = { "X-Edit-Token": edit };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { body: { tiers: [] }, headers: h })).status, 400, "tiers must be an object");
  assert.equal((await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: Array.from({ length: 16 }, (_, i) => pick("p" + i)) } }, headers: h })).status, 400, "too many");
  assert.equal((await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [{ title: "no id" }] } }, headers: h })).status, 400, "missing id");
  const odd = pick("x", { title: "T".repeat(500), icon: { item: -5 }, progress: 7, extra: "dropped", category: "<b>" });
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Long: [odd], Nonsense: [pick("y")] } }, headers: h });
  const p = (await api("GET", `/v1/picks/${id}`)).data.picks;
  assert.equal(p.tiers.Long[0].title.length, 160, "long titles are cut");
  assert.equal(p.tiers.Long[0].icon, null, "bad item id dropped");
  assert.equal(p.tiers.Long[0].progress, null, "progress out of range dropped");
  assert.equal(p.tiers.Long[0].extra, undefined, "unknown fields dropped");
  assert.equal(p.tiers.Nonsense, undefined, "unknown tiers dropped");
});

test("picks: the old 'Bonus' tier name is read as Challenge", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Bonus: [pick("big-log")] } }, headers: { "X-Edit-Token": edit } });
  const t = (await api("GET", `/v1/picks/${id}`)).data.picks.tiers;
  assert.deepEqual(t.Challenge.map((p) => p.id), ["big-log"]);
  assert.equal(t.Challenge[0].effort, "Challenge");
  assert.equal(t.Bonus, undefined);
});

test("picks: the Collection log list keeps each pick's own tier", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const clog = [{ ...pick("quick-log"), effort: "Quick" }, { ...pick("long-pet"), effort: "Long" }, { ...pick("odd"), effort: "Nonsense" }];
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")], Clog: clog } }, headers: { "X-Edit-Token": edit } });
  const t = (await api("GET", `/v1/picks/${id}`)).data.picks.tiers;
  assert.deepEqual(t.Clog.map((p) => p.id), ["quick-log", "long-pet", "odd"]);
  assert.deepEqual(t.Clog.map((p) => p.effort), ["Quick", "Long", "Clog"]);
  assert.equal(t.Quick[0].effort, "Quick");
  // Without it (Fastest logs first off) the list is empty, and the panel hides the option.
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] } }, headers: { "X-Edit-Token": edit } });
  assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Clog, []);
});

test("picks: the Mixed list keeps each pick's own tier", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const mix = [{ ...pick("m1"), effort: "Quick" }, { ...pick("m2"), effort: "Medium" }, { ...pick("m3"), effort: "Long" }];
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")], Mix: mix } }, headers: { "X-Edit-Token": edit } });
  const t = (await api("GET", `/v1/picks/${id}`)).data.picks.tiers;
  assert.deepEqual(t.Mix.map((p) => p.effort), ["Quick", "Medium", "Long"]);
  assert.equal(t.Quick[0].effort, "Quick");
  // An old website sends none: the list is empty, not an error.
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] } }, headers: { "X-Edit-Token": edit } });
  assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Mix, []);
});

test("picks: the owner's view is saved for visitors, cleaned", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const view = { style: "mix", off: ["pets", "BAD!", "goals"], content: { wilderness: true, clues: false, evil: true }, hidden: ["clog:4151", 5, "x".repeat(200)] };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] }, view } })).status, 403, "only the owner saves it");
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] }, view }, headers: { "X-Edit-Token": edit } });
  const got = (await api("GET", `/v1/picks/${id}`)).data.picks.view;
  assert.deepEqual(got, { style: "mix", off: ["pets", "goals"], content: { wilderness: true }, hidden: ["clog:4151"] });
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: {}, view: { style: "sideways" } }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.view.style, "balanced", "unknown styles fall back");
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: {}, view: { style: "long", fastest: true } }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.view.fastest, true, "Fastest logs first is kept for visitors");
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: {}, view: { style: "long", fastest: "yes" } }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.view.fastest, undefined, "only true switches it on");
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: {} }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.view, null, "no view saved");
});

test("picks: the owner's showcase is kept in the view for visitors, as plain names", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const put = (view) => api("PUT", `/v1/picks/${id}`, { body: { tiers: {}, view }, headers: { "X-Edit-Token": edit } });
  const viewOf = async () => (await api("GET", `/v1/picks/${id}`)).data.picks.view;
  await put({ style: "mix", showcase: { item: " Abyssal whip ", boss: "Vorkath", quest: "", skill: "slayer", extra: "no", pet: "x" } });
  assert.deepEqual((await viewOf()).showcase, { item: "Abyssal whip", boss: "Vorkath", skill: "slayer" }, "four slots, trimmed, empty ones dropped");
  await put({ style: "mix", showcase: { item: 5, boss: ["x"], quest: null, skill: {} } });
  assert.equal((await viewOf()).showcase, undefined, "only text is kept");
  await put({ style: "mix", showcase: { item: "x".repeat(500) } });
  assert.equal((await viewOf()).showcase.item.length, 80, "names are cut to 80 characters");
  await put({ style: "mix", showcase: "Abyssal whip" });
  assert.equal((await viewOf()).showcase, undefined, "not an object");
  await put({ style: "mix", showcase: [{ item: "a" }] });
  assert.equal((await viewOf()).showcase, undefined, "not a list");
  await put({ style: "mix" });
  assert.equal((await viewOf()).showcase, undefined, "no showcase, none saved");
});

test("picks: the pinned route is saved for the panel, cleaned and capped", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const step = (i) => ({ key: `quest:Q${i}`, title: `Do Q${i}`, hours: i ? null : "about 3–5 hours", for: ["Dragon Slayer II", 7], goal: i === 1, note: i === 2 ? "Also needs: 100 Kudos." : undefined, extra: "dropped" });
  const route = { goals: ["Dragon Slayer II"], done: 3, total: 40, left: 37, time: "About 1 hour", steps: [...Array.from({ length: 40 }, (_, i) => step(i)), { title: "no key" }] };
  const view = { style: "mix", route: { goals: ["g1", "g2", 3], keys: ["quest:Q0"] } };
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] }, route, view }, headers: { "X-Edit-Token": edit } });
  const got = (await api("GET", `/v1/picks/${id}`)).data.picks;
  assert.equal(got.route.steps.length, 30, "at most 30 steps");
  assert.deepEqual(got.route.steps[0], { key: "quest:Q0", title: "Do Q0", hours: "about 3–5 hours", for: ["Dragon Slayer II"], goal: false, note: null, pts: 0 });
  assert.equal(got.route.steps[1].goal, true);
  assert.equal(got.route.steps[2].note, "Also needs: 100 Kudos.");
  assert.deepEqual([got.route.done, got.route.total, got.route.left, got.route.time], [3, 40, 37, "About 1 hour"]);
  assert.deepEqual(got.view.route, { goals: ["g1", "g2"], keys: ["quest:Q0"] }, "visitors get the goal ids");
  // A route dragged into a custom order carries that order (strings only) for visitors.
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] }, route, view: { style: "mix", route: { goals: ["g1"], keys: [], order: ["quest:Q1", 7, "quest:Q0"] } } }, headers: { "X-Edit-Token": edit } });
  assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.picks.view.route.order, ["quest:Q1", "quest:Q0"], "the dragged order is kept");
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: {}, route: "nonsense" }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.route, null, "unpinned or bad: no route");
});

test("make it a goal (panel): adds the goal the saved pick carries, once", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  const tok = { "X-Edit-Token": edit };
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  await api("PUT", `/v1/goals/${id}`, { body: [{ id: "g0", type: "custom", text: "Fire cape" }], headers: tok });
  const goal = { type: "quest", quest: "Dragon Slayer II" };
  const body = { tiers: { Quick: [pick("quest:Dragon Slayer II", { goal: { ...goal, id: "dropped" } }), pick("odd", { goal: { type: "wealth", gp: 1 } })] } };
  await api("PUT", `/v1/picks/${id}`, { body, headers: tok });
  const saved = (await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Quick;
  assert.deepEqual(saved[0].goal, goal, "goal kept without its id");
  assert.equal(saved[1].goal, null, "unknown goal kinds are dropped");

  assert.equal((await api("POST", `/v1/goals/${id}`, { body: { pick: "quest:Dragon Slayer II" } })).status, 403, "needs the edit token");
  const add = await api("POST", `/v1/goals/${id}`, { body: { pick: "quest:Dragon Slayer II" }, headers: tok });
  assert.equal(add.status, 200);
  assert.equal(add.data.added, true);
  assert.equal(add.data.goal.quest, "Dragon Slayer II");
  const again = await api("POST", `/v1/goals/${id}`, { body: { pick: "quest:Dragon Slayer II" }, headers: tok });
  assert.equal(again.data.added, false, "already a goal");
  assert.equal(again.data.goal.id, add.data.goal.id);
  assert.equal((await api("POST", `/v1/goals/${id}`, { body: { pick: "odd" }, headers: tok })).status, 400, "no goal for that pick");
  assert.equal((await api("POST", `/v1/goals/${id}`, { body: { pick: "gone" }, headers: tok })).status, 404, "not in the list");
  const goals = (await api("GET", `/v1/profile/${id}`)).data.goals;
  assert.deepEqual(goals.map((g) => g.type), ["custom", "quest"]);
});

test("goals: a website save keeps goals added elsewhere since it loaded", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  const tok = { "X-Edit-Token": edit };
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  await api("PUT", `/v1/goals/${id}`, { body: [{ id: "a", type: "custom", text: "A" }, { id: "b", type: "custom", text: "B" }], headers: tok });
  // Meanwhile the panel adds "p"; the website (which loaded a and b) deletes b and adds c.
  await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("x", { goal: { type: "quest", quest: "Monkey Madness II" } })] } }, headers: tok });
  const p = (await api("POST", `/v1/goals/${id}`, { body: { pick: "x" }, headers: tok })).data.goal;
  const r = await api("PUT", `/v1/goals/${id}`, { body: { goals: [{ id: "a", type: "custom", text: "A" }, { id: "c", type: "custom", text: "C" }], known: ["a", "b", "c"] }, headers: tok });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.goals.map((g) => g.id), ["a", "c", p.id], "b stays deleted, p is kept");
  assert.deepEqual((await api("GET", `/v1/profile/${id}`)).data.goals.map((g) => g.id), ["a", "c", p.id]);
});

test("picks: the profile says when picks were saved, so the website re-sends them after a delete", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.equal((await api("GET", `/v1/profile/${id}`)).data.picksAt, null, "none saved yet");
  const saved = await api("PUT", `/v1/picks/${id}`, { body: { tiers: { Quick: [pick("a")] } }, headers: { "X-Edit-Token": edit } });
  assert.equal((await api("GET", `/v1/profile/${id}`)).data.picksAt, saved.data.picksAt);
  // Delete my uploaded data, then the next upload: same id, but no picks until the website saves again.
  await api("DELETE", "/v1/profile", { key });
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.equal((await api("GET", `/v1/profile/${id}`)).data.picksAt, null);
});

test("delete removes the profile", async () => {
  const key = newKey(), { id } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.equal((await api("DELETE", "/v1/profile", { key })).data.deleted, true);
  assert.equal((await api("GET", `/v1/profile/${id}`)).status, 404);
});

test("reset links: everything moves to the new key and old links stop working", async () => {
  const oldKey = newKey(), next = newKey();
  const before = await ids(oldKey), after = await ids(next);
  const name = uniq();
  await api("PUT", "/v1/profile", { key: oldKey, body: { profile: profile(name) } });
  const goals = [{ id: "g1", type: "quest", quest: "Dragon Slayer II" }];
  await api("PUT", `/v1/goals/${before.id}`, { body: goals, headers: { "X-Edit-Token": before.edit } });
  await api("PUT", `/v1/picks/${before.id}`, { body: { tiers: { Quick: [pick("p")] } }, headers: { "X-Edit-Token": before.edit } });

  const r = await api("POST", "/v1/profile/rotate", { key: oldKey, body: { newKey: next } });
  assert.equal(r.status, 200);
  assert.equal(r.data.id, after.id);

  assert.equal((await api("GET", `/v1/profile/${before.id}`)).status, 404, "old share link is gone");
  assert.equal((await api("PUT", `/v1/goals/${before.id}`, { body: [], headers: { "X-Edit-Token": before.edit } })).status, 404, "old owner link can't edit");
  const got = await api("GET", `/v1/profile/${after.id}`);
  assert.equal(got.data.profile.player.name, name, "profile moved");
  assert.deepEqual(got.data.goals, goals, "goals moved");
  assert.equal((await api("GET", `/v1/picks/${after.id}`)).data.picks.tiers.Quick[0].id, "p", "picks moved");
  assert.equal((await api("PUT", `/v1/goals/${after.id}`, { body: goals, headers: { "X-Edit-Token": before.edit } })).status, 403, "old edit token doesn't work on the new id");
  assert.equal((await api("PUT", `/v1/goals/${after.id}`, { body: goals, headers: { "X-Edit-Token": after.edit } })).status, 200, "new owner link works");
  assert.equal((await api("PUT", "/v1/profile", { key: oldKey, body: { profile: profile(name) } })).data.id, before.id, "the old key would start a new, empty profile");
});

test("reset links: refused without the current key or with a bad new key", async () => {
  const key = newKey();
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  assert.equal((await api("POST", "/v1/profile/rotate", { body: { newKey: newKey() } })).status, 401, "no key");
  assert.equal((await api("POST", "/v1/profile/rotate", { key: newKey(), body: { newKey: newKey() } })).status, 404, "a key with nothing uploaded");
  assert.equal((await api("POST", "/v1/profile/rotate", { key, body: { newKey: "short" } })).status, 400, "malformed new key");
  assert.equal((await api("POST", "/v1/profile/rotate", { key, body: { newKey: key } })).status, 400, "same key");
  const taken = newKey();
  await api("PUT", "/v1/profile", { key: taken, body: { profile: profile(uniq()) } });
  assert.equal((await api("POST", "/v1/profile/rotate", { key, body: { newKey: taken } })).status, 409, "a key someone already uses");
});

test("unknown ids and paths are 404", async () => {
  assert.equal((await api("GET", "/v1/profile/AAAAAAAAAAAAAAAAAAAAAA")).status, 404);
  assert.equal((await api("GET", "/v1/profile/../../etc")).status, 404);
  assert.equal((await api("GET", "/nope")).status, 404);
  // A broken %-escape in a public name is "no such profile", not a server error.
  assert.equal((await api("GET", "/v1/public/%E0%A4%A")).status, 404);
});

test("CORS: only the listed websites get access", async () => {
  const ok = await fetch(BASE + "/v1/profile/AAAAAAAAAAAAAAAAAAAAAA", { headers: { Origin: SITE } });
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), SITE);
  const bad = await fetch(BASE + "/v1/profile/AAAAAAAAAAAAAAAAAAAAAA", { headers: { Origin: "https://evil.example" } });
  assert.equal(bad.headers.get("Access-Control-Allow-Origin"), null);
  const pre = await fetch(BASE + "/v1/goals/AAAAAAAAAAAAAAAAAAAAAA", { method: "OPTIONS", headers: { Origin: SITE } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /X-Edit-Token/);
});

test("picks: a log row's time estimate (Fastest logs first) reaches the panel, trimmed", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const body = { tiers: { Medium: [pick("a", { est: "~12 h" }), pick("b"), pick("c", { est: 12 }), pick("d", { est: "x".repeat(50) })] } };
  await api("PUT", `/v1/picks/${id}`, { body, headers: { "X-Edit-Token": edit } });
  const got = (await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Medium;
  assert.deepEqual(got.map((p) => p.est), ["~12 h", null, null, "x".repeat(20)]);
  assert.deepEqual(got.map((p) => p.id), ["a", "b", "c", "d"], "order is kept: the panel shows them as the website sent them");
});

// The by-hand removal of a reported public profile (scripts/remove-public.mjs). It needs the
// scratch database's folder, which only `npm run test:local` knows (SYNC_STATE).
const removePublic = (name, ...flags) => spawnSync(process.execPath,
  [join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "remove-public.mjs"), name, "--local", "--persist-to", process.env.SYNC_STATE, ...flags],
  { encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });

test("removing a public profile by hand: off the name lookup, private link still works; --delete removes it", { skip: !process.env.SYNC_STATE && "needs npm run test:local" }, async () => {
  const key = newKey(), name = uniq(), { id } = await ids(key);
  assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(name), public: true, account: "reported" } })).status, 200);
  assert.equal((await api("GET", `/v1/public/${name}`)).status, 200, "public before the report");

  const hidden = removePublic(name);
  assert.equal(hidden.status, 0, hidden.stderr);
  assert.equal((await api("GET", `/v1/public/${name}`)).status, 404, "gone from the name lookup");
  const kept = await api("GET", `/v1/profile/${id}`);
  assert.equal(kept.status, 200, "the owner's private link still works");
  assert.equal(kept.data.public, false);

  const gone = removePublic(name, "--delete");
  assert.equal(gone.status, 0, gone.stderr);
  assert.equal((await api("GET", `/v1/profile/${id}`)).status, 404, "--delete removes the profile itself");
});

test("removing a public profile by hand refuses anything that isn't a player name", () => {
  const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "remove-public.mjs"), "x'; DROP TABLE profiles; --"], { encoding: "utf8" });
  assert.equal(r.status, 2, "usage error, nothing run");
});

// The hiscore tests upload the same profile several times, so they move its last upload back past the
// 30 s gap in the scratch database.
const backdate = (id, ms = 60_000) => sql(`UPDATE profiles SET updated_at = updated_at - ${ms} WHERE id = '${id}'`);
const sql = (command) => {
  const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "wrangler", "bin", "wrangler.js"),
    "d1", "execute", "taskmaster", "--local", "--persist-to", process.env.SYNC_STATE, "--command", command],
  { cwd: join(dirname(fileURLToPath(import.meta.url)), ".."), encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  assert.equal(r.status, 0, r.stderr);
};
const scratch = { skip: !process.env.SYNC_STATE && "needs npm run test:local" };
// Real quests, because only those pay: worth 25, 50, 15 and 50.
const QUEST = { A: "Animal Magnetism", B: "A Kingdom Divided", C: "A New Leaf", D: "Architectural Alliance" };
const quests = (...done) => ({ quests: Object.entries(QUEST).map(([q, name]) => ({ name, state: done.includes(q) ? "FINISHED" : "NOT_STARTED" })) });
const quest = (q, pts) => ({ id: `quest:${QUEST[q]}`, title: QUEST[q], category: "quests", pts });

test("hiscores: tasks finished after joining count once, old progress never, and leaving takes the name off", scratch, async () => {
  const key = newKey(), name = uniq(), { id, edit } = await ids(key);
  const put = (done, hiscore) => api("PUT", "/v1/profile", { key, body: { profile: profile(name, quests(...done)), hiscore, account: "acct-" + name } });
  const find = async (by = "pts") => (await api("GET", `/v1/hiscores?by=${by}`)).data.players.find((p) => p.name === name);

  const first = await put([], false);
  assert.equal(first.data.hiscore, null, "not joined: nothing about hiscores");
  const picks = { tiers: { Medium: [quest("A", 25), quest("B", 50)], Mix: [quest("B", 50)] }, goalPts: { g1: 15, g2: 40 } };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { headers: { "X-Edit-Token": edit }, body: picks })).status, 200);
  assert.equal((await api("GET", `/v1/picks/${id}`)).data.picks.tiers.Medium[0].pts, 25, "the panel gets the points");

  // A was finished before joining: it never counts.
  backdate(id);
  const joined = await put(["A"], true);
  assert.deepEqual(joined.data.hiscore, { listed: true, pts: 0, tasks: 0, rank: null, note: null });
  assert.equal(await find(), undefined, "no tasks yet, so not shown");

  // A goal for something already done doesn't count either; a real one (C) does.
  await api("PUT", `/v1/goals/${id}`, { headers: { "X-Edit-Token": edit }, body: [{ id: "g1", type: "quest", quest: QUEST.C }, { id: "g2", type: "quest", quest: QUEST.A }] });
  backdate(id);
  const two = await put(["A", "B", "C"], true);
  assert.equal(two.data.hiscore.pts, 65, "B (listed twice) once, and the goal C");
  assert.equal(two.data.hiscore.tasks, 2);
  assert.ok(two.data.hiscore.rank >= 1);
  const row = await find();
  assert.deepEqual({ ...row, rank: 0 }, { rank: 0, name, pts: 65, tasks: 2, public: false }, "a name and totals, never an id");
  assert.equal((await find("tasks")).tasks, 2);

  backdate(id);
  assert.equal((await put(["A", "B", "C"], true)).data.hiscore.pts, 65, "not twice");

  // Reset my links keeps the points; the old key has none.
  const key2 = newKey(), id2 = (await ids(key2)).id;
  assert.equal((await api("POST", "/v1/profile/rotate", { key, body: { newKey: key2 } })).status, 200);
  assert.equal((await find()).pts, 65);
  const put2 = (done, hiscore) => api("PUT", "/v1/profile", { key: key2, body: { profile: profile(name, quests(...done)), hiscore, account: "acct-" + name } });

  // Leaving takes the name off and stops the count; joining again brings the points back.
  backdate(id2);
  assert.equal((await put2(["A", "B", "C"], false)).data.hiscore, null);
  assert.equal(await find(), undefined, "off the hiscores");
  backdate(id2);
  assert.equal((await put2(["A", "B", "C"], true)).data.hiscore.pts, 65);

  assert.equal((await api("DELETE", "/v1/profile", { key: key2 })).status, 200);
  assert.equal(await find(), undefined, "Delete my uploaded data removes the entry");
});

test("hiscores: All-time is the full total, from before joining and since, each task once", scratch, async () => {
  let key = newKey();
  const name = uniq();
  const put = async (done, hiscore, extra = {}) => {
    const r = await api("PUT", "/v1/profile", { key, body: { profile: profile(name, { ...quests(...done), ...extra }), hiscore, account: "acct-" + name } });
    assert.equal(r.status, 200);
    backdate((await ids(key)).id);
    return r.data.hiscore;
  };
  const find = async (by) => (await api("GET", `/v1/hiscores?by=${by}`)).data.players.find((p) => p.name === name);
  const ever = async () => { const p = await find("alltime"); return p && [p.pts, p.tasks]; };

  // The very first upload, already joined.
  assert.deepEqual(await put(["A", "B"], true, { diaries: { Desert: { elite: true } } }), { listed: true, pts: 0, tasks: 0, rank: null, note: null }, "the panel's points stay as they were");
  assert.deepEqual({ ...(await find("alltime")), rank: 0 }, { rank: 0, name, pts: 25 + 50 + 120, tasks: 3, public: false });
  assert.equal(await find("pts"), undefined, "nothing finished with TaskMaster");
  assert.equal(await find("tasks"), undefined);

  await put(["A", "B", "C"], true, { quests: "odd", diaries: null, collectionLog: { obtained: 300 } });
  assert.deepEqual(await ever(), [75, 2], "worked out again each time; an odd section counts as 0");

  const key2 = newKey();
  assert.equal((await api("POST", "/v1/profile/rotate", { key, body: { newKey: key2 } })).status, 200);
  key = key2;
  assert.deepEqual(await ever(), [75, 2], "Reset my links keeps it");

  await put(["A", "B", "C"], false);
  assert.equal(await ever(), undefined, "leaving takes the name off");
  await put(["A", "B", "C"], true);
  assert.deepEqual(await ever(), [90, 3], "up to date on joining again");

  // Tasks finished with TaskMaster count from the same upload: D is a quest (also in the profile,
  // paid our own 50, not the 60 it was sent with); the level isn't something the profile side counts.
  const { id, edit } = await ids(key);
  await api("PUT", `/v1/picks/${id}`, { headers: { "X-Edit-Token": edit }, body: { tiers: { Medium: [quest("D", 60), { id: "lvl:magic:50", title: "Magic", category: "skills", pts: 10 }] } } });
  const magic = (level, xp) => ({ skills: { magic: { level, xp } } });
  await put(["A", "B", "C"], true, magic(40, 37_224));
  const both = await put(["A", "B", "C", "D"], true, magic(50, 101_333));
  assert.deepEqual([both.pts, both.tasks], [60, 2]);
  assert.deepEqual(await ever(), [90 + 50 + 10, 5]);
  assert.deepEqual([(await find("pts")).pts, (await find("tasks")).tasks], [60, 2], "Points and Tasks done: TaskMaster only");
  await put([], false);
  await put(["A"], true);
  assert.deepEqual(await ever(), [25 + 50 + 10, 3], "points kept from an earlier join count again, even when the profile no longer shows them");
  assert.equal((await find("pts")).pts, 60);

  // Hidden by hand: off this tab too. Deleting removes the row, not only the listing.
  const count = () => {
    const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "taskmaster", "--local", "--json",
      "--persist-to", process.env.SYNC_STATE, "--command", "SELECT COUNT(*) AS n FROM hiscore_alltime WHERE id NOT IN (SELECT id FROM profiles)"], { cwd: join(dirname(fileURLToPath(import.meta.url)), ".."), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout)[0].results[0].n;
  };
  const removePublic = (...args) => assert.equal(spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "remove-public.mjs"), name, "--local", "--persist-to", process.env.SYNC_STATE, ...args]).status, 0);
  removePublic();
  assert.equal(await ever(), undefined);
  removePublic("--delete");
  assert.equal(count(), 0, "removing by hand leaves no row behind");
  key = newKey();
  await put(["A"], true);
  assert.deepEqual(await ever(), [25, 1]);
  assert.equal((await api("DELETE", "/v1/profile", { key })).status, 200);
  assert.equal(await ever(), undefined);
  assert.equal(count(), 0, "nor does Delete my uploaded data");

  // A league account never joins, whatever it has done.
  const league = profile(uniq(), quests("A"));
  league.player.league = { name: "L", xpMultiplier: 5 };
  await api("PUT", "/v1/profile", { key: newKey(), body: { profile: league, hiscore: true, account: "x" } });
  assert.ok(!(await api("GET", "/v1/hiscores?by=alltime")).data.players.some((p) => p.name === league.player.name));
});

test("hiscores badge: the saved choice comes back with a rank from the service, only while on the hiscores", scratch, async () => {
  const key = newKey(), name = uniq(), { id, edit } = await ids(key);
  const own = { headers: { "X-Edit-Token": edit } };
  const put = async (done, extra = {}) => { assert.equal((await api("PUT", "/v1/profile", { key, body: { profile: profile(name, quests(...done)), hiscore: true, public: true, account: "acct-" + name, ...extra } })).status, 200); backdate(id); };
  const save = (hiscore) => api("PUT", `/v1/picks/${id}`, { ...own, body: { tiers: { Medium: [quest("B", 25), quest("C", 50)] }, view: { style: "mix", showcase: { skill: "slayer", hiscore } } } });
  const owner = async () => (await api("GET", `/v1/profile/${id}`, own)).data.hiscore;
  const visitor = async () => (await api("GET", `/v1/profile/${id}`)).data;
  const rankOn = async (by) => (await api("GET", `/v1/hiscores?by=${by}`)).data.players.find((p) => p.name === name)?.rank;

  await put(["A"], { hiscore: false });
  await save("alltime");
  assert.deepEqual(await owner(), { state: "out", ranks: {} }, "not joined");
  assert.equal("hiscore" in (await visitor()), false, "and visitors aren't told");

  await put(["A"]);
  assert.deepEqual(await owner(), { state: "listed", ranks: { alltime: { rank: await rankOn("alltime"), pts: 25, tasks: 1 } } }, "only the list that was picked");
  await save("pts");
  assert.deepEqual(await owner(), { state: "listed", ranks: {} }, "nothing finished with TaskMaster yet");
  assert.equal("hiscore" in (await visitor()), false);

  await put(["A", "B", "C"]);
  const pts = { rank: await rankOn("pts"), pts: 65, tasks: 2 };
  assert.ok(pts.rank >= 1);
  assert.deepEqual((await visitor()).hiscore, { ranks: { pts } }, "by share link");
  assert.deepEqual((await api("GET", `/v1/public/${name}`)).data.hiscore, { ranks: { pts } }, "by public name");

  // The picker: all three, for the owner only.
  const all = await api("GET", `/v1/hiscores/${id}`, own);
  assert.deepEqual(all.data, { state: "listed", ranks: { alltime: { rank: await rankOn("alltime"), pts: 25 + 50 + 15, tasks: 3 }, pts, tasks: { ...pts, rank: await rankOn("tasks") } } });
  assert.equal((await api("GET", `/v1/hiscores/${id}`)).status, 403);
  assert.equal((await api("GET", `/v1/hiscores/${"x".repeat(22)}`, own)).status, 404);

  // Only the three lists are kept, never a figure.
  for (const odd of ["Alltime", "rank", 1, { rank: 1 }, ["pts"], "x'; --"]) {
    await save(odd);
    assert.deepEqual((await api("GET", `/v1/picks/${id}`)).data.picks.view.showcase, { skill: "slayer" }, JSON.stringify(odd));
    assert.equal("hiscore" in (await visitor()), false);
  }

  // Another account holding the name, leaving, and coming back.
  await save("tasks");
  assert.equal((await visitor()).hiscore.ranks.tasks.tasks, 2);
  await put(["A", "B", "C"], { hiscore: false });
  assert.equal("hiscore" in (await visitor()), false, "left: no badge");
  await put(["A", "B", "C"]);
  assert.equal((await visitor()).hiscore.ranks.tasks.tasks, 2, "back again, the choice was kept");
  const second = newKey(), secondIds = await ids(second);
  await api("PUT", "/v1/profile", { key: second, body: { profile: profile(name), hiscore: true, account: "someone-else" } });
  assert.deepEqual((await api("GET", `/v1/profile/${secondIds.id}`, { headers: { "X-Edit-Token": secondIds.edit } })).data.hiscore, { state: "taken", ranks: {} });
  for (const k of [key, second]) await api("DELETE", "/v1/profile", { key: k });
});

test("hiscores: one account per name, shared with public profiles; leagues never join", async () => {
  const name = uniq();
  const up = (key, extra, prof = profile(name)) => api("PUT", "/v1/profile", { key, body: { profile: prof, ...extra } });
  assert.equal((await up(newKey(), { hiscore: true, account: "owner" })).data.hiscore.listed, true);
  assert.equal((await up(newKey(), { hiscore: true, account: "owner" })).data.picksAt, 0, "the reply carries both the hiscores part and picksAt");
  const other = (await up(newKey(), { hiscore: true, account: "impostor" })).data;
  assert.equal(other.hiscore.listed, false);
  assert.match(other.hiscore.note, /Another account/);
  assert.equal((await up(newKey(), { public: true, account: "impostor" })).data.public, false, "nor as a public profile");
  assert.equal((await up(newKey(), { hiscore: true, account: "owner" })).data.hiscore.listed, true, "the same account with a new key takes over");
  const league = profile(uniq());
  league.player.league = { name: "L", xpMultiplier: 5 };
  assert.equal((await up(newKey(), { hiscore: true, account: "x" }, league)).data.hiscore, null);
});

test("sample hiscores: made-up players fill three pages, and clearing removes only them", scratch, async () => {
  const run = (...args) => {
    const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "sample-hiscores.mjs"), "--persist-to", process.env.SYNC_STATE, ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  // A real test account on the hiscores: it must come through untouched.
  const key = newKey(), name = uniq(), { id, edit } = await ids(key);
  const put = (done) => api("PUT", "/v1/profile", { key, body: { profile: profile(name, quests(...done)), hiscore: true, account: "acct-" + name } });
  await put([]);
  await api("PUT", `/v1/picks/${id}`, { headers: { "X-Edit-Token": edit }, body: { tiers: { Medium: [quest("B", 999_999)] } } });
  backdate(id);
  const mine = (await put(["B"])).data.hiscore;
  assert.equal(mine.tasks, 1);
  const page = async (by, n) => (await api("GET", `/v1/hiscores?by=${by}&page=${n}`)).data;
  const before = (await page("pts", 1)).total;

  run();
  run(); // again: replaced, not doubled
  const first = await page("pts", 1);
  assert.equal(first.total, before + 59, "60, less the one with no tasks");
  assert.equal(first.pages, 3);
  const all = [...first.players, ...(await page("pts", 2)).players, ...(await page("pts", 3)).players].filter((p) => p.name.startsWith("Sample "));
  assert.deepEqual(all.map((p) => [p.name, p.pts, p.tasks, p.public]).sort(),
    samplePlayers().filter((p) => p.tasks).map((p) => [p.name, p.pts, p.tasks, p.open]).sort(), "totals add up from the tasks");
  const ever = [];
  for (let n = 1; n <= 4; n++) ever.push(...(await page("alltime", n)).players.filter((p) => p.name.startsWith("Sample ")));
  assert.deepEqual(ever.map((p) => [p.name, p.pts, p.tasks]).sort(), samplePlayers().map((p) => [p.name, p.ever.pts, p.ever.tasks]).sort(), "all 60 on All-time");
  // By id: name lookups are rate limited, and the last test counts them.
  const linked = samplePlayers().find((p) => p.open);
  const opened = (await api("GET", `/v1/profile/${linked.id}`)).data;
  assert.deepEqual([opened.public, opened.profile.player.name], [true, linked.name], "a linked name opens a profile");
  assert.ok(opened.profile.skills.Attack || Object.keys(opened.profile.skills).length > 20, "with a whole account in it");

  // A badge's link: ?player= gives the page that player is on, whichever way the name is typed.
  const jump = async (by, player) => (await api("GET", `/v1/hiscores?by=${by}&player=${encodeURIComponent(player)}`)).data;
  const ways = [(n) => n, (n) => n.toLowerCase(), (n) => n.toUpperCase().replace(" ", "_"), (n) => n.replace(" ", "-")];
  const checkAll = async (by) => {
    const pages = [];
    do pages.push(await page(by, pages.length + 1)); while (pages.length < pages[0].pages);
    const listed = pages.flatMap((p, i) => p.players.map((x) => [x.name, i]));
    await Promise.all(listed.map(async ([n, i], at) => assert.deepEqual(await jump(by, ways[at % 4](n)), { ...pages[i], player: n }, `${by}: ${n}`)));
    return pages;
  };
  for (const by of ["pts", "tasks", "alltime"]) assert.equal((await checkAll(by)).length, 3, "first, middle and last page");
  // Everyone level, so the list is by name and every page break is inside a tie.
  sql("UPDATE hiscores SET pts = 100, tasks = 5 WHERE id LIKE 'sample-hiscore-%'; UPDATE hiscore_alltime SET pts = 100, tasks = 5 WHERE id LIKE 'sample-hiscore-%'");
  for (const by of ["pts", "tasks", "alltime"]) {
    const [one, two] = await checkAll(by);
    assert.equal(one.players.at(-1).rank, two.players[0].rank, "a shared rank on both sides");
  }
  sql("UPDATE hiscores SET listed = 0 WHERE id = 'sample-hiscore-0000003'; UPDATE hiscores SET tasks = 0, pts = 0 WHERE id = 'sample-hiscore-0000006'");
  // Not listed, nothing finished, unknown and odd names all get the same answer: page 1.
  for (const n of ["Sample 03", "Sample 06", "Nobody Here", "", "   ", "<b>x</b>", "' OR 1=1 --", "x".repeat(500), "%"]) {
    assert.deepEqual(await jump("pts", n), { ...(await page("pts", 1)), player: null }, n);
  }
  assert.equal((await jump("alltime", "Sample 06")).player, "Sample 06", "still on this one");
  assert.equal("player" in (await page("pts", 1)), false);

  run("--clear");
  const after = await page("pts", 1);
  assert.ok(!(await page("alltime", 1)).players.some((p) => p.name.startsWith("Sample ")));
  assert.equal(after.total, before);
  assert.deepEqual(after.players.find((p) => p.name === name), { rank: 1, name, pts: mine.pts, tasks: 1, public: false });
  assert.equal((await api("GET", `/v1/profile/${linked.id}`)).status, 404);
  await api("DELETE", "/v1/profile", { key });
});

test("hiscores: odd points and addresses are cleaned", async () => {
  const key = newKey(), { id, edit } = await ids(key);
  await api("PUT", "/v1/profile", { key, body: { profile: profile(uniq()) } });
  const tiers = { Quick: [quest("A", 1e9), quest("B", -5), quest("C", "9"), quest("D", 1.5)] };
  assert.equal((await api("PUT", `/v1/picks/${id}`, { headers: { "X-Edit-Token": edit }, body: { tiers, goalPts: { g: 1e9, h: "x", ["i".repeat(50)]: 5 } } })).status, 200);
  const { picks } = (await api("GET", `/v1/picks/${id}`)).data;
  assert.deepEqual(picks.tiers.Quick.map((p) => p.pts), [500, 0, 0, 0]);
  assert.deepEqual(picks.goalPts, { g: 500 });
  const odd = await api("GET", "/v1/hiscores?by=name;drop&page=-3");
  assert.equal(odd.status, 200);
  assert.equal(odd.data.by, "pts");
  assert.equal(odd.data.page, 1);
});

test("admin stats: needs the admin token, and returns counts only", async () => {
  const admin = process.env.ADMIN_TOKEN ?? "local-admin-token-1234"; // the dev script's and with-service.mjs's value
  const stats = (token) => api("GET", "/v1/admin/stats", token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  assert.equal((await stats()).status, 401, "no token");
  assert.equal((await stats("not-the-admin-token-at-all")).status, 401, "wrong token");
  assert.equal((await api("GET", "/v1/admin/stats", { key: newKey() })).status, 401, "a player's upload key isn't an admin token");
  const before = (await stats(admin)).data;
  const key = newKey(), name = uniq();
  await api("PUT", "/v1/profile", { key, body: { profile: profile(name), public: true, account: "acct-" + name } });
  const r = await stats(admin);
  assert.equal(r.status, 200);
  assert.equal(r.data.total, before.total + 1);
  assert.equal(r.data.publicProfiles, before.publicProfiles + 1);
  assert.equal(r.data.newProfiles.d1, before.newProfiles.d1 + 1);
  assert.equal(r.data.active.d30, before.active.d30 + 1);
  assert.equal(r.data.perDay.length, 30);
  assert.equal(r.data.perDay.at(-1).newProfiles, before.perDay.at(-1).newProfiles + 1, "today's bucket");
  const text = JSON.stringify(r.data);
  assert.ok(!text.includes(name) && !text.includes((await ids(key)).id), "no player name or profile id in the numbers");
  assert.deepEqual(Object.keys(r.data).sort(), ["active", "flagged", "generatedAt", "hiscores", "history", "newProfiles", "perDay", "publicProfiles", "returning", "service", "total", "withGoals", "withPicks"]);
});

// Last on purpose: it uses up this PC's name lookups for a minute. (Running `npm test` again
// against the same `npm run dev` used to fail the lookup tests within that minute; `npm run test:local`
// starts a new service each time.)
test("rate limit: name lookups past 20 a minute get 429 with Retry-After; calls with an id don't count", async () => {
  await clearOf(60_000, 10_000);
  let r;
  const headers = { "CF-Connecting-IP": "192.0.2.20" };
  for (let i = 0; i < 25 && r?.status !== 429; i++) r = await api("GET", `/v1/public/${uniq()}`, { headers });
  assert.equal(r.status, 429, "refused within 21 lookups");
  assert.equal(r.headers.get("Retry-After"), "60");
  assert.match(r.data.error, /Try again in a minute/);
  assert.equal((await api("GET", "/v1/profile/AAAAAAAAAAAAAAAAAAAAAA", { headers })).status, 404, "reading by id has its own, higher limit");
});

test("rate limit: uploads past 60 a minute from one address get 429 with Retry-After, before any key is checked", async () => {
  await clearOf(60_000, 10_000);
  let r;
  const headers = { "CF-Connecting-IP": "192.0.2.21" };
  for (let i = 0; i < 65 && r?.status !== 429; i++) r = await api("PUT", "/v1/profile", { headers, body: { profile: profile("x") } });
  assert.equal(r.status, 429, "refused within 61 uploads");
  assert.equal(r.headers.get("Retry-After"), "60");
  assert.match(r.data.error, /Too many uploads/);
});