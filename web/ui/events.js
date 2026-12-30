// Clicks and keys: wires the page's buttons to the code in the other modules.

import { store } from "../storage.js";
import {
  CATEGORIES, swapCandidate, HUNT_CATEGORIES, fastestFirst, CHALLENGE, pickChallenge,
} from "../recommender.js";
import { $, arrowKeys, focusOn, say } from "./dom.js";
import { isReadOnly, load } from "./data.js";
import { SAMPLE, state } from "./state.js";
import { currentList, isMix, renderControls, renderOptIns, visibleAll } from "./suggestions.js";
import { actionsHTML, hideChoicesHTML, renderCards, renderChallenge, spinner } from "./cards.js";
import { hideSuggestion, isHidden, unhide } from "./hidden.js";
import { addGoalFrom, renderGoals } from "./goals.js";
import {
  addLockedGoals, closeLocked, lockedAdded, lockedIds, openLocked, renderLockedAsk, renderLockedList,
} from "./locked.js";
import { saveGoals } from "./publish.js";
import { openPlanner } from "./route.js";

$("#lookup").addEventListener("submit", (e) => { e.preventDefault(); load($("#name").value.trim()); });
$("#sample").addEventListener("click", () => load(SAMPLE));

/** New cards for what was just chosen, and a screen reader says which. */
function freshCards() {
  renderCards(true);
  say(state.picks.length ? `New suggestions: ${state.picks.map((c) => c.title).join("; ")}` : "No suggestions left with these filters");
}

$("#shuffle").addEventListener("click", () => {
  if (isReadOnly()) return;
  state.seed = (state.seed + 1) * 7919 % 100003;
  // Never show the same cards twice in a row.
  for (const c of state.picks) state.excluded.add(c.id);
  // Once a tier has been cycled through, start over: avoid what's on screen if there's enough
  // else to fill the cards, otherwise allow repeats (pickThree never returns fewer than it can).
  const list = currentList();
  const want = Math.min(isMix() ? 7 : 3, list.length);
  if (list.filter((c) => !state.excluded.has(c.id)).length < want) {
    const shown = new Set(state.picks.map((c) => c.id));
    state.excluded = list.length - shown.size >= want ? shown : new Set();
  }
  spinner.mode = "all";
  spinner.turns += 1;
  $("#shuffle .ico").style.transform = `rotate(${spinner.turns * 90}deg)`;
  freshCards();
});

arrowKeys($(".seg"), "[data-style]", { upDown: true });
arrowKeys($("#tabs"), "[data-tab]");

document.querySelector(".seg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-style]");
  if (!b || isReadOnly()) return;
  state.style = b.dataset.style;
  store.set("tm.style", state.style);
  renderControls();
  freshCards();
});

$("#chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cat]");
  if (!b || isReadOnly()) return;
  const k = b.dataset.cat;
  if (state.cats.has(k)) { if (state.cats.size > 1) state.cats.delete(k); } else state.cats.add(k);
  store.set("tm.off", JSON.stringify(Object.keys(CATEGORIES).filter((c) => !state.cats.has(c))));
  renderControls();
  freshCards();
});

/** Replace the card in slot `i` with another suggestion (Swap, and after "Not for me"). */
function swapAt(i) {
  const old = state.picks[i];
  // Mixed keeps the carousel's spread by replacing with another pick from the same tier.
  const list = isMix() ? currentList().filter((c) => c.effort === old.effort) : currentList();
  const { next, excluded } = swapCandidate(list, state.picks, i, { seed: state.seed, excluded: state.excluded, fastest: state.fastest });
  state.excluded = excluded;
  if (!next) {
    // Nothing else to show: a hidden card must still go; otherwise say so rather than do nothing.
    if (isHidden(old)) {
      state.picks = state.picks.filter((_, j) => j !== i);
      spinner.mode = null;
      renderCards();
      focusOn(`#cards [data-swap="${Math.min(i, state.picks.length - 1)}"]`, "#shuffle");
      say("Hidden. There are no others to show instead");
    } else {
      say("No other suggestions to swap in");
      const btn = $("#cards").querySelector(`[data-swap="${i}"]`);
      if (btn) {
        const was = btn.textContent;
        btn.textContent = "No others";
        setTimeout(() => { if (btn.isConnected) btn.textContent = was; }, 1500);
      }
    }
    return;
  }
  // Put the replacement back in the same slot.
  state.picks = state.picks.map((c, j) => (j === i ? next : c));
  spinner.mode = i;
  keepFastestOrder(next);
  renderCards();
  focusOn(`#cards [data-swap="${state.picks.indexOf(next)}"]`);
  say(`New suggestion: ${next.title}`);
}

/**
 * Under "Fastest logs first", a swapped-in log or pet card moves to its place in time order
 * (within its tier in Mixed), and the spin follows it there.
 */
function keepFastestOrder(added) {
  if (!state.fastest || !HUNT_CATEGORIES.has(added.category)) return;
  const tiers = [...new Set(state.picks.map((c) => c.effort))];
  state.picks = isMix()
    ? tiers.flatMap((t) => fastestFirst(state.picks.filter((c) => c.effort === t)))
    : fastestFirst(state.picks);
  spinner.mode = state.picks.indexOf(added);
}

