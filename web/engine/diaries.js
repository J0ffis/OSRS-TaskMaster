// Suggestions: achievement diaries.
// Part of the suggestion engine: ../recommender.js says how the parts fit together.

import { DIARIES, DIARY_REQS } from "../knowledge-base.js";
import { DIARY_TIERS } from "./account.js";
import { cap } from "./numbers.js";
import { REACH_CLOSE, REACH_MAX_MISSING, requirementList } from "./reach.js";
import { DIARY_TIER_EFFORT } from "./time.js";

export function diaryCandidates(snap, a) {
  const out = [];
  for (const [region, tiers] of Object.entries(snap.diaries ?? {})) {
    const next = DIARY_TIERS.find((t) => !tiers[t]);
    if (!next) continue;
    const diaryInfo = DIARIES[region] ?? { reward: "diary reward", weight: 5, highlight: "" };
    const idx = DIARY_TIERS.indexOf(next);
    // The tier's own requirements (OSRS Wiki, DIARY_REQS): what's still missing, if anything.
    const unmet = DIARY_REQS[region]?.[next] ? requirementList(snap, a, DIARY_REQS[region][next]).filter((r) => !r.met) : [];
    const reach = !unmet.length;
    // Close, as Within reach counts it: at most two requirements left, each a small gap.
    const close = unmet.length <= REACH_MAX_MISSING && unmet.every((r) => !r.unknown && r.gap <= REACH_CLOSE[r.kind]);
    const why = [`${diaryInfo.reward} ${idx + 1}: ${diaryInfo.highlight}`];
    if (!reach) {
      const names = unmet.slice(0, 3).map((r) => (r.kind === "skill" ? `${r.label} (you: ${r.have})` : r.label));
      why.push(`Still needs ${names.join(", ")}${unmet.length > 3 ? ` and ${unmet.length - 3} more` : ""}`);
    }
    out.push({
      id: `diary:${region}:${next}`,
      category: "diaries",
      title: `${region} ${cap(next)} diary`,
      detail: `${idx} of 4 tiers done. Open the diary in-game for the exact task list.`,
      why,
      progress: idx / 4,
      counter: `${idx}/4 tiers`,
      effort: DIARY_TIER_EFFORT[next],
      base: diaryInfo.weight * 4 + (reach || close ? 25 : -15) + (3 - idx) * 6,
      meta: { region, tier: next },
    });
  }
  return out;
}
