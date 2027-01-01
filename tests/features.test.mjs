// "Since last time", account-type rules and kill-count time estimates.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidates, caPointsAfter, caPointsTotal, caSearch, caSearchOptions, compactProfile, sinceLast, accountKind, showcaseOptions, showcaseChoices, showcasePicks, showcaseSuggestion, showcaseToShare, SHOWCASE_NAME_MAX, SHOWCASE_KINDS, hiscoreBadges, hiscoreRankUrl, HISCORE_BADGES } from "../web/recommender.js";
import { loadDropRates, sampleAccount, SAMPLE_IDS, fullAccount } from "./test-account.mjs";
import { WILDERNESS_PAGES } from "../web/knowledge-base.js";

loadDropRates();
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---- Since last time ----------------------------------------------------------------------

test("since last time: lists levels, XP, quests, diaries, CAs, log slots, pets and goals", () => {
  const before = fullAccount();
  const goals = [{ id: "g1", type: "skill", skill: "slayer", level: 79 }];
  const prev = compactProfile(before, goals);
  const after = clone(before);
  after.skills.slayer = { level: 79, xp: before.skills.slayer.xp + 200_000 };
  after.skills.mining = { level: before.skills.mining.level + 2, xp: before.skills.mining.xp + 300_000 };
  const q = after.quests.find((x) => x.state !== "FINISHED");
  q.state = "FINISHED";
  const region = Object.keys(after.diaries).find((r) => !after.diaries[r].elite);
  const tier = ["easy", "medium", "hard", "elite"].find((t) => !after.diaries[region][t]);
  after.diaries[region][tier] = true;
  const task = after.combatAchievements.tasks.find((t) => !t.done);
  task.done = true;
  after.combatAchievements.points += 3;
  after.collectionLog.obtained += 2;
  after.syncedAt = (before.syncedAt ?? 0) + 864e5;

  const parts = sinceLast(after, prev, goals);
  const by = Object.fromEntries(parts.map((p) => [p.kind, p]));
  assert.equal(by.levels.text, `+${2 + (79 - before.skills.slayer.level)} levels`);
  assert.match(by.levels.detail, /Mining/);
  assert.equal(by.xp.text, "+500K XP");
  assert.equal(by.quests.text, "1 quest");
  assert.equal(by.quests.detail, q.name);
  assert.equal(by.diaries.detail, `${region} ${tier[0].toUpperCase()}${tier.slice(1)}`);
  assert.equal(by.combat.text, "1 combat achievement");
  assert.equal(by.clog.text, "2 new log slots");
  assert.equal(by.goals.text, "1 goal done");
  assert.equal(by.goals.detail, "79 Slayer");
});

test("since last time: Slayer tasks from the plugin's count, with the names finished since", () => {
  const before = fullAccount();
  before.syncedAt = 1_000;
  before.slayer = { ...before.slayer, streak: 24, tasksDone: 7, finished: [{ at: 900, name: "Cows", size: 20 }] };
  const prev = compactProfile(before);
  const after = clone(before);
  after.syncedAt = 5_000;
  // A Turael task reset the streak in between: the count still says two.
  after.slayer.streak = 1;
  after.slayer.tasksDone = 9;
  after.slayer.finished.push({ at: 2_000, name: "Abyssal demons", size: 150 }, { at: 3_000, name: null, size: 0 });
  const part = sinceLast(after, prev).find((p) => p.kind === "slayer");
  assert.equal(part.text, "2 Slayer tasks");
  assert.equal(part.detail, "Abyssal demons");
  // No count either side (an older plugin): a rise in the streak, nothing for a reset.
  delete prev.slayerDone;
  after.slayer.streak = 26;
  assert.equal(sinceLast(after, prev).find((p) => p.kind === "slayer").text, "2 Slayer tasks");
  after.slayer.streak = 1;
  assert.equal(sinceLast(after, prev).find((p) => p.kind === "slayer"), undefined);
});

test("since last time: nothing changed, no previous sync, or an older saved copy", () => {
  const snap = fullAccount();
  assert.deepEqual(sinceLast(snap, compactProfile(snap)), []);
  assert.deepEqual(sinceLast(snap, null), []);
  // Copies saved before this feature only had levels, quests and diaries: totals are skipped.
  const old = compactProfile(snap);
  for (const k of ["xp", "clog", "caPoints", "caDone", "pets", "slayerDone", "slayerStreak", "goalsDone"]) delete old[k];
  old.skills.attack -= 1;
  const more = clone(snap);
  more.collectionLog.obtained += 5;
  more.slayer = { ...more.slayer, streak: (more.slayer?.streak ?? 0) + 3, tasksDone: 3 };
  assert.deepEqual(sinceLast(more, old).map((p) => p.kind), ["levels"]);
});

// ---- Account types --------------------------------------------------------------------------

const withType = (snap, accountType) => ({ ...snap, player: { ...snap.player, accountType } });

test("account kind is read from the profile's account type", () => {
  assert.deepEqual(accountKind({ player: { accountType: "Hardcore Group Ironman" } }),
    { type: "Hardcore Group Ironman", iron: true, hardcore: true, ultimate: false, group: true });
  assert.equal(accountKind({ player: { accountType: "Ultimate Ironman" } }).ultimate, true);
  assert.equal(accountKind({ player: {} }).iron, false);
  assert.equal(accountKind({ player: { accountType: "Normal" } }).iron, false);
});

test("Ironmen get their priorities raised, with the reason on the card", () => {
  const base = fullAccount();
  const find = (snap) => candidates(snap, [], {}).find((c) => c.meta?.quest === "Recipe for Disaster");
  const iron = find(withType(base, "Ironman"));
  const normal = find(withType(base, "Normal"));
  assert.ok(iron && normal, "the test account is offered Recipe for Disaster");
  assert.equal(iron.score - normal.score, 12);
  assert.match(iron.why[0], /as an Ironman/, "shown first, so it's on the card");
  assert.ok(!normal.why.some((w) => /as an Ironman/.test(w)));
});

test("Group Ironmen get team content raised; other Ironmen don't", () => {
  const base = fullAccount();
  const raid = (snap) => candidates(snap, [], {}).find((c) => c.id === "clogpage:Chambers of Xeric");
  const gim = raid(withType(base, "Group Ironman"));
  const iron = raid(withType(base, "Ironman"));
  assert.equal(gim.score - iron.score, 5);
  assert.ok(gim.why.some((w) => /Ironman group/.test(w)));
});

// ---- Sample accounts ---------------------------------------------------------------------------

test("there's a sample account for each of the six account types plus a league account, each with its own progress", () => {
  const samples = SAMPLE_IDS.map((id) => sampleAccount(id));
  assert.deepEqual(samples.map((s) => s.player.accountType),
    ["Normal", "Ironman", "Hardcore Ironman", "Ultimate Ironman", "Group Ironman", "Hardcore Group Ironman", "Normal"]);
  const league = samples.at(-1).player.league;
  assert.deepEqual([league.name, league.xpMultiplier], ["Demonic Pacts League", 5], "the league sample is a league account with a multiplier");
  assert.ok(samples.slice(0, -1).every((x) => !x.player.league), "no other sample is a league account");
  const fingerprint = (s) => JSON.stringify([s.skills.overall, s.questPoints, s.combatAchievements.points, s.collectionLog.obtained]);
  assert.equal(new Set(samples.map(fingerprint)).size, samples.length, "no two samples have the same progress");
});

test("sample accounts show their account type's rules", () => {
  const why = (id) => candidates(sampleAccount(id), [], {}).flatMap((c) => c.why);
  assert.ok(!why("main").some((w) => /Ironman/.test(w)), "a main gets no Ironman reasons");
  assert.ok(why("iron").some((w) => /an Ironman/.test(w)), "an Ironman gets Ironman priorities");
  for (const id of ["gim", "hcgim"]) assert.ok(why(id).some((w) => /Ironman group/.test(w)), `${id} gets team content raised`);
  for (const id of ["hcim", "hcgim"]) {
    const s = sampleAccount(id);
    const wild = Object.entries(s.collectionLog.pages).filter(([p]) => WILDERNESS_PAGES.has(p)).flatMap(([, p]) => p.items);
    assert.ok(wild.every((i) => !i.quantity), `${id} has no Wilderness drops`);
    assert.ok(!Object.values(s.diaries.Wilderness).some(Boolean), `${id} has no Wilderness diary`);
  }
});

// ---- Kill-count time estimates ----------------------------------------------------------------

test("kill-count tasks say how long the kills left take, and are never a lower tier than that", () => {
  const snap = fullAccount();
  snap.killCounts = { ...snap.killCounts, Zulrah: 10 };
  const list = candidates(snap, [], { content: { minigames: true, wilderness: true, clues: true } });
  const zulrah = list.filter((c) => c.id.startsWith("ca:") && c.meta.monster === "Zulrah" && /\b\d+ times\b/.test(c.detail));
  assert.ok(zulrah.length, "the test account has a Zulrah kill-count task");
  for (const c of zulrah) {
    const need = +c.detail.match(/(\d[\d,]*) times/)[1].replace(/,/g, "");
    const line = c.why.find((w) => / kills? left/.test(w));
    if (need <= 10) { assert.equal(line, undefined, `${c.title}: kills already done`); continue; }
    assert.ok(line, `${c.title} has a time estimate`);
    // The OSRS Wiki's Zulrah money making guide assumes 20 kills an hour.
    assert.match(line, new RegExp(`for the ${need - 10} kills left at 20 kills an hour \\(OSRS Wiki money making guide\\)$`));
    const hours = (need - 10) / 20;
    if (hours > 20) assert.equal(c.effort, "Long", `${c.title}: ${hours} h is a long haul`);
    else if (hours > 3) assert.notEqual(c.effort, "Quick", `${c.title}: ${hours} h isn't a quick win`);
  }
});

// ---- Your pace (the plugin times your own kills) -----------------------------------------------

const today = new Date().toISOString().slice(0, 10);
const withPace = (bosses, slayer = {}) => {
  const snap = clone(fullAccount());
  snap.killCounts = { ...snap.killCounts, Zulrah: 10 };
  snap.pace = { bosses, slayer };
  return snap;
};
const zulrahLine = (snap) => candidates(snap, [], { content: { minigames: true, wilderness: true, clues: true } })
  .filter((c) => c.id.startsWith("ca:") && c.meta.monster === "Zulrah")
  .flatMap((c) => c.why).find((w) => / kills? left/.test(w));

test("your pace: kill times use the player's own rate once it's from enough recent kills", () => {
  const line = zulrahLine(withPace({ Zulrah: { perHour: 30, kills: 40, day: today } }));
  assert.match(line, /kills left at your pace \(30 kills an hour, from your last 40 kills\)$/);
  // Too few kills, or measured long ago: the wiki's rate instead.
  assert.match(zulrahLine(withPace({ Zulrah: { perHour: 30, kills: 5, day: today } })), /at 20 kills an hour \(OSRS Wiki money making guide\)$/);
  assert.match(zulrahLine(withPace({ Zulrah: { perHour: 30, kills: 40, day: "2020-01-01" } })), /OSRS Wiki/);
});

