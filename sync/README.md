# OSRS TaskMaster sync service

The optional **Automatic upload** service: a Cloudflare Worker with a D1 (SQLite) database.
Players switch it on in the RuneLite plugin; the website then loads their latest profile and
goals from a link, on any browser. Copy and paste keeps working for everyone else.

## How it works

- The plugin creates one random **upload key** per OSRS account and keeps it in that account's
  RuneLite profile. It's never shown or sent anywhere except as the upload's `Authorization`.
- From the key, the plugin, this service and the website all derive:
  - a **profile id**: the read-only link `…/#id=<id>`, safe to share;
  - an **edit token**: only in the link the plugin's *Open website* button opens, so the owner
    can save goals. The website keeps it in that browser and strips it from the address bar.
- The database stores the profile, the goals, a SHA-256 of the edit token and a SHA-256 of the
  RuneLite account hash (used only so two accounts can't show the same name publicly).
  It never stores the upload key, and the service doesn't log or store IP addresses. The one thing kept
  that comes from an address is a scrambled code, made when a key uploads for the first time, to limit
  new profiles to 5 an hour per network (`src/limits.js`): a hash made with the `ADMIN_TOKEN` secret,
  different every hour and deleted within an hour of that hour's end. Without that secret set, someone
  with the database could work the address out by trying them all, so keep it set.
- **Three months without an upload** and the profile, goals and picks are deleted, public or not
  (`src/cleanup.js`, run every hour by the cron in `wrangler.toml`; 92 days, so never sooner than three
  calendar months). The hiscores record is kept for good: the player stays on the lists, without a link,
  and `hiscore_names` keeps the name and account tag that needs. If they upload again they carry on
  with the same points; if another account has taken the name meanwhile (see the 30 days below), the
  points still count and they are listed again once it's free. Only *Delete my uploaded data* removes the record.
- **Public profiles** (the plugin's *Show my profile publicly*) can be looked up by name. A name
  stays with the account that holds it until that account hasn't uploaded for 30 days. The name
  lookup returns the profile id, so switching *Show my profile publicly* off stops lookups but
  doesn't revoke an id someone already has; *Reset my links* does.
- **Automatic upload switched off:** the plugin sends `POST /v1/profile/off` once. The profile stops being
  public and its bank counts go, with what they left in the goals and picks. Private links keep
  working, and the player stays on the hiscores without a link unless *Join the hiscores* is off as well
  (`{ hiscore: false }`: the name comes off, the points stay). It never creates anything and doesn't
  count as an upload, so the three months still run from the last one.
- **League trophies:** visitors are only sent the leagues the owner chose to show (`view.leagueBadges`).
- **Damaged profiles.** Anyone can write their own upload, so only what the plugin sends is kept, part by
  part (`web/clean-profile.js`, which the website uses too): a section or entry of the wrong kind, far too
  big or unknown is dropped and the rest stored. A new field in the plugin's profile has to be added there
  first. `player.world`, which older plugins sent, goes the same way: it would show where a player is to
  anyone with their link.
- **Who can change what:** only a request with the edit token can change goals or picks; anyone
  else gets 403, and the website shows such visitors a *View only* page: the owner's own view
  (grind style, category filters, opt-in content, the suggestions they hid with *Not for me*, their showcase,
  saved as `view` with the picks) with no tiers, Shuffle, Swap, filters or goal controls. Owners
  can preview it with *See it as others do*. The owner's
  *Copy share link* (in the plugin and on the website) only ever contains the id.
- **What visitors don't get:** `GET /v1/profile/:id` leaves out `slayer.finished` (when each Slayer
  task was finished, which would show when a player is online) unless the request carries the
  edit token (the owner's own page sends it). The count (`tasksDone`) stays. The last-upload time
  stays too: "Uploaded 3 h ago" is what a share link is for.
- **The owner's link is a secret:** it contains the edit token, so it lands in that browser's
  history and in the browser's saved links (the website removes it from the address bar). On a
  shared computer use *Forget* on the site; if the link was shared or left behind, *Reset my links*
  in the plugin kills it.
- **Reset my links** in the plugin revokes a leaked owner link: the plugin makes a new key and
  `POST /v1/profile/rotate` moves the profile, goals and picks to the id and edit token derived
  from it. Every old link (the owner's and shared ones) then returns 404. Only the holder of the
  current key can do this, and the plugin pauses uploads meanwhile so the old id can't be
  recreated.
- **Supply counts (opt in).** A profile may carry `supplies: { asOf, counts: { item: n } }` (the plugin's
  "Include certain bank data within uploads"). The service keeps only plain whole counts (names up to
  60 characters, at most 400 items). They are owner-only: `FOR_VISITORS` leaves them out from share links and
  public profiles, as it does `slayer.finished`. They go with the profile on delete, and the plugin
  uploads straight away when the option is switched off so the stored copy is replaced (with Automatic
  upload switched off, the request above takes them out). Goals of type
  `supply` are saved like any other goal.
  What is made from the counts is owner-only too (`src/bank.js`): a "gather more" goal's starting count
  (`base`), the supply goals' rows in the picks, and the route planned with the counts. Without the edit
  token every reply leaves them out; `visitorRoute`, saved with the picks, is the route planned without
  the counts. The first upload without counts takes them out of what is stored as well, and a "gather
  more" goal then counts from the next bank visit. `npm run clear-bank-counts -- --local` (or `--remote`;
  add `--apply` to change anything) does the same for players who haven't uploaded since switching off.
- **Hiscores (opt in).** With *Join the hiscores* on in the plugin's settings, an upload carries
  `hiscore: true`. The service then checks the tasks TaskMaster listed for that player (the saved
  picks, route and goals) against the new profile (`src/tasks.js`). What each pays is worked out here
  (`src/worth.js`), from the service's own lists of quests, diaries, combat tasks and collection log slots
  and `web/points.js`: a task the game doesn't have pays nothing, and the points sent with one are ignored.
  Only a single log item, whose points depend on its drop rate, pays what was sent, up to the 75 an item can
  pay. So a new quest or task pays nothing until `scripts/Update-GameData.ps1` has added it and the service is
  deployed. One counts, once, if it's done now and the last upload showed it unfinished
  while the player had joined, so progress from before joining never counts. A collection log that the last
  upload hadn't read yet says nothing about what is new, so its items, pages and ranks don't count either
  (`logWasRead` in `src/progress.js`). The totals go back in
  the reply for the panel. `GET /v1/hiscores` lists names, points and task counts only, never an id
  or a time; only names with a public profile link to one. The name follows the public-name rule
  above (one account per name, across both).
  The **All-time** tab (`by=alltime`) is the full total (`src/alltime.js`): every finished quest and
  miniquest, diary tier, combat task, combat reward tier and collection log rank in the uploaded
  profile, whenever it was done, plus every task that paid points above. A task in both counts once,
  at the higher points, so All-time is never below Points. Recipe for Disaster
  counts once, as the whole quest, on every tab. From the profile, levels, XP and single log items, pets or pages don't count. Each joined upload
  works it out again, after its own new points, and writes it only when it changed (one row per
  player, `hiscore_alltime`). The other two tabs count only TaskMaster's tasks.
  The **hiscores badge** in a player's showcase saves only which list it shows (`view.showcase.hiscore`:
  `alltime`, `pts` or `tasks`). The rank and figures are added to the profile's reply (`hiscore`) while
  the player is listed, so they can't be made up in the browser. Finding a rank reads a row for each
  player above, so a profile comes with that one list only; the owner's picker asks for all three.
  For visitors the badge links to the hiscores page at that player's row (`?by=alltime&player=Name`). League accounts can't join. Leaving takes the name off
  with the next upload (or `POST /v1/profile/off`) and keeps the points; *Delete my uploaded data* removes them. Like profiles,
  **hiscores aren't verified**: someone who writes their own uploads can claim to have finished any real task.
- **Uploads that can't be right.** For a player on the hiscores, a level that doesn't match its XP, or less
  XP than the upload before, can't happen in the game (`src/plausible.js`). Such an upload is accepted and
  shown as usual, but changes no points, says so in the panel, and is noted in `upload_flags`. A game
  rollback does the same to a real player, once: the next upload counts again, except tasks that were already
  finished in the flagged one. The owner's usage page says how many players are flagged. To see who, from
  `sync/`: `npx wrangler d1 execute taskmaster --remote --command "SELECT p.name, f.reason, f.n FROM upload_flags f JOIN profiles p ON p.id = f.id ORDER BY f.n DESC"`.
- **Delete my uploaded data** in the plugin deletes the row, switches uploads off and retires
  the key, so old links stop working.

| Request | Who | What |
|---|---|---|
| `GET /v1` | anyone | that the service runs, and the commit it was deployed from (`commit`) |
| `GET /v1/health` | the regular check | `200` when the database answers and the hourly clean-up ran in the last 3 hours, else `503`; nothing about players |
| `PUT /v1/profile` | plugin (`Authorization: Bearer <key>`) | upload `{ profile, public, hiscore, account }` |
| `DELETE /v1/profile` | plugin (`Authorization: Bearer <key>`) | delete everything for this key |
| `POST /v1/profile/rotate` | plugin (`Authorization: Bearer <old key>`) | `{ newKey }`: move everything to the new key; old links stop working |
| `POST /v1/profile/off` | plugin (`Authorization: Bearer <key>`) | `{ hiscore }`: Automatic upload was switched off; replies `{ found, listed }` |
| `GET /v1/profile/:id` | website | profile + goals, and a `mark`; with `?known=<mark>` only `{ unchanged: true }` if nothing changed since |
| `GET /v1/public/:name` | website | the same, for public profiles |
| `GET /v1/hiscores?by=pts&page=1` | website | the hiscores, 25 a page; `by=tasks` ranks by tasks done, `by=alltime` by all-time points. `player=Name` gives the page that player is on (`player` in the reply: their name, or null and page 1 when they aren't on that list) |
| `GET /v1/hiscores/:id` | website (`X-Edit-Token`) | the owner's own rank on each list, for the showcase's badge picker |
| `PUT /v1/goals/:id` | website (`X-Edit-Token`) | replace the goals list; with `{ goals, known }`, goals added elsewhere since the page loaded are kept |
| `POST /v1/goals/:id` | plugin (`X-Edit-Token`) | `{ pick }`: add the goal that saved pick carries (the panel's *Make it a goal*) |
| `PUT /v1/picks/:id` | website (`X-Edit-Token`) | save its current top picks per tier, the pinned route and the owner's view |
| `GET /v1/picks/:id` | plugin | those picks, the route and the goals, for the panel's *Your next grinds* and *Your route*, and the in-game "completed" alerts. The plugin sends its `X-Edit-Token`; without it, anything made from bank counts is left out |

**Why picks come from the website:** the recommendation engine (`web/recommender.js`) needs about
9–12 ms of CPU per run (≈ 30 ms cold), over the free Workers plan's 10 ms per request. So the
owner's browser works the suggestions out and saves the top 15 per tier (5 Challenge, plus a `Clog` list of up to 15 log and pet picks while
"Fastest logs first" is on); the plugin
only displays them. Picks follow the site's filters and goals and refresh whenever the owner
opens the website. Running the engine here instead would need the $5/month Workers Paid plan.

**Goals from the panel:** each saved pick carries the goal the website's *Make it a goal* would
build for it. The plugin derives the edit token from its key and sends only the pick's id, so the
service adds exactly that website-made goal (never one the plugin built). The website sends
`known` (every goal id it has seen) when saving, so a page left open can't wipe a goal the panel
added meanwhile.

**The pinned route:** when the owner pins a route in the website's route planner, the picks
also carry `route` (its next 30 steps with titles, times, which goals they're for and other
needs, plus steps done and total) for the panel, and `view.route` (the goal ids and step keys)
so visitors of a share link see the same route, planned in their browser from the owner's goals.

Limits: profiles up to 600 KB (about twice the largest a real one gets, 297 KB when measured on 2026-12-29 with everything filled in), 200 goals, 15 picks per tier (fields trimmed to what the panel shows, plus each pick's goal up to 1.5 KB), a route of up to 30 steps, picks 160 KB in all, uploads at most every 30 seconds per key (a sooner one gets `429` with `Retry-After`, and the plugin sends it again then), 5 new profiles an hour per network (a key with neither a profile nor a hiscores record; the `429` says `reason: "new-profiles"` and `Retry-After` is up to an hour, which the plugin waits out and explains), uploads at most 60 a minute per network, calls with a profile id 120 a minute for reading and 120 for saving, name lookups, hiscore pages, deletes and link resets at most 20 a minute each per network (`429` with `Retry-After` after that; counted by Cloudflare's rate limiting binding, `[[ratelimits]]` in `wrangler.toml`, and the address isn't stored). A network is an IPv4 address, or the /64 an IPv6 connection gets. Browsers
only from the sites in `ALLOWED_ORIGINS`, and no wealth data. `wrangler.toml` lists only the live
website, since that's what gets deployed. `npm run dev` and `Local-TaskMaster Testing.bat` add the local
test sites with `--var` (`test/config.test.mjs` checks both).

## The two launchers

There are two ways to run the whole thing from the project folder, and no others:

- **`Start TaskMaster.bat`**: this folder's plugin against the **real** service and the published
  website (see
  [Against the real service](#against-the-real-service-start-taskmasterbat)).
- **`Local-TaskMaster Testing.bat`**: the same against a service and database on your own PC
  (see [Try it on your PC](#try-it-on-your-pc-local-testing)).

## Try it on your PC (local testing)

Double-click **`Local-TaskMaster Testing.bat`** in the project folder. It starts this service
(http://127.0.0.1:8789, local database in `sync/.wrangler`), the project's website
(http://127.0.0.1:8790, served like GitHub Pages) and RuneLite with the project's plugin, set
for that run only to upload to this service and open this website, with Automatic upload on.
There's nothing to set in RuneLite. Closing RuneLite stops everything. Nothing leaves your PC and
no Cloudflare account is needed. The first run offers to download a private copy of Node.js if
there isn't one (into `%LOCALAPPDATA%\Programs\node`) and installs the service's tools with npm.

- `Local-TaskMaster Testing.bat -Reset` starts with an empty local database.
- `Local-TaskMaster Testing.bat -NoRuneLite` starts only the service and the website.
- `npm run sample-hiscores` (in `sync/`) puts 60 made-up players on the local hiscores, and
  `npm run sample-hiscores:clear` takes them off again. It works while the service runs, leaves your
  own test uploads alone, and can only change the local database (`scripts/sample-hiscores.mjs`).

The run-only settings are `-PuploadServer` and `-Pwebsite` on `gradlew run`, which the plugin
reads as the `osrstaskmaster.uploadServer` and `osrstaskmaster.website` system properties. Saved
settings aren't changed, so everyday RuneLite never uploads to the test service, and a local test
run never uploads to the real one. Switching Automatic upload in the settings during a test run
(or *Delete my uploaded data*) turns the run's upload off as usual.

## Against the real service (Start TaskMaster.bat)

Double-click **`Start TaskMaster.bat`**. It checks the real service (`DEFAULT_UPLOAD_SERVER` in the
plugin) answers, then starts RuneLite with the plugin set for that run only to upload **straight
to the real service** with Automatic upload on. The panel's **Open website** opens the published
website (`DEFAULT_WEBSITE`, https://tasks.taskmasterhq.app/), which the service allows in
`ALLOWED_ORIGINS`. Nothing runs on the PC besides RuneLite (Java only; no Node.js). What's
uploaded is real; *Delete my uploaded data* removes it. If the service doesn't answer, the launcher
offers to carry on without Automatic upload (copy and paste).

A website change only shows up there once it's published (a pull request merged into `main`). To try a website
change first, use `Local-TaskMaster Testing.bat`, which serves this folder's `web/` against a
local service.

## Run it locally (by hand)

Needs Node.js (a portable copy lives in `%LOCALAPPDATA%\Programs\node`):

```powershell
$env:Path = "$env:LOCALAPPDATA\Programs\node;$env:Path"
cd sync
npm install
npm run test:local # end-to-end tests against a throwaway copy (empty database in a temp folder)
npm run db:local   # create the local database (once)
npm run dev        # http://127.0.0.1:8789
npm test           # in a second terminal: end-to-end tests against the running service
```

`npm run test:local` (`test/with-service.mjs`) starts its own service on a free port with the
settings that get deployed, runs the tests, then stops it and deletes its database, so the test
uploads in `.wrangler/state` aren't touched. CI runs the same command
(`.github/workflows/upload-service.yml`). `npm test` on its own writes test profiles into the
database of whichever service it reaches.

`package.json` approves the setup scripts of `esbuild` and `workerd` (wrangler's bundler and
local runtime) at their exact versions (`allowScripts`, newer npm). After updating wrangler,
npm lists any new versions; approve them with `npm install-scripts approve esbuild workerd`.

Pages opened from this PC (`127.0.0.1`/`localhost`) use the local service automatically
(`web/config.js`). To test the plugin against it, use `Local-TaskMaster Testing.bat`: the plugin's upload
address is fixed, and only RuneLite's developer mode (which that launcher uses) can point it at
`http://127.0.0.1:8789`.

## Usage numbers (owner only)

`GET /v1/admin/stats` returns counts only: profiles uploaded, new and active in the last 1/7/30
days, how many came back after a day, how many have saved goals, have used the website, or are
public, and a 30-day (UTC) series; how many have joined and are listed on the hiscores, and how many names
are blocked; the live commit, the last clean-up, and how full the database is against the free plan's
500 MB. No names, ids or profile contents.

`history` is the last 90 rows of `daily_totals`: once a day, on the first hourly run after midnight UTC,
`src/daily.js` saves how many profiles there are, how many were new or uploaded to in the 24 hours before,
and how many players are on the hiscores. Only those numbers are kept, for good. Days from before this was
deployed can't be filled in, and a day the cron never ran is missing. Everything else is computed when
asked for.

It needs the `ADMIN_TOKEN` secret as a bearer token and
doesn't exist (404) until that secret is set (16 characters or more). Rate limited like the other
unauthenticated calls.

```powershell
cd sync
npx wrangler secret put ADMIN_TOKEN     # paste a long random value; keep it in your password manager
```

Then open `https://tasks.taskmasterhq.app/admin.html` and enter the token (kept for that tab only).
It isn't linked from anywhere and is marked noindex. Locally (`npm run dev`) the token is
`local-admin-token-1234`, set by the dev script. Players who copy and paste never reach the
service, so they aren't counted.

## Removing a public profile

The service can't check that a profile belongs to the name on it (anyone can upload under any
name), so every public page and the hiscores page say it is unverified and give the private address
for reports, **reports@taskmasterhq.app** (`REPORT_EMAIL` in `web/config.js`). When a report comes in, take the profile off by hand:

```powershell
cd sync
npm run remove-public -- "Zezima"            # off the public name lookup and the hiscores; the owner's private links keep working
npm run remove-public -- "Zezima" --delete   # delete the profile, goals and picks as well
npm run remove-public -- "Zezima" --block    # off both, and whoever was showing it can't show it again
npm run remove-public -- "Zezima" --unblock  # they can again, from their next upload
```

Without `--block` the same player is back with their next upload if nobody else has the name by then,
so use it for a stolen name. It blocks only who is showing the name at that moment; a private profile
with the same name may be the real owner's. Add `--id <profile id>` (it prints them) to deal with one
profile, showing the name or not. The block (`name_blocks`: profile id, name, account tag, date) holds
through *Reset my links*, the three-month clean-up, *Delete my uploaded data* and a new key for the same
RuneLite account. Someone who writes their own uploads can still come back under a new made-up key and
account; block that one too. The blocked player's panel says the name was reported and where to write.

It acts on the deployed database (it needs `npx wrangler login` first). Add `--local` to try it
on the local test database. It prints the profiles it found for that name before it changes
anything, and only accepts a real player name (`scripts/remove-public.mjs`;
`test/api.test.mjs` runs it against a scratch database). Reply to the report when it's done. The
real owner can then claim the name by switching **Show my profile publicly** on.

## Go live (one-time)

1. Create a free Cloudflare account at https://dash.cloudflare.com/sign-up.
2. Sign wrangler in (opens your browser; you sign in yourself):
   ```powershell
   npx wrangler login
   ```
3. Create the database and copy the `database_id` it prints into `wrangler.toml`:
   ```powershell
   npx wrangler d1 create taskmaster
   npm run db:remote
   ```
4. Deploy:
   ```powershell
   npm run deploy
   ```
   `wrangler.toml` has a `routes` entry that puts the service on its own address,
   `https://sync.taskmasterhq.app` (the domain has to be in the same Cloudflare account;
   Cloudflare creates the DNS record and certificate on deploy). Without a `routes` entry it
   prints a `https://osrs-taskmaster-sync.<your-subdomain>.workers.dev` address instead.
5. If the address differs from the one in the project, update it everywhere and publish it (a pull request
   into `main`, which doesn't take direct pushes):
   - `web/config.js` → `SYNC_API`
   - `web/index.html` → `connect-src` in the Content-Security-Policy (`tests/site.test.mjs` checks it)
   - `plugin/.../TaskMasterConfig.java` → `DEFAULT_UPLOAD_SERVER`
6. Check it: open `<address>/v1` in a browser; it should say `"ok": true`, and `commit` the commit you deployed.

This was done on 2026-11-30: the service runs at `https://sync.taskmasterhq.app` and allows the
websites in `ALLOWED_ORIGINS` in `wrangler.toml`.

Redeploy with `npm run deploy` whenever anything in `src/` or the hiscores page changes. It first runs the
database steps the live database hasn't had yet (below), because the new code may need them, then deploys the service, then the hiscores page.
`scripts/deploy.mjs` tells the service its commit (with `+changes` when something wasn't committed), so
`https://sync.taskmasterhq.app/v1` always says what is live.

## Changing the database

Each change is a numbered file in `migrations/`, run once and in order (`scripts/migrate.mjs`, by `npm run deploy`,
`npm run db:local`, the tests and Local-TaskMaster Testing.bat). The database notes which ones it has had.
`0001_tables.sql` is every table up to 2026-12-30; it does nothing to a database that already had them.

- Add the next number (`0002_what-it-does.sql`). Never change a file that has been on the live database.
- Only add: tables, indexes, or columns that may be empty or have a default. The version before runs against the new
  database for a moment during every deploy, and after a rollback, so it must still work.
- Before it changes the live database, `npm run deploy` prints a bookmark: the way back, for "Restoring the
  database" below.

## If the service check fails

`.github/workflows/service-check.yml` asks `/v1/health` every six hours, and GitHub emails when it fails. Open
`https://sync.taskmasterhq.app/v1/health` yourself:

- **`"cleanup": false`**: the database works, but the hourly clean-up hasn't finished for 3 hours
  (`lastCleanUp` says when it did). Look at the Worker's cron in the Cloudflare dashboard, then deploy again.
- **503 "The service is busy"**: the database refuses. Most likely the day's free allowance is used up (it starts
  again at 00:00 UTC; the dashboard shows it) or Cloudflare has a fault (https://www.cloudflarestatus.com).
- **No answer, or an error page**: the service itself. If it began with a deploy, go back a version (below).

## Going back to an earlier version

For a release that turns out bad. The database isn't touched, and doesn't need to be: a release only ever adds to it.

```powershell
cd sync
npx wrangler deployments list                                # the newest is last; note the version before it
npx wrangler rollback <version id>
```

The hiscores page is its own Worker: add `--config hiscores.toml` to both. Check `/v1` afterwards: `commit` is
the older one. Settings outside the code don't go back with it: `[placement]` (where the service runs) stays as the
last deploy set it, so take it out of `wrangler.toml` and deploy to switch it off. Then fix the code on a branch: the next `npm run deploy` replaces what you went back to.

## Restoring the database

Only when data was damaged or lost. Cloudflare can take the database back to any minute of the last 7 days (30 on
the paid plan). Everything uploaded since is lost until each player's next upload, goals changed since are lost for
good, and **what players deleted or made private since comes back**. `scripts/keep-deletes.mjs` puts that last part
right, so do these straight after each other:

```powershell
cd sync
npx wrangler d1 time-travel info taskmaster                  # 1. note the bookmark: it undoes the restore
npm run keep-deletes -- save --remote                        # 2. who is there now and what they show
npx wrangler d1 time-travel restore taskmaster --timestamp="2026-12-30T04:08:00Z"   # 3. a moment before the damage, in UTC
npm run db:remote                                            # 4. database steps since that moment
npm run keep-deletes -- apply --remote                       # 5. says what it would change
npm run keep-deletes -- apply --remote --yes                 # 6. and changes it
npm run clear-bank-counts -- --remote --apply                # 7. what bank counts left in goals and picks
```

- **Read the numbers in step 5 before step 6.** Someone who isn't in the list from step 2 counts as deleted. If the
  damage itself removed profiles, they are in that number too, and step 6 would remove them again. The service
  can't tell the two apart. Few people delete their data in a day, so a large number means the damage did it.
- Someone who used *Reset my links* after that moment gets their old links removed again (they were reset for a
  reason) and starts fresh with their next upload.
- `before-restore.json` holds profile ids, which open private profiles. Git ignores it; delete it when you're done.
- To undo the restore: `npx wrangler d1 time-travel restore taskmaster --bookmark=<the one from step 1>`.

Steps 2 and 5 to 7 are tested on every change (`test/restore.test.mjs`, on a scratch database that is put back to an
earlier copy). Time travel itself only exists on Cloudflare, so steps 1 and 3 can't be tried on this PC.

**The hiscores page** has its own address, `https://hiscores.taskmasterhq.app`: a second Worker,
`osrs-taskmaster-hiscores` (`hiscores.toml`), that only holds static files, which Cloudflare serves
free of the request limit. Its source is `web/hiscores.html` and `web/hiscores.js`, so a local run
shows the same page at http://127.0.0.1:8790/hiscores.html. `npm run deploy:hiscores` copies the
page and what it loads into `build/hiscores` (`scripts/build-hiscores.mjs`) and deploys just that. A push to
`main` doesn't update it: redeploy after changing the page, `web/config.js`, `web/styles.css` or
`web/icon.svg`. The first deploy creates the DNS record and certificate; it is refused if
`hiscores` already has a CNAME record in Cloudflare. Deploy before publishing a website that links to
it. The website's own `/hiscores.html` forwards there.

Free-tier limits (requests and
database reads/writes per day) are visible in the Cloudflare dashboard.

The service limits requests itself (see **Limits** above; three `[[ratelimits]]` blocks in `wrangler.toml`). A database that refuses answers `503` with
`Retry-After`; the plugin then waits with a growing delay and tells the player in the chat that
the upload is queued. The rate limiting binding was accepted on the Free plan. If `npm run deploy` ever refuses
it, remove the `[[ratelimits]]` block and deploy again: the service then runs without it, and
only the 30 s upload gap and the limit on new profiles are left.

**The free firewall rule (not set up; worth adding).** Requests the service refuses still count towards
the day's free allowance, because the service has to run to refuse them. A Cloudflare rate limiting
rule stops them before that. The Free plan includes one per domain, counted over 10 seconds and
blocking for 10 seconds. In the Cloudflare dashboard, open `taskmasterhq.app`, then the security
rules, and create a rate limiting rule:

- Name: `sync service flood`
- When: **URI Path** starts with `/v1/` (only the upload service has such addresses)
- Counted by: **IP**
- Rate: 100 requests in 10 seconds
- Then: **Block** for 10 seconds

A page and the plugin together make a handful of requests in that time. The plugin treats the block like
any busy reply and tries again later.
