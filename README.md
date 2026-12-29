<div align="center">
  <a href="https://tasks.taskmasterhq.app/">
    <img src="web/icon.svg" alt="" width="80" height="80">
  </a>
  <h1>OSRS TaskMaster</h1>
  <p><b>Not sure what to grind next in Old School RuneScape?<br>Get three suggestions picked for your account.</b></p>
  <p>
    <a href="https://tasks.taskmasterhq.app/">Website</a> ·
    <a href="https://tasks.taskmasterhq.app/#sample=main">See an example</a> ·
    <a href="TESTER-GUIDE.md">Tester guide</a> ·
    <a href="https://hiscores.taskmasterhq.app/">Hiscores</a>
  </p>
</div>

![The website showing a made-up account, with quests and diaries that are within reach](docs/screenshot.png)

## What it does

- **Suggests your next grind**, from quick wins for tonight to long hauls for the month ahead.
- **Knows your account:** levels, quests, diaries, combat achievements, collection log, pets, and
  any goals you set.
- **Shows what's within reach:** the quests and diaries you can do now, or are nearly ready for.
- **Plans a route** through your goals and towards your next combat achievement tier.

It has two parts: a RuneLite plugin that reads your progress, and a website that turns it into
suggestions.

## Try it

**Just looking?** Open the [example account](https://tasks.taskmasterhq.app/#sample=main). There's
nothing to install.

**With your own account** (Windows). The plugin isn't on RuneLite's Plugin Hub yet, so for now you
run it from this download:

1. Click **Code → Download ZIP** at the top of this page, then extract it.
2. Double-click **Start TaskMaster.bat**. It starts a separate copy of RuneLite with the plugin.
3. Log in, open the **OSRS TaskMaster** panel in RuneLite's sidebar and click **Open website**.

Started this way, the plugin uploads your progress to TaskMaster's server. **Delete my uploaded
data** in the panel removes it. To keep everything on your own PC, use
**Local-TaskMaster Testing.bat** instead. The [tester guide](TESTER-GUIDE.md) covers both, step by
step.

## Your data

- **Uploading is your choice.** In the plugin's own settings, Automatic upload is off. Without it,
  you copy your profile from the plugin and paste it on the website, which keeps it in your browser.
- **Your inventory and equipment are never read.** Your bank is only read if you switch that on, and
  then only to count a fixed list of supplies, which only you can see.
- **Uploaded profiles are private by default,** but anyone with your link can see your progress and
  goals. Being found by name and joining the hiscores are both optional.
- **Unused profiles are deleted** after about 3 months without an upload. Hiscores entries are kept,
  unless you use **Delete my uploaded data**.

More detail: [what the plugin reads](docs/data-sources.md) and
[what it sends](plugin/README.md#automatic-upload-optional).

## For developers

| Folder | What's in it |
|---|---|
| [`plugin/`](plugin/README.md) | The RuneLite plugin (Java) |
| `web/` | The website (plain JavaScript, no build step) |
| [`sync/`](sync/README.md) | The upload service (Cloudflare Worker) |
| `scripts/`, `tools/`, `tests/` | Launchers, game data updates and checks |

Start with the [development guide](docs/development.md). To change what gets suggested, read
[how suggestions work](docs/how-suggestions-work.md).

## Credits

Drop rates, XP rates and quest requirements come from the
[Old School RuneScape Wiki](https://oldschool.runescape.wiki/) (CC BY-NC-SA 3.0). Game images are
© Jagex Ltd. The plugin's code is under the [BSD 2-Clause licence](plugin/LICENSE).

OSRS TaskMaster is a free fan-made tool. It isn't made by or affiliated with Jagex.
