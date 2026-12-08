// Small helpers every part of the page uses: element lookup, HTML escaping, name sorting.

/** The first element matching a CSS selector, e.g. $("#cards"). */
export const $ = (s) => document.querySelector(s);
/** Makes text safe to put inside HTML (player names, item names...). Use it on anything not written here. */
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** "slayer" -> "Slayer". */
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Collection log page names the way the game orders them: "The Whisperer" sorts under W and
// is shown as "Whisperer, The".
const pageSortKey = (n) => n.replace(/^the\s+/i, "");
export const pageLabel = (n) => (/^the\s+/i.test(n) ? `${n.replace(/^the\s+/i, "")}, The` : n);
export const byPageName = (a, b) => pageSortKey(a).localeCompare(pageSortKey(b));
