// The pinned route the website sends: the owner's copy follows their bank counts, everyone else's must
// not show or hint at them.

import "./page-stub.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fullAccount, loadDropRates } from "./test-account.mjs";

const { routeToSend } = await import("../web/ui/route.js");
const { state } = await import("../web/ui/state.js");
const { planRoute } = await import("../web/recommender.js");
loadDropRates();

const goals = [
  { id: "q", type: "quest", quest: "Desert Treasure I" },
  { id: "s", type: "supply", item: "Shark", qty: 100, mode: "maintain" },
];
function account(counts) {
  const s = JSON.parse(JSON.stringify(fullAccount()));
  s.player = { ...s.player, accountType: "Ironman" };
  for (const q of s.quests) q.state = "NOT_STARTED";
  for (const sk of Object.values(s.skills)) { sk.level = Math.min(sk.level, 40); sk.xp = Math.min(sk.xp, 37224); }
  s.questPoints = 0;
  delete s.supplies;
  if (counts) s.supplies = { asOf: Date.now(), counts };
  return s;
}
/** What's sent for this account with the route pinned while `pinnedWith` was in the bank. */
function sent(counts, pinnedWith = counts, order = false) {
  const keys = planRoute(account(pinnedWith), goals).steps.map((s) => s.key);
  Object.assign(state, { snap: account(counts), goals, route: { goals: ["q", "s"], keys, ...(order ? { order: keys } : {}) } });
  return JSON.parse(JSON.stringify(routeToSend()));
}

const banks = {
  "some of it": { "Magic logs": 12, "Steel bar": 2, Shark: 7 },
  "all of it": { "Magic logs": 12, "Steel bar": 6, "Molten glass": 6, Shark: 500 },
  "none of it": {},
};
for (const [name, counts] of Object.entries(banks)) {
  test(`route sent: visitors get the same whatever the bank holds (${name})`, () => {
    for (const order of [false, true]) {
      const none = sent(null, null, order), mine = sent(counts, counts, order);
      assert.equal(none.visitorRoute, "same", "no counts: one route is enough");
      assert.deepEqual(mine.visitorRoute, none.route, "the route planned without the counts");
      assert.deepEqual(mine.view, none.view, "and the keys and order visitors plan it with");
      assert.doesNotMatch(JSON.stringify([mine.visitorRoute, mine.view]), /you hold|bank visit/);
    }
  });
}

test("route sent: the owner's own copy still follows the bank", () => {
  assert.match(JSON.stringify(sent(banks["some of it"]).route), /you hold 2, as of last bank visit/);
  assert.ok(!sent(banks["all of it"]).route.steps.some((s) => s.key.startsWith("iron:")), "nothing left to gather");
});

test("route sent: nothing pinned", () => {
  Object.assign(state, { snap: account(banks["some of it"]), goals, route: null });
  assert.deepEqual(routeToSend(), { route: null, visitorRoute: null, view: null });
});
