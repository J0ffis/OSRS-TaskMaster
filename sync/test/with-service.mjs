// Runs the service tests against throwaway copies of the service, in one go:
//   1. a new, empty local database in a temp folder (never sync/.wrangler/state, where
//      Local-TaskMaster Testing.bat keeps the test uploads);
//   2. `wrangler dev` on a free port, with the settings that get deployed (wrangler.toml);
//   3. `node --test` against it;
//   4. the service is stopped and the temp folder deleted, whether the tests pass or not.
// Each test file that needs a service gets its own, all at the same time: they also change the
// database directly, and two files doing that to one database lock each other out.
// Used by CI (.github/workflows/upload-service.yml) and by `npm run test:local`.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const ADMIN_TOKEN = "test-admin-token-0123456789";

// Each port is given out once, from below the range the system uses for "any free port" and for outgoing
// connections: a port from that range can be taken again before wrangler opens it.
let nextPort = 20_000 + Math.floor(Math.random() * 10_000);
async function freePort() {
  for (;;) {
    const port = nextPort++;
    const free = await new Promise((resolve) => {
      const s = createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** Run a program to its end without holding up the others: { code, out }. */
function finish(args, options = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: sync, env: { ...env, ...options.env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

const stops = [];
process.on("SIGINT", () => { for (const stop of stops) stop(); process.exit(130); });

/** Start a scratch service, run these test files against it, and stop it: { ok, out }. */
async function run(files) {
  const state = mkdtempSync(join(tmpdir(), "taskmaster-sync-test-"));
  let service = null;
  let log = "";
  const stop = () => {
    if (service && service.exitCode === null) {
      // wrangler starts workerd as a child process: stop the whole tree.
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(service.pid), "/T", "/F"], { stdio: "ignore" });
      else try { process.kill(-service.pid, "SIGTERM"); } catch { /* already gone */ }
    }
    // workerd can hold the database file for a moment after it stops.
    rmSync(state, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  };
  stops.push(stop);
  const failed = (message, out = "") => ({ ok: false, out: `${out}\n${message}\n--- wrangler dev output ---\n${log.slice(-4000)}` });
  try {
    const schema = await finish([join(sync, "scripts", "migrate.mjs"), "--local", "--persist-to", state]);
    if (schema.code !== 0) return failed("Couldn't create the scratch database.", schema.out);

    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    service = spawn(process.execPath, [wrangler, "dev", "--ip", "127.0.0.1", "--port", String(port), "--local", "--persist-to", state,
      "--inspector-port", String(await freePort()), "--var", `ADMIN_TOKEN:${ADMIN_TOKEN}`, "--show-interactive-dev-session=false"],
    { cwd: sync, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    // Read all of it, or its pipe fills up and it stops answering; keep the end, for when something fails.
    const keep = (d) => { log = (log + d).slice(-8000); };
    service.stdout.on("data", keep);
    service.stderr.on("data", keep);

    let up = false;
    for (let i = 0; i < 120 && !up && service.exitCode === null; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try { up = (await fetch(`${url}/v1`)).ok; } catch { /* not listening yet */ }
    }
    if (!up) return failed(`The scratch service didn't start on ${url}.`);

    const tests = await finish(["--test", ...files.map((f) => `test/${f}`)], { env: { SYNC_URL: url, SYNC_STATE: state, ADMIN_TOKEN } });
    return tests.code === 0 ? { ok: true, out: tests.out } : failed("Some service tests failed (details above).", tests.out);
  } finally {
    stop();
  }
}

const all = readdirSync(join(sync, "test")).filter((f) => f.endsWith(".test.mjs"));
const needService = all.filter((f) => /SYNC_URL|helpers\.mjs/.test(readFileSync(join(sync, "test", f), "utf8")));
const groups = needService.map((f) => [f]);
groups.at(-1).push(...all.filter((f) => !needService.includes(f))); // the others need none, so they go anywhere

const total = { pass: 0, fail: 0, skipped: 0 };
const results = await Promise.all(groups.map(async (files) => {
  const r = await run(files);
  console.log(`\n=== ${files.join(", ")}\n${r.out}`);
  for (const kind of Object.keys(total)) total[kind] += Number(r.out.match(new RegExp(`^\\S+ ${kind} (\\d+)`, "m"))?.[1] ?? 0);
  return r.ok;
}));
const ok = results.every(Boolean);
console.log(`\nAll service tests: ${total.pass} passed, ${total.fail} failed, ${total.skipped} skipped${ok ? "" : ". See above."}`);
process.exitCode = ok ? 0 : 1;
