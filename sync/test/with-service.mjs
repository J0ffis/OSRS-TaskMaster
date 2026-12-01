// Runs the service tests against a throwaway copy of the service, in one go:
//   1. a new, empty local database in a temp folder (never sync/.wrangler/state, where
//      Local-TaskMaster Testing.bat keeps the test uploads);
//   2. `wrangler dev` on a free port, with the settings that get deployed (wrangler.toml);
//   3. `node --test "test/*.test.mjs"` against it;
//   4. the service is stopped and the temp folder deleted, whether the tests pass or not.
// Used by CI (.github/workflows/upload-service.yml) and by `npm run test:local`.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(sync, "node_modules", "wrangler", "bin", "wrangler.js");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const ADMIN_TOKEN = "test-admin-token-0123456789";
const state = mkdtempSync(join(tmpdir(), "taskmaster-sync-test-"));
let service = null;
let log = "";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function stop() {
  if (service && service.exitCode === null) {
    // wrangler starts workerd as a child process: stop the whole tree.
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(service.pid), "/T", "/F"], { stdio: "ignore" });
    else try { process.kill(-service.pid, "SIGTERM"); } catch { /* already gone */ }
  }
  // workerd can hold the database file for a moment after it stops.
  rmSync(state, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

function fail(message) {
  console.error(`\n${message}`);
  if (log) console.error(`\n--- wrangler dev output ---\n${log.slice(-4000)}`);
  stop();
  process.exit(1);
}

process.on("SIGINT", () => { stop(); process.exit(130); });

const schema = spawnSync(process.execPath, [wrangler, "d1", "execute", "taskmaster", "--local", "--persist-to", state, "--file=schema.sql"],
  { cwd: sync, env, encoding: "utf8" });
if (schema.status !== 0) { log = `${schema.stdout}\n${schema.stderr}`; fail("Couldn't create the scratch database."); }

const port = await freePort();
const url = `http://127.0.0.1:${port}`;
service = spawn(process.execPath, [wrangler, "dev", "--ip", "127.0.0.1", "--port", String(port), "--local", "--persist-to", state,
  "--var", `ADMIN_TOKEN:${ADMIN_TOKEN}`, "--show-interactive-dev-session=false"], { cwd: sync, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
// Keep only the end of its output, for when something fails.
const keep = (d) => { log = (log + d).slice(-8000); };
service.stdout.on("data", keep);
service.stderr.on("data", keep);

let up = false;
for (let i = 0; i < 120 && !up && service.exitCode === null; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try { up = (await fetch(`${url}/v1`)).ok; } catch { /* not listening yet */ }
}
if (!up) fail(`The scratch service didn't start on ${url}.`);
console.log(`Scratch service on ${url} (database in ${state})\n`);

// Not spawnSync: the service's output has to keep being read while the tests run, or its pipe
// fills up and it stops answering.
const tests = spawn(process.execPath, ["--test", "test/*.test.mjs"], { cwd: sync, env: { ...env, SYNC_URL: url, SYNC_STATE: state, ADMIN_TOKEN }, stdio: "inherit" });
const code = await new Promise((resolve) => tests.on("exit", (c) => resolve(c ?? 1)));
if (code !== 0) fail("Some service tests failed (details above).");
stop();
