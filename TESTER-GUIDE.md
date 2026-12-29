# OSRS TaskMaster: getting started

OSRS TaskMaster suggests what to grind next, based on your levels, quests, diaries, combat
achievements, collection log and pets. It uses a RuneLite plugin that reads your own game client;
it never reads your inventory or gear, and your bank only if you switch on the optional "Include certain
bank data within uploads" (needs Automatic upload; off by default).

**You'll need:** a Windows PC, about 1 GB of free space, and 10–15 minutes the first time.

## Two ways to run it, one download

The download has one RuneLite plugin and one website. Which file you double-click decides where
your progress is uploaded:

| | **Start TaskMaster.bat** | **Local-TaskMaster Testing.bat** |
|---|---|---|
| What it's for | The whole thing, the way it works for everyone | Trying things without sending anything off your PC |
| Upload service | The real one, **https://sync.taskmasterhq.app** | A small test service on your PC, **http://127.0.0.1:8789** |
| Website | The published site, **https://tasks.taskmasterhq.app/** | This download's copy, on your PC: **http://127.0.0.1:8790/** |
| Where your profile goes | The real service, until you delete it (**Delete my uploaded data** in the panel) | Your PC only |
| Extra setup the first time | Java | Java, plus Node.js and a few tools (about 85 MB more) |
| Plugin settings | Automatic upload on for this run; your saved settings aren't changed | The same |
| Black window | Stays open while RuneLite runs, and closes with it | The same, and it also runs the test service and website |

You can switch between them whenever you like: close RuneLite and start the other file. Neither
changes the other's settings, and both have the same website features. **Copy and paste** (click
**Copy my profile** in RuneLite, press **Ctrl+V** on the website) works in both, and is what
**Start TaskMaster.bat** falls back to if the real service is down.

## 1. Download it

1. Go to **https://github.com/J0ffis/OSRS-TaskMaster**
2. Click the green **Code** button → **Download ZIP**. This one download has both launchers in it.
3. Find the ZIP in your Downloads folder, right-click it → **Extract All…** → **Extract**.
   Don't run anything from inside the ZIP itself; it has to be extracted first.

## 2. First start (both)

