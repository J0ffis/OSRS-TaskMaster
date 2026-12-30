// Reading a request's body (src/http.js), with and without a Content-Length.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readBody } from "../src/http.js";

const LIMIT = 1_000;
const bytes = (text) => new TextEncoder().encode(text);
/** A request in pieces of 100 bytes. `length`: its Content-Length (null: none). */
function request(text, length = bytes(text).length) {
  const all = bytes(text);
  let at = 0;
  const body = text === null ? null : new ReadableStream({ pull(c) { if (at >= all.length) c.close(); else c.enqueue(all.slice(at, at += 100)); } });
  return new Response(body, { headers: length === null ? {} : { "Content-Length": String(length) } });
}
const refused = { status: 413, message: "Too large" };

for (const [how, sent] of [["with a Content-Length", (t) => request(t)], ["without one", (t) => request(t, null)]]) {
  test(`body ${how}: up to the limit it arrives whole, over it it's refused`, async () => {
    for (const text of ["", "{}", "a".repeat(LIMIT - 1), "a".repeat(LIMIT)]) assert.equal(await readBody(sent(text), LIMIT), text);
    await assert.rejects(readBody(sent("a".repeat(LIMIT + 1)), LIMIT), refused);
  });

  test(`body ${how}: the limit is in bytes, and characters of several bytes arrive whole`, async () => {
    const text = "é€😀".repeat(111); // 9 bytes each time, so some are split between two pieces
    assert.equal(bytes(text).length, 999);
    assert.equal(await readBody(sent(text), LIMIT), text);
    await assert.rejects(readBody(sent(`${text}é`), LIMIT), refused, "1,001 bytes, though far fewer characters");
  });
}

test("body: a Content-Length that says too little doesn't get a bigger body in", async () => {
  await assert.rejects(readBody(request("a".repeat(LIMIT + 1), 10), LIMIT), refused);
});

test("body: one that says it's too large is refused unread, and none at all is empty", async () => {
  const r = request("{}", LIMIT + 1);
  await assert.rejects(readBody(r, LIMIT), refused);
  assert.equal(r.bodyUsed, false);
  assert.equal(await readBody(new Response(null), LIMIT), "");
});