test("your pace: log cards use it too, and it isn't a guess", () => {
  const list = candidates(withPace({ Zulrah: { perHour: 30, kills: 40, day: today } }), [], {});
  const fang = list.find((c) => c.id.startsWith("clog:") && c.meta.page === "Zulrah" && c.why.some((w) => /from Zulrah/.test(w)));
  assert.ok(fang, "a Zulrah drop card");
  assert.ok(fang.why.some((w) => /at your pace \(30 kills an hour/.test(w)), fang.why.join(" | "));
  assert.equal(fang.timeGuess, false);
});

test("your pace: a boss's counts under several names (raid modes) are combined", async () => {
  const { paceOf } = await import("../web/recommender.js");
  const snap = withPace({
    "Chambers of Xeric": { perHour: 3, kills: 10, day: today },
    "Chambers of Xeric Challenge Mode": { perHour: 1.5, kills: 10, day: "2026-01-01" },
  });
  // 20 raids in 10/3 + 10/1.5 = 10 hours.
  assert.deepEqual(paceOf(snap, "Chambers of Xeric"), { perHour: 2, kills: 20, day: today });
  assert.equal(paceOf(snap, "Zulrah"), null);
});

test("your pace: the Slayer card uses the player's pace on that task", async () => {
  const { slayerTask } = await import("../web/recommender.js");
  const snap = sampleAccount("main"); // on an Abyssal demons task
  const name = snap.slayer.task.name;
  snap.pace = { bosses: {}, slayer: { [name.toLowerCase()]: { perHour: 150, kills: 30, day: today } } };
  const card = slayerTask(snap, []);
  assert.match(card.detail, /of killing left at your pace \(150 kills an hour, from your last 30 kills\)\.$/);
  assert.equal(card.timeGuess, false);
});

// ---- Sections missing from a profile --------------------------------------------------------

test("missing sections: none for a current profile, named for one from an older plugin", async () => {
  const { missingSections } = await import("../web/recommender.js");
  assert.deepEqual(missingSections(fullAccount()), []);
  const old = clone(fullAccount());
  delete old.slayer;
  delete old.diaryStarted;
  assert.deepEqual(missingSections(old).map((m) => m.key), ["slayer", "diaryStarted"]);
  assert.deepEqual(missingSections(null), []);
});

test("league badges: only trophies the profile has, only leagues the player chose, tidy input", async () => {
  const { leagueTrophies, leagueBadgePicks, leagueBadgesToShare, LEAGUE_TIERS } = await import("../web/recommender.js");
  assert.equal(LEAGUE_TIERS.length, 7);
  const snap = { leagueTrophies: [{ league: "Demonic Pacts", tier: "rune" }, { league: "Demonic Pacts", tier: "bronze" }, { league: "Raging Echoes", tier: "dragon" }, { league: "X", tier: "golden" }, { league: "", tier: "iron" }, "junk"] };
  assert.deepEqual(leagueTrophies(snap), [{ league: "Demonic Pacts", tier: "rune", tierIndex: 5 }, { league: "Raging Echoes", tier: "dragon", tierIndex: 6 }]);
  assert.deepEqual(leagueTrophies({}), []);
  assert.deepEqual(leagueBadgePicks(snap, []), [], "nothing shows unless chosen");
  assert.deepEqual(leagueBadgePicks(snap, ["Raging Echoes", "Twisted"]).map((t) => t.league), ["Raging Echoes"], "a chosen league without a trophy shows nothing");
  assert.deepEqual(leagueBadgesToShare(["A", "A", " B ", 5, "", null]), ["A", "B"]);
  assert.deepEqual(leagueBadgesToShare("x"), []);
});

// ---- Level time estimates -------------------------------------------------------------------

test("league XP multiplier: shortens level times by the multiplier and is read safely", async () => {
  const { levelHours, leagueInfo, xpForLevel, withLeagueMultiplier, candidates } = await import("../web/recommender.js");
  // Picking a multiplier on the page: a changed copy of a league profile, the same profile otherwise.
  const lg = sampleAccount("league");
  const x1 = withLeagueMultiplier(lg, 1);
  assert.notEqual(x1, lg);
  assert.equal(leagueInfo(x1).xpMultiplier, 1);
  assert.equal(leagueInfo(lg).xpMultiplier, 5, "the original is untouched");
  assert.equal(withLeagueMultiplier(lg, null), lg);
  assert.equal(withLeagueMultiplier(lg, 1000), lg);
  const main = sampleAccount("main");
  assert.equal(withLeagueMultiplier(main, 5), main, "a normal account ignores it");
  // The level suggestions follow it: their time shrinks and the card says why.
  loadDropRates();
  const card = (snap) => candidates(snap, [], {}).find((c) => c.id.startsWith("lvl:cooking:"));
  const five = card(lg), one = card(x1);
  assert.ok(five && one, "the league sample has a Cooking level suggestion");
  assert.ok(five.why.some((w) => /divided by your league's 5x XP multiplier/.test(w)));
  assert.ok(!one.why.some((w) => /multiplier/.test(w)), "no multiplier note at 1x");
  assert.notEqual(five.detail, one.detail, "the estimate changes");
  // And the route planner: the same goals take a fifth of the time at 5x.
  const { planRoute } = await import("../web/recommender.js");
  const goals = [{ id: "a", type: "skill", skill: "cooking", level: 90 }, { id: "b", type: "skill", skill: "woodcutting", level: 90 }];
  const r5 = planRoute(lg, goals).total, r1 = planRoute(x1, goals).total;
  assert.ok(r1.high > 0 && Math.abs(r1.high / r5.high - 5) < 1e-9 && Math.abs(r1.low / r5.low - 5) < 1e-9, "route hours divide by the multiplier");
  const from = xpForLevel(50), to = xpForLevel(70);
  const base = levelHours("cooking", from, to), x5 = levelHours("cooking", from, to, 5);
  assert.ok(Math.abs(x5.low * 5 - base.low) < 1e-9 && Math.abs(x5.high * 5 - base.high) < 1e-9);
  assert.deepEqual(levelHours("cooking", from, to, 1), base);
  assert.deepEqual(levelHours("cooking", from, to, 0), base, "nonsense counts as none");
  assert.equal(leagueInfo({ player: { name: "A" } }), null);
  assert.equal(leagueInfo(null), null);
  assert.deepEqual(leagueInfo({ player: { league: { name: "Demonic Pacts League", xpMultiplier: 8 } } }), { name: "Demonic Pacts League", xpMultiplier: 8, points: 0 });
  assert.equal(leagueInfo({ player: { league: { xpMultiplier: 1e6 } } }).xpMultiplier, 1);
  assert.equal(leagueInfo({ player: { league: {} } }).name, "League");
});

test("level hours: sums each band at its own rate and names the methods", async () => {
  const { levelHours, hoursRangeText, xpForLevel } = await import("../web/recommender.js");
  // Cooking 50 -> 70 is all karambwans at 180k-218k XP/h.
  const gap = xpForLevel(70) - xpForLevel(50);
  const t = levelHours("cooking", xpForLevel(50), xpForLevel(70));
  assert.ok(Math.abs(t.low - gap / 218000) < 1e-9 && Math.abs(t.high - gap / 180000) < 1e-9);
  assert.deepEqual(t.methods, ["karambwans"]);
  // Across bands: Woodcutting 60 -> 80 is teak until 71, then sulliuscep.
  const wc = levelHours("woodcutting", xpForLevel(60), xpForLevel(80));
  assert.deepEqual(wc.methods, ["teak trees", "sulliuscep"]);
  const expectHigh = (xpForLevel(71) - xpForLevel(60)) / 46000 + (xpForLevel(80) - xpForLevel(71)) / 86300;
  assert.ok(Math.abs(wc.high - expectHigh) < 1e-9);
  // No rates, below the first band, or already there: no estimate.
  assert.equal(levelHours("attack", 0, xpForLevel(50)), null);
  assert.equal(levelHours("prayer", xpForLevel(10), xpForLevel(40)), null);
  assert.equal(levelHours("cooking", xpForLevel(70), xpForLevel(60)), null);
  assert.equal(hoursRangeText({ low: 0.2, high: 0.6 }), "under an hour");
  assert.equal(hoursRangeText({ low: 3.2, high: 4.6 }), "about 3–5 hours");
  assert.equal(hoursRangeText({ low: 41, high: 44 }), "about 40–45 hours");
  assert.equal(hoursRangeText({ low: 1, high: 1.2 }), "about 1 hour");
});

test("level cards: time in the detail, method in the reasons, and the tier follows the time", () => {
  const list = candidates(fullAccount(), [], { content: { minigames: true, wilderness: true, clues: true } });
  const levels = list.filter((c) => c.category === "levels");
  const timed = levels.filter((c) => c.meta.hours);
  assert.ok(timed.length, "some skills on the test account have rates");
  for (const c of timed) {
    assert.match(c.detail, /XP to go\. (Under an hour|About [\d,]+(–[\d,]+)? hours?)\.$/, c.title);
    assert.ok(c.why.some((w) => /^Time based on .+ OSRS Wiki/.test(w)), c.title);
    const h = (c.meta.hours.low + c.meta.hours.high) / 2;
    assert.equal(c.effort, h <= 3 ? "Quick" : h <= 20 ? "Medium" : "Long", `${c.title}: ${h.toFixed(1)} h`);
  }
  for (const c of levels.filter((c) => !c.meta.hours)) assert.doesNotMatch(c.detail, /hour/, c.title);
});

// ---- Route planner ----------------------------------------------------------------------------

test("planner: shared requirements come once, before everything that needs them", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const snap = sampleAccount();
  const goals = [
    { id: "a", type: "quest", quest: "Dragon Slayer II" },
    { id: "b", type: "clog", page: "Vorkath" },
    { id: "c", type: "skill", skill: "agility", level: 80 },
    { id: "d", type: "custom", text: "Fire cape" },
  ];
  const plan = planRoute(snap, goals);
  const at = (key) => plan.steps.findIndex((s) => s.key === key);
  const keys = plan.steps.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length, "every step appears once");
  // Vorkath is gated behind Dragon Slayer II, so the quest and its requirements serve both goals.
  const ds2 = plan.steps[at("quest:Dragon Slayer II")];
  assert.deepEqual(ds2.forGoals.sort(), ["Dragon Slayer II", "Vorkath collection log"]);
  assert.ok(ds2.shared);
  assert.ok(at("quest:Dragon Slayer II") < at("goal:b"), "the quest before the log it unlocks");
  // Every step comes after the steps it depends on (prerequisite quests, lower skill targets).
  for (const s of plan.steps.filter((s) => s.kind === "quest")) {
    for (const pre of ["A Tail of Two Cats", "Dream Mentor"]) {
      if (s.key === "quest:Dragon Slayer II" && at(`quest:${pre}`) >= 0) assert.ok(at(`quest:${pre}`) < at(s.key), `${pre} before ${s.title}`);
    }
  }
  const agility = plan.steps.find((s) => s.key.startsWith("skill:agility:"));
  assert.deepEqual(agility.completes, ["80 Agility"]);
  assert.ok(agility.hours, "Agility has wiki rates");
  assert.deepEqual(plan.skipped, ["Fire cape"]);
  assert.ok(plan.total.timed >= 1 && plan.total.low <= plan.total.high);
});

test("planner: follows the whole quest chain from the wiki snapshot, with no gaps", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const plan = planRoute(fullAccount(), [{ id: "a", type: "quest", quest: "Dragon Slayer II" }]);
  assert.deepEqual(plan.unknown, [], "every quest on the way has known requirements");
  const at = (key) => plan.steps.findIndex((s) => s.key === key);
  // Every quest step comes after the quests it needs that aren't finished yet.
  const reqs = JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")).quests;
  for (const s of plan.steps.filter((s) => s.key.startsWith("quest:"))) {
    for (const p of reqs[s.key.slice(6)]?.quests ?? []) {
      if (at(`quest:${p}`) >= 0) assert.ok(at(`quest:${p}`) < at(s.key), `${p} before ${s.title}`);
    }
  }
  // Requirements that aren't a level or a quest are shown on the step.
  const bone = plan.steps.find((s) => s.key === "quest:Bone Voyage");
  if (bone) assert.match(bone.note, /100 Kudos/);
});

