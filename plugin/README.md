# OSRS TaskMaster

Not sure what to grind next? OSRS TaskMaster looks at your own account and suggests what to do,
from quick wins you can finish tonight to long hauls for the month ahead. Suggestions draw on your
levels, quests, achievement diaries, combat achievements, collection log, pets and your own goals.

## How to use it

1. Log in and open the **OSRS TaskMaster** panel on RuneLite's sidebar.
2. Click **Copy my profile**.
3. Click **Open website** and press **Ctrl+V** on the page.

For a complete collection log, open the collection log in game and click **Search** once, then
copy your profile again.

With copy and paste, the website keeps your profile and goals in your browser only. Nothing is
uploaded.

## What it reads

| Data | Where it comes from |
|---|---|
| Levels and XP | Your skills |
| Quests and quest points | Quest states |
| Achievement diaries | Diary completion |
| Combat achievements | Points, reward tiers and completed tasks |
| Collection log | Totals, the page layout from the game cache, and obtained items when you click Search |
| Pets | The collection log's "All Pets" page |
| League trophies | The League Trophies screen in your player-owned house (the League Hall), read when you open it: the game only shows the trophies your account owns |
| League details | On a league account only: the league's name and your league points from the game, and the **League XP multiplier** you set in the settings |
| Kill counts | The game's kill-count chat messages (bosses, raids, Wintertodt and the like), and the kill count shown at the top of a boss's collection log page when you open it |

**Never read:** your inventory, equipment or anything about your wealth. Your bank is read only if you
opt in to **Include certain bank data within uploads** (off by default; it needs Automatic upload):
see *Supply counts* below.

The latest profile is also saved on your PC in `.runelite/plugin-data/osrs-taskmaster/<name>.json`
(**Save profile as...** in the panel saves a copy wherever you choose), so you can load the file on the website instead of pasting.

## Automatic upload (optional)