1. In the extracted folder, double-click **Start TaskMaster.bat** (or **Local-TaskMaster Testing.bat**,
   see [section 4](#4-local-testing-local-taskmaster-testingbat)).
2. If Windows shows **"Windows protected your PC"**, click **More info** → **Run anyway**.
3. A black window opens and walks you through setup:
   - **Java:** if it asks to download Java, type **Y** and press Enter. This is a private copy
     (about 190 MB) that only TaskMaster uses. It doesn't install anything system-wide or need
     admin rights, and it's checked against the checksum its publisher lists before it's used.
   - **Node.js** (only for **Local-TaskMaster Testing.bat**): the same for Node.js (about 35 MB),
     which runs the test service and website on your PC. It then installs a few more tools (about
     50 MB), which takes a minute or two.
4. A separate copy of RuneLite starts. **The first start takes a few minutes** while it
   downloads; later starts are quicker. Setup is skipped from then on.
5. **Jagex account?** Log in inside that RuneLite window, with RuneLite's own Jagex login:
   click the **Jagex Accounts** icon on the right-hand sidebar (if it isn't there, turn on the **Jagex Auth** plugin in the wrench menu), click **Add Jagex Account**, sign in
   in the window that pops up, pick your character, then click **Play Now**. You only add the
   account once; next time just pick your character and click **Play Now**. If you log in with
   an email and password, log in as usual.

## 3. Using it (Start TaskMaster.bat)

This is **Automatic upload** with TaskMaster's real upload service. **What you upload is saved
there**; **Delete my uploaded data** in the RuneLite panel removes it again.

1. Close RuneLite if it's open. Double-click **Start TaskMaster.bat** in the extracted folder.
2. It checks the real service answers, then starts RuneLite. **Leave the black window open** while
   you test; it closes with RuneLite. If it can't start, the window shows why: send a screenshot
   of it.
3. Log in to the game in the RuneLite window that opened. Open the **OSRS TaskMaster** panel on the
   right-hand sidebar (a small gold square with bars) and click **Open website**, which opens
   **https://tasks.taskmasterhq.app/**. There's nothing to set up in RuneLite's settings, and the
   browser doesn't open until you click it.
4. Just play. Your progress uploads by itself as it changes: levels, quests and other milestones
   within about 10 minutes, kill counts, Slayer progress and bank counts within about 30, and once more
   when you log out or hop worlds, and the website picks it up when you switch back to it.
   **Your next grinds** in the panel fills in once you've opened the website; click **Sync** there
   to update it straight away (at most every 30 seconds). If the service is busy, a chat line says
   your upload is queued, and another says when it has gone through.

**What it looks like:** the panel's note says *Automatic upload is on*, and it has a **Copy share
link** button, plus **Your next grinds** (your suggestions, a tier at a time; **Sync** there
uploads straight away), **Reset my links** and **Delete my uploaded data**. Once you pin a route on
the website, **Your route** shows above the suggestions. The website opens at
`https://tasks.taskmasterhq.app/#id=…`, and your name shows *Uploaded … ago* and **Owner**. A
**Copy share link** link is view only and works for anyone you send it to. Your profile stays on
the real service between runs.

**Worth trying:** add and finish goals (finishing one in game, say a level, should show
"... completed!" above your character and a line in the chat box), **Not for me**, **Make it a
goal** from the panel (right-click a suggestion), **Copy share link** (open it in a private
window: it's view only), **See it as others do** on your own page, **Reset my links** (your old
link should stop working) and **Delete my uploaded data**. Finish a Slayer task too: "… task
completed!" should rise above your character in red, and the chat box should say *TaskMaster:
Slayer task completed: …*. Note anything that seems wrong, slow or confusing, and roughly when it
happened.

### Copy and paste instead

If the real service is down, **Start TaskMaster.bat** says so and offers to carry on without
Automatic upload (press Enter). The website opens on its start page and:

1. Log in to the game in the RuneLite window.
2. In the **OSRS TaskMaster** panel, click **Copy my profile**. The panel says *Copied at 14:05.
   Open the website and press Ctrl+V.*
3. Go to the website and press **Ctrl+V**. Your suggestions appear straight away.

In this mode the panel has **Open website**, **Copy my profile** and, further down, **Save profile
as...**; there's no suggestions list in it. On the website, your name shows *Synced … ago*: that's
when you last copied your profile. For fresh suggestions later, click **Copy my profile** again,
then on the website **Update profile** → **Ctrl+V**. Goals you add are saved in that browser; a
different browser or PC means pasting your profile again.

**For a complete collection log:** open the collection log in game and click **Search** once.
Then click **Copy my profile** again and use **Update profile** on the website.

## 4. Local testing (Local-TaskMaster Testing.bat)

The same thing, but everything runs on your PC only and nothing is sent anywhere else: a test
service with its own database, this download's website, and RuneLite. Use it when you don't want
your progress on the real service, or to try a change safely.

1. Close RuneLite if it's open. Double-click **Local-TaskMaster Testing.bat** in the extracted
   folder.
2. The first time, it asks to download **Node.js** (type **Y** and press Enter) and installs a few
   more tools. Java and the Jagex login work as in [First start](#2-first-start-both).
3. It starts the test service in the background (up to a minute the first time). The black window
   then shows *Upload service: http://127.0.0.1:8789* and *Website: http://127.0.0.1:8790/*.
   **Leave the black window open** while you test; closing RuneLite stops everything. If it can't
   start, the black window shows why: send a screenshot of it.
4. Log in to the game. Open the **OSRS TaskMaster** panel and click **Open website**. Then play
   and try the same things as in [section 3](#3-using-it-start-taskmasterbat).

Your test uploads are kept between runs on your PC (in the `sync\.wrangler` folder). To start
again with none, delete that folder, or start with `Local-TaskMaster Testing.bat -Reset`.

## Leagues

- **Playing a league?** Log in to a league world with the same RuneLite. A league gets its own profile
  and its own link, so it never replaces your main one, and it's never listed publicly. If your
  RuneLite doesn't know a new league yet, the panel says so and nothing is uploaded for it.
- Set **League XP multiplier** in the plugin's settings to your league's multiplier (the game
  doesn't tell the plugin), so the website's training times match.
- **Trophies from past leagues:** on your main account, open the League Trophies screen in the League
  Hall in your house once. The website then lets you pick which league badges show next to your
  name, under **★ Showcase**; none show until you do.
- **What's uploaded:** on a league account, the league's name, your league points and the multiplier
  you set; on your main account, your highest trophy tier in each league.

## Hiscores

1. In the plugin's settings, under **Automatic upload**, switch on **Join the hiscores**. You can do it
   before or after logging in. Once you're in the game and it has uploaded, the **OSRS TaskMaster**
   panel says *Hiscores: You're in*.
2. Open the website once, so your suggestions carry points (each card and panel row says how many).
3. Finish a suggestion or goal, then click **Sync** (or wait: points are counted when your progress
   uploads, about 10 minutes for most things, 30 for kill counts, or when you log out). Your points, tasks and rank show in the
   panel, and your name is on **Hiscores** at the top of the website
   ([hiscores.taskmasterhq.app](https://hiscores.taskmasterhq.app/); in local testing, a page on your PC).
4. Open the **All-time** tab: your name is there from the first upload, with points for the quests,
   diaries, combat achievements and collection log ranks you'd done before you joined. What you finish
   with TaskMaster is added to it, so it's never lower than **Points**.
5. On the website, open **★ Showcase** under your name, choose **Hiscores**, and pick All-time, Points
   or Tasks done. A badge with your rank shows beside your other favourites, and visitors see it too:
   clicking it takes them to your row on the hiscores. For you, clicking it changes the badge.
   Points and Tasks done are there once you've finished something with TaskMaster.
6. Switch it off again: your name comes off all three tabs, and the badge goes with it. This also works
   with Automatic upload already off.
7. Switch off only **Automatic upload**: the panel says your public page is down. Your name stays on the
   hiscores, without a link.

To see the local page with players on it, run `npm run sample-hiscores` in the `sync` folder: it adds
60 made-up ones on your PC only. `npm run sample-hiscores:clear` removes them. *Sample 03*, *06* and *09* have a hiscores badge.

## Getting a newer version

When you're told there's a new version, download the ZIP again and extract it over the old
folder (or into a new one). Java, Node.js and the login step aren't asked for again. With
**Start TaskMaster.bat** the website is always the published one, so website changes reach you
straight away; the plugin, and the website in **Local-TaskMaster Testing.bat**, come from your
download, so they update when you download again.

## Tips

- **Quick wins / Balanced / Long haul / Mixed** choose how big a task you're after.
  **Shuffle** gives you new picks.
- The **Challenge** card under your picks is a long-term goal that takes weeks or months.
  **Take on this challenge** adds it to your goals; **Another challenge** shows a different one.
- In the **Diaries** tab, green tiers are done and yellow ones are in progress. Click a square to
  open that tier on the wiki.
- In the **Combat** tab, **Plan a tier** picks the bosses whose tasks get you to the next combat
  achievement reward tier, and adds them as goals with a route. Open a boss in the planner to
  tick single tasks. Above the task lists, **Boss** shows one boss's tasks only and **Hide
  completed tasks** leaves out what you've finished. Each unfinished task has a **+ Goal**
  button to add just that task as a goal.
- In the **Collection log** tab, open a page and press **+ Goal** next to an item you're missing
  to add "Obtain <item>" to your goals (it ticks itself off once the log shows it). The button
  turns to **✓ Goal**; press it again to remove the goal. Your collection log rank shows at the top.
- **★ Showcase** under your name lets you show off a favourite item or pet, boss, quest and
  skill, and your hiscores rank. Each is optional: only the ones you pick appear. You can also click **☆** next to
  anything in the **Skills**, **Quests**, **Collection log** and **Pets** tabs (click **★** again
  to remove it). A boss shows its kill count once the plugin has one: open that boss's
  collection log page in game, or get a kill. Pages with several bosses, such as **Dagannoth
  Kings**, add their counts up (hover over it to see each one).
  With Automatic upload, anyone who opens your share link or public profile sees your showcase too;
  they can't change it.
- Click the **OSRS TaskMaster** logo at the top left to go back to the start page.
- Minigames, Wilderness and clue tasks are hidden until you switch them on under
  **Also include**. Wilderness tasks are marked **☠ Wilderness: PvP risk**: other players can
  attack you there, and you can lose what you carry.
- Hunting collection log slots? Turn on **Fastest logs first** under the category chips: log and
  pet cards then come quickest first, each with a rough time ("~12 h", or "~12 h (guess)" where
  the OSRS Wiki gives nothing to work it out from), and Shuffle moves on to
  the next quickest. Switch off the other categories to see only log cards. With Automatic
  upload, the RuneLite panel's list then also offers **Collection log**: just your log and pet
  slots, quickest first.
- The RuneLite panel's list also has **Mixed**: picks from every tier (quick wins through long
  hauls), each row coloured by its own tier. It fills in the next time the website saves your
  suggestions.
- **Clear all** next to **Goals** removes every goal at once (it asks first, and it can't be
  undone).
- **Load sample data** on the start page shows a made-up account. Use **View the sample as** to
  switch between seven of them: a main, Ironman, Hardcore, Ultimate, Group and Hardcore Group
  Ironman, and a league account, each with its own levels and progress. A link like
  `.../#sample=hcim` opens a particular one.

## About the Jagex login

The test RuneLite signs in with RuneLite's own Jagex login (the **Jagex auth** panel). TaskMaster
doesn't read, copy or send your login. Earlier versions of these steps saved a login file on your
PC in plain text (`%USERPROFILE%\.runelite\credentials.properties`). If you did that, delete it
with **Forget TaskMaster login.bat**; RuneLite recommends this too.

## Removing it

- If you have the old login file, double-click **Forget TaskMaster login.bat** to delete it.
- On the website: **Update profile** → **Remove this profile from this browser**.
- If you tried Automatic upload: **Delete my uploaded data** in the panel first (while
  **Local-TaskMaster Testing.bat** is running).
- Delete the extracted folder, and optionally the Java copy at `%LOCALAPPDATA%\Programs\jdk17` and
  the Node.js copy at `%LOCALAPPDATA%\Programs\node`.

## Something went wrong?

Take a screenshot of the black window or the website and send it to whoever shared this with
you.
