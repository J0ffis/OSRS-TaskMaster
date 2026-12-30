// What a finished task pays on the hiscores, worked out here and never taken from an upload: anyone can
// send picks and profiles of their own making. Only tasks the game has are worth anything (the lists in
// game-tasks.js and quest-lengths.js), at the website's points (web/points.js). The one figure the service
// can't know is a single log item's effort tier, which comes from its drop rate: there the points sent
// count, up to the most an item can pay.
//
// A quest or task newer than the lists pays nothing until they are updated (scripts/Update-GameData.ps1)
// and the service is deployed.

import { CA_TIER_POINTS, CA_TIERS, QUESTS, SKILLS } from "../../web/knowledge-base.js";
import { POINTS, isMilestone, isQuestPart, taskPoints } from "../../web/points.js";
import { COMBAT_TASKS, DIARY_REGIONS, LOG_PAGES } from "./game-tasks.js";
import { QUEST_LENGTHS } from "./quest-lengths.js";

const REGIONS = new Set(DIARY_REGIONS);
/** Task id (as text, so "07" isn't a second task 7) -> tier. */
const TASK_TIER = new Map(Object.entries(COMBAT_TASKS).flatMap(([tier, monsters]) => Object.values(monsters).flat().map((id) => [String(id), tier])));
const ITEMS = new Set(Object.values(LOG_PAGES).flat().map(String));
const PETS = new Set(LOG_PAGES["All Pets"].map(String));
const MOST_FOR_ITEM = Math.max(...Object.values(POINTS.item));

/** The levels a suggestion can be for besides the milestones: what the notable quests ask (levelCandidates in web/recommender.js). */
const QUEST_LEVELS = new Set(Object.values(QUESTS).flatMap((q) => Object.entries(q.reqs ?? {}).map(([skill, level]) => `${skill}:${level}`)));

/**
 * The least each combat reward tier can need. The game says what it is in the profile, and that is about
 * the points of every task of the tier and the ones below. A tenth of leeway, because the game's
 * tasks and our list may not be from the same week.
 */
const LEAST_FOR_TIER = {};
CA_TIERS.reduce((sum, tier) => {
  const upTo = sum + CA_TIER_POINTS[tier] * Object.values(COMBAT_TASKS[tier]).flat().length;
  LEAST_FOR_TIER[tier] = upTo * 0.9;
  return upTo;
}, 0);
/** Whether these done tasks reach a combat reward tier. `needs`: the points each tier needs, from the profile. */
export function reachesTier(tier, done, needs) {
  if (!Object.hasOwn(LEAST_FOR_TIER, tier) || !(needs?.[tier] > 0)) return false;
  let points = 0;
  for (const id of done) points += CA_TIER_POINTS[TASK_TIER.get(String(id))] ?? 0;
  return points >= Math.max(needs[tier], LEAST_FOR_TIER[tier]);
}
/** The ids of a monster's tasks of one tier, or null when the game has none. */
export function bundleTasks(monster, tier) {
  const monsters = Object.hasOwn(COMBAT_TASKS, tier) ? COMBAT_TASKS[tier] : {};
  return Object.hasOwn(monsters, monster) ? monsters[monster] : null;
}
export const pageItems = (page) => (Object.hasOwn(LOG_PAGES, page) ? LOG_PAGES[page] : null);

/** Points for the task `key`, 0 when the game has no such task. `sent`: what the picks say it's worth. */
export function taskWorth(key, sent = 0) {
  const at = key.indexOf(":");
  const kind = key.slice(0, at), rest = key.slice(at + 1);
  const cut = rest.lastIndexOf(":");
  const [head, last] = [rest.slice(0, cut), rest.slice(cut + 1)];
  switch (kind) {
    case "lvl": return SKILLS.includes(head) && /^[1-9]\d?$/.test(last) && (isMilestone(Number(last)) || QUEST_LEVELS.has(rest)) ? taskPoints(key) : 0;
    case "xp": return SKILLS.includes(head) && Object.hasOwn(POINTS.xp, last) ? taskPoints(key) : 0;
    case "quest": return Object.hasOwn(QUEST_LENGTHS, rest) && !isQuestPart(rest) ? taskPoints(key, { questLength: QUEST_LENGTHS[rest] }) : 0;
    case "diary": return REGIONS.has(head) && Object.hasOwn(POINTS.diary, last) ? taskPoints(key) : 0;
    case "ca": return TASK_TIER.has(rest) ? taskPoints(key, { caTier: TASK_TIER.get(rest) }) : 0;
    case "cabundle": {
      const bar = rest.lastIndexOf("|");
      return bundleTasks(rest.slice(0, bar), rest.slice(bar + 1)) ? taskPoints(key) : 0;
    }
    case "catier": return Object.hasOwn(POINTS.caTier, rest) ? taskPoints(key) : 0;
    case "clog": return PETS.has(rest) ? POINTS.pet : ITEMS.has(rest) && sent > 0 ? Math.min(sent, MOST_FOR_ITEM) : 0;
    case "clogpage": return pageItems(rest) ? taskPoints(key, { slots: pageItems(rest).length }) : 0;
    case "clogrank": return taskPoints(key);
    default: return 0;
  }
}
