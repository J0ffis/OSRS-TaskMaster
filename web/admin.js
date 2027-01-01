// The owner's usage page: asks the upload service for its anonymous counts (GET /v1/admin/stats)
// with the admin token typed here. The token is kept for this tab only (sessionStorage), never in
// the address. Everything is drawn with textContent, so nothing from the service can be markup.
import { SYNC_API } from "./config.js";

const $ = (id) => document.getElementById(id);
const status = $("status");
const DAY_MS = 24 * 3600_000;
const NEARLY_FULL = 0.8;
let asked = 0; // which request is the latest: an answer to an older one, or after signing out, isn't shown

function el(tag, { className, text } = {}, ...children) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  e.append(...children);
  return e;
}
const number = (n) => Number(n).toLocaleString();
const megabytes = (bytes) => `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: bytes < 100e6 ? 1 : 0 })} MB`;
const dayName = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });

function tile(label, value, sub, { bad = false, full } = {}) {
  const words = typeof value !== "number";
  const d = el("div", { className: "tile" }, el("b", { className: [words && "word", bad && "bad"].filter(Boolean).join(" "), text: words ? value : number(value) }), el("span", { text: label }));
  if (full !== undefined) {
    const fill = el("i", { className: bad ? "bad" : "" });
    fill.style.width = `${Math.min(100, full * 100)}%`;
    d.append(el("div", { className: "meter" }, fill));
  }
  if (sub) d.append(el("div", { className: "muted", text: sub }));
  return d;
}

/** Bars for days: [{ day, n }], n null for a day without a number. The one pointed at or tapped is named above them. */
function chart(title, about, days) {
  const max = Math.max(1, ...days.map((d) => d.n ?? 0));
  const say = (d) => `${dayName(d.day)}: ${d.n === null ? "nothing saved" : number(d.n)}`;
  const readout = el("p", { text: `Latest, ${say(days.at(-1))}` });
  const bars = el("div", { className: "bars" }, ...days.map((d) => {
    const i = el("i");
    i.style.height = `${((d.n ?? 0) / max) * 100}%`;
    if (d.n) i.style.minHeight = "2px";
    return el("span", {}, i);
  }));
  const point = (e) => {
    const at = [...bars.children].findIndex((s) => e.clientX <= s.getBoundingClientRect().right + 1);
    const on = at < 0 ? days.length - 1 : at;
    [...bars.children].forEach((s, i) => s.classList.toggle("on", i === on));
    readout.textContent = say(days[on]);
  };
  bars.addEventListener("pointermove", point);
  bars.addEventListener("pointerdown", point);
  bars.setAttribute("role", "img");
  bars.setAttribute("aria-label", `${title}: bars for ${dayName(days[0].day)} to ${dayName(days.at(-1).day)}, at most ${number(max)}. The numbers are in the table below.`);
  const row = (kind, ...cells) => el("tr", {}, ...cells.map((text) => el(kind, { text })));
  const rows = el("div", { className: "rows" }, el("table", {}, el("thead", {}, row("th", "Day", "Number")),
    el("tbody", {}, ...days.toReversed().map((d) => row("td", dayName(d.day), d.n === null ? "nothing saved" : number(d.n))))));
  rows.tabIndex = 0; // so the keyboard can scroll it
  rows.setAttribute("role", "region");
  rows.setAttribute("aria-label", `${title}, as a table`);
  const ends = days.length > 1 ? [days[0], days.at(-1)] : [days[0]];
  return el("figure", { className: "chart" }, el("figcaption", { text: title }), el("p", { className: "muted small", text: about }), readout,
    el("div", { className: "plot" }, el("span", { className: "most muted small", text: number(max) }), el("span", { className: "none muted small", text: "0" }), bars),
    el("div", { className: "days muted small" }, ...ends.map((d) => el("span", { text: dayName(d.day) }))),
    el("details", {}, el("summary", { text: "Show as a table" }), rows));
}

/** The saved days with the missing ones between them, so a gap looks like one. */
function everyDay(history, field) {
  const saved = new Map(history.map((d) => [d.day, d[field]]));
  const days = [];
  for (let t = Date.parse(history[0].day); t <= Date.parse(history.at(-1).day); t += DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    days.push({ day, n: saved.get(day) ?? null });
  }
  return days;
}

