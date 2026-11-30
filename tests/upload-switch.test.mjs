// The go-live switch for Automatic upload has one value on each side: UPLOAD_LIVE in the plugin
// and LIVE in web/config.js (scripts\Set-UploadLive.ps1 sets both). These checks keep them in
// step, point both at the same live service, and, once live, make sure the player-facing docs no
// longer say it isn't.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f), "utf8");
const java = read("plugin/src/main/java/com/osrstaskmaster/TaskMasterConfig.java");
const js = read("web/config.js");

const pluginLive = java.match(/^\s*boolean UPLOAD_LIVE = (true|false);/m)?.[1];
const siteLive = js.match(/^export const LIVE = (true|false);/m)?.[1];

test("upload switch: the plugin and the website agree", () => {
  assert.ok(pluginLive, "TaskMasterConfig.java has 'boolean UPLOAD_LIVE = true|false;'");
  assert.ok(siteLive, "web/config.js has 'export const LIVE = true|false;'");
  assert.equal(pluginLive, siteLive, "run scripts\\Set-UploadLive.ps1 to set both");
});

test("upload switch: the plugin and the website use the same live service", () => {
  const server = java.match(/DEFAULT_UPLOAD_SERVER = "([^"]+)"/)?.[1];
  assert.ok(server, "TaskMasterConfig.java has DEFAULT_UPLOAD_SERVER");
  assert.ok(js.includes(`"${server}"`), `web/config.js uses ${server} away from this PC`);
});

test("upload switch: once live, the player-facing docs don't say it isn't", async () => {
  const { UPLOAD_LIVE } = await import("../web/config.js");
  assert.equal(UPLOAD_LIVE, siteLive === "true", "in Node (no local host) UPLOAD_LIVE is the switch itself");
  if (siteLive !== "true") return;
  for (const f of ["TESTER-GUIDE.md", "plugin/README.md"]) {
    assert.doesNotMatch(read(f), /not live yet|isn't live/i, `${f} still says Automatic upload isn't live`);
  }
});

// Going live must not take away the way to test on this PC: Local-TaskMaster Testing.bat (a local service,
// a local copy of the website and RuneLite uploading to that service for one run) and
// `npm run test:local` (the service's tests against a throwaway local service).
test("local testing: a page on this PC talks to the local service, never the live one", async () => {
  const live = java.match(/DEFAULT_UPLOAD_SERVER = "([^"]+)"/)[1];
  const before = globalThis.location;
  try {
    for (const hostname of ["127.0.0.1", "localhost"]) {
      globalThis.location = { hostname };
      const local = await import(`../web/config.js?host=${hostname}`);
      assert.equal(local.SYNC_API, "http://127.0.0.1:8789", `${hostname}: uses the local service`);
      assert.notEqual(local.SYNC_API, live);
      assert.equal(local.UPLOAD_LIVE, true, `${hostname}: the local test site always offers Automatic upload`);
    }
  } finally {
    if (before === undefined) delete globalThis.location; else globalThis.location = before;
  }
});

test("local testing: Local-TaskMaster Testing.bat sends one RuneLite run to the local service and website", () => {
  const launcher = read("scripts/Start-LocalTaskMaster.ps1");
  assert.match(launcher, /\$ServiceUrl = "http:\/\/127\.0\.0\.1:\$ServicePort"/, "the service it starts is on 127.0.0.1");
  assert.match(launcher, /\$WebUrl = "http:\/\/127\.0\.0\.1:\$WebPort\/"/, "the website it starts is on 127.0.0.1");
  assert.ok(launcher.includes('"-PuploadServer=$ServiceUrl", "-Pwebsite=$WebUrl"'), "RuneLite gets the local addresses for this run only");
  assert.match(launcher, /\[switch\]\$NoRuneLite/, "-NoRuneLite (servers only) is still there");
  assert.match(read("Local-TaskMaster Testing.bat"), /Start-LocalTaskMaster\.ps1/, "the .bat still runs the launcher");
  const gradle = read("plugin/build.gradle");
  assert.ok(gradle.includes("'uploadServer'") && gradle.includes("'website'"), "the plugin's run task forwards both to RuneLite");
  assert.match(read("plugin/src/main/java/com/osrstaskmaster/UploadSettings.java"), /developerMode \? System\.getProperty\("osrstaskmaster\.uploadServer"/,
    "only developer mode can point the plugin at another service");
  const sync = JSON.parse(read("sync/package.json")).scripts;
  assert.ok(sync["test:local"] && sync.dev, "npm run test:local and npm run dev still exist in sync/");
});