test("planner: Warriors' Guild entry takes the cheapest of 99 Attack, 99 Strength or 130 combined", async () => {
  const { planRoute, xpForLevel, warriorsGuildEntry } = await import("../web/recommender.js");
  const wgs = [{ id: "g", type: "quest", quest: "While Guthix Sleeps" }];
  const withLevels = (attack, strength) => {
    const s = clone(fullAccount());
    s.skills.attack = { level: attack, xp: xpForLevel(attack) };
    s.skills.strength = { level: strength, xp: xpForLevel(strength) };
    return s;
  };
  // Highest level each skill is trained to ({} when no step trains it).
  const trained = (plan) => {
    const out = {};
    for (const s of plan.steps.filter((s) => /^skill:(attack|strength):/.test(s.key))) { const k = s.key.split(":")[1]; out[k] = Math.max(out[k] ?? 0, s.targetLevel ?? Number(s.title.split(" ").pop())); }
    return out;
  };
  // Nothing trained: 65 + 65 is far less than either 99.
  const fresh = trained(planRoute(withLevels(1, 1), wgs));
  assert.ok(fresh.attack + fresh.strength >= 130 && fresh.attack < 99 && fresh.strength < 99, JSON.stringify(fresh));
  // 98 Attack, 1 Strength: 99 Attack is one level, but 32 Strength levels is far less XP, so that's the way in.
  const lop = warriorsGuildEntry({ lvl: (s) => (s === "attack" ? 98 : 1) }, (s) => xpForLevel(s === "attack" ? 98 : 1));
  assert.deepEqual(lop.targets, [["strength", 32]]);
  // 99 Attack, 99 Strength or 130 combined already gets in: nothing is added for the Guild.
  for (const [at, st] of [[99, 1], [1, 99], [65, 65], [60, 70]]) {
    assert.ok(warriorsGuildEntry({ lvl: (s) => (s === "attack" ? at : st) }, () => 0).met, `${at}/${st}`);
  }
  // The requirement list ("Within reach") counts it too.
  const reqs = (await import("../web/recommender.js")).questRequirements("While Guthix Sleeps");
  assert.equal(reqs.warriorsGuild, true);
  assert.equal(reqs.skills.attack, undefined);
  assert.equal(reqs.skills.strength, undefined);
});

test("planner: finished goals and met requirements are left out", async () => {
  const { planRoute, xpForLevel } = await import("../web/recommender.js");
  const snap = clone(sampleAccount());
  snap.skills.agility = { level: 99, xp: xpForLevel(99) };
  const plan = planRoute(snap, [{ id: "a", type: "skill", skill: "agility", level: 80 }]);
  assert.deepEqual(plan.steps, []);
  assert.deepEqual(plan.done, ["80 Agility"]);
  // Two targets in one skill: trained in order, the second timed from the first.
  const two = planRoute(sampleAccount(), [
    { id: "x", type: "skill", skill: "cooking", level: 95 },
    { id: "y", type: "skill", skill: "cooking", level: 90 },
  ]);
  const cooking = two.steps.filter((s) => s.kind === "skill").map((s) => s.title);
  assert.deepEqual(cooking, ["Train Cooking to 90", "Train Cooking to 95"]);
});

test("hidden until unlocked: each row says which goals unlock it, and the planner can route to them", async () => {
  const { lockedContent, planRoute, goalTitle } = await import("../web/recommender.js");
  const snap = sampleAccount();
  const locked = lockedContent(snap, { content: { minigames: true, wilderness: true, clues: true } });
  assert.ok(locked.length, "the sample account has locked content");
  for (const l of locked) {
    assert.ok(l.goals.length, `${l.content} has goals`);
    for (const g of l.goals) assert.match(g.type, /^(quest|skill)$/, `${l.content}: ${g.type}`);
    // A locked quest is its own goal; everything else gets one goal per need.
    if (!l.goals.some((g) => g.quest === l.content)) assert.deepEqual(l.goals.map(goalTitle), l.needs, l.content);
    const plan = planRoute(snap, l.goals.map((g, i) => ({ id: `t${i}`, ...g })));
    assert.ok(plan.steps.length, `${l.content}: the route has steps`);
    assert.deepEqual(plan.done, [], `${l.content}: none of its goals are done yet`);
  }
});

// ---- Clog hunting ------------------------------------------------------------------------------

test("stale baguette: a random-event rarity is a Long haul, not Balanced", () => {
  const snap = clone(sampleAccount());
  const page = snap.collectionLog.pages["Random Events"];
  for (const i of page.items) if (i.name === "Stale baguette") i.quantity = 0;
  const c = candidates(snap, [], {}).find((x) => x.title === "Get Stale baguette");
  assert.ok(c, "the baguette is suggested");
  assert.equal(c.effort, "Long");
  assert.match(c.why[0], /random events/i);
  assert.ok(c.hours >= 100, `about ${c.hours} hours`);
});

test("fastest logs first: log and pet cards come quickest first, other categories keep their places", async () => {
  const { pickThree, pickMix, fastestFirst, HUNT_CATEGORIES } = await import("../web/recommender.js");
  for (const id of SAMPLE_IDS) {
    const all = candidates(sampleAccount(id), [], {});
    for (const c of all.filter((x) => HUNT_CATEGORIES.has(x.category))) {
      assert.ok(c.hours > 0 && Number.isFinite(c.hours), `${id}: ${c.title} has a time estimate`);
    }
    // Only collection log cards: the picks are the quickest ones, in order, even after Shuffle.
    const clog = all.filter((c) => c.category === "clog" && c.effort === "Medium");
    for (const seed of [0, 7]) {
      const picks = pickThree(clog, { seed, fastest: true });
      const hours = picks.map((c) => c.hours);
      assert.deepEqual(hours, [...hours].sort((a, b) => a - b), `${id}: in time order`);
      // Quickest per page: no unpicked card on a page not already shown is quicker than the last pick.
      const shown = new Set(picks.map((c) => c.group));
      const quicker = clog.filter((c) => !picks.includes(c) && !shown.has(c.group) && c.hours < Math.min(...hours));
      assert.deepEqual(quicker.map((c) => c.title), [], `${id}: nothing quicker was skipped`);
    }
    // Mixed: each tier's log cards in time order, and the tiers stay Quick -> Balanced -> Long.
    const mix = pickMix(all.filter((c) => HUNT_CATEGORIES.has(c.category)), { fastest: true });
    for (const t of ["Quick", "Medium", "Long"]) {
      const h = mix.filter((c) => c.effort === t).map((c) => c.hours);
      assert.deepEqual(h, [...h].sort((a, b) => a - b), `${id}: ${t} in time order`);
    }
    assert.deepEqual(mix.map((c) => c.effort), [...mix.map((c) => c.effort)].sort((a, b) => ["Quick", "Medium", "Long"].indexOf(a) - ["Quick", "Medium", "Long"].indexOf(b)));
  }
  // Other categories stay where they were; only the log and pet slots are reordered.
  const list = [
    { id: "a", category: "levels", score: 9 },
    { id: "b", category: "clog", score: 8, hours: 40 },
    { id: "c", category: "quests", score: 7 },
    { id: "d", category: "pets", score: 6, hours: 5 },
  ];
  assert.deepEqual(fastestFirst(list).map((c) => c.id), ["a", "d", "c", "b"]);
  // Off by default: picks are unchanged.
  const all = candidates(sampleAccount(), [], {});
  assert.deepEqual(pickThree(all, { seed: 3 }).map((c) => c.id), pickThree(all, { seed: 3, fastest: false }).map((c) => c.id));
});

// ---- Showcase ----------------------------------------------------------------------------

test("showcase: strictly opt-in, so nothing is shown until the player picks it", () => {
  const snap = sampleAccount("main");
  for (const saved of [undefined, null, {}, { item: "", boss: "" }]) {
    assert.deepEqual(showcasePicks(snap, saved), { item: null, boss: null, quest: null, skill: null });
  }
});

test("showcase: picks resolve against the profile, ignoring capitalisation", () => {
  const snap = sampleAccount("main");
  const p = showcasePicks(snap, { item: "abyssal WHIP", boss: "vorkath", quest: snap.quests[0].name, skill: "slayer" });
  assert.equal(p.item.name, "Abyssal whip");
  assert.equal(p.boss.name, "Vorkath");
  assert.equal(p.boss.kc, 640);
  assert.equal(p.quest.name, snap.quests[0].name);
  assert.equal(p.skill.name, "Slayer");
  assert.equal(p.skill.level, snap.skills.slayer.level);
  // Not owned, or not in this profile: not shown (and never swapped for something else).
  const gone = showcasePicks(snap, { item: "Twisted bow", boss: "Not a boss", quest: "Not a quest", skill: "sorcery" });
  assert.deepEqual(gone, { item: null, boss: null, quest: null, skill: null });
});

test("showcase: suggestions are the rarest pet, the most-killed boss and the top skill", () => {
  const main = sampleAccount("main");
  assert.equal(showcaseSuggestion(main, "item").name, "Vorki", "rarest of Vorki 1/3,000, Callisto cub 1/1,500 and TzRek-Jad 1/200");
  assert.equal(showcaseSuggestion(main, "boss").name, "Vorkath", "640 KC, the most");
  const top = Object.entries(main.skills).filter(([k]) => k !== "overall").sort((a, b) => b[1].xp - a[1].xp)[0][0];
  assert.equal(showcaseSuggestion(main, "skill").key, top);
  assert.equal(showcaseSuggestion(main, "quest"), null);
  // No pets: the rarest item, and never a clue reward (their rates are per roll, not per clue).
  const iron = sampleAccount("iron");
  const item = showcaseSuggestion(iron, "item");
  assert.ok(!item.pet && item.p != null && !/Treasure Trails/.test(item.page), `${item.name} from ${item.page}`);
  assert.ok(showcaseOptions(iron).filter((o) => o.p != null).every((o) => o.p >= item.p));
  assert.ok(showcaseOptions(iron).filter((o) => /Treasure Trails/.test(o.page)).every((o) => o.p == null));
});