> **Off until you switch it on.** Copy and paste works the same with it off and never needs the
> upload server. With it on, your profile goes to TaskMaster's upload server
> (`sync.taskmasterhq.app`, run by the project on Cloudflare) instead of staying on your PC;
> **What is sent** below lists exactly what. Testers can also try it with `Local-TaskMaster Testing.bat`
> from the project download, which runs a test server on their own PC and switches this on for
> that run only (see the
> [tester guide](https://github.com/J0ffis/OSRS-TaskMaster/blob/main/TESTER-GUIDE.md#4-local-testing-local-taskmaster-testingbat)).

Rather not copy and paste? Switch on **Automatic upload** in the plugin's settings. Your profile
then uploads on login, as you play (levels, quests and other milestones within about 10 minutes,
kill counts and other routine progress within about 30), and once more when you log out or hop worlds, and
**Open website** shows your latest suggestions on any
browser, with your goals.

- **Your next grinds** appears in the panel: your suggestions per tier (Quick wins, Balanced,
  Long haul, Challenge), with item and skill icons. Click one to open it on the website;
  right-click it and choose **Make it a goal** to add it to your goals (the row then says
  "Goal ✓", and the website shows it next time it loads).
  **Refresh** shows different suggestions from the same tier (5 at a time, up to 15).
  **Sync** (test builds only, not the released plugin) uploads your progress now and fetches the website's latest list; anything you've
  finished in game drops off straight away ("Get any missing …" rows once you log one of them).
  Bars and counts on log, combat achievement, level and goal rows follow your progress too.
  The list itself is made by the website, so opening the website gives you a fresh one; the
  panel picks it up within 5 minutes.
  With **Fastest logs first** switched on on the website, collection log and pet rows come
  quickest first and show a rough time ("Collection log · ~12 h", from the wiki's drop and kill
  rates, or "~12 h (guess)" where the wiki has no figure to work from); Refresh steps on to the next
  quickest. The list also gets a **Collection log** choice: log and pet rows only, from every
  tier, quickest first. It goes away when you switch Fastest logs first off.
- **Your route** appears above it once you pin a route with the website's route planner: the
  next 4 steps in order (the first marked **Next**), how many are done, and what each step is for.
  Steps you finish in game (a level reached, a quest done) drop off at once; click a step to open
  the route on the website, where you change or unpin it.
  Turn on **Show route on screen** in the plugin settings (off by default) to also see the next
  steps (1 to 6, **Route steps on screen**) in a box on the game screen. Alt-drag it to move it.
- **Completed!** When you finish one of your goals, or a suggestion or route step from the
  panel, "85 Slayer completed!" rises above your character and the chat box says
  *TaskMaster: Goal completed: 85 Slayer* (or *Suggestion completed*). Only things you finish
  while playing count, each once. A few goal kinds aren't checked in game (pets and items
  you named, "any missing piece", goals you tick by hand).
- **Hiscores (optional, off by default).** Switch on **Join the hiscores** in the
  plugin settings to get points for each suggestion or goal you finish, and to show your name,
  points and number of tasks done on the website's [hiscores](https://hiscores.taskmasterhq.app/). Each row in the panel
  says what it's worth. The **Points** and **Tasks done** tabs count only tasks finished after you join,
  each once. The **All-time** tab also counts the quests, diaries, combat achievements and collection
  log ranks you had finished before joining, at the same points. The rest of your
  profile stays as private as it was. Points are
  counted when your progress uploads, so they can take up to about 30 minutes to show, or until
  you log out. The panel shows your points, tasks and rank. It needs Automatic
  upload, covers every account you play with it on, and leaves leagues out. Switch it off and your
  name comes off, whether Automatic upload is on or not (each account's once you're logged in to it;
  your points are kept for if you come back). Switch off only Automatic upload and your name and points
  stay, without a link to your profile. **Delete my uploaded data** removes the points too, and
  switches it off.
- **Switching Automatic upload off** sends one last request, so the server takes your public page down
  and deletes your bank counts. Links you shared privately still work. If the server can't be reached,
  the plugin tries again while you're logged in. Each account is done once you log in to it.
- **What is sent:** the profile above (including your character name, which the website shows),
  and a secret per-account upload key the plugin makes. If you switch on **Show my profile
  publicly** or **Join the hiscores**, it also sends a one-way tag made from your RuneLite account hash, so the server can
  tell whether a name is yours; the account hash itself never leaves RuneLite, and nothing like
  it is sent otherwise. Your IP address is visible to the server, which doesn't log or store it.
  The first time an account uploads, the server keeps a scrambled code made from the address for up to
  about two hours, to stop someone flooding it with made-up players: at most 5 new players an hour can
  come from one internet connection. If yours has to wait, the panel says so and it uploads by itself.
- **How long it's kept:** if nothing is uploaded for **3 months**, your profile, goals and suggestions are
  deleted from the server. If you joined the hiscores, your name, points and tasks stay there, without
  a link to a profile, and you carry on from them if you upload again.
- **Supply counts (optional, off by default).** With **Include certain bank data within uploads** on (it needs Automatic upload) the plugin reads your bank when you open it and keeps only how many of a fixed list of named supply items you hold (food, potions, ammo, herbs, ores, bars, gems, planks, logs, potion secondaries and a few quest items; the list is `SupplyItems.java`, made from the website's `SUPPLY_ITEMS`). No other item, no totals, no value, and nothing from your inventory or equipment. The counts feed the website's supply goals, are shown only to you (never on a public profile or share link) and say "as of last bank visit". Switching either option off deletes them here and from the server. Without it, supply goals on the website are ticked off by hand.
- Your profile is **private** by default: only people with your link can see it.
  **Copy share link** (here or on the website) gives friends a view-only link: they see your
  suggestions and goals but can't change anything.
- **Open website** uses your own link, which can change your goals. If you shared it by mistake,
  **Reset my links** gives you new links and stops every old one working; your goals are kept.
- Switch on **Show my profile publicly** to let anyone look you up by name on the website. It is
  off by default and only works with Automatic upload on. **The name isn't verified:** the
  service can't check that a profile belongs to the name on it, so the first account to claim a
  name keeps it, and every public page says it is uploaded by a player and unverified. If someone
  has taken your name, or you want a public profile removed, email **reports@taskmasterhq.app**
  (private) and it is removed by hand. Switching it off stops people finding you
  by name, but anyone who already opened your page has your view-only link and can keep using
  it: the plugin then offers **Reset my links** to cut that off, and only does it if you say yes.
  **Delete my uploaded data** removes everything.
- **League trophies:** visitors only get the ones you chose to show under **Showcase** on the website.
- If the server's answer to **Reset my links** gets lost, the plugin holds uploads and asks again until
  it knows which links are the right ones.
- **Delete my uploaded data** removes your profile and goals from the server and switches
  uploads off. It shows while Automatic upload is on, and for an account that has uploaded
  before even when upload is off, so you can still delete it later.
- Times on the website and in the panel use **your own pace** once you've done 10 or more kills
  of a boss (or on a Slayer task) with the plugin running: it times your kill-count messages and
  keeps only the totals (kills per hour and how many kills that's from, never when each kill
  happened).
- Uploads contain the same data as above (never your inventory or gear; your bank only as the supply counts below, if you opt in). As with any
  website, the server can see your IP address while uploading; if you'd rather it didn't, keep
  using copy and paste, which never sends anything.

## Leagues

A league is a separate account, and RuneLite keeps a separate profile for it, so a league uploads to **its own link** and never replaces your main profile. A league profile is never listed publicly (it would clash with your main account's name), and it is saved as `<name> league.json`. Set **League XP multiplier** in the settings to your league's multiplier (the game doesn't expose it) and the website shortens its training times to match.

Trophies from past leagues appear on your **main** profile once you have opened the League Trophies screen in your house. They are never shown by default: on the website you switch on the badge for each league you want next to your name.

## Settings

- **Keep profile up to date**: refresh your profile on login and when your progress changes.
- **Chat message when done**, **Pop-up when done**: the *Completed!* alerts above. Both on by
  default. Goal and suggestion alerts need Automatic upload, because that's how the plugin gets
  your goals. Finishing a **Slayer task** works without it: "Abyssal demons task completed!"
  rises in red, and the chat box says *TaskMaster: Slayer task completed: 150 Abyssal demons
  (25 in a row)*. Wilderness tasks from Krystilia count too.
- **League XP multiplier**: your league's XP multiplier, used on a league account only (see *Leagues*).
- **Automatic upload**, **Include certain bank data within uploads**, **Show my profile publicly**,
  **Join the hiscores**: see above. All off by default.

## Support

Report problems or ideas at https://github.com/J0ffis/OSRS-TaskMaster/issues (anyone can read them).
If someone is using your name on a public profile or the hiscores, email reports@taskmasterhq.app instead.
