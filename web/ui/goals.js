// Goals: making them from cards, the list, the add-a-goal form, item goals.

import {
  analyse, goalTitle, profileIssues, goalProgress, caTierPlan, itemIndex, completions, petInfo, fmt, supplyHeld, fixSupplyBases,
} from "../recommender.js";
import { SKILLS, DIARIES, CA_TIERS, SUPPLY_ITEMS, SUPPLY_CATEGORIES } from "../knowledge-base.js";
import { state } from "./state.js";
import { saveGoals } from "./publish.js";
import { renderReach } from "./suggestions.js";
import { cardIcon, renderCards, wikiLink } from "./cards.js";
import { isReadOnly } from "./data.js";
import { $, byPageName, cap, esc, pageLabel } from "./dom.js";
import { openGoals, renderPlan, renderRoute } from "./route.js";
import { renderTabs } from "./account.js";

/** A goal id that's unique even when several goals are added in the same millisecond. */
let goalSeq = 0;
export const newGoalId = () => "g" + Date.now().toString(36) + (goalSeq++ % 1296).toString(36).padStart(2, "0");

export function toGoal(c) {
  const m = c.meta ?? {};
  const id = newGoalId();
  if (m.skill && m.target) return { id, type: "skill", skill: m.skill, level: m.target };
  if (m.skill && m.xpTarget) return { id, type: "xp", skill: m.skill, xp: m.xpTarget };
  if (m.pet) return { id, type: "pet", pet: m.pet };
  if (m.item) return { id, type: "item", item: m.item };
  if (m.quest) return { id, type: "quest", quest: m.quest };
  if (m.region) return { id, type: "diary", region: m.region, tier: m.tier };
  // Keep the suggestion's own scope, so the goal reads (and tracks) like the card did.
  if (m.family) return { id, type: "family", page: m.page, family: m.family, title: m.familyTitle, items: m.items, effort: c.effort };
  if (m.page) return { id, type: "clog", page: m.page };
  if (m.task != null) return { id, type: "catask", task: m.task, name: m.taskName, tier: m.tier, effort: c.effort };
  if (m.monster && m.tier) return { id, type: "cabundle", monster: m.monster, tier: m.tier, effort: c.effort };
  if (c.category === "combat") {
    const next = analyse(state.snap).caNext;
    return next ? { id, type: "ca", tier: next.tier } : null;
  }
  return null;
}

/** Is there already a goal for the same thing? Goals are compared by what they ask for (their title). */
export const hasGoal = (g) => state.goals.some((x) => goalTitle(x) === goalTitle(g));

/** Add a goal made from a card ("Make it a goal"), unless it's already one, and redraw. */
export function addGoalFrom(c) {
  const goal = toGoal(c);
  if (!goal || hasGoal(goal)) return;
  state.goals.push(goal);
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
}

// Which category's icon a goal gets when it has no item, skill or tier of its own.
const CA_GOAL_TYPES = new Set(["ca", "catask", "cabundle", "caboss"]);
const GOAL_CATEGORY = { quest: "quests", diary: "diaries", ca: "combat", catask: "combat", cabundle: "combat", caboss: "combat", clog: "clog", pet: "pets", item: "clog", family: "clog" };

/**
 * Completed goals leave the pinned list by themselves. Only on pages the player can edit (view-only
 * pages never change the owner's goals), and not while the profile looks wrong (profileIssues), so a
 * half-sent sync can't wipe goals that aren't really done.
 */
function dropDoneGoals() {
  if (isReadOnly() || !state.goals.length || profileIssues(state.raw ?? state.snap).length) return false;
  // A "keep N in your bank" goal is a standing target (ongoing): it stays while it is met.
  const keep = state.goals.filter((g) => { const p = goalProgress(g, state.snap); return !p.done || p.ongoing; });
  if (keep.length === state.goals.length) return false;
  state.goals = keep;
  saveGoals();
  return true;
}

