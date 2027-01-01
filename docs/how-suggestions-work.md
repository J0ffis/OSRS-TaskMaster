# How suggestions work

Everything here happens in the browser, in [`web/recommender.js`](../web/recommender.js) and its parts in `web/engine/`, using
your profile and the hand-written game facts in [`web/knowledge-base.js`](../web/knowledge-base.js).
Nothing is fetched from the internet.

## The pipeline

1. **Generate.** One function per category looks at your profile and lists everything it could
   suggest:

   | Category | Generator | Examples |
   |---|---|---|
   | Levels | `levelCandidates` | Next milestone (70, 80, 99...) for a skill, XP past 99 |
   | Quests | `questCandidates` | Notable quests from `QUESTS`, started quests, the last few for the cape. Each is checked against every requirement the wiki lists (levels, combat level, quest points, prerequisite quests): a quest you haven't started with anything missing is *hidden until unlocked*; a started one stays and says what finishing it needs |
   | Achievement diaries | `diaryCandidates` | The next tier of each region |
   | Combat achievements | `combatCandidates` | Single tasks, or "every Easy task at a boss" |
   | Collection log | `clogCandidates` | Finish a page, get a missing item or a group of similar items |
   | Pets | `petCandidates` | Missing pets |
   | Goals | `goalCandidates` | A card for each unfinished goal you set yourself |

   Each suggestion gets a **base score** (higher is better) and an **effort tier**.
2. **Filter.** Minigames, Wilderness and clue content are removed unless you switch them on
   under *Also include*. Content you can't access yet (for example Vorkath before Dragon Slayer II,
   listed in `CONTENT_REQS`) is hidden and counted under *hidden until unlocked*. That list's
   **Make it a goal** adds what unlocks a row: the quest itself for a locked quest, otherwise a
   goal per missing quest or skill level (noted as "Unlocks Vorkath"). Closing the list after
   adding goals asks whether to plan a route to them.
3. **Score.** A suggestion that moves one of your goals forward gets +25 for each goal, and the
   card says which goal.
4. **Pick.** The list is sorted by score. `pickThree` takes the top cards but prefers different
   categories, then different bosses or pages, so you don't get three Zulrah cards. **Shuffle**
   adds a small, repeatable bit of randomness (the `seed`).

## Fastest logs first (clog hunting)

The **Fastest logs first** toggle (under the category chips, shown while Collection log or Pets
is on) serves collection log and pet cards in order of a rough time estimate, quickest first,
instead of by score. Other categories keep their usual places, and in Mixed each tier is ordered
on its own. **Shuffle** and **Swap** move on to the next quickest, since cards already shown are
skipped. Each log card shows its estimate (for example "~12 h"). Switch off the other categories to
see only log cards.

The estimate (`hours` on each suggestion) comes from the wiki drop rate and the kill rate the
wiki's money making guide for that boss assumes (see below). Where either is missing, it's
TaskMaster's rough guess (`MINUTES_PER_ATTEMPT`, `TAB_MINUTES`, `EFFORT_FALLBACK_HOURS`), and the
card says so: "~12 h (guess)", with a tooltip explaining it (`timeGuess` on the suggestion).
"Complete the log" adds up its missing items (a guess if any of them is), and "any missing piece"
takes the quickest one. An estimate is never shown below its tier's lower limit in `EFFORT_HOURS`
("20+ h" on a Long haul, a guess too): ties there are ordered by the raw drop-rate time.

