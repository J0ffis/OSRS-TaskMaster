// The website's main paths, in a real browser (playwright.config.mjs). The suggestions themselves are tested
// in tests/*.test.mjs; this is about the page: that it works, with a mouse, a keyboard and on a phone.

import { damaged, toText } from "../damaged-profiles.mjs";
import { SAMPLE_IDS } from "../test-account.mjs";
import { account, api, expect, importFile, openSample, test, uniq, uploaded } from "./page.mjs";

const cards = (page) => page.locator("#cards .card");
const titles = (page) => cards(page).locator("h3").allTextContents();

test("start page: loads, and Load sample data opens suggestions", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What should you grind next?" })).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await page.getByRole("button", { name: "Load sample data" }).click();
  await expect(cards(page)).toHaveCount(3);
  await page.locator("#home").click();
  await expect(page.locator("#intro")).toBeVisible();
});

for (const id of SAMPLE_IDS) {
  test(`sample account ${id}: suggestions, for every grind style`, async ({ page }) => {
    await openSample(page, id);
    await expect(page.locator("#sampletype")).toHaveValue(id);
    await expect(cards(page)).toHaveCount(3);
    for (const [style, n] of [["Quick wins", 3], ["Long haul", 3], ["Mixed", 7]]) {
      await page.getByRole("radio", { name: style }).click();
      await expect(cards(page)).toHaveCount(n);
    }
  });
}

test("shuffle and categories change the suggestions, and a reload keeps the settings", async ({ page }) => {
  await openSample(page);
  const before = await titles(page);
  await page.locator("#shuffle").click();
  expect(await titles(page)).not.toEqual(before);
  const quests = page.locator('#chips [data-cat="quests"]');
  await quests.click();
  await expect(quests).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("radio", { name: "Mixed" }).click();
  await expect(page.locator("#cards .catname", { hasText: "Quests" })).toHaveCount(0);
  await page.reload();
  await expect(quests).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("radio", { name: "Mixed" })).toHaveAttribute("aria-checked", "true");
});

test("keyboard: Swap and Not for me keep its place", async ({ page }) => {
  await openSample(page);
  const swap = page.locator('#cards [data-swap="1"]');
  await swap.focus();
  const before = await titles(page);
  await page.keyboard.press("Enter");
  await expect(swap).toBeFocused();
  const after = await titles(page);
  expect(after[1]).not.toBe(before[1]);
  expect([after[0], after[2]]).toEqual([before[0], before[2]]);

  const hide = page.locator('#cards [data-notforme="1"]');
  await hide.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "For a week" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter"); // Cancel
  await expect(hide).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter"); // For a week
  await expect(swap).toBeFocused();
  expect(await titles(page)).not.toContain(after[1]);
  await page.locator("#hiddenbtn").click();
  await expect(page.locator("#hiddendlg")).toContainText(after[1]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#hiddendlg")).toBeHidden();
});

test("keyboard: the arrow keys move between grind styles and tabs", async ({ page }) => {
  await openSample(page);
  await page.getByRole("radio", { name: "Balanced" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Long haul" })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Long haul" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("tab", { name: "Skills" }).focus();
  for (const name of ["Quests", "Diaries", "Combat", "Collection log", "Pets", "Skills"]) {
    await page.keyboard.press("ArrowRight");
    const tab = page.getByRole("tab", { name, exact: true });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name, exact: true })).not.toBeEmpty();
  }
});

test("tabs: a quest is found by typing", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: "Quests" }).click();
  await page.locator('[data-tabfilter="quests"]').fill("dragon slayer");
  await expect(page.locator("#tabbody table tr")).toHaveCount(2);
  await expect(page.locator('[data-tabfilter="quests"]')).toBeFocused();
});

test("tabs: combat achievements are found by boss or kind of task", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: "Combat" }).click();
  const find = page.getByLabel("Find a boss, or a kind of task");
  const tasks = page.locator("#tabbody .catasks > li");
  const all = await tasks.count();
  await find.fill("speed");
  await expect(page.locator("#tf-boss option").first()).toHaveAttribute("value", "Speed tasks");
  const speed = await tasks.count();
  expect(speed).toBeGreaterThan(0);
  expect(speed).toBeLessThan(all);
  await page.getByLabel("Hide completed tasks").check();
  expect(await tasks.count()).toBeLessThan(speed);
  await expect(find).toHaveValue("speed");
  await find.fill("zulrah");
  for (const t of await tasks.all()) await expect(t).toContainText("Zulrah");
  await find.fill("no such thing");
  await expect(page.locator("#tabbody .tflist")).toContainText("No boss or kind of task matches “no such thing”. Kinds: Stamina, Perfection");
});

