// The GitHub workflows (.github/workflows): every action is pinned to a commit, with the release
// it is in a comment, and the same action is at the same commit everywhere. A tag such as @v4
// can be moved to other code later; a commit can't.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");
const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
const read = (f) => readFileSync(join(dir, f), "utf8");

test("workflows: every action is pinned to a commit, with its release in a comment", () => {
  assert.ok(files.length >= 3, "pages.yml, plugin.yml and upload-service.yml");
  const seen = new Map(); // action -> "commit # release"
  for (const f of files) {
    assert.doesNotMatch(read(f), /\t/, `${f}: YAML must be indented with spaces`);
    for (const line of read(f).split("\n").filter((l) => /^\s*(-\s+)?uses:/.test(l))) {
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
