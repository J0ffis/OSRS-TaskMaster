// What a profile may hold, part by part. Anyone can upload or paste anything, so whatever has the
// wrong shape, is absurdly big or isn't something the plugin sends is taken out and the rest kept:
// one damaged part never stops a profile from opening. The upload service uses this on every upload
// (sync/src/index.js) and the website on every profile it is given (ui/data.js, ui/import.js).
//
// Values of the right kind that can't be true (level 150) stay: the page says so (profileIssues in
// recommender.js). A new section or field in the plugin's profile has to be added here as well.
//
// It changes the profile it is given instead of making a copy, because it runs inside an upload.

const MAX_TEXT = 500, MAX_KEY = 100;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Each check says whether to keep a value, after cleaning inside it.
const num = (v) => Number.isFinite(v);
const flag = (v) => typeof v === "boolean";
const text = (v) => typeof v === "string" && v.length <= MAX_TEXT;
const oneOf = (...all) => (v) => all.includes(v);

/** An object with these fields only. One of `needs` missing or wrong: the whole object goes. */
const shape = (fields, needs = []) => {
  const checks = Object.assign(Object.create(null), fields); // so "constructor" isn't a field
  return (v) => {
    if (!isObject(v)) return false;
    for (const k in v) {
      const check = checks[k];
      if (check === undefined || !check(v[k])) delete v[k];
    }
    for (const k of needs) if (v[k] === undefined) return false;
    return true;
  };
};
/** An object with any names, up to `max` of them, and one kind of value. */
const named = (check, max) => (v) => {
  if (!isObject(v)) return false;
  let n = 0;
  for (const k in v) {
    if (n < max && k.length <= MAX_KEY && k !== "__proto__" && check(v[k])) n++;
    else delete v[k];
  }
  return true;
};
/** A list of up to `max`; what fails the check is left out. */
const list = (check, max) => (v) => {
  if (!Array.isArray(v)) return false;
  let n = 0;
  for (const x of v) if (n < max && check(x)) v[n++] = x;
  v.length = n;
  return true;
};

const pace = named(shape({ perHour: num, kills: num, day: text }, ["perHour", "kills"]), 1_000);
const PROFILE = shape({
  schema: num, syncedAt: num, sample: flag, questPoints: num,
  player: shape({
    name: text, combatLevel: num, accountType: text,
    league: shape({ name: text, xpMultiplier: num, points: num, regions: list(text, 30) }),
  }),
  skills: named(shape({ level: num, xp: num }, ["level"]), 60),
  quests: list(shape({ name: text, state: oneOf("FINISHED", "IN_PROGRESS", "NOT_STARTED") }, ["name", "state"]), 1_000),
  diaries: named(named(flag, 10), 50),
  diaryStarted: named(flag, 50),
  combatAchievements: shape({
    points: num,
    thresholds: named(num, 20),
    tasks: list(shape({
      id: num, name: text, description: text, type: num, monster: text, done: flag,
      tier: oneOf("Easy", "Medium", "Hard", "Elite", "Master", "Grandmaster"),
    }, ["id", "name", "monster", "tier"]), 3_000),
  }),
  collectionLog: shape({
    obtained: num, total: num,
    categories: named(shape({ obtained: num, total: num }, ["obtained", "total"]), 50),
    pages: named(shape({ tab: text, items: list(shape({ id: num, name: text, quantity: num }, ["id", "name"]), 1_000) }, ["items"]), 1_000),
    items: named(num, 10_000),
  }),
  killCounts: named(num, 3_000),
  pace: shape({ bosses: pace, slayer: pace }),
  slayer: shape({
    points: num, streak: num, tasksDone: num, masterId: num,
    finished: list(shape({ at: num, name: text, size: num }, ["at"]), 200),
    task: shape({ name: text, boss: flag, remaining: num, initial: num, location: text, wilderness: flag }),
    storage: shape({ unlocked: flag, raw: num, masterId: num, bossId: num, name: text, amount: num }),
  }),
  supplies: shape({ asOf: num, counts: named(num, 1_000) }, ["asOf", "counts"]),
  leagueTrophies: list(shape({ league: text, tier: text }, ["league", "tier"]), 100),
});

/** The same profile without its bad parts. Anything that isn't an object comes back as it is. */
export function cleanProfile(profile) {
  if (!isObject(profile)) return profile;
  const { skills } = profile;
  PROFILE(profile);
  if (skills && !profile.skills) profile.skills = {}; // damaged, not missing: still a profile
  return profile;
}
