// The Account panel's tabs (skills, quests, diaries, combat, collection log...).

import { SKILLS, CA_TIERS, CA_TYPES } from "../knowledge-base.js";
import { fmt, xpForLevel, analyse, caPointsAfter, caPointsTotal, caSearch, caSearchOptions, clogRank, petInfo } from "../recommender.js";
import { iconImg, spriteUrl, itemUrl } from "../game-icons.js";
import { $, byPageName, cap, esc, keepFocus, pageLabel } from "./dom.js";
import { state } from "./state.js";
import { picks } from "./showcase.js";
import { itemGoalHTML, starHTML } from "./goals.js";
import { canMark, markCount } from "./marks.js";
import { wikiGo, wikiPage } from "./cards.js";
import { isMissing, missingWhy } from "./summary.js";
import { caTaskCard } from "./combat.js";
import { isReadOnly } from "./data.js";
import { suggestionsHTML } from "./typeahead.js";

const TABS = { skills: "Skills", quests: "Quests", diaries: "Diaries", combat: "Combat", clog: "Collection log", pets: "Pets" };

/**
 * A field that filters a tab's list as you type, and suggests names (typeahead.js: the best few, once you type). Only the list under
 * it is redrawn (see the input listener below), so the field keeps focus and its suggestions stay open.
 */
function filterBar(kind, label, placeholder, options, spoken = placeholder) {
  return `<div class="tfbar"><label>${esc(label)} <input type="search" class="tfinput" data-tabfilter="${kind}" list="tf-${kind}" placeholder="${esc(placeholder)}" value="${esc(state.tabFilter[kind])}" autocomplete="off" aria-label="${esc(spoken)}"></label>
    ${suggestionsHTML(`tf-${kind}`, options)}</div>`;
}
const norm = (t) => String(t ?? "").trim().toLowerCase();

export function renderTabs() {
  keepFocus(drawTabs, '#tabs [aria-selected="true"]');
}
function drawTabs() {
  // Tab stops at the open one; the arrow keys move between them (events.js).
  $("#tabs").innerHTML = Object.entries(TABS).map(([k, l]) =>
    `<button type="button" role="tab" id="tab-${k}" data-tab="${k}" aria-controls="tabbody" aria-selected="${state.tab === k}" tabindex="${state.tab === k ? 0 : -1}">${l}</button>`).join("");
  $("#tabbody").setAttribute("aria-labelledby", `tab-${state.tab}`);
  $("#tabbody").innerHTML = TAB_RENDER[state.tab](state.snap);
}

/** The Quests tab's list, narrowed to what was typed. */
function questList(s) {
  const f = norm(state.tabFilter.quests);
  const order = { IN_PROGRESS: 0, NOT_STARTED: 1, FINISHED: 2 };
  const shown = picks().quest;
  const all = [...(s.quests ?? [])].sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
  const qs = f ? all.filter((q) => norm(q.name).includes(f)) : all;
  if (!qs.length) return all.length ? `<p class="note">No quest matches “${esc(state.tabFilter.quests.trim())}”.</p>` : "";
  // Marking by hand: every quest the last sync didn't show as finished gets a toggle.
  const mark = (q) => {
    if (!canMark() || (q.state === "FINISHED" && !q.manual)) return "";
    return `<button type="button" class="markmini" data-mark="quests" data-key="${esc(q.name)}" aria-pressed="${!!q.manual}" title="${q.manual ? "Undo your mark" : "Mark as finished until your next sync"}">${q.manual ? "Undo" : "Mark done"}</button>`;
  };
  return `<table class="list"><tbody>${qs.map((q) => `<tr><td><a class="plainlink" href="${esc(wikiPage(q.name))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(q.name)} on the OSRS Wiki">${esc(q.name)}</a></td><td class="num">${starHTML("quest", q.name, shown)}${mark(q)}<span class="pill ${q.state === "FINISHED" ? "ok" : q.state === "IN_PROGRESS" ? "mid" : ""}">${esc(q.manual ? "finished (marked)" : q.state.replace("_", " ").toLowerCase())}</span></td></tr>`).join("")}</tbody></table>`;
}

/**
 * The Combat tab's points: how many of all there are, the reward tier and what's left to the next, and where the
 * combat goals on the pinned route (or, without any there, all the goals) would take them.
 */
