// Visit counting for the published site: Cloudflare Web Analytics (no cookies, no per-person
// tracking). Off until ANALYTICS_TOKEN in config.js is filled in. It is also skipped:
//   - on this PC (local testing never counts),
//   - when the browser says Do Not Track or Global Privacy Control,
//   - on any address that carries a profile or player name (#id=..., #Name, #sample=...), so a
//     link to someone's profile is never part of what Cloudflare is sent. Only the bare start page
//     is counted, which is the visit that matters.
// The tag is built by a pure function so tests/site.test.mjs can check every case.
import { ANALYTICS_TOKEN, LOCAL } from "./config.js";

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

export function beaconFor({ token, local, hash, dnt, gpc }) {
  if (!token || local || hash || dnt || gpc) return null;
  // spa: false, so Cloudflare counts the page load only and never reports later address changes
  // (opening a profile changes the #address without a reload).
  return { src: BEACON_SRC, data: JSON.stringify({ token, spa: false }) };
}

if (typeof document !== "undefined") {
  const b = beaconFor({
    token: ANALYTICS_TOKEN,
    local: LOCAL,
    hash: globalThis.location?.hash,
    dnt: navigator.doNotTrack === "1" || window.doNotTrack === "1",
    gpc: navigator.globalPrivacyControl === true,
  });
  if (b) {
    const s = document.createElement("script");
    s.defer = true;
    s.src = b.src;
    s.setAttribute("data-cf-beacon", b.data);
    document.head.append(s);
  }
}
