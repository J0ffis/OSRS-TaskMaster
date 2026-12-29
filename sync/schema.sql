-- OSRS TaskMaster sync service: one row per uploaded profile.
-- id          : public-safe profile id, derived from the player's secret upload key
-- edit_hash   : SHA-256 of the edit token (lets the website save goals); the token itself is never stored
-- account_tag : SHA-256 of the plugin's one-way account tag (never the account hash); only used to settle who may show a name publicly
-- name_key    : lower-case player name, for public lookups
CREATE TABLE IF NOT EXISTS profiles (
  id          TEXT PRIMARY KEY,
  edit_hash   TEXT NOT NULL,
  account_tag TEXT,
  name        TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  public      INTEGER NOT NULL DEFAULT 0,
  profile     TEXT NOT NULL,
  goals       TEXT NOT NULL DEFAULT '[]',
  picks       TEXT,              -- the website's latest suggestions, shown in the RuneLite panel
  picks_at    INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS profiles_public_name ON profiles (name_key) WHERE public = 1;

-- The opt-in hiscores: one row per profile that has ever joined.
-- joined : the player has the "Join the hiscores" setting on (points are only counted while they do)
-- listed : shown on the hiscores (joined, and no other account holds the name)
-- pts, tasks : totals of hiscore_tasks, kept here so the list can be sorted
CREATE TABLE IF NOT EXISTS hiscores (
  id       TEXT PRIMARY KEY,
  name_key TEXT NOT NULL,
  joined   INTEGER NOT NULL DEFAULT 0,
  listed   INTEGER NOT NULL DEFAULT 0,
  pts      INTEGER NOT NULL DEFAULT 0,
  tasks    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS hiscores_listed_name ON hiscores (name_key) WHERE listed = 1;
CREATE INDEX IF NOT EXISTS hiscores_listed_pts ON hiscores (pts) WHERE listed = 1;
CREATE INDEX IF NOT EXISTS hiscores_listed_tasks ON hiscores (tasks) WHERE listed = 1;

-- Which tasks a profile has been given points for, so none counts twice. No times are kept.
-- pts 0: already done before it could count (never counts later).
CREATE TABLE IF NOT EXISTS hiscore_tasks (
  id   TEXT NOT NULL,
  task TEXT NOT NULL,
  pts  INTEGER NOT NULL,
  PRIMARY KEY (id, task)
) WITHOUT ROWID;

-- The hiscores' All-time tab: quests, diaries, combat tasks and collection log ranks a player has
-- done, whenever that was, plus the tasks in hiscore_tasks, each once (src/alltime.js). One row per profile that
-- has joined. Whether it shows is hiscores.listed. A table of its own, because this file can only
-- add tables to a database that already has the others.
CREATE TABLE IF NOT EXISTS hiscore_alltime (
  id    TEXT PRIMARY KEY,
  pts   INTEGER NOT NULL DEFAULT 0,
  tasks INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS hiscore_alltime_pts ON hiscore_alltime (pts);
