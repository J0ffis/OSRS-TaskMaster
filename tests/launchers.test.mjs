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
      assert.ok(!/[^\x00-\x7f]/.test(src), `${m[1]} has a non-ASCII character`);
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
//   Start TaskMaster.bat            this folder's website and plugin against the REAL upload service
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

test("launchers: Start TaskMaster uses the plugin's real service address and this folder's website", () => {
  const live = java.match(/DEFAULT_UPLOAD_SERVER = "([^"]+)"/)[1];
  assert.match(live, /^https:\/\//, "the real service is https");
  const script = read("scripts/Start-LiveTaskMaster.ps1");
  // The address is read from the plugin, never copied into the script, so it can't go stale.
  assert.ok(!script.includes(live), "Start-LiveTaskMaster.ps1 reads DEFAULT_UPLOAD_SERVER instead of repeating the address");
  assert.ok(script.includes("DEFAULT_UPLOAD_SERVER ="), "Start-LiveTaskMaster.ps1 reads DEFAULT_UPLOAD_SERVER");
  assert.ok(script.includes('"-PuploadServer=$Server"') && script.includes('"-Pwebsite=$WebUrl"'), "RuneLite gets the real service and the local website for this run");
  assert.match(script, /\$WebUrl = "http:\/\/127\.0\.0\.1:\$WebPort\/"/);
  // A website served from this PC looks for its service on this port (web/config.js): the forwarder listens there.
  const local = read("web/config.js").match(/LOCAL \? "http:\/\/127\.0\.0\.1:(\d+)"/)[1];
  assert.match(script, new RegExp(`\\$BridgePort = ${local}\\b`), "the forwarder listens where a local page looks for the service");
  assert.match(script, /\$WebPort = 8790\b/);
  assert.ok(script.includes('$Server, "http://127.0.0.1:$WebPort"'), "the forwarder serves only that website");
  assert.match(script, /\[switch\]\$NoRuneLite/);
});

test("launchers: Start TaskMaster still works with the service down (copy and paste never needs it)", () => {
  const script = read("scripts/Start-LiveTaskMaster.ps1");
  assert.match(script, /\$Offline = \$false/);
  assert.match(script, /Carry on without Automatic upload\?/);
  // Offline: no upload address is passed and no forwarder is started.
  assert.ok(script.includes('if (-not $Offline) { $runArgs = @("-PuploadServer=$Server") + $runArgs }'));
  assert.ok(script.includes("if (-not $Offline) {\n  $bridge = Start-Background"));
});

test("launchers: one Node.js download for both launchers", () => {
  const live = read("scripts/Start-LiveTaskMaster.ps1");
  const local = read("scripts/Start-LocalTaskMaster.ps1");
  assert.ok(live.includes('Start-LocalTaskMaster.ps1") -NodeOnly'), "Start TaskMaster asks Local testing's script for Node.js");
  assert.match(local, /\[switch\]\$NodeOnly/);
  assert.match(local, /if \(\$NodeOnly\) \{ exit 0 \}/);
});
