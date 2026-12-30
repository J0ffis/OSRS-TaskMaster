// Profiles with one thing wrong with each, as a hand-made upload or a damaged file could have:
// { what is wrong: profile }. Used by the website's tests (clean-profile.test.mjs) and the upload
// service's (sync/test/damaged.test.mjs), which must both get through all of them.

const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const fill = (n, value) => Object.fromEntries(many(n, (i) => [`Thing ${i}`, value]));
const deep = (n) => JSON.parse("[".repeat(n) + "]".repeat(n));

const DAMAGE = {
  "skills is a list": (p) => { p.skills = []; },
  "skills is empty": (p) => { p.skills = {}; },
  "a skill is null": (p) => { p.skills.attack = null; },
  "levels are text": (p) => { for (const k in p.skills) p.skills[k] = { level: "ninety", xp: {} }; },
  "quests is an object": (p) => { p.quests = { a: 1 }; },
  "quests holds nulls and numbers": (p) => { p.quests.splice(3, 2, null, 7, [], "x"); },
  "quests have no names": (p) => { p.quests = p.quests.map(({ state }) => ({ state })); },
  "a quest's name is a list": (p) => { p.quests[0].name = ["x"]; },
  "a quest's state is unknown": (p) => { p.quests[0].state = "HALF"; },
  "diaries is a list": (p) => { p.diaries = [1, 2]; },
  "a diary region is null": (p) => { p.diaries.Ardougne = null; },
  "combat achievements are text": (p) => { p.combatAchievements = "lots"; },
  "combat tasks is an object": (p) => { p.combatAchievements.tasks = { a: 1 }; },
  "combat tasks hold nulls": (p) => { p.combatAchievements.tasks.splice(0, 3, null, null, {}); },
  "combat tasks have no monster": (p) => { for (const t of p.combatAchievements.tasks) delete t.monster; },
  "combat reward tiers are missing": (p) => { p.combatAchievements.thresholds = null; },
  "the collection log is a number": (p) => { p.collectionLog = 5; },
  "log pages are null": (p) => { for (const k in p.collectionLog.pages) p.collectionLog.pages[k] = null; },
  "log pages have no items": (p) => { for (const k in p.collectionLog.pages) delete p.collectionLog.pages[k].items; },
  "log items are null": (p) => { for (const k in p.collectionLog.pages) p.collectionLog.pages[k].items = [null, null]; },
  "log categories are null": (p) => { p.collectionLog.categories = { Bosses: null }; },
  "kill counts are objects": (p) => { p.killCounts = { Zulrah: {}, Vorkath: null, Barrows: "9" }; },
  "the Slayer task is text": (p) => { p.slayer.task = "dragons"; },
  "the Slayer task's name is a list": (p) => { p.slayer.task.name = ["dragons"]; },
  "finished Slayer tasks are null": (p) => { p.slayer.finished = [null, 3]; },
  "pace is a list of nulls": (p) => { p.pace = { bosses: [null], slayer: { Hellhounds: null } }; },
  "the player's details are objects": (p) => { Object.assign(p.player, { combatLevel: {}, accountType: [] }); },
  "the league is text": (p) => { p.player.league = "yes"; },
  "supplies are a list": (p) => { p.supplies = [1]; },
  "league trophies hold nulls": (p) => { p.leagueTrophies = [null, { league: 5, tier: {} }]; },
  "dates are text": (p) => { p.syncedAt = "today"; p.questPoints = null; },
  "every section is null": (p) => { for (const k in p) if (!["player", "skills"].includes(k)) p[k] = null; },
  "a quest's name is 200,000 letters": (p) => { p.quests[0].name = "x".repeat(200_000); },
  "15,000 quests": (p) => { p.quests = many(15_000, (i) => ({ name: `Q${i}`, state: "FINISHED" })); p.combatAchievements = null; p.collectionLog = null; },
  "20,000 kill counts": (p) => { p.killCounts = fill(20_000, 1); p.combatAchievements = null; p.collectionLog = null; },
  "15,000 log pages": (p) => { p.collectionLog = { pages: fill(15_000, { items: [] }) }; p.combatAchievements = null; },
  "an unknown section 20,000 levels deep": (p) => { p.extra = deep(20_000); },
  "a known section 20,000 levels deep": (p) => { p.diaries = deep(20_000); },
};

/** Each of them, made from a good profile (which stays as it is). */
export const damaged = (good) => Object.entries(DAMAGE).map(([what, spoil]) => {
  const p = JSON.parse(JSON.stringify(good));
  spoil(p);
  return [what, p];
});

/** JSON.stringify gives up on the deepest ones, so they are written by hand. */
export const toText = (p) => `{${Object.entries(p).map(([k, v]) => `${JSON.stringify(k)}:${Array.isArray(v) && Array.isArray(v[0]) ? "[".repeat(20_000) + "]".repeat(20_000) : JSON.stringify(v)}`).join(",")}}`;
