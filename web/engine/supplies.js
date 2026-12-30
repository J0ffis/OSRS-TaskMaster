// What an ironman has to get for themselves, and supply goals (the opt-in bank counts).
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { GROUP_CONTENT_BOOST, IRON_ITEMS, IRON_PRIORITIES, IRON_SUPPLIES, SUPPLY_ITEMS, TEAM_PAGES } from "../knowledge-base.js";
import { accountKind, analyse } from "./account.js";
import { cap, fmt } from "./numbers.js";

// The plugin's opt-in bank counts arrive as snap.supplies = { asOf, counts: { item: n } } (owner only,
// never on a share link): the allowlisted SUPPLY_ITEMS as of the last bank visit, potions in doses.

/** "40 doses of Prayer potion" for potion families, "120 Shark" for everything else. */
export function supplyAmount(item, qty) {
  return SUPPLY_ITEMS[item]?.doses ? `${fmt(qty)} doses of ${item}` : `${fmt(qty)} ${item}`;
}

/** How many of `item` the last bank visit saw (0 if none), or null without a supplies section. */
export function supplyHeld(snap, item) {
  const c = snap?.supplies?.counts;
  return c && typeof c === "object" ? (Number.isFinite(c[item]) ? c[item] : 0) : null;
}

/** The profile as anyone but its owner gets it: no bank counts. */
export function withoutBank(snap) {
  if (!snap?.supplies) return snap;
  const { supplies: _, ...rest } = snap;
  return rest;
}

/** "as of last bank visit" with when, e.g. "as of last bank visit, 3 days ago". */
export function supplyAsOf(snap) {
  const at = snap?.supplies?.asOf;
  if (!(at > 0)) return "as of last bank visit";
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
  const ago = mins < 2 ? "just now" : mins < 120 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  return `as of last bank visit, ${ago}`;
}

/**
 * A supply goal: "maintain" = the bank holds at least qty now (it stays in the list: it is a standing
 * target); "obtain" = qty more than the count when the goal was made (`base`; null until the first
 * count after the next bank visit, then fixed by fixSupplyBases). Without counts (copy and paste, or
 * the options off) it is ticked by hand.
 */
export function supplyProgress(goal, snap) {
  const held = supplyHeld(snap, goal.item);
  if (held == null) return { progress: goal.done ? 1 : 0, done: !!goal.done, label: "tick when done", manual: true };
  const asOf = supplyAsOf(snap);
  if (goal.mode === "maintain") {
    return { progress: Math.min(1, held / goal.qty), done: held >= goal.qty, ongoing: true, label: `${fmt(held)}/${fmt(goal.qty)}${SUPPLY_ITEMS[goal.item]?.doses ? " doses" : ""}, ${asOf}` };
  }
  if (!Number.isInteger(goal.base)) return { progress: 0, done: !!goal.done, label: `counting from your next bank visit (${fmt(held)} now, ${asOf})` };
  const got = Math.max(0, held - goal.base);
  return { progress: Math.min(1, got / goal.qty), done: !!goal.done || got >= goal.qty, label: `${fmt(Math.min(got, goal.qty))}/${fmt(goal.qty)} more${SUPPLY_ITEMS[goal.item]?.doses ? " doses" : ""} (${fmt(held)} held, ${asOf})` };
}

/**
 * Fixes the "obtain" baselines of the goals in `goals` against the profile: pending ones (base null)
 * take the current count once there is one. A baseline is only ever set once: counts that are
 * missing for a moment (the plugin restarting, a profile without them) must not wipe it, or the
 * next count would become the new starting point and the goal could never finish. True if any changed.
 */
export function fixSupplyBases(goals, snap) {
  let changed = false;
  for (const g of goals) {
    if (g.type !== "supply" || g.mode === "maintain" || g.done) continue;
    const held = supplyHeld(snap, g.item);
    if (held != null && !Number.isInteger(g.base)) { g.base = held; changed = true; }
  }
  return changed;
}

/**
 * What an Ironman has to make or gather for quest `q` themselves (IRON_SUPPLIES / IRON_ITEMS),
 * with what the profile still lacks for the usual way: [{ item, qty, how, alt, skills, quests,
 * missing: ["Woodcutting 75"] }]. Empty for quests with nothing listed. Without a profile every
 * level counts as missing.
 */
export function ironSupplies(q, snap = null) {
  return supplyList(IRON_SUPPLIES.quests[q], snap);
}

/** The same for a diary tier ("Kandarin", "medium"). */
export function ironDiarySupplies(region, tier, snap = null) {
  return supplyList(IRON_SUPPLIES.diaries?.[region]?.[tier], snap);
}

