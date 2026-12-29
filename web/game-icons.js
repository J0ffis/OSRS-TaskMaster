// Game icons: the skull, skill and category icons, combat achievement tier swords and collection
// log item icons, exported from the OSRS game cache by scripts/Update-GameIcons.ps1 into
// icons/game/. Only these local copies are ever loaded. Game images © Jagex Ltd.
//
// Every helper returns "" (or the given fallback) when an icon wasn't exported, so the page
// works the same without them.

let sprites = {};
let items = new Set();
let trophies = {}; // { "Demonic Pacts": { bronze: 33357, ... dragon: 33345 } }, found by name in the game cache

/**
 * Read icons/game/index.json once at startup. Never throws: no index just means no icons.
 * "no-cache" makes the browser check for a newer copy, so a stale index (cached by GitHub Pages)
 * can't hide icons that newer page code asks for.
 */
export async function loadGameIcons() {
  try {
    const r = await fetch("icons/game/index.json", { cache: "no-cache" });
    if (!r.ok) return;
    const index = await r.json();
    sprites = index.sprites ?? {};
    items = new Set(index.items ?? []);
    trophies = index.leagueTrophies ?? {};
  } catch { /* the page falls back to text */ }
}

const attr = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** URL of an exported sprite ("skull", "skill-attack", "cat-quests", "ca-elite"...), or null. */
export const spriteUrl = (name) => (sprites[name] ? `icons/game/${sprites[name]}` : null);
/** URL of a collection log item's icon, or null. */
export const itemUrl = (id) => (items.has(Number(id)) ? `icons/game/items/${Number(id)}.png` : null);

/** URL of a league trophy's icon ("Demonic Pacts", "dragon"), or null when it wasn't exported. */
export const leagueTrophyUrl = (league, tier) => itemUrl(trophies[league]?.[tier]);

/** An <img> for a URL; decorative unless `alt` is given. */
export function iconImg(url, { alt = "", cls = "gicon", title = "" } = {}) {
  if (!url) return "";
  return `<img class="${cls}" src="${attr(url)}" alt="${attr(alt)}"${alt ? "" : ' aria-hidden="true"'}${title ? ` title="${attr(title)}"` : ""} loading="lazy" decoding="async">`;
}

/**
 * The sprite name of the helm the game shows in front of this account type's name ("Hardcore
 * Group Ironman" -> "helm-hardcore-group"), or null for normal accounts and unknown types.
 * Uses the type names the plugin writes (SnapshotCollector.ACCOUNT_TYPES).
 */
export function accountHelm(type) {
  const t = String(type ?? "").toLowerCase();
  if (!t.includes("iron")) return null;
  if (t.includes("group")) return t.includes("hardcore") ? "helm-hardcore-group" : t.includes("unranked") ? "helm-unranked-group" : "helm-group";
  if (t.includes("ultimate")) return "helm-ultimate";
  if (t.includes("hardcore")) return "helm-hardcore";
  return "helm-ironman";
}

/** The account type's helm as an <img> (with the type as its tooltip), or "" when there's none. */
export function helmHTML(type, cls = "gicon ghelm") {
  return iconImg(spriteUrl(accountHelm(type)), { cls, alt: String(type), title: String(type) });
}

/** The PvP skull, or the ☠ character when the icon isn't there. */
export function skullHTML(cls = "skull") {
  const url = spriteUrl("skull");
  return url ? iconImg(url, { cls: `${cls} gskull` }) : `<span class="${cls}" aria-hidden="true">☠</span>`;
}