function caPointsHTML(s) {
  const a = analyse(s);
  const now = s.combatAchievements?.points ?? 0, total = caPointsTotal(s);
  const own = isReadOnly() ? "their" : "your";
  const route = state.route && caPointsAfter(s, state.goals.filter((g) => state.route.goals.includes(g.id)));
  const after = route || caPointsAfter(s, state.goals);
  const num = (n) => esc(n.toLocaleString()); // a damaged profile's may be text
  const pct = (n) => Math.min(100, (n / total) * 100).toFixed(1);
  const lands = !after ? "" : after.tier !== a.caRank ? `, reaching the <b>${esc(after.tier)}</b> tier` : after.next ? `, ${num(after.next.gap)} short of ${esc(after.next.tier)}` : "";
  return `<p class="capnow"><b>${num(now)}</b> ${total ? `of ${num(total)} ` : ""}Combat Achievement points</p>
    ${total ? `<div class="bar" aria-hidden="true">${after ? `<i class="after" style="width:${pct(after.points)}%"></i>` : ""}<i style="width:${pct(now)}%"></i></div>` : ""}
    <p>Reward tier: <b>${esc(a.caRank)}</b>${a.caNext ? ` · ${num(a.caNext.gap)} to go until ${esc(a.caNext.tier)}` : ""}</p>
    ${after ? `<p class="capafter">After ${own} ${route ? "route" : "goals"}: <b>${num(after.points)}</b> points (+${num(after.points - now)})${lands}</p>` : ""}`;
}
/** Goals or the route changed: only the points are redrawn, so an open list or the search stays as it is. */
export function renderCaPoints() {
  const box = $("#capoints");
  if (box) box.innerHTML = caPointsHTML(state.snap);
}

/**
 * The Combat tab's tasks by tier, for the bosses or the kind of task typed (caSearch; all of them when
 * empty), optionally only what's left: unfinished first, each linking to its wiki entry. One tier
 * open at a time, like the collection log pages.
 */
function caLists(s) {
  const tasks = s.combatAchievements?.tasks ?? [];
  if (!tasks.length) return "";
  const typed = state.tabFilter.boss.trim();
  const hit = caSearch(tasks, typed);
  const shown = hit.tasks.filter((x) => !state.caHideDone || !x.done);
  const lists = CA_TIERS.map((t) => {
    const list = shown.filter((x) => x.tier === t).sort((x, y) => Number(!!x.done) - Number(!!y.done) || String(x.monster).localeCompare(String(y.monster)) || x.name.localeCompare(y.name));
    if (!list.length) return "";
    // The count is for everything found (finished tasks included), however many are hidden.
    const ofTier = hit.tasks.filter((x) => x.tier === t);
    const done = ofTier.filter((x) => x.done).length;
    const key = `ca:${t}`;
    return `
      <details class="clogpage" name="clogpage" data-page="${esc(key)}" ${state.clogOpen === key ? "open" : ""}>
        <summary><span>${iconImg(spriteUrl(`ca-${t.toLowerCase()}`), { cls: "gicon tiny" })}${t} tasks</span>
          <span class="pill ${done === ofTier.length ? "ok" : ""}">${done}/${ofTier.length}</span></summary>
        <ul class="clogitems catasks">${list.map((x) => caTaskCard(x)).join("")}</ul>
      </details>`;
  }).join("");
  if (lists) return `<div class="clogpages">${lists}</div>`;
  if (!hit.tasks.length) {
    return `<p class="note">${hit.noKinds ? "This profile doesn't say what kind each task is, so only boss names can be found. Sync with the latest plugin."
      : `No boss or kind of task matches “${esc(typed)}”. Kinds: ${esc(Object.values(CA_TYPES).join(", "))}.`}</p>`;
  }
  return `<p class="note">Every task ${typed ? `for “${esc(typed)}” ` : ""}is done. ✓</p>`;
}

/**
 * The collection log's pages (bosses and the rest), narrowed to what was typed: a page whose name
 * matches shows all its items, a page with matching items shows just those (and says which).
 */
function clogPages(s) {
  const log = s.collectionLog ?? {};
  const f = norm(state.tabFilter.clog);
  const pages = Object.entries(log.pages ?? {}).map(([n, p]) => ({
    n, got: p.items.filter((i) => i.quantity > 0).length, total: p.items.length, tab: p.tab, items: p.items,
  })).sort((a, b) => byPageName(a.n, b.n));
  if (!pages.length) return `<p class="note">No pages recorded yet. Open the collection log in-game and click Search, then sync.</p>`;
  const rows = pages.map((p) => {
    if (!f || norm(pageLabel(p.n)).includes(f) || norm(p.n).includes(f)) return { p, items: p.items, via: null };
    const hit = p.items.filter((i) => norm(i.name).includes(f));
    return hit.length ? { p, items: hit, via: hit } : null;
  }).filter(Boolean);
  if (!rows.length) return `<p class="note">No boss, page or item matches “${esc(state.tabFilter.clog.trim())}”.</p>`;
  const shown = picks().item;
  return `<div class="clogpages">${rows.map(({ p, items, via }) => `
    <details class="clogpage" name="clogpage" data-page="${esc(p.n)}" ${state.clogOpen === p.n || (f && rows.length === 1) ? "open" : ""}>
      <summary><span>${esc(pageLabel(p.n))} <span class="muted small">${esc(p.tab)}</span>${via ? ` <span class="muted small">· ${esc(via.slice(0, 2).map((i) => i.name).join(", "))}${via.length > 2 ? ` and ${via.length - 2} more` : ""}</span>` : ""}</span>
        <span class="pill ${p.got === p.total ? "ok" : ""}">${p.got}/${p.total}</span></summary>
      <ul class="clogitems">${items.map((i) => i.quantity > 0
        ? `<li class="have"><span>${iconImg(itemUrl(i.id), { cls: "gicon tiny item" })}${esc(i.name)}</span><span class="q">${starHTML("item", i.name, shown)}${i.quantity > 1 ? `×${i.quantity.toLocaleString()}` : "✓"}</span></li>`
        : `<li class="need"><span>${iconImg(itemUrl(i.id), { cls: "gicon tiny item" })}${esc(i.name)}</span><span class="q">${itemGoalHTML(i.name)}not obtained</span></li>`).join("")}</ul>
    </details>`).join("")}</div>`;
}

