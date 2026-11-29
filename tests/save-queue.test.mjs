// Goal saves for uploaded profiles (web/save-queue.js): one request at a time, newest last, so an
// older reply can never put an older goals list back on the page.

import { test } from "node:test";
import assert from "node:assert/strict";
import { saveQueue } from "../web/save-queue.js";

/** A fake service: each request waits until the test answers it, in any order it likes. */
function fakeService() {
  const open = [];
  const sent = [];
  const send = (job) => new Promise((resolve, reject) => {
    sent.push(job);
    open.push({ job, resolve, reject });
  });
  const tick = () => new Promise((r) => setImmediate(r));
  return { send, sent, open, tick };
}

test("save queue: one request at a time, and only the newest waiting list is sent", async () => {
  const svc = fakeService();
  const save = saveQueue(svc.send);
  const first = save("abc", "list 1");
  await svc.tick();
  const second = save("abc", "list 2");
  const third = save("abc", "list 3");
  await svc.tick();
  assert.deepEqual(svc.sent, ["list 1"], "the others wait for the first reply");
  svc.open.shift().resolve({ goals: 1 });
  assert.deepEqual(await first, { reply: { goals: 1 }, current: false }, "overtaken: newer changes were made meanwhile");
  assert.deepEqual(await second, { skipped: true }, "list 3 replaces list 2");
  await svc.tick();
  assert.deepEqual(svc.sent, ["list 1", "list 3"]);
  svc.open.shift().resolve({ goals: 3 });
  assert.deepEqual(await third, { reply: { goals: 3 }, current: true });
});

test("save queue: saves asked for at the same moment send only the newest", async () => {
  const svc = fakeService();
  const save = saveQueue(svc.send);
  const older = save("abc", "list 1");
  const newer = save("abc", "list 2");
  await svc.tick();
  assert.deepEqual(svc.sent, ["list 2"]);
  svc.open.shift().resolve("ok");
  assert.deepEqual(await older, { skipped: true });
  assert.deepEqual(await newer, { reply: "ok", current: true });
});

test("save queue: a reply is current when nothing newer was asked for", async () => {
  const svc = fakeService();
  const save = saveQueue(svc.send);
  const one = save("abc", "list 1");
  await svc.tick();
  svc.open.shift().resolve("ok");
  assert.deepEqual(await one, { reply: "ok", current: true });
  // Later saves start straight away.
  const two = save("abc", "list 2");
  await svc.tick();
  assert.deepEqual(svc.sent, ["list 1", "list 2"]);
  svc.open.shift().resolve("ok 2");
  assert.equal((await two).current, true);
});

test("save queue: saves for different profiles are all sent, in order", async () => {
  const svc = fakeService();
  const save = saveQueue(svc.send);
  const a = save("abc", "A's list");
  const b = save("xyz", "X's list");
  await svc.tick();
  svc.open.shift().resolve("a");
  assert.deepEqual(await a, { reply: "a", current: true });
  await svc.tick();
  svc.open.shift().resolve("x");
  assert.deepEqual(await b, { reply: "x", current: true });
  assert.deepEqual(svc.sent, ["A's list", "X's list"]);
});

test("save queue: a failed save is reported, and the next one still goes", async () => {
  const svc = fakeService();
  const save = saveQueue(svc.send);
  const one = save("abc", "list 1");
  await svc.tick();
  const offline = new Error("offline");
  svc.open.shift().reject(offline);
  assert.deepEqual(await one, { error: offline, current: true });
  const two = save("abc", "list 2");
  await svc.tick();
  svc.open.shift().resolve("ok");
  assert.deepEqual(await two, { reply: "ok", current: true });
  // A failure that a newer save overtook isn't reported as current: the newer one tries again.
  const three = save("abc", "list 3");
  await svc.tick();
  const four = save("abc", "list 4");
  svc.open.shift().reject(offline);
  assert.deepEqual(await three, { error: offline, current: false });
  await svc.tick();
  assert.deepEqual(svc.sent, ["list 1", "list 2", "list 3", "list 4"]);
  svc.open.shift().resolve("ok 4");
  assert.deepEqual(await four, { reply: "ok 4", current: true });
});
