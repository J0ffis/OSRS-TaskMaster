// Type-ahead suggestions for text fields (quest, pet, boss, collection log, supply item...).
// The browser's own suggestion window can't be sized or hidden, and with a long list it fills the
// screen, so each field's <datalist> starts EMPTY and is filled while you type, with the best few
// matches only (MAX_SUGGESTIONS): exact, then names that start with what's typed, then the rest.

export const MAX_SUGGESTIONS = 10;

/** Every suggestion of each datalist, by its id: [label, key?] pairs. Set whenever a field is drawn. */
const sources = new Map();

/** The (empty) datalist for a field, remembering what it can suggest. `options` are labels, or [label, key]. */
export function suggestionsHTML(id, options) {
  sources.set(id, options.map((o) => (Array.isArray(o) ? o : [o])));
  return `<datalist id="${id}"></datalist>`;
}

/** What was typed, matched (ignoring case) to one of the field's suggestions: { label, key }, or null. */
export function suggestionFor(id, typed) {
  const want = String(typed ?? "").trim().toLowerCase();
  const hit = want && (sources.get(id) ?? []).find(([label]) => label.toLowerCase() === want);
  return hit ? { label: hit[0], key: hit[1] ?? hit[0] } : null;
}

/** The best MAX_SUGGESTIONS matches for `text`; none for nothing typed. */
export function bestMatches(options, text) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t) return [];
  const scored = [];
  for (const o of options) {
    const i = o[0].toLowerCase().indexOf(t);
    if (i < 0) continue;
    const word = i > 0 && /[\s(]/.test(o[0][i - 1]); // starts a later word: better than the middle of one
    scored.push({ o, rank: o[0].length === t.length ? 0 : i === 0 ? 1 : word ? 2 : 3 });
  }
  return scored.sort((a, b) => a.rank - b.rank || a.o[0].localeCompare(b.o[0])).slice(0, MAX_SUGGESTIONS).map((s) => s.o);
}

// Fill the field's list as it is typed in; nothing is suggested while it is empty.
document.addEventListener("input", (e) => {
  const id = e.target?.getAttribute?.("list");
  const options = id && sources.get(id);
  if (!options) return;
  const dl = document.getElementById(id);
  if (!dl) return;
  dl.replaceChildren(...bestMatches(options, e.target.value).map(([label]) => {
    const o = document.createElement("option");
    o.value = label;
    return o;
  }));
});
