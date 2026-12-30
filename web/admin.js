// The owner's usage page: asks the upload service for its anonymous counts (GET /v1/admin/stats)
// with the admin token typed here. The token is kept for this tab only (sessionStorage), never in
// the address. Everything is drawn with textContent, so nothing from the service can be markup.
import { SYNC_API } from "./config.js";

const $ = (id) => document.getElementById(id);
const status = $("status");

function tile(label, value, sub) {
  const d = document.createElement("div");
  d.className = "tile";
  const b = document.createElement("b"); b.textContent = String(value);
  const l = document.createElement("span"); l.textContent = label;
  d.append(b, l);
  if (sub) { const s = document.createElement("div"); s.className = "muted"; s.textContent = sub; d.append(s); }
  return d;
}

function bars(el, days, field) {
  el.replaceChildren();
  const max = Math.max(1, ...days.map((d) => d[field]));
  for (const d of days) {
    const i = document.createElement("i");
    i.style.height = `${Math.round((d[field] / max) * 100)}%`;
    if (!d[field]) i.className = "zero";
    i.title = `${d.day}: ${d[field]}`;
    el.append(i);
  }
}

function show(s) {
  const pct = (n) => (s.total ? `${Math.round((n / s.total) * 100)}% of profiles` : "");
  $("tiles").replaceChildren(
    tile("profiles uploaded", s.total),
    tile("new, last 24 h", s.newProfiles.d1, `${s.newProfiles.d7} in 7 days, ${s.newProfiles.d30} in 30`),
    tile("uploaded in last 24 h", s.active.d1, `${s.active.d7} in 7 days, ${s.active.d30} in 30`),
    tile("came back after a day", s.returning, pct(s.returning)),
    tile("have saved goals", s.withGoals, pct(s.withGoals)),
    tile("used the website", s.withPicks, pct(s.withPicks)),
    tile("public profiles", s.publicProfiles, pct(s.publicProfiles)),
    tile("with uploads that can't be right", s.flagged ?? 0, "see sync/README.md"),
  );
  bars($("bars-new"), s.perDay, "newProfiles");
  bars($("bars-last"), s.perDay, "lastUpload");
  $("note").textContent = `Updated ${new Date(s.generatedAt).toLocaleString()}. Each profile counts once, on the day of its most recent upload, so older days shrink as people upload again.`;
  $("out").hidden = false;
}

async function load(token) {
  status.textContent = "Loading...";
  $("out").hidden = true;
  try {
    const r = await fetch(`${SYNC_API}/v1/admin/stats`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 401) { sessionStorage.removeItem("tm.admin"); status.textContent = "That isn't the admin token."; return; }
    if (r.status === 404) { status.textContent = "The service has no admin token set yet (npx wrangler secret put ADMIN_TOKEN)."; return; }
    if (!r.ok) { status.textContent = `The service answered ${r.status}.`; return; }
    sessionStorage.setItem("tm.admin", token);
    status.textContent = "";
    show(await r.json());
  } catch {
    status.textContent = "Couldn't reach the service.";
  }
}

$("login").addEventListener("submit", (e) => { e.preventDefault(); load($("token").value.trim()); });
const saved = sessionStorage.getItem("tm.admin");
if (saved) load(saved);
