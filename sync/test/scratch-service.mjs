// Starts a throwaway copy of the service: a new, empty local database in a temp folder (never
// sync/.wrangler/state, where Local-TaskMaster Testing.bat keeps the test uploads) and `wrangler dev` on
// a free port, with the settings that get deployed (wrangler.toml). Used by with-service.mjs (the
// service's own tests) and the website's browser tests (tests/browser/setup.mjs).

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
export const ADMIN_TOKEN = "test-admin-token-0123456789";

// Each port is given out once, from below the range the system uses for "any free port" and for outgoing
// connections: a port from that range can be taken again before wrangler opens it.
let nextPort = 20_000 + Math.floor(Math.random() * 10_000);
export async function freePort() {
  for (;;) {
    const port = nextPort++;
    const free = await new Promise((resolve) => {
      const s = createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** Run a program to its end without holding up the others: { code, out }. */
export function finish(args, options = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: sync, env: { ...env, ...options.env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

/**
 * Start one: { url, state, log(), stop() }, or an error saying why it didn't start. `vars`: settings to
 * change, as ["NAME:value"]. stop() also deletes its database; call it whatever happens.
 */
export async function startService({ vars = [], onStart = () => {} } = {}) {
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
  onStart(stop);
  const output = () => `--- wrangler dev output ---\n${log.slice(-4000)}`;
  try {
    const schema = await finish([join(sync, "scripts", "migrate.mjs"), "--local", "--persist-to", state]);
    if (schema.code !== 0) throw new Error(`Couldn't create the scratch database.\n${schema.out}`);

    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    service = spawn(process.execPath, [wrangler, "dev", "--ip", "127.0.0.1", "--port", String(port), "--local", "--persist-to", state,
      "--inspector-port", String(await freePort()), ...[`ADMIN_TOKEN:${ADMIN_TOKEN}`, ...vars].flatMap((v) => ["--var", v]), "--show-interactive-dev-session=false"],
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
    if (!up) throw new Error(`The scratch service didn't start on ${url}.\n${output()}`);
    return { url, state, output, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
