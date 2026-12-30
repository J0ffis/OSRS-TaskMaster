// The top of the page: view-only mode, the summary and the account overview pieces.

import {
  CATEGORIES, showcaseToShare, analyse, petInfo, clogRank, completions, sinceLast, missingSections,
  profileIssues, leagueInfo, leagueBadgesToShare,
} from "../recommender.js";
import { helmHTML } from "../game-icons.js";
import { REPORT_EMAIL, reportMailto } from "../config.js";
import { store } from "../storage.js";
import { isReadOnly, load, syncApi } from "./data.js";
import { SAMPLE, SAMPLE_ACCOUNTS, sampleAccount, state, storeName } from "./state.js";
import { loadShowcase, showcaseChipsHTML, showcaseCount, showcaseItemHTML } from "./showcase.js";
import { leagueBadgesHTML, leagueXpHTML, loadLeagueBadges } from "./league.js";
import { $, cap, esc, keepFocus } from "./dom.js";
import { renderControls, renderReach } from "./suggestions.js";
import { renderCards, renderSlayer } from "./cards.js";
import { renderGoalTypes, renderGoals } from "./goals.js";
import { renderTabs } from "./account.js";
import { durationText } from "./hidden.js";
import { markCount } from "./marks.js";
import { RECENT_HOURS } from "./progress.js";

const DEFAULT_VIEW = { style: "balanced", off: [], content: {}, hidden: [], fastest: false, showcase: {}, leagueBadges: [] };

function applyViewMode() {
  const ro = isReadOnly();
  const visitor = ro && !state.source?.edit;
  if (visitor && !state.ownView) {
    const v = state.sharedView ?? DEFAULT_VIEW;
    state.ownView = { style: state.style, cats: new Set(state.cats), content: { ...state.content }, seed: state.seed, hidden: state.hidden, fastest: state.fastest };
    state.style = v.style ?? "balanced";
    state.fastest = v.fastest === true;
    state.cats = new Set(Object.keys(CATEGORIES).filter((k) => !(v.off ?? []).includes(k)));
    if (!state.cats.size) state.cats = new Set(Object.keys(CATEGORIES));
    state.content = { ...(v.content ?? {}) };
    state.hidden = Object.fromEntries((v.hidden ?? []).map((id) => [id, { until: 0 }]));
    state.seed = 0;
    state.excluded.clear();
    // The owner's showcase, not whatever this browser saved under the same name.
    state.showcase = showcaseToShare(v.showcase);
    state.leagueBadges = leagueBadgesToShare(v.leagueBadges);
  } else if (!visitor && state.ownView) {
    ({ style: state.style, cats: state.cats, content: state.content, seed: state.seed, hidden: state.hidden, fastest: state.fastest } = state.ownView);
    state.ownView = null;
    state.excluded.clear();
    state.showcase = loadShowcase(storeName(state.name));
    state.leagueBadges = loadLeagueBadges(storeName(state.name));
  }
  $("#app").classList.toggle("readonly", ro);
}

/** The owner's saved view for a profile opened view-only, or null (then a default view shows). */
export async function loadSharedView(id) {
  try {
    const r = await syncApi(`/v1/picks/${encodeURIComponent(id)}`);
    return r?.picks?.view ?? null;
  } catch {
    return null;
  }
}

export function renderAll() {
  keepFocus(drawAll);
}
function drawAll() {
  applyViewMode();
  renderSummary();
  renderReach();
  renderControls();
  renderSlayer();
  renderCards(true);
  renderGoals();
  renderGoalTypes();
  renderTabs();
}

