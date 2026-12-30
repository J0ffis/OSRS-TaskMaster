// What a visitor is sent, whatever way they ask and however old the stored profile is; and that a profile
// from the plugin is stored as it was sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { api, clearOf, newKey, player, scratch, sql, upload } from "./helpers.mjs";
import { SAMPLE_IDS, fullAccount, sampleAccount } from "../../tests/test-account.mjs";

const copy = (v) => JSON.parse(JSON.stringify(v));
const TROPHIES = [{ league: "Shattered Relics", tier: "rune" }, { league: "Raging Echoes", tier: "dragon" }];
const PRIVATE = {
  slayer: { points: 7, streak: 3, finished: [{ at: 1_700_000_000_123, name: "Hellhounds", size: 98_761 }] },
  supplies: { asOf: 1_700_000_000_456, counts: { Coal: 98_762 } },
  leagueTrophies: TROPHIES,
};
const goals = [{ id: "s", type: "supply", item: "Coal", qty: 500, mode: "obtain", base: 98_763 }];
const picks = (leagueBadges) => ({
  tiers: { Mix: [{ id: "goal:s", title: "Coal", detail: "98,764/99,264, as of last bank visit", category: "goals", goal: goals[0] }] }, view: { leagueBadges },
});

/** Every way someone who isn't the owner can ask for the profile, its goals and its picks. */
async function seen(p, id = p.id) {
  const ways = [[`/v1/profile/${id}`], [`/v1/profile/${id}`, "x".repeat(32)], [`/v1/profile/${id}`, "short"], [`/v1/public/${p.name}`], [`/v1/picks/${id}`], [`/v1/picks/${id}`, "x".repeat(32)]];
  const replies = await Promise.all(ways.map(([path, edit]) => api("GET", path, { edit })));
  for (const r of replies) {
    assert.equal(r.status, 200, r.text);
    assert.doesNotMatch(r.text, /9876\d|98,76\d|supplies|"finished"|1700000000/);
  }
  const [first, ...same] = replies.slice(0, 4).map((r) => r.data.profile);
  for (const other of same) assert.deepEqual(other, first, "every way shows the same");
  assert.deepEqual(first.slayer, { points: 7, streak: 3 }, "the rest of the Slayer part stays");
  return first.leagueTrophies?.map((t) => t.league) ?? [];
}

test("visitors: nothing private by any way, and the trophies follow the player's choice without an upload", scratch, async () => {
  const p = await player();
  assert.equal((await upload(p, { public: true, extra: PRIVATE })).status, 200);
  assert.equal((await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } })).status, 200);
  assert.deepEqual(await seen(p), [], "none chosen");
  for (const chosen of [["Raging Echoes"], ["Shattered Relics", "Raging Echoes"], ["Never played"], []]) {
    assert.equal((await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks(chosen) })).status, 200);
    assert.deepEqual((await seen(p)).sort(), chosen.filter((c) => c !== "Never played").sort());
  }

  // Reset links: the same from the new address, and the old edit token is nobody's.
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks(["Raging Echoes"]) });
  const next = await player(p.name, newKey());
  assert.equal((await api("POST", "/v1/profile/rotate", { key: p.key, body: { newKey: next.key } })).status, 200);
  assert.equal((await api("GET", `/v1/profile/${p.id}`, { edit: p.edit })).status, 404);
  assert.deepEqual(await seen(next), ["Raging Echoes"]);
  const old = await api("GET", `/v1/profile/${next.id}`, { edit: p.edit });
  assert.doesNotMatch(old.text, /supplies|"finished"|Shattered/);
  assert.deepEqual((await api("GET", `/v1/profile/${next.id}`, { edit: next.edit })).data.profile.supplies, PRIVATE.supplies, "the owner still gets it");

  // Bank counts switched off: the next upload has none.
  sql(`UPDATE profiles SET updated_at = updated_at - 60000 WHERE id = '${next.id}'`);
  assert.equal((await upload(next, { public: true, extra: { ...PRIVATE, supplies: undefined } })).status, 200);
  assert.deepEqual(await seen(next), ["Raging Echoes"]);
});

test("visitors: profiles stored by an earlier version, with parts nothing had checked", scratch, async () => {
  const p = await player();
  assert.equal((await upload(p, { public: true, extra: PRIVATE })).status, 200);
  await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals, known: [] } });
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: picks(["Raging Echoes"]) });
  const store = (extra) => sql(`UPDATE profiles SET profile = '${JSON.stringify({ schema: 1, player: { name: p.name }, skills: {}, ...PRIVATE, junk: { deep: [1, null] }, ...extra }).replace(/'/g, "''")}' WHERE id = '${p.id}'`);
  store({});
  assert.deepEqual(await seen(p), ["Raging Echoes"]);
  store({ leagueTrophies: [null, 5, ...TROPHIES] });
  assert.deepEqual(await seen(p), ["Raging Echoes"]);
  for (const leagueTrophies of ["Raging Echoes", 5, null, { league: "Raging Echoes" }, []]) {
    store({ leagueTrophies });
    assert.deepEqual(await seen(p), [], JSON.stringify(leagueTrophies));
  }
  store({ slayer: "x", supplies: [98_765] });
  assert.equal((await api("GET", `/v1/profile/${p.id}`)).data.profile.slayer, "x");
  assert.doesNotMatch((await api("GET", `/v1/public/${p.name}`)).text, /98765|supplies/);
});

test("uploads: every sample account and a full one are stored exactly as sent; unknown fields never refuse one", async () => {
  const everything = {
    ...fullAccount(), ...PRIVATE, diaryStarted: { Desert: true }, leagueTrophies: [...TROPHIES],
    pace: { bosses: { Zulrah: { perHour: 21.5, kills: 40, day: "2026-12-01" } }, slayer: {} },
    slayer: { ...PRIVATE.slayer, tasksDone: 9, masterId: 8, task: { name: "Zulrah", boss: true, remaining: 3, initial: 9, location: "Zul-Andra", wilderness: false }, storage: { unlocked: true, raw: 5, masterId: 8, bossId: 0, name: "Dust devils", amount: 200 } },
    supplies: undefined,
  };
  await Promise.all([...SAMPLE_IDS.map((id) => [id, sampleAccount(id)]), ["full", everything]].map(async ([what, sent]) => {
    const p = await player();
    const profile = copy(sent);
    profile.player.name = p.name;
    if (profile.player.league) delete profile.player.league.regions; // never stored: the player picks them on the website
    const newer = { ...profile, addedLater: { a: [1] }, player: { ...profile.player, addedLater: 1, world: 302 } };
    const r = await api("PUT", "/v1/profile", { key: p.key, body: { profile: newer, public: false } });
    assert.equal(r.status, 200, `${what}: ${r.text}`);
    assert.deepEqual((await api("GET", `/v1/profile/${p.id}`, { edit: p.edit })).data.profile, profile, what);
  }));
});

test("health: it has the same limit per network as the other rare requests", async () => {
  await clearOf(60_000, 5_000);
  const ip = "10.9.8.7";
  const codes = [];
  for (let i = 0; i < 25; i++) codes.push((await api("GET", "/v1/health", { ip })).status);
  assert.deepEqual([codes[0], codes.at(-1)], [200, 429]);
});