test("goals: added, planned, pinned, ticked off and still there after a reload", async ({ page }) => {
  await openSample(page);
  const goals = page.locator("#goals");
  await page.locator("#cleargoals").click();
  await page.locator("#clearconfirm").click();
  await expect(goals).toContainText("No goals yet");

  await page.locator("#gtype").selectOption("quest");
  await page.getByLabel("Quest", { exact: true }).fill("King's Ransom");
  await page.getByRole("button", { name: "Add goal" }).click();
  await expect(goals).toContainText("King's Ransom");
  await page.locator("#gtype").selectOption("custom");
  await page.getByLabel("Goal", { exact: true }).fill("Tidy the bank <b>now</b>");
  await page.getByRole("button", { name: "Add goal" }).click();
  await expect(goals).toContainText("Tidy the bank <b>now</b>");

  await page.getByRole("button", { name: "Plan a route" }).click();
  await expect(page.locator("#planbody .planlist li").first()).toBeVisible();
  await page.getByRole("button", { name: "Pin this route to the page" }).click();
  await expect(page.locator("#route")).toContainText("Your route");

  await page.reload();
  await expect(goals).toContainText("King's Ransom");
  await expect(page.locator("#route")).toContainText("Your route");
  await goals.getByRole("checkbox").click(); // a finished goal leaves the list
  await expect(goals).not.toContainText("Tidy the bank");
});

test("combat planner: picks bosses for a reward tier, as goals with a route", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: "Combat" }).click();
  const points = page.locator("#capoints");
  await expect(points).toContainText(/^\d+ of [\d,]+ Combat Achievement points/);
  await expect(points).not.toContainText("After your");
  await page.locator("[data-ca-plan]").first().click();
  const add = page.getByRole("button", { name: "Add as goals and plan a route" });
  await page.locator('[data-ca-act="clear"]').click();
  await expect(add).toBeDisabled();
  await page.getByRole("button", { name: "Pick for me" }).click();
  await expect(page.locator("#cabody [data-ca-boss]:checked").first()).toBeVisible();
  await add.click();
  await expect(page.locator("#plandlg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#goals")).toContainText("Combat achievements");
  await expect(points).toContainText(/After your goals: [\d,]+ points \(\+\d+\), reaching the Elite tier/);
  await page.getByRole("button", { name: "Plan a route" }).click();
  await page.getByRole("button", { name: "Pin this route to the page" }).click();
  await page.keyboard.press("Escape");
  await expect(points).toContainText("After your route: ");
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(points).toContainText("After your goals: ");
});

test("combat achievement cards: whose points are whose, and the RuneLite panel gets what it always got", async ({ page }) => {
  const p = await uploaded();
  const sent = page.waitForRequest((r) => r.method() === "PUT" && r.url().includes("/v1/picks/"));
  await page.goto(`/#id=${p.id}&edit=${p.edit}`);
  const { tiers } = (await sent).postDataJSON();
  const rows = Object.values(tiers).flat();
  expect(rows.some((r) => r.category === "combat")).toBe(true);
  for (const r of rows) expect(Object.keys(r).filter((k) => k !== "effort")).toEqual(["id", "title", "detail", "category", "progress", "wilderness", "icon", "goal", "est", "pts"]);

  await expect(page.locator("#challenge .ptag.tm")).toHaveText(/^[1-9]\d* TaskMaster points$/);
  for (const cat of await page.locator('#chips [data-cat]:not([data-cat="combat"])').all()) if (await cat.getAttribute("aria-pressed") === "true") await cat.click();
  for (const style of ["Quick wins", "Mixed"]) {
    await page.getByRole("radio", { name: style }).click();
    for (const card of await cards(page).all()) {
      await expect(card.locator(".ptag.tm")).toHaveText(/^[1-9][\d,]* TaskMaster points$/);
      await expect(card.locator(".ptag.ca")).toHaveText(/^(1 Combat Achievement point|(?!1 )[1-9]\d* Combat Achievement points)$/);
    }
  }
  await page.locator('#chips [data-cat="quests"]').click();
  await page.locator('#chips [data-cat="combat"]').click();
  await expect(cards(page).locator(".ptag.ca")).toHaveCount(0);
  for (const card of await cards(page).all()) await expect(card.locator(".ptag.tm")).toHaveText(/^[1-9]\d* TaskMaster points$/);
});

test("the plain address opens the start page, whoever was opened last", async ({ page }) => {
  const other = await uploaded({ public: true });
  await page.goto("/");
  await importFile(page, account());
  await expect(page.locator("#summary h1")).toBeVisible();
  await page.goto("about:blank");
  await page.goto(`/#${encodeURIComponent(other.name)}`); // somebody else, looked up by name
  await expect(page.locator("#summary h1")).toContainText(other.name);
  await page.goto("about:blank");

  await page.goto("/");
  await expect(page.locator("#intro")).toBeVisible();
  const known = page.locator("#knownlist").getByRole("button", { name: other.name });
  await expect(known).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#name")).toHaveValue("");
  expect(new URL(page.url()).hash).toBe("");

  await known.click(); // one click opens it again, and a reload stays on it
  await expect(page.locator("#summary h1")).toContainText(other.name);
  await page.reload();
  await expect(page.locator("#summary h1")).toContainText(other.name);
});

