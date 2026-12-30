// Damaged and oversized profiles: the service stores what is good in them instead of refusing them or
// keeping the rest. The same ones open on the website (tests/clean-profile.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { damaged, toText } from "../../tests/damaged-profiles.mjs";
import { cleanProfile } from "../../web/clean-profile.js";
import { BASE, address, api, player, sync, upload } from "./helpers.mjs";

const sample = JSON.parse(readFileSync(join(sync, "..", "web", "samples", "main.json"), "utf8"));

const send = async (p, text) => {
  const r = await fetch(`${BASE}/v1/profile`, { method: "PUT", body: `{"profile":${text},"public":false}`,
    headers: { Connection: "close", "CF-Connecting-IP": address(), Authorization: `Bearer ${p.key}` } });
  return { status: r.status, text: await r.text() };
};

test("damaged profiles: each is stored without its bad parts, and can be read by its owner and a visitor", async () => {
  const { leagueTrophies, ...good } = sample; // cleaned further by the service (off.test.mjs)
  for (const [what, spoiled] of damaged(good)) {
    const p = await player();
    spoiled.player.name = p.name;
    const sent = toText(spoiled);
    const r = await send(p, sent);
    assert.equal(r.status, 200, `${what}: ${r.text}`);
    const want = cleanProfile(JSON.parse(sent));
    for (const k of ["supplies", "leagueTrophies"]) delete want[k];
    const mine = await api("GET", `/v1/profile/${p.id}`, { edit: p.edit });
    assert.deepEqual(mine.data.profile, want, what);
    if (want.slayer) delete want.slayer.finished;
    assert.deepEqual((await api("GET", `/v1/profile/${p.id}`)).data.profile, want, `${what}, as a visitor`);
  }
});

test("damaged profiles: without a usable name or skills it is still refused", async () => {
  for (const bad of ['{"player":{"name":5},"skills":{}}', '{"player":{"name":"a"}}', '{"player":{"name":"a"},"skills":"x"}', "[]", "null"]) {
    assert.equal((await send(await player(), bad)).status, 400, bad);
  }
});

test("visitors: a wrong edit token gets what any visitor gets", async () => {
  const p = await player();
  const extra = { slayer: { streak: 3, finished: [{ at: 5, name: "Hellhounds", size: 9 }] }, supplies: { asOf: 5, counts: { Coal: 7 } }, leagueTrophies: [{ league: "Shattered Relics", tier: "rune" }] };
  assert.equal((await upload(p, { extra })).status, 200);
  const visitor = (await api("GET", `/v1/profile/${p.id}`)).data;
  assert.deepEqual(visitor.profile.slayer, { streak: 3 });
  for (const k of ["supplies", "leagueTrophies"]) assert.ok(!(k in visitor.profile), k);
  assert.deepEqual((await api("GET", `/v1/profile/${p.id}`, { edit: "wrong" })).data, visitor);
  const owner = (await api("GET", `/v1/profile/${p.id}`, { edit: p.edit })).data.profile;
  assert.deepEqual([owner.slayer, owner.supplies, owner.leagueTrophies], [extra.slayer, extra.supplies, extra.leagueTrophies]);
});