// Typing in a find field redraws only the list under it, so the field keeps focus and its suggestions open.
const LISTS = { quests: questList, boss: caLists, clog: clogPages };
document.addEventListener("input", (e) => {
  const f = e.target.closest?.("[data-tabfilter]");
  if (!f || !LISTS[f.dataset.tabfilter]) return;
  state.tabFilter[f.dataset.tabfilter] = f.value;
  const box = $("#tabbody .tflist");
  if (box) box.innerHTML = LISTS[f.dataset.tabfilter](state.snap);
});

const TAB_RENDER = {
  skills(s) {
    const shown = picks().skill;
    return `<div class="skillgrid">${SKILLS.filter((k) => s.skills?.[k]).map((k) => {
      const { level, xp } = s.skills[k];
      // At 99 the level can't move, so show XP instead.
      return `<div class="sk ${level >= 99 ? "max" : ""}" title="${esc(xp.toLocaleString())} XP${level < 99 ? ` · ${fmt(xpForLevel(level + 1) - xp)} to ${level + 1}` : ""}"><span>${iconImg(spriteUrl(`skill-${k}`), { cls: "gicon tiny" })}${cap(k)}</span><span class="q">${starHTML("skill", k, shown, cap(k))}<b>${esc(level >= 99 ? fmt(xp) : level)}</b></span></div>`;
    }).join("")}</div>`;
  },
  quests(s) {
    const names = (s.quests ?? []).map((q) => q.name).sort((a, b) => a.localeCompare(b));
    return `${canMark() ? `<p class="note manualnote">Marking by hand: tick off quests you've finished since your last sync.</p>` : ""}
      ${names.length ? filterBar("quests", "Find", "Type a quest name", names) : ""}
      <div class="tflist">${questList(s)}</div>`;
  },
  diaries(s) {
    // One column per tier; each square links to that tier on the wiki. A region counts as started
    // when the plugin saw any of its tasks done (older profiles don't say, so nothing is yellow).
    const tiers = ["easy", "medium", "hard", "elite"];
    const rows = Object.entries(s.diaries ?? {}).map(([region, done]) => {
      const nextTier = tiers.find((t) => !done[t]);
      const started = s.diaryStarted?.[region] === true;
      const cells = tiers.map((t) => {
        const marked = !!state.marks.diaries?.[`${region}|${t}`];
        const status = done[t] ? "done" : started && t === nextTier ? "started" : "todo";
        const label = `${region} ${cap(t)}: ${marked ? "complete (marked by hand)" : { done: "complete", started: "in progress", todo: "not started" }[status]}`;
        // Marking by hand: tiers the last sync didn't show as done become toggles.
        if (canMark() && (!done[t] || marked)) {
          return `<td class="tiercell"><button type="button" class="tierbox ${status}${marked ? " marked" : ""}" data-mark="diaries" data-key="${esc(`${region}|${t}`)}" aria-pressed="${marked}" title="${esc(label)}. Click to ${marked ? "undo your mark" : "mark it done until your next sync"}" aria-label="${esc(label)}"></button></td>`;
        }
        return `<td class="tiercell"><a class="tierbox ${status}${marked ? " marked" : ""}" href="${esc(wikiPage(`${region} Diary`, cap(t)))}" target="_blank" rel="noopener noreferrer" title="${esc(label)}. Open on the OSRS Wiki" aria-label="${esc(label)}"></a></td>`;
      }).join("");
      return `<tr><td><a class="plainlink" href="${esc(wikiPage(`${region} Diary`))}" target="_blank" rel="noopener noreferrer">${esc(region)}</a></td>${cells}</tr>`;
    }).join("");
    return `<table class="list diarytable"><thead><tr><th>Region</th>${tiers.map((t) => `<th class="tiercell">${cap(t)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <p class="note legend"><span class="tierbox done"></span> Complete <span class="tierbox started"></span> In progress <span class="tierbox todo"></span> Not started${markCount() ? ` <span class="tierbox done marked"></span> Marked by hand` : ""} · ${canMark()
        ? "Marking by hand: click a tier you've finished since your last sync."
        : "Click a square to open that tier on the wiki."}</p>
      ${isMissing("diaryStarted") ? `<p class="note missing"><span aria-hidden="true">ⓘ</span> Diaries in progress aren't in this profile, so none show as started. ${esc(missingWhy())}</p>` : ""}`;
  },
  combat(s) {
    const a = analyse(s);
    const ca = s.combatAchievements ?? {};
    const tierLink = (t) => `<a class="plainlink" href="${esc(wikiGo(`${t} Combat Achievements`))}" target="_blank" rel="noopener noreferrer" title="Open the ${t} combat achievements on the OSRS Wiki">${t}</a>`;
    const rows = CA_TIERS.map((t) => {
      const b = a.caByTier[t];
      return `<tr><td>${iconImg(spriteUrl(`ca-${t.toLowerCase()}`), { cls: "gicon tiny" })}${tierLink(t)}</td><td class="num">${b.total ? `${b.done}/${b.total}` : "—"}</td><td class="num">${esc(ca.thresholds?.[t] ?? "—")}</td></tr>`;
    }).join("");
    // The tasks, by tier, are under the search field (caLists).
    const tasks = ca.tasks ?? [];
    const filters = tasks.length ? `
      <div class="cafilters">
        ${filterBar("boss", "Find", "A boss, or a kind: speed, KC…", caSearchOptions(tasks),
          "Find a boss, or a kind of task: speed, kill count (KC), perfection, mechanical, restriction or stamina")}
        <label class="check"><input type="checkbox" data-ca-filter="hide" ${state.caHideDone ? "checked" : ""}> Hide completed tasks</label>
      </div>` : "";
    return `<div class="catop"><div id="capoints">${caPointsHTML(s)}</div>
      ${a.caNext && tasks.length && !isReadOnly() ? `<button id="cabtn" type="button" class="btn tiny" data-ca-plan>Plan a tier</button>` : ""}</div>
      <table class="list"><thead><tr><th>Tier</th><th class="num">Tasks</th><th class="num">Points needed</th></tr></thead><tbody>${rows}</tbody></table>
      ${filters}
      <div class="tflist">${caLists(s)}</div>`;
  },
  clog(s) {
    const log = s.collectionLog ?? {};
    const cats = Object.entries(log.categories ?? {}).map(([c, v]) => `<tr><td>${esc(c)}</td><td class="num">${esc(v?.obtained ?? 0)}/${esc(v?.total ?? 0)}</td></tr>`).join("");
    const rk = clogRank(s);
    const rankLine = log.total ? `<p class="note">${rk.current ? `Rank: <b>${esc(rk.current.name)}</b>. ` : "No rank yet. "}${rk.next
      ? `${rk.next.items - log.obtained} more logged items for ${esc(rk.next.name)} (${rk.next.items}).` : "Top rank reached."}</p>` : "";
    // Suggestions: every page (boss) name and every item in the log.
    const pages = Object.entries(log.pages ?? {});
    const names = [...new Set([...pages.map(([n]) => pageLabel(n)), ...pages.flatMap(([, p]) => p.items.map((i) => i.name))])].sort((a, b) => a.localeCompare(b));
    return `${rankLine}<table class="list"><thead><tr><th>Tab</th><th class="num">Slots</th></tr></thead><tbody>${cats}</tbody></table>
      ${pages.length ? filterBar("clog", "Find", "A boss, page or item", names) : ""}
      <div class="tflist">${clogPages(s)}</div>`;
  },
  pets(s) {
    const { pets, owned } = petInfo(s);
    if (!pets.length) return `<p class="note">No pet data yet. Sync with the latest plugin to load the All Pets page.</p>`;
    const shown = picks().item;
    const sorted = [...pets].sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
    return `<p class="note" style="margin:0 0 10px">${owned} of ${pets.length} pets</p>
      <div class="petgrid">${sorted.map((p) =>
        `<div class="pet ${p.owned ? "owned" : ""}" title="${esc(p.source ? `From ${p.source}` : "")}"><span>${iconImg(itemUrl(p.id), { cls: "gicon tiny item" })}${esc(p.name)}</span><span class="q">${p.owned ? starHTML("item", p.name, shown) : ""}<i aria-hidden="true">${p.owned ? "✓" : ""}</i><span class="sr">${p.owned ? "Obtained" : "Missing"}</span></span></div>`).join("")}</div>`;
  },
};
