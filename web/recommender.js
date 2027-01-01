// OSRS TaskMaster recommendation engine.
// Pure functions: (snapshot, goals, options) -> ranked suggestions. No network access.
//
// How a suggestion is made (docs/how-suggestions-work.md explains this in more detail):
//   1. Generate: each "candidate generator" (levels, quests, diaries, combat, collection log, pets)
//      turns the snapshot into possible suggestions, each with a base score and an effort tier.
//   2. Filter:   opt-in content (minigames, Wilderness, clues) that's switched off, and content
//      you can't access yet (see CONTENT_REQS), is removed.
//   3. Score:    each suggestion that moves one of your goals forward gets +25 per goal.
//   4. Pick:     pickThree / pickMix / pickChallenge choose varied cards from the sorted list.
//
// The parts are in engine/, and everything the page and the tests use comes through this file. Each only
// imports parts above it in this list, so none can depend on each other in a circle:
//   numbers.js    Experience, levels and how numbers are written.
//   account.js    What a profile says about the account, each worked out once per profile.
//   wiki-data.js  The OSRS Wiki snapshots (web/data/, loaded by app.js): drop rates, quest requirements and league regions.
//   time.js       How long things take: the player's own pace, kill counts, and the effort tier that follows.
//   supplies.js   What an ironman has to get for themselves, and supply goals (the opt-in bank counts).
//   reach.js      Within reach: quests and diary tiers the player can do now, or nearly can.
//   levels.js     Suggestions: levels and XP milestones.
//   quests.js     Suggestions: quests.
//   diaries.js    Suggestions: achievement diaries.
//   clog.js       Suggestions: collection log items, sets and ranks, and pets.
//   combat.js     Suggestions: combat achievements, and the plan for a reward tier.
//   goals.js      Goals: how far along they are, and the suggestions they lead to.
//   slayer.js     The Slayer task card.
//   showcase.js   The showcase, the hiscores badge and the league trophies.
//   progress.js   Progress between visits: marked by hand, since last time, and what is missing or can't be right in a profile.
//   ranking.js    All suggestions together: made, filtered, scored and sorted.
//   picking.js    Choosing the cards from the sorted suggestions.
//   route.js      The route planner.
//
// Game facts and tuning numbers live in knowledge-base.js, not here.

export { xpForLevel, levelHours, hoursRangeText, fmt } from "./engine/numbers.js";
export {
  analyse, petInfo, itemIndex, clogRank, completions, leagueInfo, LEAGUE_XP_CHOICES, withLeagueMultiplier,
  accountKind,
} from "./engine/account.js";
export {
  setDropRates, setQuestReqs, setLeagueRegions, leagueRegionList, leagueRules, leagueRuleNames, withLeagueRules,
  withLeagueRegions, leagueRegions, regionsNeeded, regionLock, regionBlock, skillBoost, questRequirements,
} from "./engine/wiki-data.js";
export { paceOf, attemptTime, CHALLENGE, pageKillCounts } from "./engine/time.js";
export {
  supplyAmount, supplyHeld, withoutBank, supplyAsOf, fixSupplyBases, ironSupplies, ironDiarySupplies, shopNote,
} from "./engine/supplies.js";
export { warriorsGuildEntry, withinReach } from "./engine/reach.js";
export { caKillProgress, caPointsAfter, caPointsTotal, caSearch, caSearchOptions, isGeneralCa, caTierPlan } from "./engine/combat.js";
export { goalProgress, goalTitle, stepPoints } from "./engine/goals.js";
export { slayerTask } from "./engine/slayer.js";
export {
  showcaseOptions, SHOWCASE_KINDS, showcaseChoices, showcasePicks, HISCORE_BADGES, hiscoreBadges, hiscoreRankUrl,
  LEAGUE_TIERS, leagueTrophies, leagueBadgePicks, leagueBadgesToShare, SHOWCASE_NAME_MAX, showcaseToShare,
  showcaseSuggestion,
} from "./engine/showcase.js";
export { applyManual, compactProfile, sinceLast, PROFILE_SECTIONS, missingSections, profileIssues } from "./engine/progress.js";
export { CATEGORIES, STYLE_EFFORT, CONTENT_TOGGLES, lockedContent, regionHiddenContent, candidates } from "./engine/ranking.js";
export { HUNT_CATEGORIES, fastestFirst, pickThree, swapCandidate, pickMix, pickChallenge } from "./engine/picking.js";
export { questRewards, questRewardText, questDetails, planRoute, moveRange, reorderKeys } from "./engine/route.js";
