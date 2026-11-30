# Publishing to the Plugin Hub

`plugin/` already has what the Hub needs: `runelite-plugin.properties`, `LICENSE`
(BSD-2-Clause), `icon.png` (48×72) and a player-facing `README.md`.

The Hub only builds plugins from their own repository, with the Gradle project at the root. So
when the plugin is stable:

1. Create an empty GitHub repository, for example `J0ffis/osrs-taskmaster-plugin`.
2. Copy `plugin/` into it with its history:
   ```powershell
   git subtree split --prefix plugin -b plugin-hub
   git push https://github.com/J0ffis/osrs-taskmaster-plugin.git plugin-hub:main
   ```
3. Fork `runelite/plugin-hub` and add a file `plugins/osrs-taskmaster` containing:
   ```
   repository=https://github.com/J0ffis/osrs-taskmaster-plugin.git
   commit=<full commit hash from step 2>
   ```
4. Open a pull request and answer the reviewers. Each later plugin update is a new pull request
   with a new commit hash.

## Before submitting

- Deploy the sync service (`sync/README.md`) and make sure `DEFAULT_UPLOAD_SERVER` and
  `DEFAULT_WEBSITE` in `TaskMasterConfig.java` are the live addresses.
- Decide whether the first Plugin Hub version offers Automatic upload. To offer it, run
  `.\scripts\Set-UploadLive.ps1` (it checks the service answers, then sets the plugin and the
  website together), update the docs it lists, and run the tests: see
  [Going live](../README.md#going-live-one-switch). Submitting with it off is fine too; it then
  needs a later plugin update to switch on.
- Automatic upload is the reason `runelite-plugin.properties` carries a `warning`: it's off by
  default, and the warning tells players what's sent if they switch it on. Keep the warning, the
  plugin README's "What is sent" and the option texts in step with what the plugin sends.

## What the plugin already follows

The Hub's rules (the wiki's *Rejected or Rolled Back Features*, *Plugin Hub Review* and the
plugin-hub README) are checked against the plugin like this:

- **Build:** `build=standard` in `runelite-plugin.properties`, so the Hub uses its own
  `build.gradle`. The dependencies are only RuneLite's own (client, Lombok 1.18.30, JUnit 4.12,
  jshell), exactly the Hub's example plugin; Java 11.
- **Files:** the plugin's own folder through `Plugin.getPluginDirectory()` and RuneLite's
  `Filepath` (`internalName = "TaskMaster"`, and `legacyDataDirectory` moves the folder older
  versions made). No `java.io` file code, no `Filepath.Unchecked` (not even in tests: the Hub
  says it stops automatic review).
- **Network:** only RuneLite's injected `OkHttpClient` and `Gson`. The upload service's address
  and the website's address are fixed constants; only RuneLite's developer mode (which
  `Local-TaskMaster Testing.bat` uses) can point them elsewhere.
- **Not used:** reflection, subprocesses, `LinkBrowser.open`, `Thread.sleep`, `menuAction`,
  `runScript`, `hopToWorld`, other players' data, menu entries or interface changes.
- **What is sent:** the warning and the README say it. The raw account hash never leaves
  RuneLite: public profiles send a one-way tag. Public profiles are unverified and say so, with a
  report link, and `sync/README.md` explains the takedown.