With Automatic upload, the setting travels with your picks: the RuneLite panel lists log and pet
rows in the same order with their estimate (each pick's `est`), plus a **Collection log** list
(the `Clog` tier: log and pet rows from every tier, quickest first, up to 15), and visitors of a share link or
public profile see your view with it on or off (`view.fastest`).

### Collection log ranks

One card, **Reach <rank> collection log rank**, always points at your next rank (Bronze 100 logged
items, Iron 300, Steel 500, Black 700, Mithril 900, Adamant 1,000, Rune 1,100, Dragon 1,200,
Gilded 1,550). The thresholds are `CLOG_RANKS` in `web/knowledge-base.js`, from the OSRS Wiki's
Collection log page (read 2026-11-30). Any slot counts towards a rank, so the time shown is the
cheapest missing slots added up, from the same per-item estimates as the rest of the log cards
(a guess where those are). Gilded is "90% of total slots, rounded down to the nearest 25", and the
wiki's figure doesn't match its current slot total, so re-check it after a game update.

Your current rank shows on the website next to the collection log count (and on the Collection log
tab, with how many items to the next one). In the RuneLite panel the rank card's count and bar are
recounted from the game's own logged-items total, and it drops off once the rank is reached. The
plugin keeps its own copy of the table (`ClogRanks.java`); a test checks it matches the website's.

## Account types

The plugin records the account type, and suggestions follow it (`applyAccountType` in
`engine/supplies.js`, tables in `knowledge-base.js`):

- **Ironmen** (every kind): quests and diary regions in `IRON_PRIORITIES` that help you supply
  yourself (Barrows gloves, Ava's device, Fossil Island, fairy rings...) get extra score, and the
  card says why.
- **Group Ironmen**: team content (raids and `TEAM_PAGES` such as Nex) gets `GROUP_CONTENT_BOOST`
  and a note that it suits the group.
- **Hardcore** accounts: Wilderness cards and the Wilderness toggle carry a stronger warning, since
  a death there also ends Hardcore status. Wilderness stays opt-in as for everyone.

The website shows the game's helm for the account type in front of the player's name. To compare
account types, load the sample data and use **View the sample as**: a made-up main, Ironman,
Hardcore, Ultimate, Group or Hardcore Group Ironman (`#sample=main`, `iron`, `hcim`, `uim`, `gim`,
`hcgim`). Each is its own account at its own stage of the game (`web/samples/`, made by
`npm run samples` from `tests/make-sample-profiles.mjs`); hardcore samples have no Wilderness
progress. The engine has no rules of its own for Ultimate Ironmen yet: they're treated as Ironmen.

## Not for me

Every suggestion card (and the Challenge card) has **Not for me**, which hides it **for a week**
or **for good**; the slot is refilled like Swap. Hidden suggestions are kept per player in this
browser (`tm.hidden:*` in localStorage), are left out of every tier and the Challenge card, and
are listed under **N hidden by you** in the filters row, where **Show again** brings one back.
Week-long ones come back by themselves. Goal cards don't have it: remove the goal instead.

## Effort tiers

| Tier | Shown as | Roughly |
|---|---|---|
| `Quick` | Quick win | A session or two (3 hours or less) |
| `Medium` | Balanced | A few sessions (up to 20 hours) |
| `Long` | Long haul | Weeks of grinding or rare drops |
| `Challenge` | Challenge card | A huge collection log page, weeks to months. Shown on its own, never among the regular picks |

For collection log items the tier comes from the drop rate: expected hours =
(1 ÷ chance per kill) ÷ kills per hour. Kill-count combat achievements ("Kill Vorkath 50
times") show the time for the kills left, and their tier is the harder of the task's own tier and
that time. The hour limits are `EFFORT_HOURS`.

Every time a player sees says where it comes from, in this order:
- **Your pace:** the plugin times your own kills (the profile's `pace`: kills per hour per boss
  and per Slayer task, totals only; see [what the plugin reads](data-sources.md)). Once it's from
  at least 10 kills measured in the last 120 days, it's used first ("about 3 hours for the 60
  kills left at your pace (22 kills an hour, from your last 40 kills)"). A boss counted under
  several names (raid modes) combines them (`paceOf`).
- **OSRS Wiki:** `WIKI_ATTEMPTS_PER_HOUR` holds the kills (or chests, raids, completions) per
  hour that each boss's money making guide states its profit assumes, read 2026-11-29, with the
  guide's name. Where the wiki has guides for several setups it's a range ("about 4–6 hours at
  22–30 kills an hour, by setup (OSRS Wiki money making guide)").
- **TaskMaster's rough guess:** bosses with no such figure (`MINUTES_PER_ATTEMPT`), the per-tab
  fallback (`TAB_MINUTES`), items with no drop rate (`EFFORT_FALLBACK_HOURS`) and Slayer tasks
  (`SLAYER_KILLS_PER_HOUR`, except boss tasks with a wiki rate). These read "roughly 12 hours
  (TaskMaster's rough guess: 2 min each)".

Fixed rules in `PAGE_EFFORT`, `MONSTER_EFFORT` and `ITEM_EFFORT` win over the maths, for things
like the Fire cape or team content.

Diary cards say which of the tier's requirements (from the wiki, `DIARY_REQS`) are still missing.
A tier you meet, or are within two small gaps of (as Within reach counts it), ranks higher.

Level cards ("Train Cooking to 70") show a time range when the skill has rates in `XP_RATES`:
XP/hour ranges for one mainstream method per level band, copied from the OSRS Wiki's training
guides, e.g. "1.2M XP to go. About 5–7 hours." with "Time based on karambwans" in the reasons. A
band's method keeps applying until the next band starts. The card's tier then follows the middle
of that range instead of the XP gap. Skills whose guides gave no usable figure (the melee skills,
Hitpoints, Magic, Slayer, Hunter, Construction, Farming, Fletching), and levels below a skill's
first band, keep the XP-gap tier and show no time.

## Points

Every suggestion and goal is worth a fixed number of points, shown on its card and in the RuneLite
panel, and counted on the opt-in [hiscores](../sync/README.md#how-it-works). The numbers are
`POINTS` in [`web/points.js`](../web/points.js):

| Task | Points |
|---|---|
| Level | 5 below 50, 10 from 50, 20 from 70, 40 from 80, 75 from 90, 150 for 99 |
| XP past 99 | 100 (25M), 150 (50M), 250 (100M), 400 (200M) |
| Quest | 10 to 100 by the wiki's length; Recipe for Disaster as a whole, nothing for its ten parts |
| Diary tier | 10, 25, 60, 120 |
| Combat achievement | 5, 10, 20, 40, 75, 120 by tier; every task of a tier at a boss is worth one more |
| Combat achievement reward tier (goal) | 25, 50, 100, 200, 350, 500 |
| Collection log item | 10, 25 or 75 by its effort tier; a pet is 100 |
| Completed log | 3 per slot on the page, from 15 to 200 |
| Collection log rank | 25 for Bronze, 25 more for each rank after it |

Every card on the website shows these points in a green TaskMaster tag. Combat achievement cards show the game's own
Combat Achievement points in a second tag beside it.

Points depend on the task, not on how close you are: a level is worth the same with 1M XP to go as
with 10K. Goals you tick off by hand, supply goals, and level or XP goals that are neither a
milestone nor suggested are worth nothing, so they can't be used to collect points.
On a pinned route, quest and diary steps count too.

The hiscores' **All-time** tab is the full total at the same values: every quest, diary tier, combat
achievement, combat reward tier and collection log rank you've done, whenever that was, plus every
task on the **Points** tab. A task in both counts once. Levels, XP and single log items, pets or logs
count only when you finished them with TaskMaster after joining.

## Within reach

The row under the summary lists notable quests and the next tier of each achievement diary that
you can do now (**Ready now**) or are at most two requirements from (**N to go**: each within 5
skill levels, 3 combat levels, 10 quest points or one quest). Requirements come from
`QUEST_PREREQS`, `QUESTS[...].reqs` and `DIARY_REQS` in the knowledge base (taken from the OSRS
Wiki). Quests a profile doesn't list are shown with a **?** and don't block.

For Ironman accounts the levels behind the items they must make themselves (see the supplies
step in the route planner) count as requirements too, labelled "(for your magic logs)". A tier that
needs 69 Hunter for its fur is not "within reach" at 63 Hunter, even if the diary itself only asks 66.

Anything that just opened up ranks first and says why: a level reached in the last 8 hours, a
quest or the tier below finished in that time, or something marked done by hand in the last two
weeks. "Recent" uses the same 8-hour history as the next section.

## Since last time (the last 8 hours)

Under your name, a line sums up your progress over a rolling 8 hours: levels (hover for which),
XP, quests, diary tiers, combat achievements, Slayer tasks (hover for which), new collection log
slots, pets and goals finished, e.g. "Last 8 hours: +3 levels · +1.9M XP · 2 Slayer tasks". Slayer
tasks are the ones the plugin saw finished while it was running; with a profile from an older
plugin it falls back to the rise in your task streak, which a Turael task resets, so it may count
fewer but never more. It compares the synced profile with
how it was 8 hours earlier, so frequent syncs (Automatic upload sends one every 10 to 30 minutes) add
up instead of resetting it. When this browser hasn't seen a profile that old yet, it says so
("Last 3 h").

The page keeps a short history of compact profiles it has seen in `tm.history:*`
(`compactProfile`): at most one every 30 minutes plus the newest, trimmed to the one 8 hours back.
A profile with values that can't be right (`profileIssues`, for example quest points but no
finished quest) is shown with its warning but not kept, so it can't make later progress look bigger.
It compares synced profiles only, so progress marked by hand counts once a sync confirms it.

## Route planner

**Plan a route** (in the Goals panel, once you have an unfinished goal) turns the goals you tick
into one ordered list of steps (`planRoute` in `engine/route.js`):

1. Each goal is expanded into what it needs. Quests come from `web/data/quest-reqs.json`, a
   snapshot of every quest's and miniquest's requirements from the OSRS Wiki: skills, quest
   points, combat level and prerequisite quests, followed all the way down the chain (Recipe for
   Disaster's parts included). Diary tiers use `DIARY_REQS` (skills, quests, quest points, combat
   level), and collection log pages, pets, items and combat achievements their access gates
   (`CONTENT_REQS`). Requirements you already meet are dropped. Anything else a quest needs that
   isn't a level or a quest ("100 Kudos", "Access to Keldagrim") is shown on its step; what you
   must be able to fight is kept in the file but not shown.
2. Shared requirements become one step ("shared by 2"), and one skill's targets are trained in
   order (Cooking to 90, then to 95, each timed from the one before). Each step says what asks
   for it directly ("Train Crafting to 49 · Needed for The Hand in the Sand"), not only which
   goal it's on the way to.
   - A skill you can't train until a quest is done (`SKILL_UNLOCK_QUESTS`: Herblore needs Druidic
     Ritual, Sailing needs Pandemonium) gets that quest before its first training step.
   - **Boosts.** Where the OSRS Wiki marks a quest's skill requirement "Boostable" (its "Quests by
     skill" tables), the planner trains only up to the boosted level and the quest step says how
     ("35 Agility can be reached with a Summer pie (+5)"); **Within reach** counts such a level as
     met and the card says "(with a Summer pie, +5)". The boosts are one flat, fixed consumable per
     skill from the wiki's "Temporary skill boost" page (`boosts` in `quest-reqs.json`). Ironman
     accounts get none, because how they would make the pie or potion isn't checked, and
     requirements the wiki doesn't mark boostable (or marks "No", like Song of the Elves' stats)
     are never lowered. Boosts only last a few minutes, so train to the lower level, then boost
     for the quest.
   - **Quest experience.** Each quest step says what it gives ("Gives 18,650 Defence XP and 18,650
     Strength XP"), from the OSRS Wiki's "Quest experience rewards" page (saved in
     `quest-reqs.json`). A quest on the route that gives a fixed amount in a skill is put before
     that skill's training (unless the quest itself needs that training first), and the training
     is timed from the XP the quest already gave: "12,725 XP of this comes from The Knight's Sword
     earlier on this route", or "Covered by..." when it reaches the target. **Lamps** (rewards where
     you choose the skill, such as Client of Kourend's two 500 XP lamps) are listed on the quest
     but never counted towards a skill, because that choice is yours. Rewards the wiki describes
     only in words (While Guthix Sleeps' Slayer XP is 15 times your level; the Observatory's random
     reward) are shown as text and not counted either.
   - **Ironman accounts** (every type) can't buy quest items on the Grand Exchange, and making
     them can need a skill the quest itself doesn't ask for (Desert Treasure I's magic logs need
     Woodcutting 75; a mith grapple for a diary shortcut needs Smithing 59 and Fletching 59).
     For the quests and diary tiers in `IRON_SUPPLIES` a **Get your own supplies** step goes
     just before the quest or tier, listing each item, the usual way to get it (`IRON_ITEMS`),
     other ways, and which levels you still lack. Those levels become training steps before it,
     tagged **Ironman** when nothing else on the route needs them. Quest and diary cards for
     Ironmen get a line too ("Ironman: you'll make your own magic logs (Woodcutting 75)"). Items
     and levels come from the OSRS Wiki's quest, diary and item pages; only the quests and tiers
     listed have been checked so far. Items you can buy from a shop, pick up, or are given
     during the quest or task are left out.
   - **Reach N quest points** counts the quests earlier on the route that don't wait for the
     points themselves, then adds the quickest quests you can start right now (every requirement
     met) for the rest: fewest hours per point by the wiki's quest length, more points first on
     a tie. The step says how the total is made up, and anything still short.
3. Steps are ordered so every step comes after what it depends on, and among the steps that are
   ready, the one on the way to the goal that's closest to done goes first (quests weighed by
   their wiki length). Goals therefore finish
   one by one instead of all at the end.

Training steps show a time when the skill has wiki rates (`XP_RATES`); quests and other steps
don't, and the total says how many steps have no time. A quest the profile doesn't list (a
trimmed profile, or a quest newer than the plugin) isn't guessed at: it's named below the route
instead. Quests the snapshot doesn't cover are listed too, to check on the wiki; custom goals
aren't planned. The planner only reads, so it's available on view-only pages too.

**Pin this route to the page** keeps it in a **Your route** panel above the Goals panel: the
next few steps, how many are done and the time left, with **See all steps**, **Change goals** and
**Unpin**. Only the chosen goals are saved (per profile, in this browser, `tm.route:*`); the steps
are planned again on every load, so finished ones drop off and the count goes up as you sync.
A step counts as done only when the profile shows it (a level reached, a quest finished), so
removing a goal from the route doesn't count its steps as done.

**Changing the order.** In the planner you can drag a step by its ⠿ handle (or use its ▲ ▼ arrows, or
the arrow keys on the handle) to put the steps in the order you'd rather do them. A step can't go
before something it needs (a level, a quest, quest points, the supplies an Ironman has to get), and
nothing can go after a step that needs it: drag Song of the Elves above the Smithing training it
needs and it stops just below it, with a note saying why. One thing is only a preference: a quest
that gives XP in a skill is normally put before that skill's training so the XP counts; you may put
it after, and that training step then says the quest's XP isn't counted and its time goes up.
**Reset to suggested order** puts everything back. A pinned route keeps your order (with the goals,
in `tm.route:*`) and shows a **Custom order** tag; steps your order doesn't mention yet (a goal you
add later) slot in where the planner would have put them. View-only pages show the owner's order but
have no handles.

