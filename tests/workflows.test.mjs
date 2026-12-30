// The GitHub workflows (.github/workflows): every action is pinned to a commit, with the release
// it is in a comment, and the same action is at the same commit everywhere. A tag such as @v4
// can be moved to other code later; a commit can't.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { matches, needed, pathsOf, WORKFLOWS } from "../scripts/changed-checks.mjs";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");
const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
const read = (f) => readFileSync(join(dir, f), "utf8");

test("workflows: every action is pinned to a commit, with its release in a comment", () => {
  assert.ok(files.length >= 3, "pages.yml, plugin.yml and upload-service.yml");
  const seen = new Map(); // action -> "commit # release"
  for (const f of files) {
    assert.doesNotMatch(read(f), /\t/, `${f}: YAML must be indented with spaces`);
    for (const line of read(f).split("\n").filter((l) => /^\s*(-\s+)?uses:/.test(l))) {
      // One of our own workflows, at the same commit as the one using it.
      const own = line.match(/uses:\s+\.\/\.github\/workflows\/([\w-]+\.yml)\s*$/);
      if (own) { assert.ok(files.includes(own[1]), `${f}: ${own[1]} doesn't exist`); continue; }
      const m = line.match(/uses:\s+([\w.-]+\/[\w./-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)\s*$/);
      assert.ok(m, `${f}: "${line.trim()}" should be <action>@<40-character commit> # vX.Y.Z`);
      const [, action, sha, release] = m;
      const pin = `${sha} # ${release}`;
      if (seen.has(action)) assert.equal(pin, seen.get(action), `${f}: ${action} is pinned differently elsewhere`);
      seen.set(action, pin);
    }
  }
});

test("workflows: a newer push never cancels a website publish halfway", () => {
  assert.match(read("pages.yml"), /cancel-in-progress: false/);
});

test("workflows: one check always runs on a pull request, and waits for every other", () => {
  const checks = read("checks.yml");
  const on = checks.match(/^on:\r?\n([\s\S]*?)\r?\n\r?\n/m)[1];
  assert.match(on, /^ {2}pull_request:\s*$/m);
  assert.doesNotMatch(on, /paths|branches/, "a required check that doesn't run blocks the merge for good");
  const jobs = [...checks.slice(checks.indexOf("\njobs:")).matchAll(/^ {2}([\w-]+):\s*$/gm)].map((m) => m[1]);
  const last = checks.slice(checks.indexOf("\n  all:"));
  assert.match(last, /name: All checks/, "the name the rule on main asks for");
  assert.match(last, /if: always\(\)/, "it must fail, not be skipped, when another check fails");
  assert.deepEqual(last.match(/needs: \[([^\]]+)\]/)[1].split(", "), jobs.filter((j) => j !== "all"));
  // The others don't also run by themselves on pull requests, and can be called.
  for (const f of files.filter((f) => f !== "checks.yml")) assert.doesNotMatch(read(f), /^ {2}pull_request:/m, f);
  for (const w of WORKFLOWS) {
    assert.match(read(`${w}.yml`), /^ {2}workflow_call:/m);
    assert.ok(checks.includes(`needs.changes.outputs.${w} == 'true'`) && checks.includes(`steps.changed.outputs.${w} }}`), w);
  }
});

test("workflows: a pull request runs the plugin's, the service's and the browser's checks when what they test changed", () => {
  const run = (...files) => WORKFLOWS.filter((w) => needed(files)[w]);
  assert.deepEqual(run("plugin/src/main/java/a/B.java"), ["plugin"]);
  assert.deepEqual(run("README.md", "sync/src/index.js"), ["upload-service", "browser"], "the pages use the service");
  assert.deepEqual(run("web/app.js", "docs/development.md"), ["browser"]);
  assert.deepEqual(run("web/hiscores.html"), ["upload-service", "browser"], "a file the service's tests read");
  assert.deepEqual(run("tests/features.test.mjs", "sync/test/api.test.mjs"), ["upload-service"]);
  assert.deepEqual(run(".github/workflows/checks.yml"), WORKFLOWS);
  assert.deepEqual(run(), []);
  assert.ok(matches("web/**", "web/ui/dom.js") && !matches("web/**", "website/a.js"));
  assert.ok(matches("web/hiscores.*", "web/hiscores.js") && !matches("web/hiscores.*", "web/ui/hiscores.js") && !matches("web/a.js", "web/abjs"));
  assert.throws(() => pathsOf("on:\n  push:\n    branches: [main]\n"), /no paths/);
});

test("workflows: the plugin is built every week, without a change", () => {
  assert.match(read("plugin.yml"), /^ {2}schedule:\r?\n {4}- cron: "\d+ \d+ \* \* [0-6]"/m);
});

test("dependabot: monthly, for the actions and the tests' and the service's packages, and never the plugin", () => {
  const text = readFileSync(join(dir, "..", "dependabot.yml"), "utf8");
  const found = [...text.matchAll(/package-ecosystem: (\S+)\s+directory: (\S+)\s+schedule:\s+interval: (\S+)/g)].map((m) => m.slice(1));
  assert.deepEqual(found, [["github-actions", "/", "monthly"], ["npm", "/", "monthly"], ["npm", "/sync", "monthly"]]);
});
