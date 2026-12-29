// Just enough of a browser for the tests to load the page's own modules (web/ui/) in Node and call
// their functions. Import it before them. Elements accept anything and remember nothing useful, except
// that `html(selector)` gives the last innerHTML written to one.

const written = new Map();
const element = (sel) => new Proxy(function () {}, {
  get: (_, k) => {
    if (k === "innerHTML") return written.get(sel) ?? "";
    if (k === "value" || k === "textContent") return "";
    if (k === "open" || k === "hidden") return false;
    if (k === "querySelectorAll" || k === "getElementsByTagName") return () => [];
    if (k === Symbol.toPrimitive) return () => "";
    if (k === Symbol.iterator) return function* () {};
    return element(sel);
  },
  set: (_, k, v) => { if (k === "innerHTML") written.set(sel, String(v)); return true; },
  apply: () => element(sel),
});
const elements = new Map();
const at = (sel) => { if (!elements.has(sel)) elements.set(sel, element(sel)); return elements.get(sel); };

const kept = new Map();
globalThis.localStorage = {
  getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k),
  key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; }, clear: () => kept.clear(),
};
globalThis.document = {
  querySelector: at, querySelectorAll: () => [], getElementById: (id) => at(`#${id}`), createElement: (t) => element(t),
  addEventListener() {}, visibilityState: "hidden", body: at("body"), documentElement: at("html"),
};
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location = { hash: "", hostname: "127.0.0.1", protocol: "http:", href: "http://127.0.0.1/", origin: "http://127.0.0.1", pathname: "/", search: "" };
globalThis.history = { replaceState() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
// The page's timers (the 10 minute refresh) mustn't keep the test running.
const every = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = every(...a); t.unref?.(); return t; };

export const html = (sel) => written.get(sel) ?? "";
