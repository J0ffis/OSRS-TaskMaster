// Guards that the site serves sensible data: no broken text on any suggestion, and profiles with
// impossible values are flagged instead of quietly trusted.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { candidates, profileIssues, slayerTask, xpForLevel, STYLE_EFFORT } from "../web/recommender.js";
import { CATEGORIES } from "../web/recommender.js";
import { loadDropRates, sampleAccount, sampleGoals, SAMPLE_IDS, fullAccount, FULL_GOALS } from "./test-account.mjs";

loadDropRates();
const clone = (x) => JSON.parse(JSON.stringify(x));
const ALL_CONTENT = { content: { minigames: true, wilderness: true, clues: true } };
const TIERS = [...Object.values(STYLE_EFFORT), "Challenge"];
// Text that only shows up when a value is missing or the wrong type. ("Infinity" isn't here: the
// Infinity robes are real. Numbers are checked with Number.isFinite instead.)
const BROKEN = /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/;

const ACCOUNTS = [...SAMPLE_IDS.map((id) => [`${id} sample`, sampleAccount(id), sampleGoals(id)]), ["full", fullAccount(), FULL_GOALS]];
for (const [name, snap, goals] of ACCOUNTS) {
  test(`every ${name} account suggestion reads cleanly and has sane numbers`, () => {
    const list = candidates(snap, goals, ALL_CONTENT);
    assert.ok(list.length > 20);
    for (const c of list) {
      for (const [field, text] of [["title", c.title], ["detail", c.detail], ["counter", c.counter], ...c.why.map((w) => ["why", w])]) {
        if (text == null) continue;
        assert.equal(typeof text, "string", `${c.id} ${field}`);
        assert.doesNotMatch(text, BROKEN, `${c.id} ${field}: "${text}"`);
      }
      assert.ok(c.title.trim(), `${c.id} has a title`);
      assert.ok(TIERS.includes(c.effort), `${c.id} tier ${c.effort}`);
      assert.ok(c.category in CATEGORIES || c.category === "goals", `${c.id} category ${c.category}`);
      if (c.progress != null) assert.ok(c.progress >= 0 && c.progress <= 1, `${c.id} progress ${c.progress}`);
      assert.ok(Number.isFinite(c.score ?? 0), `${c.id} score`);
    }
  });
}

// The standing rule for numbers shown to players: a time says where it comes from, the OSRS Wiki
// (drop rates, money making guides' kill rates, training guides), the player's own pace (timed by
// the plugin) or TaskMaster's rough guess.
const TIME = /\b\d[\d,]*(?:–\d[\d,]*)?\s*(?:hours?|minutes?|min|h)\b|under an hour|under 5 minutes/;
const SOURCE = /OSRS Wiki|your pace|rough guess/;
test("every time shown on a card says where it comes from: the OSRS Wiki, your pace or a rough guess", () => {
  for (const [name, snap, goals] of ACCOUNTS) {
    let wiki = 0, guess = 0;
    for (const c of candidates(snap, goals, ALL_CONTENT)) {
      // The card's own lines (`why`), not its detail: a task's detail is the game's text ("in less
      // than 30 minutes").
      const texts = c.why.filter(Boolean);
      if (texts.some((t) => TIME.test(t))) assert.ok(texts.some((t) => SOURCE.test(t)), `${name}: ${c.id} shows a time without its source: ${texts.join(" | ")}`);
      // Log and pet cards carry an estimate for Fastest logs first, flagged when it's a guess.
      if (c.hours != null && (c.category === "clog" || c.category === "pets")) {
        assert.equal(typeof c.timeGuess, "boolean", `${name}: ${c.id} says whether its time is a guess`);
        c.timeGuess ? guess++ : wiki++;
      }
    }
    assert.ok(wiki > 0 && guess > 0, `${name}: some log times come from the wiki (${wiki}) and some are guesses (${guess})`);
    const slayer = slayerTask(snap, goals);
    if (slayer?.detail) assert.match(slayer.detail, SOURCE, `${name}: the Slayer card's time`);
  }
});

test("profile issues: none for real-shaped profiles", () => {
  for (const [name, snap] of ACCOUNTS) assert.deepEqual(profileIssues(snap), [], name);
  assert.deepEqual(profileIssues(null), []);
});