## Combat Achievement points

The top of the Combat tab shows the points you have out of every point there is (added up from the tasks in your
profile), your reward tier, and how many points the next one needs. With combat goals on your pinned route it also shows
where they would take you (`caPointsAfter` in `engine/combat.js`); without any there, it counts all your goals. A task that
two goals cover counts once. A goal for a reward tier counts as having that tier's points, so the tasks you picked to get
there aren't added on top.

## Finding combat achievements

The Combat tab's search (`caSearch` in `engine/combat.js`) finds tasks by boss and by the game's own kinds: Speed, Kill
Count (also "KC" or "kill"), Perfection, Mechanical, Restriction and Stamina. Profiles hold each task's kind as a number
(`CA_TYPES`). A boss whose name contains what was typed is always found too.

## Combat achievement planner

**Plan a tier** (in the Combat tab, or **Pick bosses** on a CA tier goal) plans a combat
achievement reward tier (`caTierPlan` in `engine/combat.js`):

1. Pick a reward tier you haven't reached, and the hardest task tier to count (**Count tasks up
   to**, the reward tier by default). Going for Elite counts Easy to Elite tasks only, so the
   plan stays below Master and Grandmaster content; set it lower to stay further down.
2. Every boss with unfinished tasks in that range is listed with its points, tasks by tier, an
   effort label and any access gate (`CONTENT_REQS`). Tasks not tied to a boss ("Other") are one
   row. Bosses are ordered by points for the work: each task costs more the harder its tier
   (`CA_TASK_COST`) and each boss adds a fixed cost (`CA_BOSS_COST`), so a boss with several
   tasks beats several bosses with one each. Locked bosses come last.