export function renderGoals() {
  const el = $("#goals");
  const ro = isReadOnly();
  // "Gather N more" goals take their starting count from the first bank counts they see (owner only).
  if (!ro && !profileIssues(state.raw ?? state.snap).length && fixSupplyBases(state.goals, state.snap)) saveGoals();
  if (dropDoneGoals()) { renderReach(); renderCards(true); }
  $("#goalform").hidden = ro;
  // The planner only reads goals (so view-only pages can use it too).
  $("#planbtn").hidden = !openGoals().length;
  $("#cleargoals").hidden = ro || !state.goals.length;
  if ($("#plandlg").open) renderPlan();
  renderRoute();
  if (!state.goals.length) {
    el.innerHTML = `<li class="muted small">${ro ? "No goals set." : `No goals yet. Add one below, or press "Make it a goal" on a suggestion.`}</li>`;
    return;
  }
  const item = (g, p) => {
    const custom = g.type === "custom" || p.manual;
    return `<li class="goal">
      <span class="t ${p.done ? "done" : ""}">${custom ? `<label><input type="checkbox" data-check="${esc(g.id)}" ${g.done ? "checked" : ""}${ro ? " disabled" : ""}> ` : cardIcon({ goal: g, category: GOAL_CATEGORY[g.type] })}${esc(goalTitle(g))}${custom ? "</label>" : ""}${p.done ? " ✓" : ""}</span>
      <span class="l"${p.counterTip ? ` title="${esc(p.counterTip)}"` : ""}>${esc(p.label)} ${g.type === "ca" && !p.done && !ro ? `<button type="button" class="link small" data-ca-goal="${esc(g.tier)}" title="Choose the bosses that get you to ${esc(g.tier)}">Pick bosses</button> ` : ""}${wikiLink({ goal: g }, "wikimini")}${ro ? "" : `<button class="x" data-del="${esc(g.id)}" aria-label="Remove goal" title="Remove">×</button>`}</span>
      ${!p.done && goalHint(g) ? `<span class="gd">${esc(goalHint(g))}</span>` : ""}
      <div class="bar" style="--c:${p.done ? "var(--good)" : "var(--c-goals)"}"><i style="width:${Math.round(p.progress * 100)}%"></i></div>
    </li>`;
  };
  const rows = state.goals.map((g) => ({ g, p: goalProgress(g, state.snap) }));
  // Combat achievement goals ("Pick bosses" adds one per boss) fold into one block that opens
  // and closes, so they don't push every other goal off the screen. Two or more only.
  const ca = rows.filter((r) => CA_GOAL_TYPES.has(r.g.type));
  if (ca.length < 2) { el.innerHTML = rows.map((r) => item(r.g, r.p)).join(""); return; }
  const done = ca.filter((r) => r.p.done).length;
  const avg = ca.reduce((s, r) => s + r.p.progress, 0) / ca.length;
  const tier = ca.find((r) => r.g.type === "ca")?.g.tier;
  const group = `<li class="goalgroup"><details data-goalgroup="ca"${state.caGoalsOpen ? " open" : ""}>
      <summary class="goal">
        <span class="t">${cardIcon({ goal: { type: "ca", tier }, category: "combat" })}Combat achievements</span>
        <span class="l">${ca.length} goals${done ? ` · ${done} done` : ""} <span class="chev" aria-hidden="true">▾</span></span>
        <div class="bar" style="--c:${done === ca.length ? "var(--good)" : "var(--c-goals)"}"><i style="width:${Math.round(avg * 100)}%"></i></div>
      </summary>
      <ul class="goals sub">${ca.map((r) => item(r.g, r.p)).join("")}</ul>
    </details></li>`;
  const first = rows.indexOf(ca[0]);
  el.innerHTML = rows.map((r, i) => (i === first ? group : CA_GOAL_TYPES.has(r.g.type) ? "" : item(r.g, r.p))).join("");
}

/**
 * A short reminder of what a goal actually asks, for goals whose title doesn't say it:
 * a combat achievement's requirement, the tasks left in a CA bundle, or the pieces that count
 * towards "any missing piece" goals. Null when the title already says it all.
 */
