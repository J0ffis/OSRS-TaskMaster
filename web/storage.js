// Browser storage that never throws. localStorage can be blocked (privacy settings), full (pasted
// profiles are large) or hold a value that no longer parses; none of that may stop the page.
// Reads fall back to a default and writes report whether they worked.

export const store = {
  /** The stored text, or null when there is none or storage can't be read. */
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  /** The stored JSON value, or `fallback` when missing, unreadable or damaged. */
  json(key, fallback) {
    const text = store.get(key);
    if (text === null || text === "") return fallback;
    try { return JSON.parse(text) ?? fallback; } catch { return fallback; }
  },
  /** Save text. False when the browser refused (blocked or full). */
  set(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* nothing to remove from */ }
  },
};