3. **Pick for me** ticks the fewest bosses, in that order, that cover the points still needed
   (dropping any the others make redundant); when even all of them fall short it ticks them all
   and says by how much.
   Each boss has a **Tasks** button that opens its unfinished tasks as cards like the ones in the
   Combat tab (name, boss, description, with the tier and points where the tab says "to do"), so
   you can tick single tasks instead of the whole boss. A boss with only some tasks ticked shows
   a dash in its box and counts only those points.
4. **Add as goals and plan a route** adds the tier as a goal, then one goal per boss with every
   task ticked ("Every task up to Elite at Vorkath", type `caboss`, remembering the tier it's
   for) and one goal per task for bosses with only some ticked (type `catask`, same tier
   memory), reusing goals you already have, and opens the route planner with them ticked. The route puts each boss's quest
   and Slayer unlocks before it, and the tier goal after its bosses.

The quest snapshot (requirements, length and quest point reward) is refreshed by
`scripts/update-quest-reqs.mjs` (`npm run quest-reqs`, also run by `Update-GameData.ps1`). It asks
the wiki only when the game has a quest the file doesn't cover yet (`--full` asks anyway), in three
requests (the quest bucket, and the free-to-play and members quest lists for quest points), and the file only changes when the requirements
did. `npm run check` warns when the hand tables (`QUESTS`, `QUEST_PREREQS`)
disagree with it; the snapshot wins wherever it has the quest, and the hand tables are the
fallback if it fails to load. The same snapshot drives the quest cards under **Within reach**.

