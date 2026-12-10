// Writes plugin/src/main/java/com/osrstaskmaster/SupplyItems.java from SUPPLY_ITEMS in
// web/knowledge-base.js, so the plugin knows which bank items it may count (and no others).
// Run through scripts\Update-SupplyItems.ps1, which also passes --names (every item name in the
// game cache) so a mistyped name stops the run. Without --names only the file is written.
// tests/supply-items.test.mjs fails if the Java file and the list differ.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SUPPLY_ITEMS } from "../web/knowledge-base.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "plugin/src/main/java/com/osrstaskmaster/SupplyItems.java");

/** The Java source for the current list (also used by the test to compare). */
export function supplyItemsJava() {
  const group = (pick) => Object.entries(SUPPLY_ITEMS).filter(([, i]) => pick(i)).map(([n]) => n).sort();
  const set = (name, doc, names) =>
    `\t/** ${doc} */\n\tstatic final Set<String> ${name} = Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(\n` +
    names.map((n) => `\t\t${JSON.stringify(n)}`).join(",\n") + "\n\t)));\n";
  return `package com.osrstaskmaster;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * The only bank items the plugin counts, and only once the player has switched on "Include certain
 * bank data within uploads" (which needs Automatic upload). GENERATED from SUPPLY_ITEMS in
 * web/knowledge-base.js by scripts/make-supply-items.mjs (run scripts/Update-SupplyItems.ps1): don't
 * edit by hand. tests/supply-items.test.mjs fails if this file and the website's list differ.
 */
final class SupplyItems
{
${set("EXACT", "Counted by exact item name.", group((i) => !i.doses && !i.charges))}
${set("POTIONS", "Potion families: the bank's (4) to (1) items all count, in doses.", group((i) => i.doses))}
${set("CHARGED", "Items held with 1 to 5 charges, each counting as one.", group((i) => i.charges))}
	private SupplyItems()
	{
	}
}
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--names");
  if (i > 0) {
    const names = new Set(JSON.parse(readFileSync(process.argv[i + 1], "utf8")));
    const bad = Object.entries(SUPPLY_ITEMS).filter(([n, v]) =>
      v.charges ? ![...names].some((x) => x.startsWith(`${n} (`)) : v.doses ? !(names.has(`${n}(4)`) || names.has(`${n} (4)`)) : !names.has(n)).map(([n]) => n);
    if (bad.length) { console.error(`Not item names in the game cache: ${bad.join(", ")}`); process.exit(1); }
    console.log(`All ${Object.keys(SUPPLY_ITEMS).length} names are in the game cache.`);
  }
  writeFileSync(out, supplyItemsJava());
  console.log(`Wrote ${out}`);
}
