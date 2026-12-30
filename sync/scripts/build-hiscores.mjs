// Fills sync/build/hiscores/ with the hiscores page, for its own address (hiscores.toml):
// web/hiscores.html as index.html, plus the few files it loads. The source stays in web/, so the
// local website (Local-TaskMaster Testing.bat) serves the same page.
//
//   node scripts/build-hiscores.mjs      (npm run deploy:hiscores runs it first)
//
// The folder is made from scratch each time. It stops with an error if the page, or a file it
// loads, uses one of this site's files that isn't in FILES, or if FILES has one nothing uses.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
export const WEB = join(sync, "..", "web");
export const OUT = join(sync, "build", "hiscores");

/** What goes in the folder: published name -> file in web/. */
export const FILES = {
  "index.html": "hiscores.html",
  "hiscores.js": "hiscores.js",
  "config.js": "config.js",
  "styles.css": "styles.css",
  "icon.svg": "icon.svg",
};

/** The site's own files a page, script or stylesheet loads (not links to pages, nor other sites). */
export function loads(name, text) {
  const found = [];
  const add = (re) => { for (const m of text.matchAll(re)) found.push(m[1]); };
  if (name.endsWith(".html")) {
    add(/\ssrc="([^"]+)"/g);
    for (const [tag] of text.matchAll(/<link\b[^>]*>/g)) {
      if (!/\brel="canonical"/.test(tag)) found.push(tag.match(/\shref="([^"]+)"/)?.[1] ?? "");
    }
  } else if (name.endsWith(".js")) {
    add(/^\s*(?:import\s*|(?:import|export)\b[^;"']*?\bfrom\s*)["']([^"']+)["']/gm);
    add(/\bimport\(\s*["']([^"']+)["']/g);
  } else if (name.endsWith(".css")) {
    add(/@import\s+(?:url\()?["']?([^"')\s;]+)/g);
    add(/url\(\s*["']?([^"')]+)/g);
  }
  return [...new Set(found.filter((f) => f && !/^(?:[a-z]+:|\/\/|#)/i.test(f)).map((f) => f.replace(/^\.\//, "").replace(/[?#].*$/, "")))];
}

/**
 * What Cloudflare sends with every file: no other site may show the page inside its own, and browsers
 * keep to the stated file type.
 */
export const HEADERS = `/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
`;

export function build({ web = WEB, out = OUT, files = FILES } = {}) {
  const content = Object.entries(files).map(([to, from]) => [to, readFileSync(join(web, from))]);
  const used = new Set(["index.html"]);
  for (const [to, body] of content) {
    for (const f of loads(to, body.toString("utf8"))) {
      if (!(f in files)) throw new Error(`${files[to]} loads ${f}, which isn't in FILES (sync/scripts/build-hiscores.mjs)`);
      used.add(f);
    }
  }
  const spare = Object.keys(files).filter((f) => !used.has(f));
  if (spare.length) throw new Error(`Nothing on the hiscores page loads ${spare.join(", ")}: take it out of FILES`);
  rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  mkdirSync(out, { recursive: true });
  for (const [to, body] of content) writeFileSync(join(out, to), body);
  writeFileSync(join(out, "_headers"), HEADERS);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`Hiscores page built in ${build()} (${Object.keys(FILES).length} files)`);
}
