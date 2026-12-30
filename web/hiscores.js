// The hiscores page: names, points and tasks of players who joined them in the RuneLite plugin
// (GET /v1/hiscores). Published on its own address, HISCORES_URL (sync/hiscores.toml). Everything is drawn with textContent, so nothing from the service can be markup.
import { HISCORES_URL, LOCAL, REPORT_EMAIL, REPORT_URL, SYNC_API, WEBSITE_URL, reportMailto } from "./config.js";

const $ = (id) => document.getElementById(id);
let by = "pts", page = 1, asked = 0;
// A badge on a player's page links here with ?by=<tab>&player=<name>, to open at their row.
const address = new URLSearchParams(location.search);
const player = address.get("player") ?? "";
/** The same name however it's typed, as the service matches them (normName). */
const nameKey = (n) => n.trim().toLowerCase().replace(/[\s_-]+/g, " ");
/** The linked player as this page may say it: anything that can't be a name isn't repeated. */
const playerLabel = /^[A-Za-z0-9 _-]{1,12}$/.test(player) ? player : "That player";

// What each tab counts.
const ABOUT = {
  pts: "Points for tasks finished with TaskMaster since joining: its suggestions, and goals you set.",
  tasks: "How many tasks were finished with TaskMaster since joining: its suggestions, and goals you set.",
  alltime: "The full total: quests, diaries, combat achievements and collection log ranks from any time, plus everything finished with TaskMaster. Each task counts once.",
};

function row(p) {
  const tr = document.createElement("tr");
  if (player && nameKey(p.name) === nameKey(player)) tr.setAttribute("aria-current", "true");
  const cell = (text) => { const td = document.createElement("td"); td.textContent = text; tr.append(td); return td; };
  cell(p.rank.toLocaleString());
  const name = cell(p.public ? "" : p.name);
  if (p.public) {
    // A public profile can be opened by name.
    const a = document.createElement("a");
    a.href = `${WEBSITE_URL}#${encodeURIComponent(p.name)}`;
    a.textContent = p.name;
    name.append(a);
  }
  cell(p.pts.toLocaleString());
  cell(p.tasks.toLocaleString());
  return tr;
}

/** Draw `page`, or with `find` whichever page the linked player is on. */
async function show(find = false) {
  const mine = ++asked;
  $("status").textContent = "Loading…";
  let r = null;
  try {
    const reply = await fetch(`${SYNC_API}/v1/hiscores?by=${by}&page=${page}${find ? `&player=${encodeURIComponent(player)}` : ""}`);
    if (reply.status === 429 && mine === asked) { $("status").textContent = "Too many requests from here. Try again in a minute."; return; }
    if (reply.ok) r = await reply.json();
  } catch { /* said below */ }
  if (mine !== asked) return; // a newer click is on its way
  $("table").hidden = !r?.players.length;
  $("pager").hidden = !r || r.pages < 2;
  if (!r) { $("status").textContent = "The hiscores aren't available right now. Try again later."; return; }
  $("status").textContent = r.total ? `${r.total.toLocaleString()} player${r.total === 1 ? "" : "s"}` : "Nobody is on the hiscores yet. Yours could be the first name here.";
  page = r.page;
  $("rows").replaceChildren(...r.players.map(row));
  if (find) {
    const theirs = $("rows").querySelector("[aria-current]");
    if (theirs) theirs.scrollIntoView({ block: "center" });
    // Only when the service says so: an older one doesn't look for the player.
    else if (r.player === null) $("status").textContent += `${r.total ? "." : ""} ${playerLabel} isn't on this list now.`;
  }
  $("page").textContent = `Page ${r.page} of ${r.pages}`;
  $("prev").disabled = r.page <= 1;
  $("next").disabled = r.page >= r.pages;
}

function openTab(key) {
  by = key;
  page = 1;
  $("about").textContent = ABOUT[by];
  for (const b of document.querySelectorAll("[data-by]")) b.setAttribute("aria-checked", String(b.dataset.by === by));
  show(!!player);
}
for (const b of document.querySelectorAll("[data-by]")) b.addEventListener("click", () => openTab(b.dataset.by));
$("prev").addEventListener("click", () => { page--; show(); });
$("next").addEventListener("click", () => { page++; show(); });
$("report").href = reportMailto("Report a TaskMaster hiscores entry");
$("report").textContent = REPORT_EMAIL;
$("issue").href = REPORT_URL;
$("home").href = WEBSITE_URL;
$("yourdata").href = `${WEBSITE_URL}your-data.html`;
// This page is also part of the main website: opened there, it sends you to its own address.
if (LOCAL || location.origin === new URL(HISCORES_URL).origin) openTab(Object.hasOwn(ABOUT, address.get("by") ?? "") ? address.get("by") : by);
else location.replace(HISCORES_URL);
