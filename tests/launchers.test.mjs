// The double-click launchers: every .bat file's PowerShell script is there, not empty, ASCII-only
// (Windows PowerShell 5.1 misreads other characters), and has the param block the .bat relies on.
// An empty script makes the .bat window open and close straight away, with nothing to read.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bats = readdirSync(root).filter((f) => f.endsWith(".bat"));

test("launchers: every .bat file's script exists, isn't empty and is ASCII-only", () => {
  assert.ok(bats.length >= 2, "found the launchers");
  for (const bat of bats) {
    const text = readFileSync(join(root, bat), "latin1");
    for (const m of text.matchAll(/%~dp0([^"]+\.ps1)/g)) {
      const file = join(root, m[1].replace(/\\/g, "/"));
      assert.ok(existsSync(file), `${bat} runs ${m[1]}, which doesn't exist`);
      const src = readFileSync(file, "latin1");
      assert.ok(src.trim().length > 200, `${m[1]} (run by ${bat}) is empty`);
      assert.ok(/^param\(/m.test(src), `${m[1]} has its param block`);
      assert.ok(!/[\u0080-\uffff]/.test(src), `${m[1]} has a non-ASCII character`);
    }
  }
});

test("launchers: every script a launcher script runs exists and isn't empty", () => {
  for (const f of readdirSync(join(root, "scripts")).filter((f) => f.endsWith(".ps1"))) {
    const src = readFileSync(join(root, "scripts", f), "latin1");
    assert.ok(src.trim().length > 0, `scripts/${f} is empty`);
    for (const m of src.matchAll(/Join-Path \$PSScriptRoot ["']([\w.-]+\.(?:ps1|mjs))["']/g)) {
      const dep = join(root, "scripts", m[1]);
      assert.ok(existsSync(dep) && readFileSync(dep, "utf8").trim().length > 0, `scripts/${f} runs ${m[1]}, which is missing or empty`);
    }
  }
});

test("launchers: .bat files have Windows line endings", () => {
  for (const bat of bats) {
    const text = readFileSync(join(root, bat), "latin1");
    assert.ok(!/[^\r]\n/.test(text), `${bat} has a line without CRLF`);
  }
});

// Two ways to run the whole thing, one .bat each (plus the small "Forget TaskMaster login.bat"):
//   Start TaskMaster.bat            this folder's plugin against the REAL upload service, published website
//   Local-TaskMaster Testing.bat    a local service and database, the website and RuneLite, all on this PC
// Both run the same dev RuneLite client (Start-TaskMaster.ps1); they differ in where uploads go.
const read = (f) => readFileSync(join(root, f), "utf8");
const java = read("plugin/src/main/java/com/osrstaskmaster/TaskMasterConfig.java");

test("launchers: only the two ways to run it exist, plus the login clean-up", () => {
  assert.deepEqual([...bats].sort(), ["Forget TaskMaster login.bat", "Local-TaskMaster Testing.bat", "Start TaskMaster.bat"]);
});

test("launchers: each .bat starts its own script and tells the user when PowerShell itself fails", () => {
  const want = {
    "Start TaskMaster.bat": /scripts\\Start-LiveTaskMaster\.ps1/,
    "Local-TaskMaster Testing.bat": /scripts\\Start-LocalTaskMaster\.ps1/,
  };
  for (const [bat, script] of Object.entries(want)) {
    const text = read(bat);
    assert.match(text, script, `${bat} runs the wrong script`);
    assert.match(text, /if errorlevel 1 if not errorlevel 2/, `${bat} should pause when PowerShell itself fails`);
  }
});

test("launchers: Start TaskMaster uploads to the plugin's real service and opens the published website", () => {
  const live = java.match(/DEFAULT_UPLOAD_SERVER = "([^"]+)"/)[1];
  const site = java.match(/DEFAULT_WEBSITE = "([^"]+)"/)[1];
  assert.match(live, /^https:\/\//, "the real service is https");
  assert.match(site, /^https:\/\//, "the published website is https");
  const script = read("scripts/Start-LiveTaskMaster.ps1");
  // Both addresses are read from the plugin, never copied into the script, so they can't go stale.
  assert.ok(!script.includes(live) && !script.includes(site), "Start-LiveTaskMaster.ps1 reads the addresses instead of repeating them");
  assert.ok(script.includes("DEFAULT_UPLOAD_SERVER =") && script.includes("DEFAULT_WEBSITE ="));
  assert.ok(script.includes('"-PuploadServer=$Server"'), "RuneLite uploads to the real service for this run");
  // The website is the plugin's own default (the published one): nothing overrides it, and nothing is served locally.
  assert.ok(!script.includes("-Pwebsite"), "the website isn't overridden");
  assert.ok(!/serve-website|127\.0\.0\.1|Start-Process|node\.exe/i.test(script.replace(/^#.*$/gm, "")), "no local website, no Node.js, nothing started on this PC");
});

test("launchers: Start TaskMaster still works with the service down (copy and paste never needs it)", () => {
  // Line endings differ between checkouts (LF in one, CRLF in another): compare on LF only.
  const script = read("scripts/Start-LiveTaskMaster.ps1").replace(/\r\n/g, "\n");
  assert.match(script, /\$Offline = \$false/);
  assert.match(script, /Carry on without Automatic upload\?/);
  // Offline: no upload address is passed, so the client runs as saved and the paste hint is shown.
  const start = script.indexOf("if (-not $Offline) {\n  $core.NoBrowser");
  assert.ok(start >= 0, "the upload settings are only set when the service answered");
  assert.ok(script.slice(start).includes("$core.GradleArgs"), "the upload address is only passed when the service answered");
});
