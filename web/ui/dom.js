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

// ---- Keyboard and screen readers ----------------------------------------------------------
// Most of the page is drawn again after each click, which would drop the keyboard back to the top.

/** Focus the first of these selectors that is on the page, and scroll to it if the keyboard is in use. */
export function focusOn(...selectors) {
  const el = selectors.map((s) => (s ? $(s) : null)).find(Boolean);
  if (!el) return;
  el.focus({ preventScroll: true }); // someone using a mouse shouldn't see the page jump
  if (el.matches(":focus-visible")) el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** How to find a control again once it has been redrawn: its id, or its data- attributes and what it's in. */
function whereIs(el) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const data = [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
  const box = el.closest("[id]");
  return box && data ? `#${CSS.escape(box.id)} ${data}` : null;
}
/** Draw something again and put focus back on the control that had it, or on one of `instead` if that is gone. */
export function keepFocus(draw, ...instead) {
  const was = document.activeElement;
  const at = was && was !== document.body ? whereIs(was) : null;
  draw();
  if (at && !was.isConnected && document.activeElement === document.body) focusOn(at, ...instead);
}

/** Left and Right (for a choice of one also Up and Down), Home and End move between the buttons and choose. */
export function arrowKeys(box, buttons, { upDown = false } = {}) {
  box.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const list = [...box.querySelectorAll(buttons)], i = list.indexOf(document.activeElement);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1, ...(upDown ? { ArrowDown: i + 1, ArrowUp: i - 1 } : {}) }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    const next = (to + list.length) % list.length;
    list[next].click();
    box.querySelectorAll(buttons)[next].focus(); // looked up again: the click may have redrawn them
  });
}

/** Have a screen reader say this. Emptied first, so the same words twice are said twice. */
export function say(text) {
  const el = $("#say");
  el.textContent = "";
  clearTimeout(say.t);
  say.t = setTimeout(() => { el.textContent = text; }, 100);
}
