// The hiscores page on its own address (hiscores.toml): what gets published is the page and
// exactly what it loads, on the right domain. Reads files only; nothing is deployed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build, loads, FILES, OUT, WEB } from "../scripts/build-hiscores.mjs";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(sync, f), "utf8");

test("hiscores page: the build holds the page and everything it loads, and nothing else", () => {
  const out = mkdtempSync(join(tmpdir(), "taskmaster-hiscores-"));
  try {
    writeFileSync(join(out, "left-over.txt"), "from an older build");
    build({ out });
    assert.deepEqual(readdirSync(out).sort(), ["_headers", "config.js", "hiscores.js", "icon.svg", "index.html", "styles.css"]);
    for (const [to, from] of Object.entries(FILES)) assert.deepEqual(readFileSync(join(out, to)), readFileSync(join(WEB, from)), to);
    assert.deepEqual(loads("index.html", readFileSync(join(out, "index.html"), "utf8")).sort(), ["hiscores.js", "icon.svg", "styles.css"]);
    assert.deepEqual(loads("hiscores.js", readFileSync(join(out, "hiscores.js"), "utf8")), ["config.js"]);
    // Every file: not inside another site's page, and only as the type it is.
    const headers = readFileSync(join(out, "_headers"), "utf8");
    assert.match(headers, /^\/\*\n( {2}\S+: .+\n)+$/, "Cloudflare's format");
    for (const h of ["Content-Security-Policy: frame-ancestors 'none'", "X-Frame-Options: DENY", "X-Content-Type-Options: nosniff"]) assert.ok(headers.includes(`  ${h}\n`), h);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("hiscores page: a file the page loads but the build leaves out, or the other way round, stops it", () => {
  const out = join(tmpdir(), "taskmaster-hiscores-never-made");
  const { "config.js": _, ...without } = FILES;
  assert.throws(() => build({ out, files: without }), /loads config\.js/);
  assert.throws(() => build({ out, files: { ...FILES, "app.js": "app.js" } }), /isn't in FILES|Nothing on the hiscores page/);
  assert.throws(() => build({ out, files: { ...FILES, "gone.js": "gone.js" } }), /ENOENT/);
  assert.deepEqual(loads("a.css", '@import "b.css"; x { background: url("c.png") } y { background: url(data:x) }'), ["b.css", "c.png"]);
  assert.deepEqual(loads("a.js", 'import {\n  a,\n} from "./b.js";\nconst c = await import("./c.js");'), ["b.js", "c.js"]);
});

test("hiscores page: it deploys static files only, to its own address, apart from the service", async () => {
  const toml = read("hiscores.toml");
  const { HISCORES_URL } = await import("../../web/config.js");
  assert.equal(toml.match(/^routes = \[\{ pattern = "([^"]+)", custom_domain = true \}\]/m)?.[1], new URL(HISCORES_URL).hostname);
  assert.equal(join(sync, toml.match(/^directory = "([^"]+)"/m)?.[1] ?? "?"), OUT);
  assert.doesNotMatch(toml, /^(main|\[\[d1_databases)/m, "no code and no database");
  assert.notEqual(toml.match(/^name = "([^"]+)"/m)?.[1], read("wrangler.toml").match(/^name = "([^"]+)"/m)?.[1]);
  assert.match(toml, /^workers_dev = false/m);
  assert.match(toml, /^\[observability\]\s+enabled = false/m);
  assert.match(read("../.gitignore"), /^sync\/build\/$/m, "the built folder isn't committed");
});

test("hiscores page: npm run deploy does the tables, the service, then the page", () => {
  const { scripts } = JSON.parse(read("package.json"));
  assert.equal(scripts.deploy, "npm run db:remote && node scripts/deploy.mjs && npm run deploy:hiscores");
  assert.equal(scripts["deploy:hiscores"], "node scripts/build-hiscores.mjs && wrangler deploy --config hiscores.toml");
});
