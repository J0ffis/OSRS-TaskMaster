// Text that comes back from the upload service is shown to people other than the one who uploaded
// it (public profiles, share links), and the service can't vouch for it: anyone can upload
// anything under a key they made themselves, without the plugin. So before the page uses a reply,
// every string in it (and every key) loses the characters that could open or close markup:
// "<" and ">" are dropped and a double quote becomes a single one. The page also escapes text
// where it builds HTML (esc() in app.js); this is the second layer, for any place that doesn't.
// Real profile text never needs these characters. Pasted profiles go through it too (ui/import.js).

const clean = (s) => s.replace(/[<>]/g, "").replace(/"/g, "'");

export function cleanServerText(value) {
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map(cleanServerText);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[clean(k)] = cleanServerText(v);
    return out;
  }
  return value;
}