test("showcase: choices are owned items once each, bosses most-killed first, every quest and skill", () => {
  const snap = fullAccount();
  const items = showcaseChoices(snap, "item");
  assert.equal(new Set(items.map((o) => o.key.toLowerCase())).size, items.length);
  // By name: an item on several pages counts as owned when any of them has it.
  const owned = new Set(Object.values(snap.collectionLog.pages).flatMap((p) => p.items.filter((i) => i.quantity > 0).map((i) => i.name.toLowerCase())));
  assert.ok(items.every((o) => owned.has(o.key.toLowerCase())));
  const bosses = showcaseChoices(snap, "boss");
  assert.ok(bosses.length > 20);
  const kcs = bosses.map((b) => b.kc ?? -1);
  assert.deepEqual(kcs, [...kcs].sort((a, b) => b - a));
  assert.equal(showcaseChoices(snap, "quest").length, snap.quests.length);
  assert.ok(showcaseChoices(snap, "skill").length >= 23);
  assert.deepEqual(SHOWCASE_KINDS, ["item", "boss", "quest", "skill"]);
});

test("showcase: an empty profile has nothing to pick and nothing to suggest", () => {
  for (const kind of SHOWCASE_KINDS) {
    assert.deepEqual(showcaseChoices({}, kind), []);
    assert.equal(showcaseSuggestion({}, kind), null);
  }
});

test("CA tier planner: bosses with tasks up to a tier, and a pick that covers the points", async () => {
  const { caTierPlan, planRoute, goalTitle, goalProgress } = await import("../web/recommender.js");
  const { CA_TIERS, CA_TIER_POINTS } = await import("../web/knowledge-base.js");
  const snap = sampleAccount();
  const ca = snap.combatAchievements;
  const tier = CA_TIERS.find((t) => ca.thresholds[t] > ca.points);
  const plan = caTierPlan(snap, tier);
  assert.equal(plan.gap, ca.thresholds[tier] - ca.points);
  const top = CA_TIERS.indexOf(tier);
  for (const b of plan.bosses) {
    assert.ok(b.tasks.every((t) => !t.done && CA_TIERS.indexOf(t.tier) <= top), `${b.monster}: only unfinished tasks up to ${tier}`);
    assert.equal(b.points, b.tasks.reduce((n, t) => n + CA_TIER_POINTS[t.tier], 0));
  }
  // Locked bosses come after open ones.
  const firstLocked = plan.bosses.findIndex((b) => b.locked);
  if (firstLocked >= 0) assert.ok(plan.bosses.slice(firstLocked).every((b) => b.locked || b.general));
  // The suggestion covers the gap, and dropping any one boss from it wouldn't.
  const pts = (ms) => ms.reduce((n, m) => n + plan.bosses.find((b) => b.monster === m).points, 0);
  if (plan.available >= plan.gap) {
    assert.ok(pts(plan.suggested) >= plan.gap);
    for (const m of plan.suggested) assert.ok(pts(plan.suggested.filter((x) => x !== m)) < plan.gap, `${m} is needed`);
  } else assert.equal(plan.suggested.length, plan.bosses.length);

  // Counting fewer tiers only ever leaves easier tasks.
  const easy = caTierPlan(snap, tier, { maxTier: "Easy" });
  assert.ok(easy.bosses.every((b) => b.tasks.every((t) => t.tier === "Easy")));
  assert.ok(easy.available <= plan.available);

  // As goals: each boss tracks its tasks, and the route ends with the tier after its bosses.
  const goals = [{ id: "t", type: "ca", tier },
    ...plan.suggested.slice(0, 3).map((monster, i) => ({ id: `b${i}`, type: "caboss", monster, tier, forTier: tier }))];
  for (const g of goals.slice(1)) {
    assert.match(goalTitle(g), new RegExp(`up to ${tier} at`));
    assert.equal(goalProgress(g, snap).done, false);
  }
  const route = planRoute(snap, goals);
  const at = (title) => route.steps.findIndex((s) => s.completes.includes(title));
  for (const g of goals.slice(1)) assert.ok(at(goalTitle(g)) < at(goalTitle(goals[0])), `${goalTitle(g)} before the tier`);
  assert.ok(route.steps.every((s) => !s.shared), "the tier goal doesn't make boss steps shared");
});

test("CA tier planner: single tasks picked for a tier come before the tier on the route", async () => {
  const { caTierPlan, planRoute, goalTitle } = await import("../web/recommender.js");
  const { CA_TIERS } = await import("../web/knowledge-base.js");
  const snap = sampleAccount();
  const ca = snap.combatAchievements;
  const tier = CA_TIERS.find((t) => ca.thresholds[t] > ca.points);
  const boss = caTierPlan(snap, tier).bosses.find((b) => !b.general && b.tasks.length > 1);
  assert.ok(boss, "the sample has a boss with several tasks left");
  const one = boss.tasks[0];
  const goals = [{ id: "t", type: "ca", tier },
    { id: "k", type: "catask", task: one.id, name: one.name, tier: one.tier, forTier: tier }];
  const route = planRoute(snap, goals);
  const at = (title) => route.steps.findIndex((s) => s.completes.includes(title));
  assert.ok(at(goalTitle(goals[1])) >= 0 && at(goalTitle(goals[1])) < at(goalTitle(goals[0])), "the task comes before the tier");
  assert.ok(route.steps.every((s) => !s.shared), "the tier goal doesn't make the task's steps shared");
});

test("CA tier planner: a reached tier needs nothing, and a boss goal is done when its tasks are", async () => {
  const { caTierPlan, goalProgress } = await import("../web/recommender.js");
  const snap = clone(sampleAccount());
  const ca = snap.combatAchievements;
  const reached = caTierPlan(snap, "Easy");
  assert.equal(reached.gap, 0);
  assert.deepEqual(reached.suggested, []);
  const t = ca.tasks.find((x) => !x.done && x.monster !== "Other" && x.monster !== "None");
  const g = { id: "b", type: "caboss", monster: t.monster, tier: "Grandmaster" };
  for (const x of ca.tasks) if (x.monster === t.monster) x.done = true;
  assert.equal(goalProgress(g, snap).done, true);
});

// A fresh-ish account: no quests, diaries or quest points, skills capped at 40, no Herblore.
function freshAccount() {
  const snap = clone(sampleAccount());
  for (const q of snap.quests) q.state = "NOT_STARTED";
  for (const s of Object.values(snap.skills)) { s.level = Math.min(s.level, 40); s.xp = Math.min(s.xp, 37224); }
  snap.skills.herblore = { level: 1, xp: 0 };
  snap.questPoints = 0;
  for (const d of Object.values(snap.diaries)) for (const t in d) d[t] = false;
  return snap;
}

test("planner: each step says what needs it, down to the quest that asks for a level", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const plan = planRoute(freshAccount(), [{ id: "d", type: "diary", region: "Ardougne", tier: "medium" }]);
  const step = (title) => plan.steps.find((s) => s.title === title);
  // The diary needs The Hand in the Sand, which needs 49 Crafting: the step names the quest.
  assert.deepEqual(step("Train Crafting to 49").neededBy, ["The Hand in the Sand"]);
  assert.ok(step("Do Plague City").neededBy.includes("Biohazard"));
  for (const s of plan.steps) if (!s.completes.length) assert.ok(s.neededBy.length, `${s.title} says what needs it`);
});

test("planner: a skill a quest unlocks gets that quest first (Herblore: Druidic Ritual)", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const snap = freshAccount();
  const plan = planRoute(snap, [{ id: "h", type: "skill", skill: "herblore", level: 30 }]);
  const keys = plan.steps.map((s) => s.key);
  assert.ok(keys.indexOf("quest:Druidic Ritual") >= 0, "Druidic Ritual is planned");
  assert.ok(keys.indexOf("quest:Druidic Ritual") < keys.findIndex((k) => k.startsWith("skill:herblore")));
  assert.ok(plan.steps[0].neededBy.includes("training Herblore"));
  // Done already: nothing extra. (A new copy: the analysis is cached per profile object.)
  const done = clone(snap);
  done.quests.find((q) => q.name === "Druidic Ritual").state = "FINISHED";
  assert.ok(!planRoute(done, [{ id: "h", type: "skill", skill: "herblore", level: 30 }]).steps.some((s) => s.key === "quest:Druidic Ritual"));
});

test("planner: steps that wait for each other (a loop in the tables) are named, not silently dropped", async () => {
  const { planRoute, setQuestReqs } = await import("../web/recommender.js");
  const real = JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8"));
  // Made-up data: Druidic Ritual needs Herblore, which Druidic Ritual unlocks.
  const looped = clone(real);
  looped.quests["Druidic Ritual"].skills = { herblore: 5 };
  try {
    setQuestReqs(looped);
    const plan = planRoute(freshAccount(), [{ id: "h", type: "skill", skill: "herblore", level: 30 }]);
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(plan.unordered, ["Do Druidic Ritual", "Train Herblore to 30", "Train Herblore to 5"]);
  } finally {
    setQuestReqs(real);
  }
  // Normal data: nothing left out.
  assert.deepEqual(planRoute(freshAccount(), [{ id: "h", type: "skill", skill: "herblore", level: 30 }]).unordered, []);
});

test("planner: quest points are made up with quests on the route, then the quickest ones you can do", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const quests = JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")).quests;
  const plan = planRoute(freshAccount(), [{ id: "q", type: "quest", quest: "Heroes' Quest" }]);
  const qpAt = plan.steps.findIndex((s) => s.kind === "qp");
  assert.ok(qpAt > 0, "there's a quest point step");
  assert.equal(plan.steps[qpAt].title, "Reach 55 quest points");
  // Every quest before the step adds up to at least 55, and the ones picked for points are named.
  const before = plan.steps.slice(0, qpAt).filter((s) => s.kind === "quest").map((s) => s.key.slice(6));
  assert.ok(before.reduce((t, q) => t + (quests[q]?.points ?? 0), 0) >= 55);
  const picked = plan.steps.filter((s) => s.neededBy.includes("quest points"));
  assert.ok(picked.length, "quick quests were added");
  for (const s of picked) assert.match(s.note, /quest points?, picked/);
  assert.doesNotMatch(plan.steps[qpAt].note, /short/, "nothing left over");
  // The quest that needs the points comes after them.
  assert.ok(plan.steps.findIndex((s) => s.key === "quest:Heroes' Quest") > qpAt);
});

// ---- Ironman supplies on a route ---------------------------------------------------------------