A quest's suggestion card, and the card for a quest you made a goal, say what it still needs (the
same list), and open out under **Rewards & unlocks** with what finishing it gives and opens: quest
points and length, the experience and lamps (see above), training it unlocks, bosses and areas
TaskMaster knows it gates, and the quests that need it. All of that is from this snapshot and the
hand tables; item and area rewards that are not in the snapshot are on the quest's wiki page.

## Supply goals (optional bank counts)

A goal can ask for a number of supplies: **Keep at least N** (the bank holds N now) or **Gather N more**
(N above the count when the goal was made). The goal form lists the items in `SUPPLY_ITEMS`: food,
potions (counted in doses, every dose size of a potion added up), potion secondaries, ammo, herbs
(with coral), ores, bars, gems, planks and logs, plus the Ironman quest items. The counts come only
from the plugin's opt-in **Include certain bank data within uploads** (which needs Automatic upload)
and are as of the last time the bank was opened, which every number says. Only you see them: never a
share link or public profile. Without them the goal is ticked off by hand.

- *Keep* goals stay in the list while met; *Gather* goals leave it when done, like other goals.
- A *Gather* goal takes its starting count from the latest bank count when it is made, or from the
  first count after your next bank visit if there is none yet. That starting count is set once and
  kept: counts going missing for a while never move it.
