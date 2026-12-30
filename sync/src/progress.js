// What a profile shows finished, as the small lookups the hiscores ask (tasks.js, alltime.js). Read from
// an uploaded profile, or for the one stored before it, picked out by the database: reading that whole
// profile again would cost more than everything else an upload does.

/** Each part of an uploaded profile: worked out once, when first asked for. An odd or missing part is empty. */
const READ = {
  skills: (p) => (p.skills && typeof p.skills === "object" ? p.skills : {}),
  quests: (p) => new Set(list(p.quests).filter((q) => q?.state === "FINISHED").map((q) => q.name)),
  diaries: (p) => (p.diaries && typeof p.diaries === "object" ? p.diaries : {}),
  combat: (p) => new Set(list(p.combatAchievements?.tasks).filter((t) => t?.done === true && Number.isInteger(t.id)).map((t) => t.id)),
  tiers: (p) => p.combatAchievements?.thresholds ?? {},
  owned: (p) => {
    const ids = new Set();
    for (const page of Object.values(p.collectionLog?.pages ?? {})) for (const i of list(page?.items)) if (i?.quantity > 0) ids.add(i.id);
    for (const [id, n] of Object.entries(p.collectionLog?.items ?? {})) if (n > 0) ids.add(Number(id));
    return ids;
  },
  logged: (p) => p.collectionLog?.obtained ?? 0,
};
const list = (v) => (Array.isArray(v) ? v : []);

/** The same parts of a stored profile, in SQL. The CASEs keep a part of the wrong kind from being an error. */
const each = (path, kind = "array") => `json_each(CASE json_type(profile, '${path}') WHEN '${kind}' THEN profile ELSE '{}' END, '${path}')`;
const object = (path) => `CASE json_type(profile, '${path}') WHEN 'object' THEN json_extract(profile, '${path}') END`;
const STORED = {
  skills: object("$.skills"),
  quests: `(SELECT json_group_array(json_extract(value, '$.name')) FROM ${each("$.quests")} WHERE CASE type WHEN 'object' THEN json_extract(value, '$.state') = 'FINISHED' END)`,
  diaries: object("$.diaries"),
  combat: `(SELECT json_group_array(json_extract(value, '$.id')) FROM ${each("$.combatAchievements.tasks")} WHERE CASE type WHEN 'object' THEN json_type(value, '$.done') = 'true' END)`,
  tiers: object("$.combatAchievements.thresholds"),
  owned: `(SELECT json_group_array(id) FROM (
    SELECT CAST(key AS INTEGER) AS id FROM ${each("$.collectionLog.items", "object")} WHERE type IN ('integer', 'real') AND value > 0
    UNION SELECT CASE i.type WHEN 'object' THEN json_extract(i.value, '$.id') END
      FROM ${each("$.collectionLog.pages", "object")} p, json_each(CASE p.type WHEN 'object' THEN p.value ELSE '{}' END, '$.items') i
      WHERE CASE i.type WHEN 'object' THEN json_extract(i.value, '$.quantity') > 0 END))`,
  logged: "json_extract(profile, '$.collectionLog.obtained')",
};
const SETS = ["quests", "combat", "owned"];

/** Which parts say whether a task of each kind is done. */
const NEEDS = {
  lvl: ["skills"], xp: ["skills"], quest: ["quests"], diary: ["diaries"], ca: ["combat"], cabundle: ["combat"],
  catier: ["combat", "tiers"], clog: ["owned"], clogpage: ["owned"], clogrank: ["logged"],
};

/** The parts as an object with a value per name, each made by `make(name)` the first time it's read. */
function lazy(make) {
  const parts = {};
  for (const name of Object.keys(READ)) {
    Object.defineProperty(parts, name, { configurable: true, get() {
      const value = make(name);
      Object.defineProperty(parts, name, { value });
      return value;
    } });
  }
  return parts;
}

/** The progress in an uploaded profile. */
export const progressOf = (profile) => lazy((name) => {
  try { return READ[name](profile ?? {}); } catch { return READ[name]({}); }
});

/** The progress the profile stored for `id` shows, as far as the tasks `keys` need it. */
export async function storedProgress(env, id, keys) {
  const names = [...new Set([...keys].flatMap((k) => NEEDS[k.slice(0, k.indexOf(":"))] ?? []))];
  const row = names.length ? await env.DB.prepare(`SELECT ${names.map((n) => `${STORED[n]} AS ${n}`).join(", ")} FROM profiles WHERE id = ?`).bind(id).first() : null;
  return lazy((name) => {
    if (row?.[name] == null) return READ[name]({});
    if (name === "logged") return row[name];
    const value = JSON.parse(row[name]);
    return SETS.includes(name) ? new Set(value) : value;
  });
}