// freshAccount is the Iron sample with levels capped at 40; these set the type on purpose.
const ironAccount = (type = "Ironman") => {
  const snap = freshAccount();
  snap.player = { ...snap.player, accountType: type };
  return snap;
};
const mainAccount = () => ironAccount("Normal");

test("planner: an Ironman gets a supplies step, and the skills its items need, before the quest", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const plan = planRoute(ironAccount(), [{ id: "q", type: "quest", quest: "Desert Treasure I" }]);
  const keys = plan.steps.map((s) => s.key);
  const at = (k) => keys.indexOf(k);
  const sup = plan.steps[at("iron:quest:Desert Treasure I")];
  assert.ok(sup, "there's a supplies step");
  assert.equal(sup.kind, "iron");
  assert.ok(sup.iron);
  assert.deepEqual(sup.items.map((i) => [i.item, i.qty]), [["Magic logs", 12], ["Steel bar", 6], ["Molten glass", 6]]);
  assert.deepEqual(sup.items[0].missing, ["Woodcutting 75"]);
  assert.match(sup.note, /^Ironman: 12 × Magic logs: cut magic trees \(Woodcutting 75\), or Nature implings/);
  assert.ok(sup.neededBy.includes("Desert Treasure I"));
  // Woodcutting isn't a quest requirement, so the step is there only for the logs.
  const wc = plan.steps.find((s) => s.key.startsWith("skill:woodcutting:"));
  assert.equal(wc.title, "Train Woodcutting to 75");
  assert.ok(wc.iron);
  assert.deepEqual(wc.neededBy, ["Magic logs for Desert Treasure I"]);
  assert.match(wc.note, /^Ironman: to get your own magic logs for Desert Treasure I\.$/);
  // Order: training, then supplies, then the quest.
  assert.ok(at(wc.key) < at(sup.key) && at(sup.key) < at("quest:Desert Treasure I"));
  // Prerequisite quests on the chain get theirs too (Priest in Peril has none listed).
  assert.ok(plan.steps.every((s) => s.kind !== "iron" || s.items.length));
});

test("planner: supplies steps are for Ironmen only, and every Ironman type", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const goal = [{ id: "q", type: "quest", quest: "Dragon Slayer I" }];
  const main = planRoute(mainAccount(), goal);
  assert.ok(!main.steps.some((s) => s.kind === "iron" || s.iron), "a normal account buys its items");
  for (const type of ["Ironman", "Hardcore Ironman", "Ultimate Ironman", "Group Ironman", "Hardcore Group Ironman"]) {
    const plan = planRoute(ironAccount(type), goal);
    assert.ok(plan.steps.some((s) => s.key === "iron:quest:Dragon Slayer I"), type);
  }
});

test("planner: a skill the quest needs anyway isn't an Ironman step, and met levels add none", async () => {
  const { planRoute, xpForLevel } = await import("../web/recommender.js");
  // One Small Favour asks for Smithing 30 itself, which also covers its steel bars.
  const snap = ironAccount();
  const plan = planRoute(snap, [{ id: "q", type: "quest", quest: "One Small Favour" }]);
  const smith = plan.steps.find((s) => s.key === `skill:smithing:${xpForLevel(30)}`);
  if (smith) {
    assert.ok(!smith.iron, "needed by the quest too");
    assert.ok(smith.neededBy.includes("One Small Favour"));
  }
  // Woodcutting 75 already: the supplies step stays as a reminder, with no training before it.
  const high = ironAccount();
  high.skills.woodcutting = { level: 75, xp: xpForLevel(75) };
  const dt = planRoute(high, [{ id: "q", type: "quest", quest: "Desert Treasure I" }]);
  assert.ok(!dt.steps.some((s) => s.key.startsWith("skill:woodcutting:")));
  const sup = dt.steps.find((s) => s.kind === "iron" && s.key === "iron:quest:Desert Treasure I");
  assert.deepEqual(sup.items[0].missing, []);
});

test("planner: an Ironman's diary tier gets its supplies step and item levels too", async () => {
  const { planRoute } = await import("../web/recommender.js");
  const snap = ironAccount();
  const plan = planRoute(snap, [{ id: "d", type: "diary", region: "Ardougne", tier: "medium" }]);
  const keys = plan.steps.map((s) => s.key);
  const sup = plan.steps.find((s) => s.key === "iron:diary:Ardougne:medium");
  assert.ok(sup, "there's a supplies step");
  assert.deepEqual(sup.items.map((i) => i.item), ["Mith grapple", "Yew logs"]);
  assert.deepEqual(sup.items[0].missing, ["Smithing 59", "Fletching 59"]);
  // The tier lists neither level: both are Ironman training steps before the supplies.
  for (const skill of ["smithing", "fletching", "woodcutting"]) {
    const s = plan.steps.find((x) => x.kind === "skill" && x.key.startsWith(`skill:${skill}:`) && x.iron);
    assert.ok(s, `${skill} step for the items`);
    assert.ok(keys.indexOf(s.key) < keys.indexOf(sup.key));
  }
  assert.ok(keys.indexOf(sup.key) < keys.indexOf("goal:d"));
  assert.ok(sup.neededBy.some((n) => /Ardougne/.test(n)));
  // A main gets none of it.
  assert.ok(!planRoute(mainAccount(), [{ id: "d", type: "diary", region: "Ardougne", tier: "medium" }]).steps.some((s) => s.iron));
});

