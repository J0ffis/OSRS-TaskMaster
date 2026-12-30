# Publishing to the Plugin Hub

`plugin/` already has what the Hub needs: `runelite-plugin.properties`, `LICENSE`
(BSD-2-Clause), `icon.png` (48×72) and a player-facing `README.md`.

The Hub only builds plugins from their own repository, with the Gradle project at the root. So
`plugin/` is kept as a standalone repository next to this one (`C:\Git\OSRS-TaskMaster-plugin`),
made from `plugin/` and its history by a script:

```powershell
.\scripts\Sync-PluginRepo.ps1            # create the standalone repository, or bring it up to date
```

It is repeatable and only ever adds new commits on top (a fast-forward), so plugin changes are
made here, as usual, and the script is run again; nothing is committed in the standalone copy. It
doesn't push unless you pass `-Push`, and it prints the Hub entry below with the current commit.

To publish for the first time:

1. Create an empty GitHub repository, for example `J0ffis/osrs-taskmaster-plugin` (public, no
   README or licence: the standalone repository already has them).
2. Add it as the remote and push:
   ```powershell
   git -C C:\Git\OSRS-TaskMaster-plugin remote add origin https://github.com/J0ffis/osrs-taskmaster-plugin.git
   .\scripts\Sync-PluginRepo.ps1 -Push
   ```
3. Fork `runelite/plugin-hub` and add a file `plugins/osrs-taskmaster` (the script prints it):
   ```
   repository=https://github.com/J0ffis/osrs-taskmaster-plugin.git
   commit=<full commit hash the script prints>
   warning=<the text of docs/plugin-hub-warning.txt, one line>
   ```
   The file must be called `osrs-taskmaster`: the Hub's build fails unless the name equals
   `internalName` in `TaskMasterPlugin.java`. The Hub shows `warning` before install for plugins
   that talk to a third-party server. It belongs in this entry only: the build refuses it (and any
   other key it doesn't know) in `runelite-plugin.properties`, so the text is kept in
   [plugin-hub-warning.txt](plugin-hub-warning.txt), where the script reads it.
4. Open a pull request and answer the reviewers. Each later plugin update is a new pull request
   with a new commit hash (run the script, then change `commit=`).

## Before submitting

- Deploy the sync service (`sync/README.md`) and make sure `DEFAULT_UPLOAD_SERVER` and
  `DEFAULT_WEBSITE` in `TaskMasterConfig.java` are the live addresses.
- **Decided 2026-12-08: the first Plugin Hub version ships with Automatic upload on.** The
  switch (`.\scripts\Set-UploadLive.ps1`, see [Going live](development.md#going-live-one-switch))
  is already on in main.
- Automatic upload is the reason the Hub entry carries a `warning`: it's off by default. The warning is
  short on purpose: it names the server, the kinds of data and who can see them. The plugin README's
  "What is sent" has the full list. Keep all three (the warning, that list and the option texts) in
  step with what the plugin sends. The
  setting itself also has the warning RuneLite's guidelines ask for (`warning` on `autoUpload` in
  `TaskMasterConfig.java`), which RuneLite shows with Yes and No each time the box is clicked.
- **Decided 2026-12-29: the hiscores stay in the Hub version, with the All-time tab.** They are opt
  in (**Join the hiscores**, off by default, needs Automatic upload to join) and rank TaskMaster's own
  points, which the service works out and keeps. All-time also gives those points for the quests,
  diaries, combat achievements and collection log ranks a player had before joining. The pull request must describe the hiscores plainly, the All-time
  tab included, so a reviewer doesn't have to find them.
- **Bank data (opt in).** "Include certain bank data within uploads" (off by default, needs Automatic
  upload) reads the bank container (and the potion storage, by running the same two client scripts as RuneLite's bank tags plugin) only when it is opened and keeps only the named items in
  `SupplyItems.java` (generated from `SUPPLY_ITEMS`; `tests/supply-items.test.mjs` checks the two
  match). No totals or values, no inventory or equipment. The warning, the README and the option
  text all say so. Expect the reviewer to look at this: the list is fixed and visible in the source.

## What the plugin already follows

The Hub's rules (the wiki's *Rejected or Rolled Back Features*, *Plugin Hub Review* and the
plugin-hub README) are checked against the plugin like this:

- **Build:** `build=standard` in `runelite-plugin.properties`, so the Hub uses its own
  `build.gradle`. The dependencies are only RuneLite's own (client, Lombok 1.18.30, JUnit 4.12,
  jshell), exactly the Hub's example plugin; Java 11.
- **Files:** the plugin's own folder through `Plugin.getPluginDirectory()` and RuneLite's
  `Filepath` (`internalName = "osrs-taskmaster"`, so `.runelite/plugin-data/osrs-taskmaster`;
  `legacyDataDirectory` moves the folder the oldest versions made in `.runelite`). The
  `plugin-data/TaskMaster` folder of earlier test versions isn't moved: it only holds saved copies
  of the profile, and the plugin saves a new one at the next login. No `java.io` file code, no `Filepath.Unchecked` (not even in tests: the Hub
  says it stops automatic review).
- **Network:** only RuneLite's injected `OkHttpClient` and `Gson`. The upload service's address
  and the website's address are fixed constants; only RuneLite's developer mode (which
  `Local-TaskMaster Testing.bat` uses) can point them elsewhere.
- **`runScript`:** used in one place, `SupplyTracker.potionStore()`. With the bank option and Automatic
  upload both on, opening the bank runs two of the game's own scripts for each potion in the potion
  storage: one gives the doses stored, the other the dose size picked for withdrawing. Only the numbers
  they return are read; the plugin runs no other script.
- **Not used:** reflection, subprocesses, `LinkBrowser.open`, `Thread.sleep`, `menuAction`,
  `hopToWorld`, other players' data, menu entries or interface changes.
- **What is sent:** the README has the full list, and the warning sums it up. The raw account hash never leaves
  RuneLite: public profiles send a one-way tag. Public profiles are unverified and say so, with a
  report address, and `sync/README.md` explains the takedown.
