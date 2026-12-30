// Keyboard and screen readers: focus stays put when the page is redrawn, the arrow keys move between
// buttons, and the page says what a screen reader needs. (In a real browser: tests/browser.)
/* global document -- page-stub.mjs makes one */

import { html } from "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadDropRates, sampleAccount } from "./test-account.mjs";

const { arrowKeys, focusOn, keepFocus } = await import("../web/ui/dom.js");
const { state } = await import("../web/ui/state.js");
const { renderTabs } = await import("../web/ui/account.js");
const web = fileURLToPath(new URL("../web/", import.meta.url));
const page = readFileSync(`${web}index.html`, "utf8");
loadDropRates();

/** A pretend page: controls by selector; `focused` is what has the keyboard. */
function pretend(controls) {
  const real = { querySelector: document.querySelector, activeElement: document.activeElement, CSS: globalThis.CSS };
  const make = (sel, data = {}) => ({
    sel, isConnected: true, scrolled: 0, id: "", attributes: Object.entries(data).map(([name, value]) => ({ name, value })),
    closest: () => ({ id: "cards" }), matches: () => true, scrollIntoView() { this.scrolled++; }, focus() { document.activeElement = this; },
  });
  const on = new Map(controls.map(([sel, data]) => [sel, make(sel, data)]));
  globalThis.CSS = { escape: (s) => String(s) };
  document.querySelector = (s) => on.get(s) ?? null;
  document.activeElement = document.body;
  const redraw = (sels) => () => {
    for (const el of on.values()) el.isConnected = false;
    on.clear();
    for (const s of sels) on.set(s, make(s));
    document.activeElement = document.body;
  };
  return { on, redraw, focused: () => (document.activeElement === document.body ? null : document.activeElement.sel), done: () => { document.querySelector = real.querySelector; document.activeElement = real.activeElement; globalThis.CSS = real.CSS; } };
}

test("keyboard: a redrawn control gets focus back, or the next best one", () => {
  const swap = '#cards [data-swap="2"]';
  const p = pretend([[swap, { class: "btn", "data-swap": "2" }]]);
  try {
    p.on.get(swap).focus();
    keepFocus(p.redraw([swap, "#shuffle"]), "#shuffle");
    assert.equal(p.focused(), swap);
    p.on.get(swap).attributes = [{ name: "data-swap", value: "2" }];
    keepFocus(p.redraw(["#shuffle"]), "#gone", "#shuffle");
    assert.equal(p.focused(), "#shuffle");
    document.activeElement = document.body;
    keepFocus(p.redraw([swap, "#shuffle"]), "#shuffle");
    assert.equal(p.focused(), null, "nothing had focus: nothing gets it");
    focusOn(null, "#gone", "#shuffle");
    assert.equal(p.focused(), "#shuffle");
    assert.equal(p.on.get("#shuffle").scrolled, 1);
  } finally { p.done(); }
});

test("keyboard: the arrow keys, Home and End choose the next button and go round", () => {
  const p = pretend([]);
  try {
    let press, chosen = 0;
    const buttons = ["a", "b", "c"].map((sel, i) => ({ sel, click: () => { chosen = i; }, focus() { document.activeElement = this; } }));
    arrowKeys({ addEventListener: (_, f) => { press = f; }, querySelectorAll: () => buttons }, "button");
    const key = (k, more = {}) => { let stopped = false; press({ key: k, preventDefault: () => { stopped = true; }, ...more }); return [chosen, p.focused(), stopped]; };
    buttons[0].focus();
    assert.deepEqual(key("ArrowRight"), [1, "b", true]);
    assert.deepEqual(key("End"), [2, "c", true]);
    assert.deepEqual(key("ArrowRight"), [0, "a", true]);
    assert.deepEqual(key("ArrowLeft"), [2, "c", true]);
    assert.deepEqual(key("Home"), [0, "a", true]);
    for (const [k, more] of [["ArrowDown"], ["Tab"], ["a"], ["ArrowRight", { altKey: true }]]) assert.deepEqual(key(k, more), [0, "a", false], k);
  } finally { p.done(); }
});

test("screen readers: a profile has one main heading, tabs name their panel, and pets say what they are", () => {
  const sample = sampleAccount("main");
  state.source = { kind: "local" };
  Object.assign(state, { raw: sample, snap: sample, name: sample.player.name, tab: "pets", goals: [] });
  renderTabs();
  assert.equal(html("#tabs").match(/tabindex="0"/g).length, 1, "Tab stops once at the tabs");
  assert.match(html("#tabs"), /id="tab-pets"[^>]*aria-controls="tabbody" aria-selected="true" tabindex="0"/);
  const said = html("#tabbody").match(/<span class="sr">(Obtained|Missing)<\/span>/g);
  assert.equal(said.length, html("#tabbody").match(/class="pet /g).length);
  assert.match(readFileSync(`${web}ui/summary.js`, "utf8"), /<h1>\$\{helmHTML/);
  assert.equal(page.match(/<h1/g).length, 1, "the start page's own, hidden with it");
  assert.match(page, /<p id="say" class="sr" role="status"><\/p>\s*<main>/, "outside the parts that are hidden");
  // A label on a plain box isn't read out: it needs a role.
  for (const f of ["index.html", ...readdirSync(`${web}ui`).map((n) => `ui/${n}`)]) {
    for (const [tag] of readFileSync(web + f, "utf8").matchAll(/<(?:div|span|i|p)\b[^>]*\saria-label=[^>]*>/g)) assert.match(tag, /\srole=/, `${f}: ${tag}`);
  }
});