- On an Ironman route, supplies the bank already holds in full drop out of the supplies step (and
  the training only they needed); partly held ones say how many you hold.

## Marking progress by hand

**Mark progress by hand** (in the summary) adds *Mark done* buttons to quest, diary and combat
achievement cards, and toggles to the Quests and Diaries tabs. Marks are kept in this browser
(`tm.marks:*`), are laid over the synced profile everywhere (suggestions, goals, counts, Within
reach), and are dropped as soon as a sync shows the same thing done. Quest points don't change
until the next sync, since the profile doesn't say how many each quest is worth.

## Progress counters

Cards show a short counter beside the bar. Combat achievements that ask for a number of kills
("Kill Vorkath 50 times") compare against the synced kill count (`?/50 kills` when it hasn't
synced). The plugin records kill counts from kill-count chat messages and from the header of a
boss's collection log page when it's opened, so opening the page is enough for old kills. Tasks
that need kills in one trip, in a row or under conditions don't. A task's boss can count under
another name in those messages ("Corrupted Hunllef" tasks count the Corrupted Gauntlet): those
are listed in `KC_CA_NAMES`. Other combat
achievements show how much of their tier is done; collection log cards show slots, diaries tiers.

## Tuning it

Most changes only need [`web/knowledge-base.js`](../web/knowledge-base.js), which is plain data.