function goalHint(g) {
  const tasks = state.snap?.combatAchievements?.tasks ?? [];
  const list = (names) => `${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
  switch (g.type) {
    case "catask": {
      const t = tasks.find((x) => x.id === g.task);
      if (!t?.description) return null;
      return `${t.monster && t.monster !== "Other" ? `${t.monster}: ` : ""}${t.description}`;
    }
    case "cabundle": {
      const left = tasks.filter((t) => t.monster === g.monster && t.tier === g.tier && !t.done).map((t) => t.name);
      return left.length ? `Still to do: ${list(left)}` : null;
    }
    case "caboss": {
      const left = caTierPlan(state.snap, g.forTier ?? g.tier, { maxTier: g.tier }).bosses.find((b) => b.monster === g.monster);
      return left ? `Still to do: ${list(left.tasks.map((t) => t.name))}` : null;
    }
    case "family": {
      const items = itemIndex(state.snap);
      const missing = (g.items ?? []).filter((n) => !items.get(String(n).toLowerCase())?.owned);
      return missing.length ? `Any one of: ${list(missing)}` : null;
    }
    default:
      // Added from "Hidden until unlocked".
      return g.unlocks?.length ? `Unlocks ${list(g.unlocks)}` : null;
  }
}

/** Only offer goal types that still have something left to achieve. */
export function renderGoalTypes() {
  const s = state.snap;
  const { done } = completions(s);
  const below99 = SKILLS.some((k) => s.skills?.[k] && s.skills[k].level < 99);
  const below200m = SKILLS.some((k) => s.skills?.[k] && (s.skills[k].xp ?? 0) < 200e6);
  const types = [
    ["skill", "Skill level", below99],
    ["xp", "Skill XP", below200m],
    ["quest", "Quest", !done.quests],
    ["diary", "Diary tier", !done.diaries],
    ["ca", "CA tier", !done.combat],
    ["clog", "Collection log page", !done.clog],
    ["pet", "Pet", petInfo(s).pets.some((p) => !p.owned)],
    ["item", "Item", true],
    ["supply", "Supplies (bank)", true],
    ["custom", "Custom", true],
  ].filter(([, , ok]) => ok);
  const sel = $("#gtype");
  const prev = sel.value;
  sel.innerHTML = types.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  if (types.some(([v]) => v === prev)) sel.value = prev;
  renderGoalFields();
}

/**
 * A text field that suggests as you type (a datalist), for long lists: typing "B" shows Bass, Bluefin...
 * `options` are [label, key?]: the label is what is typed and shown, the key what the goal stores.
 */
const typeahead = (name, label, options, placeholder) =>
  `<input name="${name}" class="grow" list="gl-${name}" placeholder="${esc(placeholder)}" maxlength="80" autocomplete="off" aria-label="${label}" required>
   <datalist id="gl-${name}">${options.map(([l, k]) => `<option value="${esc(l)}"${k != null ? ` data-key="${esc(k)}"` : ""}>`).join("")}</datalist>`;

/** What was typed into a typeahead field, matched (ignoring case) to one of its suggestions: { label, key }, or null. */
export function typeaheadValue(name, typed) {
  const want = String(typed ?? "").trim().toLowerCase();
  const o = [...document.querySelectorAll(`#gl-${name} option`)].find((x) => x.value.toLowerCase() === want);
  return o ? { label: o.value, key: o.dataset.key ?? o.value } : null;
}

