// axe-core's accessibility rules (WCAG 2.2 A and AA) on the website's main pages, in a real browser.

import AxeBuilder from "@axe-core/playwright";
import { expect, openSample, test, uploaded } from "./page.mjs";

/** Fails with each problem's rule, how bad it is, and where it is. */
async function check(page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // half-faded text has too little contrast
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.impact} ${v.id}: ${v.help}\n${v.nodes.slice(0, 5).map((n) => `    ${n.target} ${n.failureSummary.split("\n")[1]?.trim()}`).join("\n")}`)).toEqual([]);
}

const DIALOGS = {
  "Update your profile": (page) => page.locator("#importbtn").click(),
  "Route planner": (page) => page.locator("#planbtn").click(),
  "Showcase": (page) => page.locator("#showcaseedit").click(),
  "Hidden until unlocked": (page) => page.locator("#lockedbtn").click(),
  "Combat achievement planner": async (page) => { await page.getByRole("tab", { name: "Combat" }).click(); await page.locator("[data-ca-plan]").first().click(); },
  "Clear all goals?": (page) => page.locator("#cleargoals").click(),
};
const TABS = ["Skills", "Quests", "Diaries", "Combat", "Collection log", "Pets"];

test("start page", async ({ page }) => { await page.goto("/"); await check(page); });
test("what happens to your data", async ({ page }) => { await page.goto("/your-data.html"); await check(page); });
test("hiscores", async ({ page }) => {
  await uploaded({ public: true, hiscore: true });
  await page.goto("/hiscores.html?by=alltime");
  await expect(page.locator("#table")).toBeVisible();
  await check(page);
});
for (const id of ["main", "hcim", "league"]) test(`suggestions, ${id}`, async ({ page }) => { await openSample(page, id); await check(page); });
test("suggestions, Mixed, with marking by hand", async ({ page }) => {
  await openSample(page, "iron");
  await page.getByRole("radio", { name: "Mixed" }).click();
  await page.locator("#manualbtn").click();
  await check(page);
});
test("combat achievement cards, Mixed", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("tm.off", '["levels","quests","diaries","clog","pets","goals"]'));
  await openSample(page);
  await page.getByRole("radio", { name: "Mixed" }).click();
  await expect(page.locator("#cards .ptag.ca")).toHaveCount(7);
  await check(page);
});
for (const tab of TABS) {
  test(`account tab, ${tab}`, async ({ page }) => {
    await openSample(page);
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await page.evaluate(() => { for (const d of document.querySelectorAll("#tabbody details")) d.open = true; });
    await check(page);
  });
}
for (const [name, open] of Object.entries(DIALOGS)) {
  test(`dialog, ${name}`, async ({ page }) => {
    await openSample(page, "iron");
    await open(page);
    await expect(page.getByRole("dialog", { name })).toBeVisible();
    await check(page);
  });
}
test("a visitor's view of a profile", async ({ page }) => {
  const p = await uploaded({ public: true });
  await page.goto(`/#id=${p.id}`);
  await expect(page.locator("#cards .card").first()).toBeVisible();
  await check(page);
});