function supplyList(items, snap) {
  const a = snap ? analyse(snap) : null;
  return Object.entries(items ?? {}).map(([item, qty]) => {
    const i = IRON_ITEMS[item] ?? {};
    const missing = [
      ...Object.entries(i.skills ?? {}).filter(([k, l]) => !a || a.lvl(k) < l).map(([k, l]) => `${cap(k)} ${l}`),
      ...(i.quests ?? []).filter((x) => !a?.done(x)),
    ];
    // A shop that sells it and that the profile has the quests for (none without a profile).
    const shop = a ? (i.shops ?? []).find((x) => x.quests.every((q) => a.done(q))) : null;
    const held = supplyHeld(snap, item);
    return { item, qty, held, how: i.how ?? null, alt: i.alt ?? null, shop: shop ? `${shop.name} (${shop.price})` : null, skills: i.skills ?? {}, quests: i.quests ?? [], missing };
  });
}

/** "12 × Magic logs", or just "Unfired bowl" for one. */
const supplyText = (s) => (s.qty > 1 ? `${s.qty} × ${s.item}` : s.item);

/** The item's name, with an asterisk when a shop also sells it ("silver sickle*"). */
const starred = (s, text) => (s.shop ? `${text}*` : text);

/** "*Also sold in shops (Silver sickle: ...)", for the items a shop sells; "" when none. */
export const shopNote = (items) => {
  const shops = (items ?? []).filter((s) => s.shop).map((s) => `${s.item}: ${s.shop}`);
  return shops.length ? `*Also sold in shops (${shops.join("; ")})` : "";
};

/** "12 × Magic logs: cut magic trees (Woodcutting 75), or Nature implings (Hunter 58) ...". */
export function supplyLine(s) {
  const lv = [...Object.entries(s.skills).map(([k, l]) => `${cap(k)} ${l}`), ...s.quests].join(", ");
  const hold = s.held > 0 && s.held < s.qty ? ` [you hold ${s.held}, as of last bank visit]` : "";
  return `${starred(s, supplyText(s))}${hold}: ${s.how ?? "make or gather it"}${lv ? ` (${lv})` : ""}${s.alt ? `, or ${s.alt}` : ""}`;
}

/** Already in the bank (opt-in supply counts): nothing to make or gather. */
export const heldAlready = (s) => s.held != null && s.held >= s.qty;

/**
 * Ironman priorities (IRON_PRIORITIES) and Group Ironman team content (GROUP_CONTENT_BOOST):
 * extra score and a reason on the card. Quest cards also say what an Ironman has to make
 * themselves (IRON_SUPPLIES). Hardcore accounts get the Hardcore Wilderness warning on the
 * website (app.js); their suggestions aren't changed here.
 */
export function applyAccountType(list, snap) {
  const k = accountKind(snap);
  if (!k.iron) return;
  for (const c of list) {
    const m = c.meta ?? {};
    const sup = c.category === "quests" && m.quest ? ironSupplies(m.quest, snap)
      : c.category === "diaries" && m.region && m.tier ? ironDiarySupplies(m.region, m.tier, snap) : [];
    if (!sup.length) continue;
    // Items the last bank visit already saw in full (opt-in counts) are no longer something to make.
    if (sup.every(heldAlready)) { c.why.push("Ironman: the supplies are in your bank (as of last bank visit)"); continue; }
    const short = sup.filter((s) => s.missing.length && !heldAlready(s));
    // A late reason: it's a heads-up, not why the quest is worth doing.
    c.why.push(short.length
      ? `Ironman: you'll make your own ${short.map((s) => `${starred(s, s.item.toLowerCase())} (${s.missing.join(", ")})`).join(" and ")}`
      : `Ironman: bring your own ${sup.map((s) => starred(s, supplyText(s).toLowerCase())).join(", ")}`);
  }
  const pages = snap.collectionLog?.pages ?? {};
  // Cards show the first three reasons: put this one first, after a "Moves your goal" line.
  const addWhy = (c, text) => {
    const at = c.why[0]?.startsWith("Moves your goal") ? 1 : 0;
    c.why = [...c.why.slice(0, at), text, ...c.why.slice(at)];
  };
  for (const c of list) {
    const m = c.meta ?? {};
    const rule = (m.quest && IRON_PRIORITIES.quests[m.quest]) || (c.category === "diaries" && m.region && IRON_PRIORITIES.diaries[m.region]);
    if (rule) {
      c.score += rule.boost;
      addWhy(c, rule.why);
    }
    const team = (m.page && (pages[m.page]?.tab === "Raids" || TEAM_PAGES.has(m.page))) || TEAM_PAGES.has(m.monster);
    if (k.group && team) {
      c.score += GROUP_CONTENT_BOOST;
      addWhy(c, "Team content: a good fit for your Ironman group");
    }
  }
}