- **Suggest a quest more (or less):** change its `weight` in `QUESTS`, or add a new entry:
  ```js
  "Lost City": { why: "Zanaris access and dragon longsword/dagger.", reqs: { crafting: 31, woodcutting: 36 }, weight: 6 },
  ```
  `why` is shown on the card, `reqs` are the main skill requirements (only used when the wiki
  snapshot, `web/data/quest-reqs.json`, isn't loaded), and `weight` is how important it is
  (about 3–10).
- **Make a collection log page feel easier:** add it to `CLOG_EASE` with a bonus score.
- **A boss is slower or faster than assumed:** if its wiki money making guide states a new rate,
  update `WIKI_ATTEMPTS_PER_HOUR` (with the guide and the date read). Change `MINUTES_PER_ATTEMPT`
  only for bosses the wiki gives no rate for: those times show as rough guesses.
- **Hide content until a requirement is met:** add a line to `CONTENT_REQS`.

After an edit, reload the page. With **Load sample data** you can check the result without a
real profile.

### Checking an edit

The website silently ignores a rule it can't use: a misspelt item, page, quest or boss name, or a
tier that doesn't exist (`"Long-Haul"` instead of `"Long"`). Two checks catch that (they need
[Node.js](https://nodejs.org/), nothing else):

```powershell
npm run check   # knowledge-base.js against the game's own names, with "did you mean" hints
npm test        # the checker's tests, the suggestion snapshots and the other website tests
```

- **The checker** (`tests/check-knowledge-base.mjs`) compares every name in the knowledge base
  with `tests/fixtures/game-names.json`: the game's collection log pages and items, quests,
  diary regions and combat achievements, without any player's progress. After a game update adds
  pages, items or quests, log in with the plugin and run `scripts\Update-GameData.ps1` (or just
  `npm run game-names`), which refreshes that file from the profile the plugin saved.
- **The suggestion snapshots** (`tests/suggestions.test.mjs`) list what the recommender suggests
  for two fixed test accounts: the sample profile, and a made-up account with every page, quest
  and task. A change to the suggestions fails the test until you accept it with
  `npm run test:update`; the diff of `tests/suggestions.test.mjs.snapshot` then shows exactly
  which suggestions moved, appeared or went, with their tier and score.

Both run before every publish of the website, so a mistake stops the deploy instead of reaching
players.

## Where the data comes from

The profile is written by the RuneLite plugin; [data-sources.md](data-sources.md) lists exactly
what it reads. Drop rates are a saved snapshot from the OSRS Wiki in `web/data/drop-rates.json`,
refreshed by hand with `scripts/Update-DropRates.ps1`. Quest requirements are another wiki
snapshot, `web/data/quest-reqs.json` (requirements, quest points and experience rewards),
refreshed with `scripts/update-quest-reqs.mjs`. Both
scripts only ask the wiki about what the files don't cover yet, so re-running them is cheap.
