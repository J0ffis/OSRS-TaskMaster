// Goals changed in two places at the same moment: the RuneLite panel adds one while the website saves its list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { api, player, upload } from "./helpers.mjs";

const custom = (id) => ({ id, type: "custom", text: id });
const stored = async (p) => (await api("GET", `/v1/profile/${p.id}`)).data.goals;

test("goals: changes at the same moment are all kept", async () => {
  const p = await player();
  await upload(p);
  const quests = ["Q1", "Q2", "Q3"];
  const picks = quests.map((q) => ({ id: q, title: q, category: "quest", why: "", goal: { type: "quest", quest: q } }));
  assert.equal((await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: { tiers: { Quick: picks } } })).status, 200);
  for (let round = 0; round < 6; round++) {
    assert.equal((await api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: [custom("old")] })).status, 200);
    const [web, ...panel] = await Promise.all([
      api("PUT", `/v1/goals/${p.id}`, { edit: p.edit, body: { goals: [custom("new")], known: ["old", "new"] } }),
      ...quests.map((pick) => api("POST", `/v1/goals/${p.id}`, { edit: p.edit, body: { pick } })),
    ]);
    assert.deepEqual([web, ...panel].map((r) => r.status), [200, 200, 200, 200]);
    assert.ok(panel.every((r) => r.data.added));
    const now = await stored(p);
    assert.deepEqual(now.map((g) => g.quest ?? g.id).sort(), [...quests, "new"], `round ${round}: the website's change and all three from the panel`);
    // Each was told the goal that was really saved.
    for (const r of panel) assert.ok(now.some((g) => g.id === r.data.goal.id));
  }
});

test("goals: the same suggestion added twice at once is one goal", async () => {
  const p = await player();
  await upload(p);
  await api("PUT", `/v1/picks/${p.id}`, { edit: p.edit, body: { tiers: { Quick: [{ id: "Q1", title: "Q1", category: "quest", why: "", goal: { type: "quest", quest: "Q1" } }] } } });
  const both = await Promise.all([1, 2].map(() => api("POST", `/v1/goals/${p.id}`, { edit: p.edit, body: { pick: "Q1" } })));
  assert.deepEqual(both.map((r) => r.data.added).sort(), [false, true]);
  assert.equal(both[0].data.goal.id, both[1].data.goal.id);
  assert.equal((await stored(p)).length, 1);
});
