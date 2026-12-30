// The service's settings, checked without running it: what gets deployed (wrangler.toml) allows
// only the live website, and both ways of running the service on this PC (npm run dev and
// Local-TaskMaster Testing.bat) allow the same local test websites.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(sync, f), "utf8");
const list = (s) => s.split(",").map((o) => o.trim()).filter(Boolean);

test("config: the deployed service allows only https websites", () => {
  const value = read("wrangler.toml").match(/^ALLOWED_ORIGINS = "([^"]*)"/m)?.[1];
  assert.ok(value, "wrangler.toml sets ALLOWED_ORIGINS under [vars]");
  for (const origin of list(value)) {
    assert.match(origin, /^https:\/\//, `${origin} would be allowed on the live service: pass it with --var instead`);
  }
});

test("config: npm run dev and Local-TaskMaster Testing.bat allow the same local websites", () => {
  const dev = JSON.parse(read("package.json")).scripts.dev.match(/--var ALLOWED_ORIGINS:(\S+)/)?.[1];
  const script = read("../scripts/Start-LocalTaskMaster.ps1");
  const launcher = script.match(/^\$Origins = "([^"]+)"/m)?.[1];
  assert.ok(dev, "the dev script in package.json passes --var ALLOWED_ORIGINS:...");
  assert.ok(launcher, 'Start-LocalTaskMaster.ps1 sets $Origins = "..."');
  assert.ok(script.includes('"--var", "ALLOWED_ORIGINS:$Origins"'), "Start-LocalTaskMaster.ps1 passes $Origins to wrangler dev");
  assert.deepEqual(list(launcher), list(dev));
  assert.ok(list(dev).includes("http://127.0.0.1:8790"), "the one-click test's website");
  assert.ok(list(dev).includes("https://j0ffis.github.io"), "the end-to-end tests send this Origin");
});

test("config: the deployed service allows the website, the hiscores page and the older GitHub Pages address", () => {
  const value = read("wrangler.toml").match(/^ALLOWED_ORIGINS = "([^"]*)"/m)?.[1];
  assert.deepEqual(list(value), ["https://tasks.taskmasterhq.app", "https://hiscores.taskmasterhq.app", "https://j0ffis.github.io"]);
  const dev = JSON.parse(read("package.json")).scripts.dev.match(/--var ALLOWED_ORIGINS:(\S+)/)?.[1];
  assert.ok(list(dev).includes("https://tasks.taskmasterhq.app"), "local runs allow the live address too");
});

test("config: the deployed service keeps no request logs (profile ids are in the addresses)", () => {
  assert.match(read("wrangler.toml"), /^.observability.[^e]*enabled = false/m);
});

test("config: both Workers answer on their own address only, not on workers.dev", () => {
  for (const f of ["wrangler.toml", "hiscores.toml"]) {
    const top = read(f).split(/^\[/m)[0]; // settings above the first table
    assert.match(top, /^workers_dev = false\r?$/m, f);
    assert.match(top, /^preview_urls = false\r?$/m, f);
  }
});

test("config: the clean-up runs every hour, and each limiter counts apart", () => {
  const toml = read("wrangler.toml");
  assert.match(toml, /^crons = \["17 \* \* \* \*"\]/m);
  const ids = [...toml.matchAll(/^namespace_id = "(\d+)"/gm)].map((m) => m[1]);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
});

test("config: the service runs near each player: near the database costs too much processing time for the free plan", () => {
  assert.doesNotMatch(read("wrangler.toml"), /^\s*(\[placement\]|placement\b)/m);
});