export function renderSummary() {
  const s = state.snap;
  const a = analyse(s);
  const p = s.player ?? {};
  const age = Date.now() - (s.syncedAt ?? 0);
  const ago = `${durationText(age)} ago`;
  const log = s.collectionLog ?? {};
  const pets = petInfo(s);
  const rank = clogRank(s);
  const qDone = (s.quests ?? []).filter((q) => q.state === "FINISHED").length;
  const diaryDone = Object.values(s.diaries ?? {}).reduce((n, d) => n + Object.values(d).filter(Boolean).length, 0);
  const diaryTotal = Object.keys(s.diaries ?? {}).length * 4;
  const { badges } = completions(s);
  const league = leagueInfo(s);
  const leagueText = league ? ` · ${esc(league.name)}${league.xpMultiplier > 1 ? ` (${league.xpMultiplier}x XP)` : ""}${league.points ? ` · ${league.points.toLocaleString()} pts` : ""}` : "";
  $("#summary").innerHTML = `
    <div class="who">
      <div class="whohead"><h1>${helmHTML(p.accountType)}${esc(p.name)}${showcaseItemHTML()}</h1>${leagueBadgesHTML()}</div>
      ${showcaseChipsHTML()}
      ${sampleTypeHTML()}
      <div class="muted">${esc(p.accountType ?? "")}${leagueText} · Combat ${esc(p.combatLevel ?? "?")} · ${state.name === SAMPLE ? "Sample data" : `${state.source.kind === "sync" ? "Uploaded" : "Synced"} <span class="${age > 864e5 ? "stale" : ""}">${ago}</span>`}${isReadOnly() ? ` · <span class="viewonly" title="Opened from a share link or public profile: you can see the suggestions but not change the goals">View only</span>` : ""}${ownerToggleHTML()}</div>
      ${publicNoteHTML()}
      ${isReadOnly() ? "" : `<div class="manualrow">
        <button type="button" id="manualbtn" class="toggle" aria-pressed="${state.manualMode}" title="Haven't ${state.source.kind === "sync" ? "uploaded" : "synced"} since playing? Turn this on to tick off quests, diary tiers and combat achievements here. Marks stay in this browser until your profile shows them done.">Mark progress by hand</button>
        <button type="button" id="showcaseedit" class="toggle showcaseedit" title="Show off a favourite item or pet, boss, quest, skill and hiscores rank next to your name. All optional.">${showcaseCount() ? "Edit showcase" : "Showcase"}</button>
        ${markCount() ? `<span class="muted small">${markCount()} marked by hand, waiting for a sync</span>` : ""}
        ${state.source.kind === "sync" ? `<button type="button" id="sharebtn" class="link small" title="Copies a link that shows your suggestions and goals but can't change anything. Your own link (with editing) never leaves this browser.">Copy share link</button>` : ""}
      </div>`}
      ${leagueXpHTML()}
      ${sinceLastHTML()}
      ${missingHTML()}
    </div>
    <div class="stats">
      ${stat(a.total, "Total level")}
      ${stat(`${s.questPoints ?? 0}`, `Quest pts · ${qDone}/${(s.quests ?? []).length}`)}
      ${stat(`${diaryDone}/${diaryTotal}`, "Diary tiers")}
      ${stat(s.combatAchievements?.points ?? 0, `CA pts · ${a.caRank}`)}
      ${stat(log.total ? `${log.obtained}/${log.total}` : "—", `Collection log${rank.current ? ` · ${rank.current.name}` : ""}`)}
      ${stat(pets.pets.length ? `${pets.owned}/${pets.pets.length}` : "—", "Pets")}
    </div>
    ${badges.length ? `<div class="badges" role="group" aria-label="Milestones reached">${badges.map((b) =>
      `<span class="badge" title="${esc(b.detail)}"><span aria-hidden="true">✦</span> ${esc(b.label)}</span>`).join("")}</div>` : ""}`;
}
// An item or pet from the collection log (a framed icon after the name), and a boss, quest and
// skill (small chips under it). All optional: nothing shows until the player picks it, and the
// picker only suggests. Kept per profile in this browser, and (as plain names, in the saved view)
// on the upload service for uploaded profiles, so a share link or public profile shows it too.

const stat = (v, l) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`;

/**
 * For the owner of an uploaded profile: a switch to the view-only page visitors get. Opening
 * your own share link in your own browser shows your owner view (this browser has your edit
 * token), so the page says so here rather than looking like the link didn't work.
 */
/**
 * A public profile seen by a visitor (not the owner): the service can't check that a profile
 * belongs to the name on it, so the page says so, and says where to report one that isn't theirs.
 */
function publicNoteHTML() {
  const s = state.source;
  if (s?.kind !== "sync" || !s.public || !isReadOnly()) return "";
  return `<p class="publicnote muted small" role="note">Public profile, uploaded by a player. The name isn't verified: anyone can upload under any name. `
    + `Is someone using your name? Report it privately to <a href="${esc(reportMailto("Report a TaskMaster profile"))}">${esc(REPORT_EMAIL)}</a>.</p>`;
}