export function renderGoalFields() {
  const s = state.snap;
  const t = $("#gtype").value;
  const opts = (arr) => arr.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  let html = "";
  if (t === "skill") {
    html = `<select name="skill" aria-label="Skill">${SKILLS.filter((k) => s.skills?.[k] && s.skills[k].level < 99).map((k) => `<option value="${k}">${cap(k)} (${s.skills[k].level})</option>`).join("")}</select>
            <input name="level" type="number" min="2" max="99" value="99" aria-label="Target level">`;
  } else if (t === "xp") {
    html = `<select name="skill" aria-label="Skill">${SKILLS.filter((k) => s.skills?.[k] && (s.skills[k].xp ?? 0) < 200e6).map((k) => `<option value="${k}">${cap(k)} (${fmt(s.skills[k].xp)})</option>`).join("")}</select>
            <input name="xp" placeholder="e.g. 50m" aria-label="Target XP" required style="width:96px">`;
  } else if (t === "quest") {
    const qs = (s.quests ?? []).filter((q) => q.state !== "FINISHED").map((q) => q.name).sort();
    html = typeahead("quest", "Quest", qs.map((q) => [q]), "Type a quest, e.g. Dragon Slayer II");
  } else if (t === "diary") {
    html = `<select name="region" aria-label="Region">${opts(Object.keys(s.diaries ?? DIARIES))}</select>
            <select name="tier" aria-label="Tier">${opts(["easy", "medium", "hard", "elite"])}</select>`;
  } else if (t === "ca") {
    // Only the reward tiers not reached yet: a goal for one you already have would be done at once.
    const ca = s.combatAchievements ?? {};
    const left = CA_TIERS.filter((x) => !(ca.thresholds?.[x] > 0 && (ca.points ?? 0) >= ca.thresholds[x]));
    html = `<select name="tier" aria-label="Tier">${opts(left)}</select>`;
  } else if (t === "clog") {
    const pages = Object.keys(s.collectionLog?.pages ?? {}).sort(byPageName);
    html = pages.length ? typeahead("page", "Page", pages.map((v) => [pageLabel(v), v]), "Type a page, e.g. Zulrah")
      : `<span class="muted small grow">Browse collection log pages in-game first.</span>`;
  } else if (t === "pet") {
    const missing = petInfo(s).pets.filter((p) => !p.owned).map((p) => p.name).sort();
    html = typeahead("pet", "Pet", missing.map((p) => [p]), "Type a pet, e.g. Tumeken's guardian");
  } else if (t === "item") {
    // Suggest collection log items you don't have yet; any other item name works too (ticked off by hand).
    const pets = petInfo(s).ids;
    const missing = [...itemIndex(s).values()].filter((i) => !i.owned && !pets.has(i.id)).map((i) => i.name).sort();
    html = `<input name="item" class="grow" list="itemlist" placeholder="Item name, e.g. Dragon warhammer" maxlength="60" aria-label="Item" required>
            <datalist id="itemlist">${missing.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>`;
  } else if (t === "supply") {
    // "All" suggests every supply item; a category narrows the suggestions to it.
    const cat = $("#gfields [name=cat]")?.value || "All";
    const names = Object.keys(SUPPLY_ITEMS).filter((n) => cat === "All" || SUPPLY_ITEMS[n].category === cat).sort();
    const note = s.supplies ? "" : `<span class="muted small grow">Without bank counts (the plugin's bank option and Automatic upload) you tick it off yourself.</span>`;
    html = `<select name="cat" aria-label="Category">${["All", ...SUPPLY_CATEGORIES].map((c) => `<option${c === cat ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>
            ${typeahead("item", "Item", names.map((n) => [n]), "Type an item, e.g. Bass")}
            <input name="qty" type="number" min="1" max="1000000" value="100" aria-label="Amount (doses for potions)" title="Amount (potions count in doses)" style="width:84px">
            <select name="mode" aria-label="Kind of goal"><option value="maintain">Keep at least</option><option value="obtain">Gather more</option></select>${note}`;
  } else {
    html = `<input name="text" class="grow" placeholder="e.g. Get a Fire cape" maxlength="80" aria-label="Goal" required>`;
  }
  $("#gfields").innerHTML = html;
}

export const parseAmount = (v) => {
  const m = String(v).trim().toLowerCase().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*([kmb]?)$/);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * { "": 1, k: 1e3, m: 1e6, b: 1e9 }[m[2]]);
};

/**
 * A supply goal: "maintain" (keep qty in the bank) or "obtain" (qty more than now). The starting
 * count of an "obtain" goal is the latest bank count, or null (set at the next bank visit) without one.
 */
export function supplyGoal(item, qty, mode) {
  const g = { id: newGoalId(), type: "supply", item, qty, mode };
  if (mode === "obtain") g.base = supplyHeld(state.snap, item);
  if (supplyHeld(state.snap, item) == null) g.done = false;
  return g;
}

/** Add a supply goal (unless the same one exists) and redraw. */
export function addSupplyGoal(item, qty, mode) {
  if (isReadOnly() || !SUPPLY_ITEMS[item]) return;
  const goal = supplyGoal(item, qty, mode);
  if (hasGoal(goal)) return;
  state.goals.push(goal);
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-supplygoal]");
  if (b) addSupplyGoal(b.dataset.supplygoal, +b.dataset.qty, b.dataset.mode);
});

/** The "Goal" button on a missing collection log item: adds "Obtain X" to the goals; pressed again, removes it. */
export function itemGoalHTML(name) {
  if (isReadOnly()) return "";
  const on = hasGoal({ type: "item", item: name });
  return `<button type="button" class="itemgoal${on ? " on" : ""}" data-itemgoal="${esc(name)}" aria-pressed="${on}" title="${on ? "In your goals. Click to remove" : "Add to your goals"}" aria-label="${esc(`${on ? "Remove" : "Add"} ${name} ${on ? "from" : "to"} your goals`)}">${on ? "✓ Goal" : "+ Goal"}</button>`;
}

/** Add or remove the goal "Obtain <item>" from the collection log window. */
export function toggleItemGoal(name) {
  const goal = { id: newGoalId(), type: "item", item: name };
  if (hasGoal(goal)) state.goals = state.goals.filter((x) => goalTitle(x) !== goalTitle(goal));
  else state.goals.push(goal);
  saveGoals();
  renderGoals();
  renderReach();
  renderCards(true);
  renderTabs();
}

/** The ☆ in the tabs: shows that item, quest or skill in the showcase; ★ when it is (click again to remove). */
export function starHTML(kind, key, shown, label = key) {
  if (isReadOnly()) return "";
  const on = shown?.key.toLowerCase() === String(key).toLowerCase();
  return `<button type="button" class="star${on ? " on" : ""}" data-star="${kind}" data-key="${esc(on ? "" : key)}" aria-pressed="${on}" title="${on ? "In your showcase. Click to remove" : "Add to your showcase"}" aria-label="${esc(`Show ${label} in your showcase`)}">${on ? "★" : "☆"}</button>`;
}
