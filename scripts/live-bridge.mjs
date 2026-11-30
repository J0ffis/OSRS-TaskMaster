// A small forwarder on this PC, for trying this folder's website against the LIVE upload service.
//
// The live service only lets the published website (https://tasks.taskmasterhq.app) call it from a
// browser, so a copy of the website served from this PC (http://127.0.0.1:8790/) can't. This listens
// on http://127.0.0.1:8789, where that copy already looks for its upload service, passes what the
// website sends on to the live service and hands the answer back. The service itself is untouched
// and is the real one: what's saved here is saved there. (RuneLite doesn't use this; the plugin
// uploads to the live service directly.)
//
//   node scripts/live-bridge.mjs <port> <live service address> <allowed website origins, comma separated>
//   e.g. node scripts/live-bridge.mjs 8789 https://sync.taskmasterhq.app http://127.0.0.1:8790
//
// Started by Start-LiveTaskMaster.ps1 (Start TaskMaster.bat). Deliberately narrow:
//  - listens on 127.0.0.1 only, and only passes /v1 paths to the one service it was started with;
//  - only GET and PUT, like the live service's own CORS rules (browsers only read and save goals
//    and picks; uploads, deletes and link resets come from the plugin);
//  - a request from a web page that isn't one of the allowed origins is refused;
//  - only the headers the website needs go on (content type and edit token); no cookies, no Origin;
//  - what it logs holds no ids or names, just the kind of request and the answer.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const MAX_BODY = 2 * 1024 * 1024; // the service's own limits are lower (profiles 1.5 MB)
const METHODS = ["GET", "PUT"];

export function startBridge({ port, upstream, origins, log = () => {} }) {
  const target = String(upstream).replace(/\/+$/, "");
  if (!/^https?:\/\//.test(target)) throw new Error("the live service address must start with http:// or https://");

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors = { "Vary": "Origin", "Cache-Control": "no-store" };
    const reply = (status, body, extra = {}) => {
      res.writeHead(status, { ...cors, "Content-Type": "application/json; charset=utf-8", ...extra });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    const kind = (req.url ?? "").match(/^\/v1(?:\/([^/?#]+))?/)?.[0] ?? "(other)";
    const note = (status) => log(`${req.method} ${kind} -> ${status}`);

    if (origin) {
      if (!origins.includes(origin)) { note(403); return reply(403, { error: "This forwarder only serves the website on this PC" }); }
      cors["Access-Control-Allow-Origin"] = origin;
      cors["Access-Control-Allow-Methods"] = "GET, PUT, OPTIONS";
      cors["Access-Control-Allow-Headers"] = "Content-Type, X-Edit-Token";
      cors["Access-Control-Max-Age"] = "86400";
    }
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    if (!METHODS.includes(req.method)) { note(405); return reply(405, { error: "Method not allowed" }); }
    if (!/^\/v1(\/|\?|$)/.test(req.url ?? "")) { note(404); return reply(404, { error: "Not found" }); }

    // The request body, if any (PUT), capped.
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) { note(413); return reply(413, { error: "Too large" }); }
      chunks.push(chunk);
    }
    const headers = {};
    for (const name of ["content-type", "x-edit-token"]) if (req.headers[name]) headers[name] = req.headers[name];

    try {
      const answer = await fetch(target + req.url, {
        method: req.method,
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      const extra = {};
      for (const name of ["content-type", "retry-after"]) if (answer.headers.get(name)) extra[name] = answer.headers.get(name);
      res.writeHead(answer.status, { ...cors, ...extra });
      res.end(Buffer.from(await answer.arrayBuffer()));
      note(answer.status);
    } catch (e) {
      note(502);
      reply(502, { error: `Couldn't reach the live upload service (${target}): ${e.message}` });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [port, upstream, origins] = process.argv.slice(2);
  if (!port || !upstream || !origins) {
    console.error("usage: node scripts/live-bridge.mjs <port> <live service address> <allowed website origins, comma separated>");
    process.exit(2);
  }
  const allowed = origins.split(",").map((s) => s.trim()).filter(Boolean);
  startBridge({ port: Number(port), upstream, origins: allowed, log: (line) => console.log(line) })
    .then(() => console.log(`Forwarding http://127.0.0.1:${port} to ${upstream.replace(/\/+$/, "")} for ${allowed.join(", ")}`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
