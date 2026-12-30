// Says which checks a pull request needs, for .github/workflows/checks.yml:
//
//   node scripts/changed-checks.mjs HEAD^1 HEAD     plugin=true, upload-service=false..., one per line
//   node scripts/changed-checks.mjs --all           all of them
//
// Each workflow's own "paths" (for pushes) say what it tests, so they are read from there. A change to
// how the checks themselves run needs them all.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const WORKFLOWS = ["plugin", "upload-service", "browser"];
const ALWAYS = [".github/workflows/checks.yml", "scripts/changed-checks.mjs"];

/** The paths a workflow file lists for pushes. Stops with an error if it lists none. */
export function pathsOf(yml) {
  const list = yml.match(/^ {2}push:\r?\n(?: {4}.*\r?\n)*? {4}paths: (\[.*\])\r?$/m)?.[1];
  if (!list) throw new Error("no paths under push:");
  return JSON.parse(list);
}

/** Whether a file is one a "paths" entry means: "web/**" is everything under web, "*" stays in its folder. */
export function matches(pattern, file) {
  const source = pattern.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*\*|\*/g, (s) => (s === "**" ? ".*" : "[^/]*"));
  return new RegExp(`^${source}$`).test(file);
}

/** { workflow: whether it's needed } for these changed files. */
export function needed(files, read = (w) => readFileSync(new URL(`../.github/workflows/${w}.yml`, import.meta.url), "utf8")) {
  const all = files.some((f) => ALWAYS.includes(f));
  return Object.fromEntries(WORKFLOWS.map((w) => {
    const paths = pathsOf(read(w));
    return [w, all || files.some((f) => paths.some((p) => matches(p, f)))];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to] = process.argv.slice(2);
  // --no-renames: a file moved out of a folder counts as a change there too. -z: names as they are.
  const files = from === "--all" ? ALWAYS
    : execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", from, to], { encoding: "utf8" }).split("\0").filter(Boolean);
  for (const [w, yes] of Object.entries(needed(files))) console.log(`${w}=${yes}`);
}
