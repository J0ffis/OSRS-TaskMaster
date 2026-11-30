// The address bar after a profile loads: a public profile opened by name keeps the name, anything
// that needs its id to be found again keeps the id, and the edit token never appears.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addressFor } from "../web/address.js";

const sync = (extra = {}) => ({ kind: "sync", id: "GAuhrObIOM_ey0HduG5C37", edit: "SECRETEDITTOKEN", public: false, ...extra });

test("address: a public profile opened by name keeps the name", () => {
  assert.equal(addressFor({ source: sync({ public: true }), name: "Joffis", byName: true }), "#Joffis");
  assert.equal(addressFor({ source: sync({ public: true }), name: "Mr Cat", byName: true }), "#Mr%20Cat", "spaces are encoded");
});

test("address: a private uploaded profile keeps its id, even when opened by name", () => {
  assert.equal(addressFor({ source: sync({ public: false }), name: "Joffis", byName: true }), "#id=GAuhrObIOM_ey0HduG5C37");
});

test("address: a profile opened from an id link keeps the id, public or not", () => {
  assert.equal(addressFor({ source: sync({ public: true }), name: "Joffis", byName: false }), "#id=GAuhrObIOM_ey0HduG5C37");
  assert.equal(addressFor({ source: sync({ public: false }), name: "Joffis", byName: false }), "#id=GAuhrObIOM_ey0HduG5C37");
});

test("address: the edit token never appears, whatever the source", () => {
  for (const source of [sync(), sync({ public: true })]) {
    for (const byName of [true, false]) {
      assert.doesNotMatch(addressFor({ source, name: "Joffis", byName }), /SECRETEDITTOKEN|edit=/);
    }
  }
});

test("address: pasted profiles and samples are unchanged", () => {
  assert.equal(addressFor({ source: { kind: "local" }, name: "Joffis" }), "#Joffis");
  assert.equal(addressFor({ source: { kind: "sample" }, name: "x", sampleType: "iron" }), "#sample=iron");
});

test("address: the page uses it, and a refresh keeps how the profile was opened", () => {
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  assert.match(app, /from "\.\/address\.js"/);
  assert.match(app, /history\.replaceState\(null, "", addressFor\(/);
  // The tab-return refresh opens the profile by id: it must say whether the address was a name.
  assert.match(app, /refresh: true, byName: state\.addressByName/);
});
