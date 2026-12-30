// Runs the service tests against throwaway copies of the service (scratch-service.mjs), in one go: each
// is started, `node --test` runs against it, and it is stopped and deleted, whether the tests pass or not.
// Each test file that needs a service gets its own, all at the same time: they also change the
// database directly, and two files doing that to one database lock each other out.
// Used by CI (.github/workflows/upload-service.yml) and by `npm run test:local`.

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ADMIN_TOKEN, finish, startService } from "./scratch-service.mjs";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");

const stops = [];
process.on("SIGINT", () => { for (const stop of stops) stop(); process.exit(130); });

/** Start a scratch service, run these test files against it, and stop it: { ok, out }. */
async function run(files) {
  let service;
  try { service = await startService({ onStart: (stop) => stops.push(stop) }); } catch (e) { return { ok: false, out: e.message }; }
  try {
    const tests = await finish(["--test", ...files.map((f) => `test/${f}`)], { env: { SYNC_URL: service.url, SYNC_STATE: service.state, ADMIN_TOKEN } });
    return tests.code === 0 ? { ok: true, out: tests.out } : { ok: false, out: `${tests.out}\nSome service tests failed (details above).\n${service.output()}` };
  } finally {
    service.stop();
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