test("profile issues: impossible values are named", () => {
  const snap = clone(fullAccount());
  snap.skills.attack = { level: 120, xp: 1 };
  snap.skills.mining = { level: 50, xp: xpForLevel(70) };
  snap.killCounts = { ...snap.killCounts, Zulrah: -3 };
  snap.questPoints = -1;
  snap.combatAchievements.points += 10;
  snap.syncedAt = Date.now() + 7 * 864e5;
  const keys = profileIssues(snap).map((i) => i.key);
  assert.deepEqual(keys, ["skills", "combatAchievements", "killCounts", "questPoints", "syncedAt"]);
  const skills = profileIssues(snap)[0].text;
  assert.match(skills, /Attack level 120/);
  assert.match(skills, /Mining \(level 50 with/);
  for (const { text } of profileIssues(snap)) assert.doesNotMatch(text, /[:,][A-Za-z]/, `missing space after punctuation: ${text}`);
  // Short task lists: only "more ticked than possible" can be told.
  const short = clone(sampleAccount());
  for (const t of short.combatAchievements.tasks) t.done = true;
  short.combatAchievements.points = 0;
  assert.deepEqual(profileIssues(short).map((i) => i.key), ["combatAchievements"]);
});

test("profile issues: a profile taken before the game sent everything is flagged (kept out of the 8-hour history)", () => {
  // Quests not sent yet, quest points already in.
  const quests = clone(sampleAccount());
  for (const q of quests.quests) q.state = "NOT_STARTED";
  assert.deepEqual(profileIssues(quests).map((i) => i.key), ["quests"]);
  assert.match(profileIssues(quests)[0].text, /^\d+ quest points, but no quest finished$/);
  // The other way round: quests in, quest points not yet.
  const points = clone(sampleAccount());
  points.questPoints = 0;
  assert.deepEqual(profileIssues(points).map((i) => i.key), ["quests"]);
  assert.match(profileIssues(points)[0].text, /^No quest points, but \d+ finished quests that give some$/);
  // A brand-new account (no quest points, nothing finished) is fine.
  const fresh = clone(sampleAccount());
  fresh.questPoints = 0;
  for (const q of fresh.quests) q.state = "NOT_STARTED";
  assert.deepEqual(profileIssues(fresh), []);
});

test("profile issues: quest points must be what the finished quests give", () => {
  const issues = (snap) => profileIssues(snap).map((i) => i.text);
  // Some quests not in yet: the points are more than the finished ones give.
  const some = clone(sampleAccount());
  some.quests.filter((q) => q.state === "FINISHED").slice(0, 25).forEach((q) => { q.state = "NOT_STARTED"; });
  assert.match(issues(some)[0] ?? "", /^Quest points \(\d+\) don't match the quests marked finished \(\d+\)$/);
  // Points not all in yet: fewer than the finished quests give.
  const fewer = clone(sampleAccount());
  fewer.questPoints -= 1;
  assert.deepEqual(issues(fewer).length, 1);
  // Quests the profile doesn't list may be done (newer than the player's RuneLite): the points can
  // be over what the listed quests give, by up to what the unlisted ones give, and no more.
  const newer = clone(sampleAccount());
  const listed = new Set(newer.quests.map((q) => q.name));
  const wiki = JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8")).quests;
  const unlisted = Object.entries(wiki).reduce((n, [q, r]) => n + (listed.has(q) ? 0 : r.points ?? 0), 0);
  newer.questPoints += unlisted;
  assert.deepEqual(issues(newer), [], `${unlisted} points from quests the profile doesn't list`);
  newer.questPoints += 1;
  assert.equal(issues(newer).length, 1);
  // A short list (an old or trimmed profile) can't be checked exactly.
  const short = clone(sampleAccount());
  short.quests = short.quests.filter((q) => q.state === "FINISHED").slice(0, 20);
  assert.deepEqual(issues(short), []);
  // A finished quest the wiki snapshot doesn't know: its points are unknown, so no check.
  const unknown = clone(sampleAccount());
  unknown.quests.push({ name: "A quest from next week", state: "FINISHED" });
  unknown.questPoints += 4;
  assert.deepEqual(issues(unknown), []);
});

test("stale game data is reported, fresh data isn't", async () => {
  const { staleData, STALE_DAYS } = await import("./check-knowledge-base.mjs");
  const now = Date.parse("2027-06-01T00:00:00Z");
  assert.deepEqual(staleData({ Fresh: "2027-05-20" }, now), []);
  const [old, none] = staleData({ Old: "2027-01-01", Missing: undefined }, now);
  assert.match(old, /^Old is 151 days old\. Run scripts\/Update-GameData\.ps1/);
  assert.match(none, /no date recorded/);
  assert.equal(STALE_DAYS, 90);
});