function serviceTiles({ commit, cleanup, lastCleanUp, databaseBytes, databaseLimit }, total) {
  const full = databaseBytes / databaseLimit;
  const room = total ? Math.floor((databaseLimit - databaseBytes) / (databaseBytes / total)) : 0;
  const tiles = [
    tile("database", "Working"),
    tile("hourly clean-up", cleanup ? "Working" : "Not running", lastCleanUp === null ? "never finished" : `last finished ${new Date(lastCleanUp).toLocaleString()}`, { bad: !cleanup }),
    tile("live version", commit ?? "Local"),
  ];
  if (databaseBytes !== null) {
    tiles.splice(2, 0, tile("of the free plan's space used", `${(full * 100).toFixed(1)}%`,
      `${megabytes(databaseBytes)} of ${megabytes(databaseLimit)}${room > 0 ? `, room for very roughly ${number(room)} more profiles like today's` : ""}`,
      { bad: full >= NEARLY_FULL, full }));
  }
  return tiles;
}

function show(s) {
  const pct = (n) => (s.total ? `${Math.round((n / s.total) * 100)}% of profiles` : "");
  $("updated").textContent = `Updated ${new Date(s.generatedAt).toLocaleString()}`;
  // A service from before these were added doesn't send them: the page can be published first.
  $("service").hidden = !s.service;
  if (s.service) $("service-tiles").replaceChildren(...serviceTiles(s.service, s.total));
  $("hiscores").hidden = !s.hiscores;
  if (s.hiscores) {
    $("hiscore-tiles").replaceChildren(
      tile("joined now", s.hiscores.joined, `${number(s.hiscores.ever)} ever joined`),
      tile("shown on the hiscores", s.hiscores.listed),
      tile("blocked names", s.hiscores.blockedNames),
      tile("with uploads that can't be right", s.flagged ?? 0, "see sync/README.md"),
    );
  }
  $("tiles").replaceChildren(
    tile("profiles uploaded", s.total),
    tile("new, last 24 h", s.newProfiles.d1, `${number(s.newProfiles.d7)} in 7 days, ${number(s.newProfiles.d30)} in 30`),
    tile("uploaded in last 24 h", s.active.d1, `${number(s.active.d7)} in 7 days, ${number(s.active.d30)} in 30`),
    tile("came back after a day", s.returning, pct(s.returning)),
    tile("have saved goals", s.withGoals, pct(s.withGoals)),
    tile("used the website", s.withPicks, pct(s.withPicks)),
    tile("public profiles", s.publicProfiles, pct(s.publicProfiles)),
  );
  const charts = [];
  if (s.history?.length) {
    const saved = "Saved once a day, just after midnight UTC.";
    charts.push(
      chart("Profiles uploaded to, each day", `${saved} Each bar counts the 24 hours before.`, everyDay(s.history, "uploaded")),
      chart("All profiles", saved, everyDay(s.history, "total")),
      chart("Players on the hiscores", saved, everyDay(s.history, "listed")),
    );
  } else if (s.history) charts.push(el("p", { text: "The daily totals start with the next hourly clean-up. Three more charts appear here then." }));
  charts.push(
    chart("New profiles, last 30 days", "By the day each was first uploaded. Deleted profiles aren't counted.", s.perDay.map((d) => ({ day: d.day, n: d.newProfiles }))),
    chart("Last uploads, last 30 days", "Each profile counts once, on the day of its latest upload, so older days shrink as people upload again.", s.perDay.map((d) => ({ day: d.day, n: d.lastUpload }))),
  );
  $("charts").replaceChildren(...charts);
  $("login").hidden = true;
  $("out").hidden = false;
}

function signOut(message) {
  asked++;
  sessionStorage.removeItem("tm.admin");
  $("token").value = "";
  $("login").hidden = false;
  $("out").hidden = true;
  status.textContent = message;
  $("token").focus();
}

/** Ask for the numbers and show them. While refreshing, and if that fails, the last ones stay. */
async function load(token) {
  const mine = ++asked;
  status.textContent = "Loading...";
  try {
    const r = await fetch(`${SYNC_API}/v1/admin/stats`, { headers: { Authorization: `Bearer ${token}` } });
    if (mine !== asked) return;
    if (r.status === 401) { signOut("That isn't the admin token."); return; }
    if (r.status === 404) { status.textContent = "The service has no admin token set yet (npx wrangler secret put ADMIN_TOKEN)."; return; }
    if (!r.ok) { status.textContent = `The service answered ${r.status}.`; return; }
    const numbers = await r.json();
    if (mine !== asked) return;
    sessionStorage.setItem("tm.admin", token);
    $("token").value = "";
    show(numbers);
    status.textContent = "";
  } catch {
    if (mine === asked) status.textContent = "Couldn't reach the service.";
  }
}

$("login").addEventListener("submit", (e) => { e.preventDefault(); load($("token").value.trim()); });
$("refresh").addEventListener("click", () => load(sessionStorage.getItem("tm.admin")));
$("signout").addEventListener("click", () => signOut("Signed out."));
const saved = sessionStorage.getItem("tm.admin");
if (saved) load(saved);
