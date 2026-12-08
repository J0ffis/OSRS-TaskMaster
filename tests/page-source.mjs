// The page's own code as text, for the tests that check what it does with a pattern: the entry
// file (web/app.js) and every part in web/ui/, joined.
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..", "web");

export function pageSource() {
  const parts = [readFileSync(join(web, "app.js"), "utf8")];
  for (const f of readdirSync(join(web, "ui")).sort()) parts.push(readFileSync(join(web, "ui", f), "utf8"));
  return parts.join("\n");
}