function ownerToggleHTML() {
  const s = state.source;
  if (s?.kind !== "sync" || !s.edit) return "";
  if (state.viewAsVisitor) {
    return ` · <button type="button" id="visitorbtn" class="link small" title="Back to your own view, where you can change goals">Back to owner view</button>`;
  }
  const why = s.ownerViaShare
    ? "You opened your share link in your own browser, so it shows your owner view. Anyone else with the link sees a view-only page."
    : "Your own profile: only this browser (and Open website in RuneLite) can change it.";
  return ` · <span class="ownerpill" title="${esc(why)}">${s.ownerViaShare ? "Your profile (owner view)" : "Owner"}</span>
    <button type="button" id="visitorbtn" class="link small" title="Preview the view-only page your share link shows other people">See it as others do</button>`;
}

/** On the sample data: a drop-down to view it as another account type. */
function sampleTypeHTML() {
  if (state.name !== SAMPLE) return "";
  return `<label class="sampletype muted small">View the sample as
    <select id="sampletype">${SAMPLE_ACCOUNTS.map((a) =>
      `<option value="${a.id}"${a.id === state.sampleType ? " selected" : ""}>${esc(a.label)}</option>`).join("")}</select></label>`;
}

/** Switch the sample to another account type (goals and settings stay as they are). */
export function setSampleType(id) {
  state.sampleType = sampleAccount(id).id;
  store.set("tm.sampleType", state.sampleType);
  return load(SAMPLE);
}

// "Since last time": progress over the last 8 hours of syncs (see trackPrevious), from the raw profile
// (progress marked by hand isn't counted until a sync confirms it). Hover a part for details.
function sinceLastHTML() {
  if (!state.prev || state.name === SAMPLE) return "";
  const parts = sinceLast(state.raw, state.prev, state.goals);
  if (!parts.length) return "";
  // A rolling 8 hours when there's a profile that old; otherwise since the oldest one seen.
  const span = (state.raw.syncedAt ?? 0) - (state.prev.syncedAt ?? 0);
  const full = span >= RECENT_HOURS * 36e5;
  const ago = durationText(span);
  const label = full && span < 2 * RECENT_HOURS * 36e5 ? `Last ${RECENT_HOURS} hours:` : `Last ${ago}:`;
  return `<p class="since small"><span class="muted" title="Progress over the last ${RECENT_HOURS} hours of syncs this browser has seen (compared with your profile from ${ago} before this sync).">${label}</span> ${parts.map((p) =>
    `<span class="sincepart k-${p.kind}"${p.detail ? ` title="${esc(p.detail)}"` : ""}>${esc(p.text)}</span>`).join('<span class="muted"> · </span>')}</p>`;
}

// Sections the site knows about but this profile doesn't have (see PROFILE_SECTIONS). The same
// wording everywhere, whether the profile was pasted or uploaded automatically.
export const missingWhy = (n = 1) => `Profiles from older versions of the TaskMaster plugin don't include ${n > 1 ? "these. They fill" : "this. It fills"} in once a profile from a newer version comes in.`;
export const isMissing = (key) => missingSections(state.raw).some((m) => m.key === key);

function missingHTML() {
  if (state.name === SAMPLE) return "";
  const m = missingSections(state.raw);
  // Values that can't be right: say so, rather than quietly suggesting things from them.
  const issues = profileIssues(state.raw);
  return (m.length ? `<p class="missing small"><span aria-hidden="true">ⓘ</span> Not in this profile: ${m.map((x) =>
    `<b title="${esc(cap(x.detail))}">${esc(x.label)}</b>`).join(", ")}. <span class="muted">${esc(missingWhy(m.length))}</span></p>` : "")
    + (issues.length ? `<p class="missing small"><span aria-hidden="true">⚠</span> Some of this profile doesn't add up, so a few suggestions may be off: ${esc(issues.map((i) => i.text).join("; "))}. <span class="muted">Sync or copy a fresh profile from the plugin to fix it.</span></p>` : "");
}

/** A progress bar with an optional short counter ("30/50 kills") beside it. */
export function barHTML(c) {
  if (c.progress == null) return "";
  const pct = Math.round(Math.max(0, Math.min(1, c.progress)) * 100);
  const tip = c.counterTip ?? `${pct}%`;
  return `<div class="barrow" title="${esc(tip)}"><div class="bar"><i style="width:${pct}%"></i></div>${c.counter ? `<span class="counter">${esc(c.counter)}</span>` : ""}</div>`;
}

// A carousel under the summary: quests and diary tiers you can do now, or are one or two
// requirements from, with what's still missing. Progress since the last sync (or marked by hand)
// that opened one up is called out and ranks first.
