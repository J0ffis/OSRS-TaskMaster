// What the upload service sends back can't be trusted: anyone can upload anything under their own
// key (no plugin needed), and public profiles and share links show it to other people.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanServerText } from "../web/server-text.js";
import { pageSource } from "./page-source.mjs";

test("server text: markup characters are removed from every string and key, anything else is kept", () => {
  const hostile = {
    player: { name: "<img src=x onerror=alert(1)>Zezima", accountType: "NORMAL\"><script>alert(1)</script>" },
    collectionLog: { pages: { "Zulrah<b>": { items: [{ id: 12922, name: "Tanzanite fang\" onmouseover=\"x", quantity: 1 }] } } },
    goals: [{ id: "g1", label: "85 <u>Slayer</u>" }],
  };
  const clean = JSON.parse(JSON.stringify(cleanServerText(hostile)));
  const text = JSON.stringify(clean);
  assert.doesNotMatch(text.replace(/\\"/g, ""), /[<>]/, "no angle brackets left");
  assert.equal(clean.player.name, "img src=x onerror=alert(1)Zezima");
  assert.equal(clean.collectionLog.pages.Zulrahb.items[0].name, "Tanzanite fang' onmouseover='x", "a double quote becomes a single one");
  assert.equal(clean.collectionLog.pages.Zulrahb.items[0].id, 12922, "numbers are untouched");
  assert.equal(clean.goals[0].label, "85 uSlayer/u", "only the brackets go: the letters stay as plain text");
});

test("server text: ordinary profile text, including apostrophes, is unchanged", () => {
  const ok = { items: ["Dagon'hai robe top", "Rune scimitar", "Ahrim's hood"], n: 3, flag: true, none: null, nested: [[1, "a b"]] };
  assert.deepEqual(cleanServerText(ok), ok);
});

test("server text: every reply from the upload service goes through it", () => {
  const app = pageSource();
  const fn = app.match(/async function syncApi\([\s\S]*?\r?\n}\r?\n/)?.[0] ?? "";
  assert.match(fn, /cleanServerText\(data\)/, "syncApi returns the cleaned reply");
  assert.match(app, /from "\.\.\/server-text\.js"/);
});

test("server text: the public profile note is only shown to visitors, with the private report address", () => {
  const app = pageSource();
  const fn = app.match(/function publicNoteHTML\([\s\S]*?\r?\n}\r?\n/)?.[0] ?? "";
  assert.match(fn, /s\.public/, "only for public profiles");
  assert.match(fn, /isReadOnly\(\)/, "not for the owner's own view");
  assert.match(fn, /href="\$\{esc\(reportMailto\(/, "links to where a profile is reported");
  assert.match(fn, />\$\{esc\(REPORT_EMAIL\)\}<\/a>/, "and shows the address, for a browser with no email program");
  assert.match(fn, /isn't verified/, "says the name isn't verified");
});
