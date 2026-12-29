// What the RuneLite Plugin Hub's build checks before it compiles anything, so a mistake shows here and
// not in the pull request: only keys it knows in runelite-plugin.properties, internalName equal to
// the entry's file name, and a warning for the entry that is one line (docs/plugin-hub.md).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f), "utf8");

const ENTRY = "osrs-taskmaster";
const HUB_KEYS = ["displayName", "author", "support", "description", "tags", "plugins", "version", "build"];

test("plugin hub: runelite-plugin.properties has only keys the Hub accepts", () => {
  const lines = read("plugin/runelite-plugin.properties").split(/\r?\n/).filter((l) => l.trim() && !/^\s*[#!]/.test(l));
  const keys = lines.map((l) => l.match(/^\s*([^\s=:]+)\s*[=:]/)?.[1] ?? l);
  assert.ok(keys.includes("displayName") && keys.includes("plugins"), "the file was read");
  assert.deepEqual(keys.filter((k) => !HUB_KEYS.includes(k)), [], "the Hub's build refuses these (the warning goes in docs/plugin-hub-warning.txt)");
});

test("plugin hub: internalName is the entry's name in the script and the docs", () => {
  assert.match(ENTRY, /^[a-z0-9-]+$/, "a Hub entry's name can only have a-z, 0-9 and dashes");
  const internalName = read("plugin/src/main/java/com/osrstaskmaster/TaskMasterPlugin.java").match(/^\s*internalName = "([^"]*)"/m)?.[1];
  assert.equal(internalName, ENTRY);
  for (const f of ["scripts/Sync-PluginRepo.ps1", "docs/plugin-hub.md"]) {
    const entries = [...read(f).matchAll(/\bplugins\/([\w-]+)/g)].map((m) => m[1]);
    assert.ok(entries.length, `${f} names the entry`);
    assert.deepEqual(entries.filter((e) => e !== ENTRY), [], `${f} names another entry`);
  }
});

test("plugin hub: the entry's warning is one line, the text only", () => {
  const text = read("docs/plugin-hub-warning.txt").replace(/\r?\n$/, "");
  assert.ok(text.trim(), "the warning isn't empty");
  assert.doesNotMatch(text, /[\r\n]/, "the warning is one line");
  assert.doesNotMatch(text, /^\s*warning\s*=/, "without the key: Sync-PluginRepo.ps1 adds it");
});
