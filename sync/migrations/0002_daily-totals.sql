-- One row of totals a day, for the owner's usage page (src/daily.js). Only numbers: nothing in it is about one
-- player, and nothing can be worked back to one. Kept for good.
-- day     : the UTC day the row was saved, "2027-01-02"
-- total   : profiles there were then
-- new, uploaded : profiles made, and profiles uploaded to, in the 24 hours before
-- listed  : players shown on the hiscores then
CREATE TABLE IF NOT EXISTS daily_totals (
  day      TEXT PRIMARY KEY,
  total    INTEGER NOT NULL,
  new      INTEGER NOT NULL,
  uploaded INTEGER NOT NULL,
  listed   INTEGER NOT NULL
) WITHOUT ROWID;
