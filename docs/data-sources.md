# What the plugin reads

Everything comes from your own game client. The plugin makes no calls to the hiscores, the
wiki or any community service, and it never reads your inventory or equipment. It reads your bank
only if you opt in (see **Supply counts** below). The upload service also refuses any profile that
contains wealth data.

| Data | Source in the client |
|---|---|
| Character name, combat level, account type | `Client.getLocalPlayer` (name, combat level) and the `IRONMAN` varbit |
| Levels, XP | `Client.getRealSkillLevel` / `getSkillExperience` |
| Quests, quest points | `Quest.getState`, varp `QP` |
| Achievement diaries | `*_DIARY_*_COMPLETE` varbits per tier, and `STARTED_*_DIARY` varbits per region (any task done) |
| Combat achievements | `CA_POINTS` and `CA_THRESHOLD_*` varbits, `CA_TASK_COMPLETED_*` varps, task names from the game cache |
| Collection log | `COLLECTION_COUNT*` varps, page layout from the game cache, obtained items when you click **Search** |
| Pets | The collection log's own "All Pets" page |
| Supply counts (opt-in) | Only with **Automatic upload** and **Include certain bank data within uploads** both on: the bank container when you open it (`ItemContainerChanged`, bank only), matched by item name against a fixed list (`SupplyItems`) and kept as `{ item: count }` plus when the bank was last opened. Potions count in doses, including the bank's potion storage (its doses are read the way RuneLite's own bank tags plugin does, from the game's potion-store enums and client scripts, not from item names or any value). Nothing else from the bank is kept, and no total or value is made |
| Slayer | Points, task streak, current task and stored task from the `SLAYER_*` varbits and varps, with names from the game cache; the stored task's creature and amount from the Slayer rewards screen when you open it; and the tasks you finish while the plugin is running |
| League details | On a league account only: the league's name from RuneLite's profile type (just "League" if RuneLite doesn't know it yet), and league points from varp `LEAGUE_POINTS_COMPLETED`. The XP multiplier isn't read from the game: it's the **League XP multiplier** you set in the plugin's settings (`LeagueInfo.java`) |
| League trophies | The League Trophies screen in your player-owned house (the League Hall), read when you open it: the highest trophy tier you own per league. Only on your main profile, never on a league's (`LeagueTrophies.java`) |
| Kill counts | Kill-count chat messages ("Your Zulrah kill count is: 87", "Your completed Chambers of Xeric count is: 51", "Your subdued Wintertodt count is: 5", "Your completion count for Tombs of Amascut: Expert Mode is: 3"), and the kill count lines at the top of a collection log page ("Zulrah kills: 87") when it's opened. A count is never lowered |
| Your pace | The time between your kill-count chat messages (per boss), and between kills on your Slayer task (varp `SLAYER_COUNT` going down). Only totals are kept and sent: kills per hour, how many kills that's from, and the day it was measured, never when each kill happened. A gap of more than 45 minutes, or leaving the world, starts a new stretch, and only your latest 50 kills count (`KillPace.java`) |

Collection log items, league trophies, kill counts and your pace are only visible at certain moments, so the
plugin remembers them per account in RuneLite's own config (`ProgressStore.java`, and
`LeagueTrophies.java` for trophies).

**Hiscores (opt-in).** Nothing extra is read from the game. With the **Join the hiscores** setting on, uploads
say so and carry the one-way account tag, and the upload service works out from the profile which
suggestions and goals you finished. It stores which ones and their points, not when.
It also adds up your all-time points from the quests, diaries, combat achievements and collection log
ranks in the profile, and stores only the two totals.

Item goals on the website are tracked through the collection log. Items that aren't in it can be
ticked off by hand.

## Visit counting on the website

The published website (not the plugin, and not the upload service) counts visits with Cloudflare
Web Analytics. It sets no cookies and builds no profile of a person; it reports page loads,
countries, referrers and browser types. It is switched off when your browser sends Do Not Track or
Global Privacy Control, on local testing, and on any address that carries a profile or player name
(`#id=...`, `#Name`), so a profile link is never sent to it. The code is `web/analytics.js`; it
loads nothing while `ANALYTICS_TOKEN` in `web/config.js` is empty. Copy and paste, the
plugin and Automatic upload are unchanged.

## Known gaps

- Combat achievement and collection log layouts come from cache enums and structs
  (combat achievements: 3981–3986, params 1306–1312; collection log: 2102, params 683/689/690).
  If a game update moves them, the website falls back to points and totals.
- Quest skill requirements and the rare-drop list in `web/knowledge-base.js` are hand-curated, so they
  need updating when new content comes out.
- Until the plugin is on the Plugin Hub, testers run it from source in RuneLite's developer mode.
