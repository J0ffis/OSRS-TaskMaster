// Changing the goals: the website's whole list, or one added from the RuneLite panel.

import { goalsWithoutBank } from "./bank.js";
import { HttpError, json, readBody } from "./http.js";
import { requireEditToken } from "./keys.js";
import { MAX_GOALS, withChallenge } from "./picks.js";

const MAX_GOALS_BYTES = 64_000;

/**
 * Replace the goals list. Body: the list, or { goals, known } where `known` is every goal id the
 * website has seen since it loaded. Goals stored here that the website has never seen (added
 * meanwhile from the RuneLite panel) are kept, so a stale page can't wipe them. Replies with the
 * saved list.
 */
export async function saveGoals(request, env, id) {
  const { bank } = await requireEditToken(request, env, id);
  const raw = await readBody(request, MAX_GOALS_BYTES);
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, "Body isn't JSON"); }
  let goals = Array.isArray(body) ? body : body?.goals;
  if (!Array.isArray(goals) || goals.length > MAX_GOALS || goals.some((g) => !g || typeof g !== "object" || typeof g.type !== "string")) {
    throw new HttpError(400, `Goals must be a list of up to ${MAX_GOALS} goals`);
  }
  if (Array.isArray(body) || !Array.isArray(body.known)) {
    if (!bank) goals = goalsWithoutBank(goals);
    await env.DB.prepare("UPDATE profiles SET goals = ? WHERE id = ?").bind(JSON.stringify(goals), id).run();
    return json({ ok: true, goals }, 200);
  }
  const known = new Set(body.known.filter((k) => typeof k === "string"));
  const sent = new Set(goals.map((g) => g.id));
  return changeGoals(env, id, "goals", (stored) => {
    const added = stored.filter((g) => g?.id && !known.has(g.id) && !sent.has(g.id));
    const all = [...goals, ...added].slice(0, MAX_GOALS);
    const saved = bank ? all : goalsWithoutBank(all);
    return { save: saved, reply: { ok: true, goals: saved } };
  });
}

/**
 * Change the stored goals without losing what someone else saves at the same moment (the website and the
 * RuneLite panel both write them): the write only counts if the list is still the one that was read, and
 * otherwise it starts again from the new one. `change(goals, row)` gives the list to save (none: nothing
 * to save) and the reply; `columns` is what it needs to read.
 */
async function changeGoals(env, id, columns, change) {
  for (let tries = 0; tries < 6; tries++) {
    const row = await env.DB.prepare(`SELECT ${columns} FROM profiles WHERE id = ?`).bind(id).first();
    if (!row) throw new HttpError(404, "No profile here");
    const { save, reply } = change(JSON.parse(row.goals || "[]"), row);
    if (!save) return json(reply, 200);
    const written = await env.DB.prepare("UPDATE profiles SET goals = ? WHERE id = ? AND goals = ?").bind(JSON.stringify(save), id, row.goals).run();
    if (written.meta?.changes) return json(reply, 200);
  }
  throw new HttpError(503, "Your goals are being changed somewhere else right now. Try again in a moment.");
}

/**
 * The RuneLite panel's "Make it a goal": body { pick: <suggestion id> }. The goal itself comes
 * from the picks the owner's website saved (each pick carries the goal it would make), so the
 * plugin never builds goals and only website-made goals are ever stored. Adding a goal that's
 * already there is a no-op ({ added: false }).
 */
export async function addGoal(request, env, id) {
  await requireEditToken(request, env, id);
  let body;
  try { body = JSON.parse(await readBody(request, 1_000)); } catch { throw new HttpError(400, "Body isn't JSON"); }
  if (typeof body?.pick !== "string") throw new HttpError(400, "Say which suggestion: { pick: <id> }");
  return changeGoals(env, id, "goals, picks", (goals, row) => {
    const picks = row.picks ? JSON.parse(row.picks) : null;
    const pick = Object.values(withChallenge(picks?.tiers) ?? {}).flat().find((p) => p?.id === body.pick);
    if (!pick) throw new HttpError(404, "That suggestion isn't in your list any more. The list in the panel updates by itself; try again in a few minutes.");
    if (!pick.goal) throw new HttpError(400, "That suggestion can't be made into a goal.");
    const same = (g) => JSON.stringify({ ...g, id: undefined }) === JSON.stringify({ ...pick.goal, id: undefined });
    const existing = goals.find(same);
    if (existing) return { reply: { ok: true, added: false, goal: existing } };
    if (goals.length >= MAX_GOALS) throw new HttpError(400, `You already have ${MAX_GOALS} goals.`);
    const goal = { id: "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...pick.goal };
    return { save: [...goals, goal], reply: { ok: true, added: true, goal } };
  });
}