$("#cards").addEventListener("click", (e) => {
  // View only: the carousel arrows still scroll; nothing else on the cards changes anything.
  if (isReadOnly() && !e.target.closest("[data-scroll]")) return;
  const swap = e.target.closest("[data-swap]");
  if (swap) { swapAt(+swap.dataset.swap); return; }
  // "Not for me": ask how long, then hide it and fill the slot like Swap does.
  const nfm = e.target.closest("[data-notforme]");
  if (nfm) {
    const i = +nfm.dataset.notforme;
    nfm.closest(".actions").innerHTML = hideChoicesHTML(i);
    focusOn(`#cards [data-hide="${i}"]`);
    return;
  }
  const cancel = e.target.closest("[data-hide-cancel]");
  if (cancel) {
    const i = +cancel.dataset.hideCancel;
    cancel.closest(".actions").innerHTML = actionsHTML(state.picks[i], i);
    focusOn(`#cards [data-notforme="${i}"]`);
    return;
  }
  const hide = e.target.closest("[data-hide]");
  if (hide) {
    const i = +hide.dataset.hide;
    hideSuggestion(state.picks[i], +hide.dataset.days);
    renderOptIns();
    swapAt(i);
    return;
  }
  const nav = e.target.closest("[data-scroll]");
  if (nav) {
    const track = $("#cards .track");
    const step = track.querySelector(".card")?.getBoundingClientRect().width ?? 280;
    track.scrollBy({ left: +nav.dataset.scroll * (step + 14), behavior: "smooth" });
    return;
  }
  const g = e.target.closest("[data-goal]");
  if (g) addGoalFrom(state.picks[+g.dataset.goal]);
});

/** The challenge just changed: draw it, and keep the keyboard on its first button. */
function showChallenge() {
  renderChallenge();
  $("#challenge .card")?.classList.add("spin");
  focusOn("#challenge [data-challenge-swap]", "#shuffle");
  say(state.challenge ? `New challenge: ${state.challenge.title}` : "Hidden. There are no other challenges");
}

$("#challenge").addEventListener("click", (e) => {
  if (!state.challenge || isReadOnly()) return;
  if (e.target.closest("[data-challenge-swap]")) {
    // Cycle through the challenges; when they've all been seen, start over.
    const { next, excluded } = swapCandidate(visibleAll().filter((c) => c.effort === CHALLENGE), [state.challenge], 0,
      { seed: ++state.seed, excluded: state.challengeSeen ?? new Set(), fastest: state.fastest });
    state.challengeSeen = excluded;
    if (!next) {
      say("No other challenges");
      const btn = $("#challenge [data-challenge-swap]");
      if (btn) {
        const was = btn.textContent;
        btn.textContent = "No others";
        setTimeout(() => { if (btn.isConnected) btn.textContent = was; }, 1500);
      }
      return;
    }
    state.challenge = next;
    showChallenge();
    return;
  }
  const actions = $("#challenge .actions");
  if (e.target.closest("[data-challenge-notforme]")) { actions.innerHTML = hideChoicesHTML("challenge"); focusOn("#challenge [data-hide]"); return; }
  if (e.target.closest("[data-hide-cancel]")) { renderChallenge(); focusOn("#challenge [data-challenge-notforme]"); return; }
  const hide = e.target.closest("[data-hide]");
  if (hide) {
    hideSuggestion(state.challenge, +hide.dataset.days);
    currentList();
    state.challenge = pickChallenge(visibleAll(), { seed: ++state.seed, exclude: state.challengeSeen ?? new Set(), fastest: state.fastest })
      ?? pickChallenge(visibleAll(), { seed: state.seed });
    renderOptIns();
    showChallenge();
    return;
  }
  if (e.target.closest("[data-challenge-goal]")) addGoalFrom(state.challenge);
});

$("#optins").addEventListener("click", (e) => {
  const b = e.target.closest("[data-content]");
  if (!b || isReadOnly()) return;
  state.content[b.dataset.content] = !state.content[b.dataset.content];
  store.set("tm.content", JSON.stringify(state.content));
  state.excluded.clear();
  renderControls();
  freshCards();
});
$("#fastest").addEventListener("click", () => {
  state.fastest = !state.fastest;
  store.set("tm.fastest", state.fastest ? "1" : "0");
  state.excluded.clear();
  renderControls();
  freshCards();
});
$("#lockedbtn").addEventListener("click", openLocked);
$("#hiddenbtn").addEventListener("click", () => $("#hiddendlg").showModal());
$("#hiddendlg").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) return e.currentTarget.close();
  if (isReadOnly()) return;
  const one = e.target.closest("[data-unhide]");
  if (one) return unhide([one.dataset.unhide]);
  if (e.target.closest("[data-unhide-all]")) return unhide(Object.keys(state.hidden));
});
$("#lockeddlg").addEventListener("click", (e) => {
  const add = e.target.closest("[data-lock-goal]");
  const undo = e.target.closest("[data-lock-undo]");
  if ((add || undo) && !isReadOnly()) {
    const row = state.locked[+(add ? add.dataset.lockGoal : undo.dataset.lockUndo)];
    if (add) addLockedGoals(row);
    else {
      const ids = lockedAdded.get(row.content) ?? [];
      state.goals = state.goals.filter((g) => !ids.includes(g.id));
      lockedAdded.delete(row.content);
    }
    saveGoals(); renderGoals(); renderCards(true);
    const asking = !$("#lockedask").hidden;
    renderLockedList();
    if (asking) renderLockedAsk(true);
    return;
  }
  if (e.target.closest("[data-lock-plan]")) {
    const ids = lockedIds();
    $("#lockeddlg").close();
    openPlanner([...ids]);
    return;
  }
  if (e.target.closest("[data-lock-skip]")) { $("#lockeddlg").close(); return; }
  // Close on the × button or a click on the backdrop (asking about a route first).
  if (e.target.closest("[data-close]") || e.target === e.currentTarget) closeLocked();
});
// Escape asks about a route too.
$("#lockeddlg").addEventListener("cancel", (e) => {
  if ($("#lockedask").hidden && state.goals.some((g) => lockedIds().has(g.id))) { e.preventDefault(); closeLocked(); }
});
