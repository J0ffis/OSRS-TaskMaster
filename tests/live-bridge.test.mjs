// scripts/live-bridge.mjs lets this folder's website (served on this PC) use the live upload
// service from a browser. These checks run it against a stand-in service, never the real one.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startBridge } from "../scripts/live-bridge.mjs";

const SITE = "http://127.0.0.1:8790";
let upstream, bridge, seen, lines;

const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));

before(async () => {
  seen = [];
  lines = [];
  upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url.startsWith("/v1/limited")) { res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "17" }); return res.end("{}"); }
    res.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": "a=b", "X-Secret": "no" });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  const upstreamPort = await listen(upstream);
  bridge = await startBridge({ port: 0, upstream: `http://127.0.0.1:${upstreamPort}/`, origins: [SITE], log: (l) => lines.push(l) });
});
after(() => { upstream.close(); bridge.close(); });

const call = (path, init = {}) => fetch(`http://127.0.0.1:${bridge.address().port}${path}`, init);

test("live bridge: it only listens on this PC", () => {
  assert.equal(bridge.address().address, "127.0.0.1");
});

test("live bridge: a GET is passed on and the answer comes back with CORS for the website", async () => {
  const r = await call("/v1/profile/abc?x=1", { headers: { Origin: SITE } });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, path: "/v1/profile/abc?x=1" });
  assert.equal(r.headers.get("access-control-allow-origin"), SITE);
  assert.equal(seen.at(-1).url, "/v1/profile/abc?x=1");
});

test("live bridge: a PUT carries its body, content type and edit token, and nothing else", async () => {
  await call("/v1/goals/abc", {
    method: "PUT",
    headers: { Origin: SITE, "Content-Type": "application/json", "X-Edit-Token": "tok", Cookie: "session=1", Authorization: "Bearer key" },
    body: JSON.stringify({ goals: [1] }),
  });
  const got = seen.at(-1);
  assert.equal(got.method, "PUT");
  assert.equal(got.body, '{"goals":[1]}');
  assert.equal(got.headers["content-type"], "application/json");
  assert.equal(got.headers["x-edit-token"], "tok");
  assert.equal(got.headers.origin, undefined, "no Origin goes on to the service");
  assert.equal(got.headers.cookie, undefined);
  assert.equal(got.headers.authorization, undefined, "the plugin's key never goes through here");
});

test("live bridge: the preflight is answered here and lists what the live service lists", async () => {
  const before = seen.length;
  const r = await call("/v1/goals/abc", { method: "OPTIONS", headers: { Origin: SITE, "Access-Control-Request-Method": "PUT" } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), SITE);
  assert.equal(r.headers.get("access-control-allow-methods"), "GET, PUT, OPTIONS");
  assert.equal(r.headers.get("access-control-allow-headers"), "Content-Type, X-Edit-Token");
  assert.equal(seen.length, before, "nothing was sent to the service");
});

test("live bridge: a page that isn't the website, or a method the website doesn't use, is refused", async () => {
  const before = seen.length;
  assert.equal((await call("/v1", { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await call("/v1/profile", { method: "DELETE", headers: { Origin: SITE } })).status, 405);
  assert.equal((await call("/v1/profile", { method: "POST", headers: { Origin: SITE } })).status, 405);
  assert.equal(seen.length, before, "none of them reached the service");
});

test("live bridge: only /v1 paths go through", async () => {
  const before = seen.length;
  assert.equal((await call("/", { headers: { Origin: SITE } })).status, 404);
  assert.equal((await call("/v10/x")).status, 404);
  assert.equal((await call("/admin")).status, 404);
  assert.equal(seen.length, before);
});

test("live bridge: the service's status and Retry-After come back, its other headers don't", async () => {
  const r = await call("/v1/limited", { headers: { Origin: SITE } });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("retry-after"), "17");
  const ok = await call("/v1", { headers: { Origin: SITE } });
  assert.equal(ok.headers.get("set-cookie"), null);
  assert.equal(ok.headers.get("x-secret"), null);
});

test("live bridge: a service that can't be reached gives a clear 502", async () => {
  const dead = await startBridge({ port: 0, upstream: "http://127.0.0.1:9", origins: [SITE] });
  try {
    const r = await fetch(`http://127.0.0.1:${dead.address().port}/v1`, { headers: { Origin: SITE } });
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /Couldn't reach the live upload service/);
  } finally { dead.close(); }
});

test("live bridge: what it logs holds no ids, names or tokens", async () => {
  await call("/v1/public/SecretName", { headers: { Origin: SITE } });
  await call("/v1/profile/abcdef123456", { headers: { Origin: SITE, "X-Edit-Token": "tok-secret" } });
  const log = lines.join("\n");
  assert.ok(log.includes("GET /v1/public -> 200"));
  assert.doesNotMatch(log, /SecretName|abcdef123456|tok-secret/);
});