test("Ironman diary cards say what they'll make themselves", async () => {
  const { ironDiarySupplies } = await import("../web/recommender.js");
  const snap = ironAccount();
  assert.deepEqual(ironDiarySupplies("Varrock", "hard", snap).map((s) => [s.item, s.qty, s.missing]), [["Dashing kebbit fur", 2, ["Hunter 69"]]]);
  assert.deepEqual(ironDiarySupplies("Desert", "easy", snap), []);
  const card = candidates(snap).find((c) => c.category === "diaries" && c.meta?.region === "Ardougne" && c.meta?.tier === "medium");
  if (card) assert.ok(card.why.some((w) => /^Ironman: you'll make your own mith grapple \(Smithing 59, Fletching 59\)/.test(w)));
});

test("Ironman quest cards say what they'll make themselves", async () => {
  const { ironSupplies } = await import("../web/recommender.js");
  const snap = ironAccount();
  snap.skills.crafting = { level: 10, xp: 1154 };
  assert.deepEqual(ironSupplies("Nature Spirit", snap).map((s) => [s.item, s.missing]), [["Silver sickle", ["Crafting 18"]]]);
  assert.deepEqual(ironSupplies("Cook's Assistant", snap), []);
  const list = candidates(snap);
  const card = list.find((c) => c.meta?.quest === "Nature Spirit" && c.category === "quests");
  if (card) assert.ok(card.why.some((w) => w === "Ironman: you'll make your own silver sickle (Crafting 18)"));
  const mainSnap = mainAccount();
  mainSnap.skills.crafting = { level: 10, xp: 1154 };
  const mainCard = candidates(mainSnap).find((c) => c.meta?.quest === "Nature Spirit" && c.category === "quests");
  if (mainCard) assert.ok(!mainCard.why.some((w) => w.startsWith("Ironman:")));
});

// ---- Showcase: kill counts under the game's own names ---------------------------------------

test("showcase KC: every page in KC_PAGE_NAMES is a real boss or raid page", async () => {
  const { KC_PAGE_NAMES } = await import("../web/knowledge-base.js");
  const { pages } = JSON.parse(readFileSync(new URL("./fixtures/game-names.json", import.meta.url), "utf8"));
  for (const page of Object.keys(KC_PAGE_NAMES)) {
    assert.ok(pages[page] && ["Bosses", "Raids"].includes(pages[page].tab), `${page} is a boss or raid page`);
  }
});

test("showcase KC: counts reach their page whatever the game calls them", async () => {
  const { pageKillCounts } = await import("../web/recommender.js");
  const snap = clone(sampleAccount("main"));
  snap.killCounts = {
    "Dagannoth Rex": 10, "Dagannoth Prime": 20, "Dagannoth Supreme": 30, // several bosses, one page
    "TzTok-Jad": 4, // the page is "The Fight Caves"
    "Nightmare": 7, "Phosani's Nightmare": 3, // "The" dropped, plus another name
    "Theatre of Blood": 50, "Theatre of Blood: Hard Mode": 5, // raid modes count for the raid
    "thermonuclear smoke devil": 12, // capitals
    "Brutus": 99, // a page of its own
    "Bryophyta": 2,
    "Not a boss at all": 1, // no page: still offered on its own
  };
  const pages = Object.keys(snap.collectionLog.pages);
  const { pages: by, unmatched } = pageKillCounts(snap, pages);
  const kcOf = (p) => by[p]?.kc;
  assert.equal(kcOf("Dagannoth Kings"), 60);
  if (pages.includes("The Fight Caves")) assert.equal(kcOf("The Fight Caves"), 4);
  if (pages.includes("The Nightmare")) assert.equal(kcOf("The Nightmare"), 10);
  if (pages.includes("Theatre of Blood")) assert.equal(kcOf("Theatre of Blood"), 55);
  if (pages.includes("Thermonuclear Smoke Devil")) assert.equal(kcOf("Thermonuclear Smoke Devil"), 12);
  assert.deepEqual(Object.keys(unmatched), pages.includes("Brutus") ? ["Not a boss at all"] : ["Brutus", "Not a boss at all"]);

  // In the picker: one entry per page (no separate "Dagannoth Rex"), with what it adds up.
  const bosses = showcaseChoices(snap, "boss");
  const dks = bosses.find((b) => b.key === "Dagannoth Kings");
  assert.equal(dks.kc, 60);
  assert.match(dks.detail, /^60 KC \(Dagannoth Rex 10, Dagannoth Prime 20, Dagannoth Supreme 30\)$/);
  assert.ok(!bosses.some((b) => b.key === "Dagannoth Rex"), "the kings are counted on their page only");
  assert.ok(bosses.some((b) => b.key === "Not a boss at all" && b.kc === 1));
  assert.equal(showcasePicks(snap, { boss: "dagannoth kings" }).boss.kc, 60);
});

test("showcase: what is shared with visitors is plain names for the four slots only", () => {
  assert.deepEqual(
    showcaseToShare({ item: "Abyssal whip", boss: " Vorkath ", quest: "", skill: "slayer", extra: "no" }),
    { item: "Abyssal whip", boss: "Vorkath", skill: "slayer" });
  assert.deepEqual(showcaseToShare({ item: 5, boss: null, quest: {}, skill: ["x"] }), {}, "only text");
  for (const nothing of [undefined, null, "item", 7, []]) assert.deepEqual(showcaseToShare(nothing), {});
  assert.equal(showcaseToShare({ item: "x".repeat(300) }).item.length, SHOWCASE_NAME_MAX);
  assert.deepEqual(Object.keys(showcaseToShare(Object.fromEntries(SHOWCASE_KINDS.map((k) => [k, "a"])))), SHOWCASE_KINDS);
});

test("showcase: the hiscores badge shows the service's figures, for the lists the player is on", () => {
  const ranks = { alltime: { rank: 12, pts: 26728, tasks: 493 }, pts: { rank: 3, pts: 4423, tasks: 47 }, tasks: { rank: 1005, pts: 4423, tasks: 47 } };
  assert.deepEqual(hiscoreBadges(ranks).map((b) => [b.key, b.text]), [["alltime", "All-time #12 · 26,728 pts"], ["pts", "Points #3 · 4,423 pts"], ["tasks", "Tasks #1,005 · 47 done"]]);
  assert.deepEqual(hiscoreBadges({ pts: ranks.pts }).map((b) => b.key), ["pts"], "only the lists they are on");
  for (const none of [undefined, null, {}, "x", { pts: null }, { pts: { rank: "1", pts: 5, tasks: 1 } }, { pts: { rank: 0, pts: 5, tasks: 1 } }, { other: ranks.pts }]) assert.deepEqual(hiscoreBadges(none), []);
  // On someone else's page it links to their row, on the badge's tab.
  assert.equal(hiscoreRankUrl("./hiscores.html", "alltime", "Sample 03"), "./hiscores.html?by=alltime&player=Sample+03");
  for (const name of ["Iron_Man-1", "a b", "x&by=pts#\"<b>"]) {
    const u = new URL(hiscoreRankUrl("https://hiscores.taskmasterhq.app/", "tasks", name));
    assert.deepEqual([u.origin, u.hash, [...u.searchParams]], ["https://hiscores.taskmasterhq.app", "", [["by", "tasks"], ["player", name]]]);
  }
  // What is saved and shared: which list, one of three.
  for (const k of HISCORE_BADGES) assert.deepEqual(showcaseToShare({ hiscore: k }), { hiscore: k });
  for (const odd of ["All-time", "rank", " pts ", 1, ranks]) assert.deepEqual(showcaseToShare({ hiscore: odd }), {});
});

test("showcase: a visitor sees the owner's showcase, resolved against the same profile", () => {
  const snap = sampleAccount("main");
  const owner = { item: "abyssal WHIP", boss: "vorkath", quest: snap.quests[0].name, skill: "slayer" };
  // What the owner's page sends, what the service keeps, and what a visitor's page then shows.
  const sent = JSON.parse(JSON.stringify(showcaseToShare(owner)));
  const mine = showcasePicks(snap, owner);
  const theirs = showcasePicks(snap, showcaseToShare(sent));
  assert.deepEqual(theirs, mine, "the same chips and framed item on both pages");
  assert.ok(theirs.item && theirs.boss && theirs.quest && theirs.skill);
  // A visitor with nothing shared sees nothing: no guesses, no suggestions.
  assert.deepEqual(showcasePicks(snap, showcaseToShare(undefined)), { item: null, boss: null, quest: null, skill: null });
});

test("collection log rank: current and next rank come from the logged-items count", async () => {
  const { clogRank } = await import("../web/recommender.js");
  const at = (obtained) => clogRank({ collectionLog: { obtained, total: 1900 } });
  assert.equal(at(99).current, null);
  assert.equal(at(99).next.name, "Bronze");
  assert.equal(at(100).current.name, "Bronze");
  assert.equal(at(879).current.name, "Black");
  assert.equal(at(879).next.name, "Mithril");
  assert.equal(at(1550).current.name, "Gilded");
  assert.equal(at(1550).next, null);
});

test("Within reach counts an Ironman's supplies: the levels behind items they must make themselves", async () => {
  const { withinReach } = await import("../web/recommender.js");
  const varrockHard = (snap) => withinReach(snap, { now: 1 }).find((e) => e.title === "Varrock Hard diary");
  const sample = () => JSON.parse(readFileSync(new URL("../web/samples/iron.json", import.meta.url), "utf8"));
  const iron = (hunter) => { const s = sample(); s.skills.hunter = { level: hunter, xp: 0 }; return s; };
  // Dashing kebbit fur (Varrock hard) needs Hunter 69; the diary itself only asks 66.
  const main = iron(63); main.player.accountType = "Normal";
  assert.ok(varrockHard(main), "a main 3 levels short is within reach");
  assert.equal(varrockHard(iron(63)), undefined, "an Ironman 6 short of the fur's level is not");
  const near = varrockHard(iron(66));
  assert.ok(near);
  assert.deepEqual(near.missing.filter((r) => r.kind === "skill").map((r) => [r.label, r.need, r.supply]),
    [["69 Hunter (for your dashing kebbit fur)", 69, ["dashing kebbit fur"]]]);
  assert.equal(varrockHard(iron(69)).missing.some((r) => r.kind === "skill"), false);
});

test("Ironman supplies read from the wiki on 2026-12-08 are listed with their levels", async () => {
  const { ironSupplies, ironDiarySupplies } = await import("../web/recommender.js");
  const row = (list) => list.map((s) => [s.item, s.qty, s.skills, s.quests]);
  assert.deepEqual(row(ironSupplies("Shilo Village")), [["Bronze wire", 1, { smithing: 4 }, []]]);
  assert.deepEqual(row(ironSupplies("Tai Bwo Wannai Trio")), [["Agility potion(4)", 1, { herblore: 34 }, []]]);
  assert.deepEqual(row(ironDiarySupplies("Morytania", "elite")), [["Magic pyre logs", 1, { woodcutting: 75 }, ["Shades of Mort'ton"]]]);
  assert.ok(ironDiarySupplies("Varrock", "medium").some((s) => s.item === "Digsite pendant" && s.skills.magic === 49));
});

test("Ironman supplies a shop also sells are starred, but only once the player can reach that shop", async () => {
  const { ironSupplies, planRoute, shopNote, withinReach } = await import("../web/recommender.js");
  let snap = ironAccount();
  snap.skills.crafting = { level: 10, xp: 1154 };
  const state = (name, st) => { const q = snap.quests.find((x) => x.name === name); if (q) q.state = st; else snap.quests.push({ name, state: st }); };
  // Castle Drakan and Meiyerditch come long after Nature Spirit: nothing is starred or offered yet.
  assert.equal(ironSupplies("Nature Spirit", snap)[0].shop, null);
  assert.equal(shopNote(ironSupplies("Nature Spirit", snap)), "");
  assert.equal(ironSupplies("Nature Spirit")[0].shop, null, "without a profile nothing is offered");
  let step = planRoute(snap, [{ id: "q", type: "quest", quest: "Nature Spirit" }]).steps.find((s) => s.key === "iron:quest:Nature Spirit");
  assert.match(step.note, /^Ironman: Silver sickle: /);
  assert.ok(!step.note.includes("*"));
  assert.ok(withinReach(snap, { now: 1 }).find((e) => e.title === "Nature Spirit")?.missing.some((r) => r.supply) ?? true);
  // After Sins of the Father, Ivan's Supplies sells it.
  state("Sins of the Father", "FINISHED");
  snap = structuredClone(snap); // the page re-reads a changed profile; analysis is cached per object
  assert.equal(ironSupplies("Nature Spirit", snap)[0].shop, "Ivan's Supplies, Meiyerditch (175 coins)");
  assert.match(shopNote(ironSupplies("Nature Spirit", snap)), /^\*Also sold in shops \(Silver sickle: Ivan's Supplies/);
  step = planRoute(snap, [{ id: "q", type: "quest", quest: "Nature Spirit" }]).steps.find((s) => s.key === "iron:quest:Nature Spirit");
  assert.match(step.note, /^Ironman: Silver sickle\*: /);
  assert.ok(step.note.includes("*Also sold in shops"));
  const entry = withinReach(snap, { now: 1 }).find((e) => e.title === "Nature Spirit");
  if (entry) assert.ok(!entry.missing.some((r) => r.supply));
  // The holy symbol's only shop refuses Ironmen, so it's never starred.
  assert.equal(ironSupplies("Animal Magnetism", snap).find((s) => s.item === "Holy symbol").shop, null);
});

// ---- Quest experience in the planner ----------------------------------------------------------

test("planner: a quest's fixed XP counts towards a training step, and lamps and varying XP don't", async () => {
  const { planRoute, setQuestReqs, questRewards, questRewardText, withLeagueMultiplier } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  const smithing = { id: "s", type: "skill", skill: "smithing", level: 60 };
  const knights = { id: "k", type: "quest", quest: "The Knight's Sword" };
  const xp = questRewards("The Knight's Sword").xp.smithing;
  assert.equal(xp, 12725);
  const withoutQuest = planRoute(freshAccount(), [smithing]);
  const withQuest = planRoute(freshAccount(), [smithing, knights]);
  const at = (plan, key) => plan.steps.findIndex((s) => s.key === key);
  const train = (plan) => plan.steps.find((s) => s.key.startsWith("skill:smithing:"));
  assert.ok(at(withQuest, "quest:The Knight's Sword") < at(withQuest, train(withQuest).key), "the quest comes before the training it gives XP for");
  assert.ok(train(withQuest).hours.high < train(withoutQuest).hours.high, "less training is left");
  assert.match(train(withQuest).note, /^12,725 XP of this comes from The Knight's Sword earlier on this route\./);
  assert.equal(train(withoutQuest).note, null, "nothing is claimed without the quest");
  assert.match(withQuest.steps[at(withQuest, "quest:The Knight's Sword")].note, /Gives 12,725 Smithing XP\./);
  // The quest isn't something the training is for: it doesn't gain the training goal's name.
  assert.deepEqual(withQuest.steps[at(withQuest, "quest:The Knight's Sword")].forGoals, ["The Knight's Sword"]);

  // Lamps are shown, never counted: Client of Kourend's 2 x 500 XP lamps leave every skill step alone.
  assert.equal(questRewards("Client of Kourend").xp.crafting, undefined);
  assert.match(questRewardText("Client of Kourend"), /Lamps \(you choose the skill\): 2 × 500 XP \(any skill\)\./);
  // Words-only rewards are shown too.
  assert.match(questRewardText("While Guthix Sleeps"), /15 times your level/);
  assert.equal(questRewardText("Cook's Assistant"), "Gives 300 Cooking XP.");
  // A league multiplies quest XP too: the text and the XP taken off the training are multiplied.
  assert.equal(questRewardText("Cook's Assistant", 5), "Gives 1,500 Cooking XP. (5x league XP multiplier included.)");
  assert.match(questRewardText("Client of Kourend", 5), /2 × 2,500 XP \(any skill\)/);
  const league = (m) => withLeagueMultiplier({ ...freshAccount(), player: { ...freshAccount().player, league: { name: "Demonic Pacts League", xpMultiplier: m, points: 0 } } }, m);
  const l5 = planRoute(league(5), [smithing, knights]), l1 = planRoute(league(1), [smithing, knights]);
  const trainL = (plan) => plan.steps.find((s) => s.key.startsWith("skill:smithing:"));
  assert.match(trainL(l1).note, /^12,725 XP of this comes from/);
  assert.match(trainL(l5).note, /^63,625 XP of this comes from/, "5x the quest XP is taken off the training");
  assert.match(l5.steps.find((s) => s.key === "quest:The Knight's Sword").note, /Gives 63,625 Smithing XP\./);
});

test("planner: a quest the training itself is needed for doesn't count towards it", async () => {
  const { planRoute, setQuestReqs } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  // Dragon Slayer II needs 70 Smithing; its own Smithing XP can't be there before it.
  const plan = planRoute(freshAccount(), [{ id: "q", type: "quest", quest: "Dragon Slayer II" }]);
  const keys = plan.steps.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.indexOf("quest:Dragon Slayer II") > keys.findIndex((k) => k.startsWith("skill:smithing:")));
  assert.deepEqual(plan.unordered, []);
});

// ---- Boosts (OSRS Wiki: "Temporary skill boost", and the Boostable column of the quest requirements) ----

test("boosts: the wiki's flat boosts are stored, and an Ironman gets none", async () => {
  const { setQuestReqs, skillBoost } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  assert.deepEqual(skillBoost("agility", mainAccount()), { item: "Summer pie", amount: 5 });
  assert.equal(skillBoost("agility", ironAccount()), null);
  assert.equal(skillBoost("mining", mainAccount()), null, "no boost is offered where none was picked");
});

test("boosts: Within reach counts a boostable level as met, and says how", async () => {
  const { setQuestReqs, withinReach, xpForLevel } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  const horror = (snap) => withinReach(snap, { now: 1, max: 100 }).find((e) => e.title === "Horror from the Deep");
  const at = (level) => { const s = mainAccount(); s.skills.agility = { level, xp: xpForLevel(level) }; return s; };
  // The wiki marks Horror from the Deep's Agility 35 boostable; a Summer pie is +5.
  const boosted = horror(at(31));
  assert.ok(boosted, "31 Agility + 5 reaches 35");
  assert.ok(!boosted.missing.some((r) => r.key === "agility"));
  assert.ok(boosted.reqs.some((r) => r.key === "agility" && r.boosted && r.label === "35 Agility (with a Summer pie, +5)"));
  assert.ok(!boosted.triggers.some((t) => /reached 35 Agility/.test(t)), "a boosted level isn't 'just reached'");
  const short = horror(at(29));
  assert.ok(!short || short.missing.some((r) => r.key === "agility"), "29 + 5 is still short");
  const iron = ironAccount(); iron.skills.agility = { level: 31, xp: xpForLevel(31) };
  const ironEntry = horror(iron);
  assert.ok(!ironEntry || ironEntry.missing.some((r) => r.key === "agility"), "an Ironman's own level has to be met");
});

test("boosts: the planner trains up to the boosted level, and says a boost is needed", async () => {
  const { planRoute, setQuestReqs } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  const goal = [{ id: "q", type: "quest", quest: "Horror from the Deep" }];
  const agilityStep = (plan) => plan.steps.find((s) => s.key.startsWith("skill:agility:"));
  const at = (snap) => { snap.skills.agility = { level: 20, xp: 4470 }; return snap; };
  const main = planRoute(at(mainAccount()), goal);
  assert.equal(agilityStep(main).title, "Train Agility to 30 (35 with a boost)");
  assert.match(main.steps.find((s) => s.key === "quest:Horror from the Deep").note, /With a boost: 35 Agility can be reached with a Summer pie \(\+5\) \(OSRS Wiki\)\./);
  const iron = planRoute(at(ironAccount()), goal);
  assert.equal(agilityStep(iron).title, "Train Agility to 35");
  assert.ok(!/With a boost/.test(iron.steps.find((s) => s.key === "quest:Horror from the Deep").note ?? ""));
});

test("quest cards: a quest goal says what it still needs, and a quest knows what it gives and opens", async () => {
  const { candidates, setQuestReqs, questDetails } = await import("../web/recommender.js");
  setQuestReqs(JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")));
  const snap = freshAccount();
  const goal = { id: "g", type: "quest", quest: "Dragon Slayer II" };
  const card = candidates(snap, [goal]).find((c) => c.id === "goal:g");
  assert.ok(card, "the quest goal has a card");
  assert.match(card.detail, /^Currently .*\. Needs /, "its detail lists what is missing, not only 'not started'");
  assert.ok(card.why.length >= 1);
  // What a quest gives and opens: from the wiki data and the hand tables.
  const regicide = questDetails("Regicide");
  assert.ok(regicide.opensContent.includes("Zulrah"), "Regicide opens Zulrah (CONTENT_REQS)");
  assert.ok(questDetails("Fairytale II - Cure a Queen").rewards.includes("Herblore"));
  assert.ok(questDetails("Druidic Ritual").unlocksSkills.includes("Herblore"));
  assert.ok(questDetails("Dragon Slayer I").opensQuests.length > 0, "quests that need it");
  assert.equal(questDetails("No such quest"), null);
});

// ---- League regions ----------------------------------------------------------------------------

test("league regions: nothing is restricted until regions are picked, then locked content drops out", async () => {
  const R = await import("../web/recommender.js");
  loadDropRates();
  const lg = sampleAccount("league");
  assert.deepEqual(lg.player.league.regions, ["Karamja", "Kandarin", "Morytania", "Asgarnia"], "the sample comes with its regions picked");
  delete lg.player.league.regions;
  const names = (snap) => new Set(R.candidates(snap, [], { content: { minigames: true, wilderness: true, clues: true } }).map((c) => c.meta?.page ?? c.meta?.monster ?? c.meta?.quest));
  // A league whose rules are known starts restricted to its always-open regions; one whose rules aren't
  // known restricts nothing until regions are picked; normal accounts never are.
  assert.deepEqual([...R.leagueRegions(lg).open], ["Varlamore"]);
  const mystery = { ...lg, player: { ...lg.player, league: { ...lg.player.league, name: "Some Future League" } } };
  assert.equal(R.leagueRegions(mystery), null);
  assert.deepEqual(R.regionHiddenContent(mystery), []);
  assert.deepEqual([...R.leagueRegions(R.withLeagueRegions(mystery, ["Kandarin"])).open], ["Kandarin"]);
  const main = sampleAccount("main");
  assert.equal(R.withLeagueRegions(main, ["Misthalin"]), main);
  assert.equal(R.withLeagueRegions(lg, null), lg);
  const open = names(R.withLeagueRegions(lg, R.leagueRegionList(lg)));
  // Demonic Pacts: Varlamore is always open, Misthalin doesn't exist.
  const m = R.withLeagueRegions(lg, ["Karamja", "Misthalin"]);
  assert.deepEqual(R.leagueRules(m).always, ["Varlamore"]);
  assert.ok(!R.leagueRegionList(m).includes("Misthalin"), "Demonic Pacts has no Misthalin");
  assert.deepEqual([...R.leagueRegions(m).open].sort(), ["Karamja", "Varlamore"], "a region the league doesn't have can't be picked");
  assert.notEqual(m, lg);
  assert.equal(lg.player.league.regions, undefined, "the original is untouched");
  // A quest needing every one of its regions, one finished for you by any of its auto regions, and a boss in any of its areas.
  assert.deepEqual(R.regionLock(m, { quest: "Haunted Mine" }), { missing: ["Morytania"], either: false });
  assert.deepEqual(R.regionLock(m, { quest: "Between a Rock..." }).missing.sort(), ["Asgarnia", "Fremennik", "Kandarin"]);
  assert.deepEqual(R.regionLock(R.withLeagueRegions(lg, ["Kandarin"]), { quest: "Cook's Assistant" }), null, "Kandarin finishes Cook's Assistant for you");
  assert.deepEqual(R.regionLock(m, { quest: "Cook's Assistant" }), { missing: ["Misthalin"], either: false });
  assert.deepEqual(R.regionLock(m, { page: "Zulrah" }), { missing: ["Tirannwn"], either: false });
  assert.equal(R.regionLock(R.withLeagueRegions(lg, ["Tirannwn"]), { page: "Zulrah" }), null);
  assert.deepEqual(R.regionBlock(m, { quest: "A Quest Not In The Index" }), [], "unindexed things stay open");
  assert.ok(R.regionHiddenContent(m).some((h) => h.content === "Zulrah" && h.regions[0] === "Tirannwn"));
  assert.ok(!names(m).has("Zulrah") && names(R.withLeagueRegions(lg, ["Tirannwn"])).has("Zulrah") === open.has("Zulrah"));
  // Every region of the league unlocked: only what needs Misthalin (which Demonic Pacts doesn't have) is out of reach.
  const everything = R.regionHiddenContent(R.withLeagueRegions(lg, R.leagueRegionList(lg)));
  assert.ok(everything.length > 0 && everything.every((h) => h.regions.length === 1 && h.regions[0] === "Misthalin"));
  // Another league's rules: Raging Echoes starts in Misthalin with Karamja free.
  const re = R.withLeagueRegions({ ...lg, player: { ...lg.player, league: { ...lg.player.league, name: "Raging Echoes League" } } }, []);
  assert.deepEqual([...R.leagueRegions(re).open].sort(), ["Karamja", "Misthalin"]);
  assert.equal(R.leagueRules(re).limit, 3);
});

test("league regions: the route names goals a region keeps you from finishing", async () => {
  const R = await import("../web/recommender.js");
  loadDropRates();
  const lg = R.withLeagueRegions(sampleAccount("league"), ["Karamja"]);
  const plan = R.planRoute(lg, [{ id: "h", type: "quest", quest: "Haunted Mine" }, { id: "g", type: "quest", quest: "Ghosts Ahoy" }]);
  const hm = plan.blocked.find((x) => x.title.includes("Haunted Mine"));
  assert.deepEqual(hm?.regions, ["Morytania"]);
  const ga = plan.blocked.find((x) => x.title.includes("Ghosts Ahoy"));
  assert.deepEqual(ga?.regions.sort(), ["Fremennik", "Morytania"]);
  assert.equal(ga?.either, true, "either region finishes Ghosts Ahoy");
  assert.deepEqual(plan.steps.find((s) => s.key === "quest:Haunted Mine")?.blocked, ["Morytania"]);
  // Unlock Morytania in the planner and both go away.
  const more = R.planRoute(R.withLeagueRegions(sampleAccount("league"), ["Karamja", "Morytania"]), [{ id: "h", type: "quest", quest: "Haunted Mine" }, { id: "g", type: "quest", quest: "Ghosts Ahoy" }]);
  assert.deepEqual(more.blocked, []);
  const mystery = sampleAccount("league");
  mystery.player.league.name = "Some Future League";
  assert.deepEqual(R.planRoute(mystery, [{ id: "h", type: "quest", quest: "Haunted Mine" }]).blocked, [], "unknown rules and no picks: nothing blocked");
});

test("league regions: the sample can play under any league's rules, or none", async () => {
  const R = await import("../web/recommender.js");
  loadDropRates();
  const lg = sampleAccount("league");
  assert.deepEqual(R.leagueRuleNames().sort(), ["Demonic Pacts League", "Raging Echoes League", "Trailblazer Reloaded League"]);
  const re = R.withLeagueRules(lg, "Raging Echoes League");
  assert.notEqual(re, lg);
  assert.equal(lg.player.league.name, "Demonic Pacts League", "the original is untouched");
  assert.ok(R.leagueRegionList(re).includes("Misthalin"), "Raging Echoes has Misthalin");
  assert.ok(R.leagueRegions(re).open.has("Misthalin"), "and starts in it");
  const custom = R.withLeagueRegions(R.withLeagueRules(lg, "Custom league"), ["Misthalin", "Varlamore"]);
  assert.deepEqual(R.leagueRegionList(custom).length, 11, "a custom league has every region");
  assert.deepEqual([...R.leagueRegions(custom).open].sort(), ["Misthalin", "Varlamore"]);
  assert.equal(R.withLeagueRules(sampleAccount("main"), "Raging Echoes League").player.league, undefined, "a normal account has no league");
});

// ---- Repeated item names ------------------------------------------------------------------

test("collection log: a name the log has many of is listed once, with how many", () => {
  const slot = (id, name, quantity = 0) => ({ id, name, quantity });
  const page = (items) => {
    const snap = clone(sampleAccount("iron"));
    snap.collectionLog.pages["My Notes"] = { ...snap.collectionLog.pages["My Notes"], items };
    return snap;
  };
  const details = (snap, goals = []) => Object.fromEntries(candidates(snap, goals, {}).map((c) => [c.id, c.detail]));
  const pages = Array.from({ length: 26 }, (_, i) => slot(900000 + i, "Ancient page"));

  const all = details(page(pages));
  assert.equal(all["clogpage:My Notes"], "0/26 slots. Missing: Ancient page ×26.");
  const family = Object.entries(all).find(([id]) => id.startsWith("clogfam:My Notes:"));
  assert.equal(family[1], "26 still missing from My Notes: Ancient page ×26");

  // Beside other items: the names shown count for all of their slots.
  const mixed = details(page([...pages.slice(0, 3), ...["Alpha", "Bravo", "Charlie", "Delta", "Echo"].map((n, i) => slot(910000 + i, n))]));
  assert.equal(mixed["clogpage:My Notes"], "0/8 slots. Missing: Ancient page ×3, Alpha, Bravo, Charlie and 2 more.");

  const goal = { id: "g", type: "family", page: "My Notes", family: "x", title: "Any Ancient page", items: pages.map((i) => i.name), itemIds: [] };
  const text = Object.values(details(page(pages), [goal])).filter((d) => d?.startsWith("Any one of"));
  assert.deepEqual(text, ["Any one of: Ancient page ×26"]);
});

test("Combat tab search: bosses and kinds of task", () => {
  const tasks = sampleAccount("main").combatAchievements.tasks;
  const ids = (list) => list.map((t) => t.id);
  const find = (text) => ids(caSearch(tasks, text).tasks);
  const kind = (n) => ids(tasks.filter((t) => t.type === n));
  assert.deepEqual(find(""), ids(tasks));
  for (const t of ["speed", "Speed tasks", " SPEED "]) assert.deepEqual(find(t), kind(6), t);
  for (const t of ["kc", "KC", "kill", "kills", "killcount", "kill count", "Kill Count tasks", "kill-count"]) assert.deepEqual(find(t), kind(3), t);
  assert.deepEqual(["stamina", "perfection", "mechanical", "restriction"].map(find), [1, 2, 4, 5].map(kind));
  assert.deepEqual(find("zulrah"), ids(tasks.filter((t) => t.monster === "Zulrah")));
  assert.deepEqual(find("nothing like this"), []);

  // A boss with the typed text in its name is found beside the kind, and short text finds only bosses.
  const made = [{ id: 1, monster: "Speedy Rat", type: 2 }, { id: 2, monster: "Zulrah", type: 6 }, { id: 3, monster: "Other", type: 3 }];
  assert.deepEqual(ids(caSearch(made, "speed").tasks), [1, 2]);
  assert.deepEqual(ids(caSearch(made, "sp").tasks), [1]);
  assert.deepEqual(ids(caSearch(made, "not tied").tasks), [3]);
  assert.deepEqual(caSearchOptions(made), ["Perfection tasks", "Kill Count tasks", "Speed tasks", "Speedy Rat", "Zulrah", "Tasks not tied to a boss"]);

  // An older profile without kinds: bosses still work, and the page can say why "speed" finds nothing.
  const old = made.map(({ type: _, ...t }) => t);
  assert.deepEqual(caSearch(old, "restriction"), { tasks: [], noKinds: true });
  assert.deepEqual(ids(caSearch(old, "zul").tasks), [2]);
  assert.deepEqual(caSearchOptions(old), ["Speedy Rat", "Zulrah", "Tasks not tied to a boss"]);
});

test("Combat tab points: out of all there are, and after the goals", () => {
  const task = (id, monster, tier, done = false) => ({ id, name: `T${id}`, monster, tier, done });
  const snap = { ...sampleAccount("main"), combatAchievements: {
    points: 5, thresholds: { Easy: 3, Medium: 8, Hard: 12, Elite: 21 },
    tasks: [task(1, "Zulrah", "Elite", true), task(2, "Zulrah", "Easy", true), task(3, "Zulrah", "Hard"), task(4, "Zulrah", "Hard"), task(5, "Vorkath", "Medium"), task(6, "Zulrah", "Grandmaster"), task(7, "Other", "Easy")],
  } };
  assert.equal(caPointsTotal(snap), 4 + 1 + 3 + 3 + 2 + 6 + 1);
  assert.equal(caPointsTotal({ combatAchievements: { points: 9, tasks: [task(1, "Zulrah", "Easy")] } }), null, "a short list");
  assert.equal(caPointsTotal({}), null);

  const one = { type: "catask", task: 3 }, tier = { type: "cabundle", monster: "Zulrah", tier: "Hard" }, boss = { type: "caboss", monster: "Zulrah", tier: "Elite" };
  const after = (...goals) => caPointsAfter(snap, goals);
  assert.deepEqual(after(one), { points: 8, tier: "Medium", next: { tier: "Hard", gap: 4 } });
  assert.equal(after(one, tier, boss).points, 11, "each task once, and not the finished ones");
  assert.equal(after(one, { type: "catask", task: 5 }).points, 10);
  assert.equal(after({ type: "caboss", monster: "Other", tier: "Easy" }).points, 6, "tasks not tied to a boss");
  for (const none of [[], [{ type: "catask", task: 1 }], [{ type: "skill", skill: "slayer", level: 99 }], [{ type: "ca", tier: "Easy" }]]) assert.equal(after(...none), null);

  // A reward tier is its points, with the tasks picked for it inside them and not on top.
  assert.deepEqual(after({ type: "ca", tier: "Hard" }), { points: 12, tier: "Hard", next: { tier: "Elite", gap: 9 } });
  assert.equal(after({ type: "ca", tier: "Hard" }, boss).points, 12);
  assert.equal(after({ type: "ca", tier: "Medium" }, boss).points, 11, "tasks past the tier still count");
  assert.equal(caPointsAfter({ combatAchievements: { points: 5, tasks: snap.combatAchievements.tasks } }, [{ type: "ca", tier: "Hard" }, one]).points, 8, "no thresholds in the profile");
});

test("since last time: a log, pets or tasks the plugin hadn't read yet aren't new", () => {
  const kinds = (now, prev) => sinceLast(now, prev).map((p) => `${p.kind} ${p.text}`);
  const snap = fullAccount();
  const none = (s) => { for (const p of Object.values(s.collectionLog.pages)) for (const i of p.items) i.quantity = 0; s.collectionLog.items = {}; return s; };
  const counts = (s, obtained, total = s.collectionLog.total) => { Object.assign(s.collectionLog, { obtained, total }); return s; };

  // Uploaded before the game had sent the count: unknown, not 0.
  for (const early of [counts(clone(snap), 0, 0), counts(clone(snap), 0), none(counts(clone(snap), 0, 0))]) {
    assert.equal(compactProfile(early).clog, null);
    assert.deepEqual(kinds(snap, compactProfile(early)), []);
  }
  // Another PC, where the log was never opened: the count is right, and which items isn't known.
  const elsewhere = none(clone(snap));
  assert.equal(compactProfile(elsewhere).clog, snap.collectionLog.obtained);
  assert.equal(compactProfile(elsewhere).pets, null);
  assert.deepEqual(kinds(snap, compactProfile(elsewhere)), []);
  // Points without a task done: the tasks weren't read.
  const undone = clone(snap);
  for (const t of undone.combatAchievements.tasks) t.done = false;
  assert.deepEqual(kinds(snap, compactProfile(undone)), []);

  // A copy saved by the older website still holds the wrong zeros.
  const saved = { ...compactProfile(snap), clog: 0, pets: 0 };
  assert.deepEqual(kinds(snap, saved), []);
  assert.deepEqual(kinds(snap, { ...saved, caDone: 0 }), []);
});

test("since last time: an account that really had nothing logged still sees what it gained", () => {
  const snap = fullAccount();
  const fresh = clone(snap);
  for (const p of Object.values(fresh.collectionLog.pages)) for (const i of p.items) i.quantity = 0;
  Object.assign(fresh.collectionLog, { obtained: 0, items: {} });
  for (const s of Object.values(fresh.skills)) Object.assign(s, { level: 1, xp: 0 });
  const prev = compactProfile(fresh);
  assert.deepEqual([prev.clog, prev.pets], [0, 0]);
  const now = clone(fresh);
  const pet = now.collectionLog.pages["All Pets"].items[0];
  pet.quantity = 1;
  Object.assign(now.collectionLog, { obtained: 3, items: { [pet.id]: 1 } });
  assert.deepEqual(sinceLast(now, prev).map((p) => p.text), ["3 new log slots"], "one of three items seen: which pets there are isn't known");
  now.collectionLog.obtained = 2;
  assert.deepEqual(sinceLast(now, prev).map((p) => p.text), ["2 new log slots", "1 new pet"]);
});

test("since last time: Slayer tasks counted on another PC aren't new", () => {
  const before = fullAccount();
  before.syncedAt = 5_000;
  before.slayer = { ...before.slayer, tasksDone: 3, finished: [{ at: 4_000, name: "Cows", size: 20 }] }; // the other PC
  const after = clone(before);
  after.syncedAt = 9_000;
  after.slayer.tasksDone = 51;
  after.slayer.finished = Array.from({ length: 20 }, (_, i) => ({ at: i < 19 ? 1_000 + i : 6_000, name: "Trolls", size: 1 }));
  const slayer = () => sinceLast(after, compactProfile(before)).find((p) => p.kind === "slayer")?.text;
  assert.equal(slayer(), "1 Slayer task");
  after.slayer.finished = after.slayer.finished.map((f) => ({ ...f, at: 6_000 }));
  assert.equal(slayer(), "48 Slayer tasks", "more than the list holds: the plugin's count");
});
