<div align="center">
  <a href="https://tasks.taskmasterhq.app/">
    <img src="web/icon.svg" alt="OSRS TaskMaster" width="96" height="96">
  </a>
  <h1>OSRS TaskMaster</h1>
  <p>Not sure what to grind next? Get three suggestions picked for your account.</p>

  <a href="https://tasks.taskmasterhq.app/"><img src="https://img.shields.io/badge/Website-GitHub%20Pages-blue" alt="Website"></a>
  <a href="plugin/LICENSE"><img src="https://img.shields.io/badge/Plugin%20license-BSD--2--Clause-green" alt="Plugin license: BSD-2-Clause"></a>
</div>

OSRS TaskMaster looks at your own Old School RuneScape account and suggests what to do next,
from quick wins you can finish tonight to long hauls for the month ahead.

Suggestions are based on your levels, quests, achievement diaries, combat achievements,
collection log, pets and any goals you set yourself, including goals to get specific items.

Your data comes from a small RuneLite plugin that reads your own game client. By default you
copy your profile from the plugin and paste it on the website, which keeps it in your browser.
**Automatic upload**, which skips the copy and paste, is optional and off until you switch it on in
the plugin's settings. Nothing calls
the hiscores, the wiki, Wise Old Man, TempleOSRS or any other community service, and the plugin
never reads your inventory or equipment, and reads your bank only if you switch on the optional
"Include certain bank data within uploads" (with Automatic upload): then only counts of a fixed list
of supply items, shown only to you.

## Testing it

Follow the step-by-step **[tester guide](TESTER-GUIDE.md)**. One download, two launchers (and no
others): the plugin and the website are the same, and the file you double-click picks where
uploads go.

| | `Start TaskMaster.bat` | `Local-TaskMaster Testing.bat` |
|---|---|---|
| Upload service | The **real** one (`sync.taskmasterhq.app`), straight from RuneLite | A local copy of `sync/` on http://127.0.0.1:8789 with its own database in `sync\.wrangler` |
| Website | The published site, https://tasks.taskmasterhq.app/ | This download's `web/`, served on http://127.0.0.1:8790/ |
| Plugin | The dev RuneLite client; Automatic upload on and pointed at the real service, for that run only | The dev RuneLite client; Automatic upload on and pointed at the local service, for that run only |
| Leaves this PC? | Yes: uploads to the real service (**Delete my uploaded data** removes them) | No |
| Needs | Java (downloaded if missing) | Java and Node.js (both downloaded if missing), plus the service's tools |
| Scripts | `scripts/Start-LiveTaskMaster.ps1` | `scripts/Start-LocalTaskMaster.ps1` |

Both run the same RuneLite (`scripts/Start-TaskMaster.ps1`) and neither changes the saved
settings, so a tester can switch between them. Copy and paste works in both. If the real service
doesn't answer, `Start TaskMaster.bat` offers to carry on without Automatic upload.
`Local-TaskMaster Testing.bat -NoRuneLite` starts only the local service and website (for a client
you started yourself).