test("import: pasted with Ctrl+V, kept in this browser, updated and removed", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const p = account();
  await page.goto("/");
  await page.evaluate((t) => navigator.clipboard.writeText(t), JSON.stringify(p));
  await page.locator("#importslot .pastebox").focus();
  await page.keyboard.press("Control+V");
  await expect(page.locator("#summary h1")).toContainText(p.player.name);
  await expect(cards(page)).toHaveCount(3);
  await page.reload();
  await expect(page.locator("#summary h1")).toContainText(p.player.name);

  await page.getByRole("button", { name: "Update profile" }).click();
  page.once("dialog", (d) => d.accept());
  await page.locator("#forget").click();
  await expect(page.locator("#intro")).toBeVisible();
  await expect(page.locator("#knownlist")).toBeHidden();
});

test("import: something that isn't a profile says so, and a damaged profile still opens", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await importFile(page, "hello");
  await expect(page.locator("#importslot .importerr")).toContainText("isn't an OSRS TaskMaster profile");
  for (const [what, p] of damaged(account())) {
    await test.step(what, async () => {
      const name = uniq();
      p.player = { ...p.player, name };
      await importFile(page, toText(p));
      await expect(page.locator("#summary h1")).toContainText(name);
      await expect(page.locator("#error")).toBeHidden();
      await expect(cards(page).or(page.locator("#cards .emptycard")).first()).toBeVisible();
      await page.locator("#home").click();
      await page.evaluate(() => localStorage.clear()); // it only holds a few of these
    });
  }
});

test("shared profile: the owner changes it, a visitor only looks", async ({ page, browser }) => {
  const p = await uploaded();
  await page.goto(`/#id=${p.id}&edit=${p.edit}`);
  await expect(page.locator("#summary h1")).toContainText(p.name);
  expect(page.url()).not.toContain(p.edit);
  await expect(page.locator(".ownerpill")).toBeVisible();
  await page.locator("#gtype").selectOption("custom");
  await page.getByLabel("Goal", { exact: true }).fill("Shown to visitors");
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/v1/goals/"));
  await page.getByRole("button", { name: "Add goal" }).click();
  expect((await saved).status()).toBe(200);
  await page.locator("#visitorbtn").click();
  await expect(page.locator("#goalform")).toBeHidden();
  await page.locator("#visitorbtn").click();
  await expect(page.locator("#goalform")).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto(`http://127.0.0.1:8790/#id=${p.id}`);
  await expect(other.locator("#goals")).toContainText("Shown to visitors");
  await expect(other.locator("#summary .viewonly")).toBeVisible();
  await expect(cards(other)).toHaveCount(3);
  for (const edits of ["#goalform", "#shuffle", "#chips", "#manualbtn", "[data-swap]", "[data-notforme]"]) await expect(other.locator(edits).filter({ visible: true })).toHaveCount(0);
  await context.close();
});

test("public profile: found by name; a private one isn't", async ({ page }) => {
  const [open, shut] = [await uploaded({ public: true }), await uploaded()];
  await page.goto("/");
  await page.getByLabel("In-game name").fill(open.name.toUpperCase());
  await page.getByRole("button", { name: "Load profile" }).click();
  await expect(page.locator("#summary h1")).toContainText(open.name);
  await expect(page.locator(".publicnote")).toContainText("isn't verified");
  const hidden = await api("GET", `/v1/public/${shut.name}`);
  expect(hidden.status).toBe(404);
});

test("hiscores: a player who joined is listed, with a link to their public profile", async ({ page }) => {
  const p = await uploaded({ public: true, hiscore: true });
  // No task finished since joining: only on All-time yet.
  await page.goto(`/hiscores.html?by=alltime&player=${p.name}`);
  const row = page.locator("#rows tr[aria-current]");
  await expect(row).toContainText(p.name);
  await page.getByRole("radio", { name: "Points" }).click();
  await expect(page.locator("#status")).toContainText(`${p.name} isn't on this list now.`);
  await page.getByRole("radio", { name: "All-time" }).click();
  await row.getByRole("link").click();
  await expect(page.locator("#summary h1")).toContainText(p.name);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });
  for (const [what, open] of Object.entries({
    "start page": (page) => page.goto("/"),
    "a profile": (page) => openSample(page, "league"),
    hiscores: async (page) => { await uploaded({ hiscore: true }); await page.goto("/hiscores.html?by=alltime"); await expect(page.locator("#table")).toBeVisible(); },
  })) {
    test(`${what} fits the screen`, async ({ page }) => {
      await open(page);
      for (const font of ["", "Verdana, 'DejaVu Sans'"]) { // the phone's own, and a wide one
        if (font) await page.addStyleTag({ content: `:root { --sans: ${font} !important }` });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `the page's width, ${font || "its own font"}`).toBeLessThanOrEqual(320);
      }
    });
  }
  test("suggestions, tabs and dialogs work by touch", async ({ page }) => {
    await openSample(page);
    const before = await titles(page);
    await page.locator('#cards [data-swap="0"]').tap();
    expect((await titles(page))[0]).not.toBe(before[0]);
    await page.getByRole("tab", { name: "Collection log" }).tap();
    await expect(page.locator("#tabbody details").first()).toBeVisible();
    await page.getByRole("button", { name: "Plan a route" }).tap();
    const box = await page.locator("#plandlg").boundingBox();
    expect(box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box)).toBe(true);
  });
});
