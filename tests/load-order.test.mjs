// A profile is fetched while the game data is still on its way, and only shown once both are here.
import { html } from "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleAccount } from "./test-account.mjs";

test("a profile waits for the game data before anything is worked out from it", async () => {
  const { load, local, waitFor } = await import("../web/ui/data.js");
  const { state } = await import("../web/ui/state.js");
  const profile = sampleAccount("main");
  const name = profile.player.name;
  localStorage.setItem(`tm.profile:${name.toLowerCase()}`, JSON.stringify(profile));
  assert.ok(local.has(name));
  let ready;
  waitFor(new Promise((r) => { ready = r; }));
  const opened = load(name);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(state.name, null);
  assert.equal(html("#cards"), "");
  ready();
  await opened;
  assert.equal(state.name, name);
  assert.match(html("#cards"), /class="card/);
});
