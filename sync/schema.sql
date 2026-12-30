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
-- For the clean-up of profiles nobody has uploaded to for three months (src/cleanup.js).
CREATE INDEX IF NOT EXISTS profiles_updated ON profiles (updated_at);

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

-- What the hiscores need from a profile that the three-month clean-up deleted (src/cleanup.js), so the
-- player stays listed: the name as they write it, and what the public-name rule looks at. Only for
-- listed players without a profile: everyone else's name comes from their profile.
CREATE TABLE IF NOT EXISTS hiscore_names (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  account_tag TEXT,
  updated_at  INTEGER NOT NULL
);

-- Names a profile may not show, after a report (scripts/remove-public.mjs --block): not publicly, and not
-- on the hiscores. The account tag is there so a new key for the same account doesn't get round it.
-- Kept through link resets, the clean-up and Delete my uploaded data; only --unblock removes a row.
CREATE TABLE IF NOT EXISTS name_blocks (
  id          TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  account_tag TEXT,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (name_key, id)
) WITHOUT ROWID;

-- How many new profiles each network made this hour (src/limits.js). net is a hash that changes every
-- hour, never an address; rows are deleted when their hour is over.
CREATE TABLE IF NOT EXISTS new_profiles (
  net  TEXT PRIMARY KEY,
  n    INTEGER NOT NULL,
  ends INTEGER NOT NULL
);

-- Uploads from players on the hiscores whose levels or XP can't be right (src/plausible.js): the last reason
-- ("level" or "xp-down") and how many there were. They change nothing on the hiscores. To be looked at by hand
-- (README.md, "Uploads that can't be right"); goes with the profile.
CREATE TABLE IF NOT EXISTS upload_flags (
  id     TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  n      INTEGER NOT NULL DEFAULT 1
);

-- When the service last did something it does by itself: 'cleanup' is the hourly clean-up (src/cleanup.js),
-- which GET /v1/health looks at. Starts at the time the table was made, so the first hour isn't a fault.
CREATE TABLE IF NOT EXISTS service_times (
  what TEXT PRIMARY KEY,
  at   INTEGER NOT NULL
);
INSERT OR IGNORE INTO service_times (what, at) VALUES ('cleanup', CAST(strftime('%s', 'now') AS INTEGER) * 1000);
