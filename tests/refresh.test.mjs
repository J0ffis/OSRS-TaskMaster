// Coming back to an uploaded profile (web/ui/data.js, opts.refresh): the page says what it has, and stays as it
// is when the service answers "unchanged".
import { html } from "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleAccount } from "./test-account.mjs";

const { load, waitFor } = await import("../web/ui/data.js");
const { saveGoals } = await import("../web/ui/publish.js");
const { state } = await import("../web/ui/state.js");
waitFor(Promise.resolve());
const id = "i".repeat(22), edit = "e".repeat(32);
const whole = (extra = {}) => ({ id, public: false, updatedAt: 1_000, goals: [], picksAt: null, mark: "m1", profile: sampleAccount("main"), ...extra });

/** Every request for the profile, and what the service answers next. */
const asked = [];
let answer = whole();
globalThis.fetch = async (url) => {
  const path = String(url);
  if (path.includes("/v1/profile/")) { asked.push(path.split("/v1/profile/")[1]); return Response.json(answer, { status: answer.error ? 404 : 200 }); }
  return Response.json({ picks: null, picksAt: null, uploadedAt: 1_000, goals: [] });
};
const refresh = () => load(state.name, { id, edit, refresh: true });

test("refresh: sends the mark, keeps the page on \"unchanged\", and takes what is new", async () => {
  await load("", { id, edit });
  assert.deepEqual(asked.splice(0), [id], "opening a link asks for everything");
  const page = state.snap;
  assert.match(html("#cards"), /class="card/);

  answer = { unchanged: true };
  state.loadedAt = 0;
  await refresh();
  await refresh();
  assert.deepEqual(asked.splice(0), [`${id}?known=m1`, `${id}?known=m1`]);
  assert.equal(state.snap, page, "the page keeps its profile");
  assert.ok(state.loadedAt > 0);

  // A whole reply with nothing the page doesn't have: it stays too, and has the new mark for next time.
  answer = whole({ mark: "m2" });
  await refresh();
  assert.equal(state.snap, page);
  answer = whole({ mark: "m3", updatedAt: 2_000 });
  await refresh();
  assert.deepEqual(asked.splice(0), [`${id}?known=m1`, `${id}?known=m2`]);
  assert.notEqual(state.snap, page);
  assert.equal(state.source.mark, "m3");
});

test("refresh: bank counts that went away leave the page, though it's the same upload", async () => {
  answer = whole({ mark: "b1", profile: { ...sampleAccount("main"), supplies: { asOf: 5, counts: { Coal: 7 } } } });
  await load("", { id, edit });
  assert.ok(state.raw.supplies);
  answer = whole({ mark: "b2" });
  await refresh();
  assert.equal(state.raw.supplies, undefined);
});

test("refresh: leaving the hiscores shows, though it's the same upload", async () => {
  for (const [on, off] of [[{ state: "listed", ranks: {} }, { state: "out", ranks: {} }], [{ ranks: { pts: { rank: 1 } } }, undefined]]) {
    answer = whole({ hiscore: on });
    await load("", { id, edit });
    answer = whole({ hiscore: off });
    await refresh();
    assert.deepEqual(state.source.hiscore, off ?? null);
  }
});

test("refresh: after a goal change on this page it asks for everything", async () => {
  answer = whole();
  await load("", { id, edit });
  asked.length = 0;
  state.goals = [{ id: "g", type: "skill", skill: "magic", level: 80 }];
  await saveGoals();
  await refresh();
  assert.deepEqual(asked.splice(0), [id]);
  assert.deepEqual(state.goals, [], "and shows what the service has");
});

test("refresh: a service without marks, and opening another profile, ask for everything", async () => {
  answer = whole({ mark: undefined });
  await load("", { id, edit });
  asked.length = 0;
  await refresh();
  answer = whole();
  await load("", { id, edit });
  await load("", { id, edit });
  assert.deepEqual(asked.splice(0), [id, id, id], "only a refresh of the open profile says what it has");
});

test("refresh: a deleted profile's page says so", async () => {
  answer = { error: "No profile here" };
  await refresh();
  assert.match(asked.at(-1), /known=/);
  assert.equal(JSON.parse(localStorage.getItem("tm.links")).length, 0, "its link is forgotten");
});
