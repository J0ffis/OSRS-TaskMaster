// The hiscores page: names, points and tasks of players who joined them in the RuneLite plugin
// (GET /v1/hiscores). Published on its own address, HISCORES_URL (sync/hiscores.toml). Everything is drawn with textContent, so nothing from the service can be markup.
import { HISCORES_URL, LOCAL, REPORT_URL, SYNC_API, WEBSITE_URL } from "./config.js";

const $ = (id) => document.getElementById(id);
let by = "pts", page = 1, asked = 0;

// What each tab counts.
const ABOUT = {
  pts: "Points for tasks finished with TaskMaster since joining: its suggestions, and goals you set.",
  tasks: "How many tasks were finished with TaskMaster since joining: its suggestions, and goals you set.",
  alltime: "The full total: quests, diaries, combat achievements and collection log ranks from any time, plus everything finished with TaskMaster. Each task counts once.",
};

function row(p) {
  const tr = document.createElement("tr");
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

async function show() {
  const mine = ++asked;
  $("status").textContent = "Loading…";
  let r = null;
  try {
    const reply = await fetch(`${SYNC_API}/v1/hiscores?by=${by}&page=${page}`);
    if (reply.status === 429 && mine === asked) { $("status").textContent = "Too many requests from here. Try again in a minute."; return; }
    if (reply.ok) r = await reply.json();
  } catch { /* said below */ }
  if (mine !== asked) return; // a newer click is on its way
  $("table").hidden = !r?.players.length;
  $("pager").hidden = !r || r.pages < 2;
  if (!r) { $("status").textContent = "The hiscores aren't available right now. Try again later."; return; }
  $("status").textContent = r.total ? `${r.total.toLocaleString()} player${r.total === 1 ? "" : "s"}` : "Nobody is on the hiscores yet. Yours could be the first name here.";
  $("rows").replaceChildren(...r.players.map(row));
  $("page").textContent = `Page ${r.page} of ${r.pages}`;
  $("prev").disabled = r.page <= 1;
  $("next").disabled = r.page >= r.pages;
}

for (const b of document.querySelectorAll("[data-by]")) {
  b.addEventListener("click", () => {
    by = b.dataset.by;
    page = 1;
    $("about").textContent = ABOUT[by];
    for (const x of document.querySelectorAll("[data-by]")) x.setAttribute("aria-checked", String(x === b));
    show();
  });
}
$("prev").addEventListener("click", () => { page--; show(); });
$("next").addEventListener("click", () => { page++; show(); });
$("report").href = REPORT_URL;
$("home").href = WEBSITE_URL;
// This page is also part of the main website: opened there, it sends you to its own address.
if (LOCAL || location.origin === new URL(HISCORES_URL).origin) show();
else location.replace(HISCORES_URL);