Both launchers ship from `main`, which only takes changes through a pull request: testers download it
with **Code → Download ZIP**, and every merge that touches `web/` republishes the live site (https://tasks.taskmasterhq.app/), which
`Start TaskMaster.bat` opens, so a website change reaches those testers straight away. The plugin
(and, for `Local-TaskMaster Testing.bat`, the website) comes from the download. Keep both
launchers working: a change to `main` must not make copy and paste
need the upload service (`Start TaskMaster.bat` carries on without it if the real service is
down). The upload service is deployed at `sync.taskmasterhq.app` and the switch is on, so the
live site mentions Automatic upload (see
[Running the Automatic upload service](#running-the-automatic-upload-service)).

## How it works

```
RuneLite + plugin  ──"Copy my profile"──▶  website (paste with Ctrl+V)
reads your client                          keeps your profile in this browser
        └──Automatic upload (opt-in)──▶  sync service  ──▶  website on any browser,
                                                             and "Your next grinds" in RuneLite
```

1. The plugin reads your progress from the game client's memory and the game cache.
2. **Copy my profile** puts it on your clipboard and saves a copy in
   `%USERPROFILE%\.runelite\plugin-data\osrs-taskmaster\<name>.json`.
3. The website turns it into suggestions. It runs entirely in your browser; your profile and
   goals live in `localStorage`.
4. With **Automatic upload** on (optional, off by default), the plugin also uploads the
   profile to the sync service (`sync/`): the website then loads it from a link on any browser, goals are saved with it, and
   the plugin's panel shows the website's latest picks. Profiles are private by default, with an
   optional public lookup by name. Switching it off takes the public page down, and a profile is
   deleted after three months without an upload. Details in [sync/README.md](sync/README.md).

For a complete collection log, open it in game and click **Search** once. Kill counts are picked
up from chat messages as you play, and from a boss's collection log page when you open it. The
full list of what the plugin reads is in [docs/data-sources.md](docs/data-sources.md).

## Project structure

- `plugin/` – the RuneLite plugin (Java 11, Gradle). It has its own player-facing
  [README](plugin/README.md).
- `web/` – the website, plain static files with no build step.
  - `recommender.js` – picks the suggestions: profile + goals in, ranked suggestions out.
  - `points.js` – what each task is worth on the opt-in hiscores (`hiscores.html`, `hiscores.js`:
    published on their own address, [hiscores.taskmasterhq.app](https://hiscores.taskmasterhq.app/)).
  - `knowledge-base.js` – hand-written game facts (quest requirements, diary rewards, effort
    estimates). Edit this to tune suggestions.
  - `app.js` – the page's entry point; the page itself lives in `ui/` (one module per part:
    importing profiles, suggestion cards, goals, the route planner, the Account tabs, ...).
  - `config.js` – where the Automatic upload service runs (local or live), and the website's
    half of the go-live switch (see [Going live](#going-live-one-switch)).
  - `samples/` – the made-up accounts behind **Load sample data**, one per account type (made by
    `tests/make-sample-profiles.mjs`, `npm run samples`).
  - `data/drop-rates.json` – a snapshot of collection log drop rates from the OSRS Wiki.
  - `data/quest-reqs.json` – a snapshot of every quest's requirements, length, quest point and
    experience rewards, which requirements a boost can meet, and a few flat boosts, from the OSRS
    Wiki (the route planner and **Within reach** use it).
  - `icons/game/` and `game-icons.js` – game icons exported from the game cache (see
    [Game icons](#game-icons)).
- `sync/` – the Automatic upload service (Cloudflare Worker + D1 database), with end-to-end tests.
  How it works, running it locally and deploying it: [sync/README.md](sync/README.md).
- `tests/` – checks for the website, run with Node.js (`npm run check`, `npm test`): the
  knowledge-base checker, suggestion snapshots, and `fixtures/game-names.json` (the game's own
  page, item, quest and task names, no player progress).
- `tools/game-icons/` – the Java tool behind `Update-GameIcons.ps1` (not part of the plugin).
- `scripts/` – PowerShell scripts:
  - `Start-LiveTaskMaster.ps1` – behind `Start TaskMaster.bat`: checks the real upload service,
    then runs RuneLite against it and the published website.
  - `Start-LocalTaskMaster.ps1` – behind `Local-TaskMaster Testing.bat`: a local service and
    database, the website and RuneLite, all on this PC.
  - `Start-TaskMaster.ps1` – sets up Java and the Jagex login, then runs RuneLite with the plugin;
    run by the two scripts above, not by hand.
  - `Start-RuneLiteDev.ps1` – starts RuneLite with the plugin, for development.
  - `Start-LocalServer.ps1` – serves the website on this PC (http://127.0.0.1:8787/), for
    development; `serve-website.mjs` does the serving.
  - `Update-DropRates.ps1` – adds new items' drop rates from the OSRS Wiki to
    `web/data/drop-rates.json`.
  - `Update-GameIcons.ps1` – exports the website's game icons from the game cache on this PC.
  - `update-quest-reqs.mjs` – adds new quests' requirements from the OSRS Wiki to
    `web/data/quest-reqs.json` (Node.js).
  - `Update-GameData.ps1` – after a game update: game names, icons, drop rates, quest
    requirements and checks in one go.
  - `Format-Json.ps1` – lays JSON files out one entry per line so they're easy to read.
  - `Set-UploadLive.ps1` – the go-live switch for Automatic upload (plugin and website together).
- `docs/` – reference notes: [how suggestions work](docs/how-suggestions-work.md) (start here
  to tune them), [what the plugin reads](docs/data-sources.md), and
  [publishing to the Plugin Hub](docs/plugin-hub.md).
- `Start TaskMaster.bat` – RuneLite with the plugin against the real upload service and the published website (`scripts/Start-LiveTaskMaster.ps1`).
- `Local-TaskMaster Testing.bat` – the same against a local service and database on this PC (`scripts/Start-LocalTaskMaster.ps1`).
- `Forget TaskMaster login.bat` – deletes an old plain-text login file.
- `.editorconfig` / `.gitattributes` – formatting and line-ending rules, so every editor and
  checkout stays consistent.

## Development

### Prerequisites

- Windows (the launcher scripts are PowerShell).
- [Java 17](https://adoptium.net/). `Start TaskMaster.bat` can download a private copy to
  `%LOCALAPPDATA%\Programs\jdk17`, which the other scripts also use.

### Running the plugin

```powershell
.\scripts\Start-RuneLiteDev.ps1
```

This runs `gradlew run` in `plugin/`, which starts RuneLite in developer mode with the plugin
side-loaded. The first start takes a few minutes. Jagex accounts log in with RuneLite's own Jagex auth
panel in that client (see the [tester guide](TESTER-GUIDE.md#2-first-start-both)).

### Running the website

The hosted site is published to GitHub Pages from `web/` by
[`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main` that touches
`web/` or `tests/`. Locally, serve the same files with:

```powershell
.\scripts\Start-LocalServer.ps1          # http://127.0.0.1:8787/ (needs Node.js); -Port 8788 if 8787 is taken
```

Any other static file server works too. Pages opened from this PC (`localhost` / `127.0.0.1`)
talk to the local upload service, not the live one. (There used to be a local server of our own,
`server/Server.java`, that the plugin sent profiles to; Automatic upload replaced it.)

### Checks and tests

With [Node.js](https://nodejs.org/) installed (no packages needed):

```powershell
npm run check         # web/knowledge-base.js: misspelt names, tiers that don't exist, game data over 90 days old
npm test              # the checker's tests, the suggestion snapshots and the data guards
npm run test:update   # accept intended changes to the suggestions, then review the snapshot diff
```

The publish workflow runs the same checks first and doesn't publish if they fail. Two more
workflows run when their part changes: [`plugin.yml`](.github/workflows/plugin.yml) builds and
tests the plugin (after checking the Gradle wrapper jar), and
[`upload-service.yml`](.github/workflows/upload-service.yml) runs the upload service's tests. The
plugin tests run locally with `plugin\gradlew.bat -p plugin test` (Java 17 as above). The data guards
(`tests/guards.test.mjs`) fail if any suggestion shows "undefined", "NaN" or a progress outside
0–100%, and check that `profileIssues` flags impossible profiles (a level that doesn't match its XP,
combat achievement points that don't add up); the website then tells the player their
suggestions may be off.
[How suggestions work](docs/how-suggestions-work.md#checking-an-edit) explains them.

### Running the Automatic upload service

To try the whole thing on your PC (service, website and RuneLite with the plugin), double-click
**`Local-TaskMaster Testing.bat`**; see [sync/README.md](sync/README.md#try-it-on-your-pc-local-testing).
By hand:

```powershell
cd sync
npm install
npm run test:local # end-to-end tests against a throwaway service (its own empty database)
npm run db:local   # once
npm run dev        # http://127.0.0.1:8789
npm test           # end-to-end tests against the service above, in a second terminal
```

Use `Local-TaskMaster Testing.bat` to test against it (the plugin's upload address is fixed, so only RuneLite's developer mode can point it at `http://127.0.0.1:8789`; the
one-click test sets it for that run only, without changing your settings).
Deploying it to Cloudflare is covered in [sync/README.md](sync/README.md).

#### Going live: one switch

Whether Automatic upload is offered to everyone is one switch with a value on each side:
`UPLOAD_LIVE` in `TaskMasterConfig.java` (plugin) and `LIVE` in `web/config.js` (website). Set
both with one command:

```powershell
.\scripts\Set-UploadLive.ps1 -Status   # show the switch
.\scripts\Set-UploadLive.ps1           # go live: checks the live service answers first
.\scripts\Set-UploadLive.ps1 -Off      # back to not live
```

The service has been deployed and the switch is on (2026-11-30). While it's off (the state before
the service was deployed, and what `-Off` gives you): the plugin's *Automatic upload* settings
section is closed and labelled as not live, the panel's copy-and-paste note points testers to
`Local-TaskMaster Testing.bat`, and the website only mentions Automatic upload on the local test site.
When it's on, all three switch to their normal wording. `Local-TaskMaster Testing.bat` and copy and paste
work the same either way. `tests/upload-switch.test.mjs` fails if the two sides differ or point at
different services, and once live, if the tester guide or plugin README still says it isn't.
Going live reaches the website with the next pull request merged into `main` and RuneLite players with the next
Plugin Hub update.

### After a game update

One command brings the website's game data up to date:

```powershell
.\scripts\Update-GameData.ps1
```

Log in once with the plugin first, so its saved profile and RuneLite's game cache are current.
It then refreshes, in order: the game names in `tests/fixtures/game-names.json` (read from the
newest profile the plugin saved in `%USERPROFILE%\.runelite\plugin-data\osrs-taskmaster`), the game icons
(below), the drop rates for new items (below), the requirements of new quests (below), and runs
the checks and tests. At the end it says **Nothing new** (nothing to commit) or lists what
changed; review that, commit it on a branch and merge that into `main` with a pull request to republish the website.

The wiki steps only ask about what the files don't cover yet, so a run after an update with no
new items or quests doesn't contact the wiki at all. `-DryRun` says what they would look up and
contacts nothing; `-Full` re-asks about everything (rarely needed, see below); `-SkipDropRates`,
`-SkipQuestReqs` and `-SkipIcons` leave those steps out. Each part can also be run on its own.

### Drop rates

`web/data/drop-rates.json` is refreshed by hand after content updates:

```powershell
.\scripts\Update-DropRates.ps1
```

It takes the collection log item names from the newest profile the plugin saved (or
`-Profile <file>`) and asks the OSRS Wiki only about the ones the file doesn't cover yet, in
paced, batched requests. Items the wiki has no drops for are remembered too (`noDrops`), so a
re-run with nothing new sends no requests at all.
To be kind to the wiki, stick to the default and use the other modes only when you need them:

```powershell
.\scripts\Update-DropRates.ps1 -DryRun           # list what would be looked up; contacts nothing
.\scripts\Update-DropRates.ps1 -RecheckNoDrops   # also re-ask about the items with no drops
.\scripts\Update-DropRates.ps1 -Full             # re-ask about everything (about 30 requests)
```

Use `-Full` when existing drop rates have changed, for example after a drop table rework,
since the default never re-checks items it already has. The website only ever reads the local
file. Effort is estimated as (1 ÷ chance per attempt) ÷ attempts per hour, using the kill rates
the wiki's money making guides assume (`WIKI_ATTEMPTS_PER_HOUR` in `web/knowledge-base.js`; bosses
without one use `MINUTES_PER_ATTEMPT`, shown to players as a rough guess) and `EFFORT_HOURS`;
fixed rules there (guaranteed rewards, raids, duplicate protection and so on) take priority over
the rates. See [how suggestions work](docs/how-suggestions-work.md#effort-tiers) for where each
time shown comes from.

### Quest requirements

`web/data/quest-reqs.json` holds every quest's and miniquest's requirements, length, quest point
and experience rewards (fixed XP per skill, lamps where you choose the skill), which skill
requirements the wiki marks boostable, and one flat boost per skill from the wiki's "Temporary
skill boost" page, all from the OSRS Wiki (the route planner and **Within reach** use it):

```powershell
npm run quest-reqs                                  # only if the game has quests the file doesn't
node scripts/update-quest-reqs.mjs --dry-run        # say whether it would ask; contacts nothing
node scripts/update-quest-reqs.mjs --full           # ask anyway, e.g. after a quest's requirements changed
node sync/scripts/build-quest-lengths.mjs           # then: the upload service's copy of the lengths
```

It compares the quests in `tests/fixtures/game-names.json` with the file and sends three requests
(the wiki's whole quest bucket, plus the free-to-play and members quest lists for quest points)
only when there's a new one. Game names the wiki has no page for
are remembered in `notOnWiki`, so they don't send a request every time.

If you edit a JSON file by hand, `.\scripts\Format-Json.ps1 <file>` puts it back in the same
layout.

### Game icons

The website's icons (the PvP skull, skill, quest, diary and collection log icons, combat
achievement tier swords, and an icon for every collection log item) are PNGs in `web/icons/game`,
exported from the game cache RuneLite keeps on your PC:

```powershell
.\scripts\Update-GameIcons.ps1
```

It reads `%USERPROFILE%\.runelite\jagexcache\oldschool\LIVE` with RuneLite's cache library
(`tools/game-icons`, a small Java tool run through the plugin's Gradle wrapper) and writes the
icons plus `index.json`. It exports into a new folder first and only then swaps it in, so a failed
export leaves `web/icons/game` as it was. Nothing is downloaded apart from that library on the
first run. Run it by
hand after a game update that adds collection log items (refresh `tests/fixtures/game-names.json`
first with `npm run game-names`), then commit `web/icons/game`; `npm test` fails if an item has no
icon. The website only loads these local files, and shows text where an icon is missing.

The RuneLite panel doesn't need them: it loads the same sprites live from the game client.

## Publishing to the Plugin Hub

Not done yet. The steps are written up in [docs/plugin-hub.md](docs/plugin-hub.md).

## Credits

Drop rates, XP rates and quest requirements are from the
[Old School RuneScape Wiki](https://oldschool.runescape.wiki/), licensed CC BY-NC-SA 3.0.

Game images (in `web/icons/game` and the icons the plugin shows) are © Jagex Ltd. OSRS
TaskMaster is a free, non-commercial fan-made tool and isn't made by or affiliated with Jagex.
