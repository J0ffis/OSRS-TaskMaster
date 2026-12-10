// Type-ahead suggestions: none until something is typed, then the best few matches only.
import test from "node:test";
import assert from "node:assert/strict";

// The module registers a document listener when loaded: give it a stand-in (it never fires here).
globalThis.document ??= { addEventListener() {}, getElementById() { return null; } };
const { bestMatches, suggestionFor, suggestionsHTML, MAX_SUGGESTIONS } = await import("../web/ui/typeahead.js");

const names = ["Bass", "Baked potato", "Bluefin", "Bread", "Super combat potion", "Combat potion", "Bandos", "Abyssal whip"];
const opts = names.map((n) => [n]);

test("typeahead: nothing is suggested until something is typed", () => {
  assert.deepEqual(bestMatches(opts, ""), []);
  assert.deepEqual(bestMatches(opts, "   "), []);
});

test("typeahead: exact first, then names starting with it, then a later word, then the middle", () => {
  assert.deepEqual(bestMatches(opts, "b").map((o) => o[0]).slice(0, 5), ["Baked potato", "Bandos", "Bass", "Bluefin", "Bread"]);
  assert.deepEqual(bestMatches(opts, "bass").map((o) => o[0]), ["Bass"]);
  assert.deepEqual(bestMatches(opts, "combat").map((o) => o[0]), ["Combat potion", "Super combat potion"], "starts with it, then a later word");
  assert.deepEqual(bestMatches(opts, "ombat").map((o) => o[0]), ["Combat potion", "Super combat potion"], "the middle of a word still matches");
  assert.deepEqual(bestMatches([["Super combat potion"], ["Combat potion"], ["Supercombat"]], "combat").map((o) => o[0]), ["Combat potion", "Super combat potion", "Supercombat"], "start, later word, middle");
  assert.deepEqual(bestMatches(opts, "COMBAT POTION").map((o) => o[0]), ["Combat potion", "Super combat potion"], "ignores case");
});

test("typeahead: never more than the cap, however long the list", () => {
  const many = Array.from({ length: 500 }, (_, i) => [`Item ${i}`]);
  assert.equal(bestMatches(many, "item").length, MAX_SUGGESTIONS);
  assert.equal(MAX_SUGGESTIONS, 10);
});

test("typeahead: a typed value is matched to a suggestion by exact name, with its key", () => {
  suggestionsHTML("gl-test", [["Abyssal Sire", "abyssal-sire"], ["Zulrah"]]);
  assert.deepEqual(suggestionFor("gl-test", " abyssal sire "), { label: "Abyssal Sire", key: "abyssal-sire" });
  assert.deepEqual(suggestionFor("gl-test", "ZULRAH"), { label: "Zulrah", key: "Zulrah" });
  assert.equal(suggestionFor("gl-test", "Abyss"), null, "a part of a name is not a choice");
  assert.equal(suggestionFor("gl-test", ""), null);
  assert.equal(suggestionFor("gl-unknown", "Zulrah"), null);
});
