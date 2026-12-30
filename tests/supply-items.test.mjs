// The plugin may only count the bank items on SUPPLY_ITEMS, and it has its own baked-in copy
// (SupplyItems.java). These tests fail if the two differ: run scripts\Update-SupplyItems.ps1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPLY_ITEMS, SUPPLY_CATEGORIES, IRON_ITEMS } from "../web/knowledge-base.js";
import { supplyItemsJava } from "../scripts/make-supply-items.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const norm = (s) => s.replace(/\r\n/g, "\n");

test("supply items: the plugin's SupplyItems.java matches the website's list", () => {
  const java = readFileSync(join(root, "plugin/src/main/java/com/osrstaskmaster/SupplyItems.java"), "utf8");
  assert.equal(norm(java), norm(supplyItemsJava()), "run scripts\\Update-SupplyItems.ps1 and commit SupplyItems.java");
});

test("supply items: every entry has a known category and every quest item is included", () => {
  for (const [name, i] of Object.entries(SUPPLY_ITEMS)) {
    assert.ok(SUPPLY_CATEGORIES.includes(i.category), `${name}: unknown category ${i.category}`);
  }
  for (const name of Object.keys(IRON_ITEMS)) assert.ok(SUPPLY_ITEMS[name], `${name} (IRON_ITEMS) is missing from SUPPLY_ITEMS`);
});

test("supply items: potions are families (no dose suffix), and Coral is listed with the herbs", () => {
  for (const [name, i] of Object.entries(SUPPLY_ITEMS)) {
    if (i.doses) assert.doesNotMatch(name, /\(\d\)$/, `${name} should be the family name`);
  }
  for (const c of ["Elkhorn coral", "Pillar coral", "Umbral coral"]) assert.equal(SUPPLY_ITEMS[c]?.category, "Herbs");
  assert.ok(SUPPLY_ITEMS["Eye of newt"]?.category === "Potion secondaries");
});
