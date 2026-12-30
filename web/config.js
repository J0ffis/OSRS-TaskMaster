// Where the OSRS TaskMaster upload service runs (the sync/ folder in this project).
// Pages opened from this PC (scripts\Start-LocalServer.ps1 or a local test) use the local dev service
// started with `npm run dev` in sync/; everywhere else uses the live one.
// (globalThis: the site tests load this module in Node, where there is no `location`.)
export const LOCAL = ["127.0.0.1", "localhost"].includes(globalThis.location?.hostname);

export const SYNC_API = LOCAL ? "http://127.0.0.1:8789" : "https://sync.taskmasterhq.app";

// The website, and the hiscores on their own address (the same page, hiscores.html, published by
// sync/hiscores.toml). On this PC both are in the one local website, whichever port it's on.
export const WEBSITE_URL = LOCAL ? "./" : "https://tasks.taskmasterhq.app/";
export const HISCORES_URL = LOCAL ? "./hiscores.html" : "https://hiscores.taskmasterhq.app/";

// Where a player privately reports a public profile or hiscores entry that uses their name (the
// service can't check that a profile belongs to the name on it, so a report is how one is removed:
// see sync/README.md, "Removing a public profile"). The pages show the address as well as linking
// it, for a browser with no email program set up.
export const REPORT_EMAIL = "reports@taskmasterhq.app";
export const reportMailto = (subject) => `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
// Everything else: a new issue on GitHub, which anyone can read. It goes to the plugin's repository, which stays public.
export const REPORT_URL = "https://github.com/J0ffis/osrs-taskmaster-plugin/issues/new";

// The go-live switch for Automatic upload, shared with UPLOAD_LIVE in the plugin's
// TaskMasterConfig.java. Flip both with scripts\Set-UploadLive.ps1 (tests/upload-switch.test.mjs
// fails if they differ). While false, the live site doesn't mention Automatic upload; the local
// test site (Local-TaskMaster Testing.bat) always does, since it has its own service.
export const LIVE = true;
export const UPLOAD_LIVE = LIVE || LOCAL;

// Visit counting on the published site (Cloudflare Web Analytics, see analytics.js and
// docs/data-sources.md). Paste the site token from Cloudflare (Analytics & Logs, Web Analytics,
// Add a site, tasks.taskmasterhq.app) between the quotes to turn it on; empty means nothing is
// loaded. It is a public identifier, not a secret.
export const ANALYTICS_TOKEN = "e471cea8408248b990a2b17c9bb4e6a4";
