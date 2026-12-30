# OSRS TaskMaster

**Not sure what to grind next? Get suggestions picked for your account**, from quick wins for tonight
to long hauls for the month ahead.

They're based on your levels, quests, diaries, combat achievements, collection log, pets and goals.

[Website](https://tasks.taskmasterhq.app/) · [See an example](https://tasks.taskmasterhq.app/#sample=main)

<p>
  <img src="images/panel.png" width="250" valign="top" alt="The side panel's list of suggestions: a combat achievement, two levels, a collection log item and a quest">
  <img src="images/website.png" width="540" valign="top" alt="The TaskMaster website showing a made-up account, with quests and diaries that are within reach">
</p>

*Suggestions in the side panel (with Automatic upload on), and the website.*

## How to use it

1. Log in and open the **OSRS TaskMaster** panel in RuneLite's sidebar.
2. Click **Copy my profile**.
3. Click **Open website** and press **Ctrl+V** on the page.

For your full collection log, open it in game, click **Search** once, then copy your profile again.

This way nothing is uploaded: the website keeps your profile in your browser.

## Automatic upload (optional)

Switch on **Automatic upload** in the plugin's settings to skip the copying. Your profile then uploads
as you play, and you get:

- **Your next grinds** in the panel: suggestions from quick wins to long hauls. Click one to open it on
  the website, or right-click it to make it a goal.
- **Your route** in the panel: the next steps of a route you pinned on the website. It can also show on the
  game screen.
- **Completed!** alerts when you finish a goal, suggestion or route step.

New suggestions are made by the website, so open it now and then for a fresh list.

### Hiscores

Switch on **Join the hiscores** to earn TaskMaster points for the suggestions and goals you finish. Your
name, points and number of tasks done then show on the public [hiscores](https://hiscores.taskmasterhq.app/).
**Points** and **Tasks done** count from when you join. **All-time** also counts quests, diaries, combat
achievements and collection log ranks from before. League accounts can't join.

## Your data

Nothing is sent unless you switch on Automatic upload. It sends your profile to
`sync.taskmasterhq.app`, TaskMaster's own server, which RuneLite doesn't control or verify.

### What is sent

- Your character name, account type, combat level, levels and XP.
- Quests, diaries, combat achievements, collection log and pets.
- Kill counts and pace: kills per hour, how many kills that's from, and the day it was last measured.
- Slayer points, streak, current and stored tasks, and up to 20 recent tasks with the time each was finished.
- League name, points, XP multiplier and trophies.
- Goals you add from the panel, and a secret upload key the plugin makes for each account.
- The time your profile was last updated.
- **Only with a public profile or the hiscores on:** a one-way tag made from your account hash, to tell
  whether a name is yours. The hash itself is never sent.
- **Only with "Include certain bank data within uploads" on:** how many you have of a
  [fixed list of supplies](src/main/java/com/osrstaskmaster/SupplyItems.java), and when you last opened your
  bank. Only you can see these.

Your inventory, equipment and wealth are never read.

The server can see your IP address but doesn't log or store it. The one exception is a scrambled code made
from it, kept for up to about two hours after an account's first upload to stop floods of fake players.

### Who can see it

- **Your profile is private by default,** but anyone with your link can see your progress and goals. They
  can't see your bank counts, when you finished Slayer tasks, or league trophies you haven't chosen to show.
- **Copy share link** gives a view-only link. **Open website** uses your own link, which can change your
  goals, so don't share that one. **Reset my links** stops every old link working.
- **Show my profile publicly** lets anyone look you up by name.
- Names and hiscores aren't verified. If someone is using your name, email **reports@taskmasterhq.app**.

### Removing it

- **Delete my uploaded data** in the panel removes everything, including your hiscores entry.
- **Switching off Automatic upload** tells the server to take down your public page and delete your bank
  counts. Private links and your hiscores entry stay.
- **Switching off Join the hiscores** takes your name off. Your points are kept in case you come back.
- **After about 3 months without an upload,** your profile and goals are deleted. A hiscores entry is kept.

The first three are done for one account at a time, when you're logged in to it.

## Leagues

A league account gets its own profile and link, so it never replaces your main one, and it's never listed
publicly. Set **League XP multiplier** in the settings to match your league. To add trophies from past
leagues to your main profile, open the League Trophies screen in your house, then choose which to show on
the website.

## Settings

| Setting | Default |
|---|---|
| Keep profile up to date | On |
| Min minutes between updates | 10 |
| Chat message when done, Pop-up when done | On |
| Show route on screen, Route steps on screen | Off, 3 |
| Chat message when upload is queued | On |
| League XP multiplier | 1 |
| Automatic upload | Off |
| Include certain bank data within uploads | Off |
| Show my profile publicly | Off |
| Join the hiscores | Off |

Your latest profile is also saved on your PC, in `.runelite/plugin-data/osrs-taskmaster/`.

## Support

Report problems or ideas on [GitHub](https://github.com/J0ffis/osrs-taskmaster-plugin/issues), where
anyone can read them.

OSRS TaskMaster is a free fan-made tool. It isn't made by or affiliated with Jagex or RuneLite.
