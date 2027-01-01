// The owner's usage page: what it shows, and that the token goes when signing out.

import AxeBuilder from "@axe-core/playwright";
import { ADMIN_TOKEN } from "../../sync/test/scratch-service.mjs";
import { expect, test, uploaded } from "./page.mjs";

const day = (ago) => new Date(Date.now() - ago * 24 * 3600_000).toISOString().slice(0, 10);

/** Sign in, with a few saved days (the test service has none, and its counts change with the other tests). */
async function open(page, change = (s) => s) {
  await page.route("**/v1/admin/stats", async (route) => {
    const r = await route.fetch({ url: `${process.env.SYNC_URL}/v1/admin/stats` }); // the address map is only for the browser
    if (!r.ok()) { await route.fulfill({ response: r }); return; }
    const history = [9, 8, 6, 5, 4, 3, 2, 1, 0].map((ago, i) => ({ day: day(ago), total: 1000 + i * 40, newProfiles: 40, uploaded: 100 + i * 10, listed: 50 + i }));
    await route.fulfill({ response: r, json: change({ ...await r.json(), history }) });
  });
  await page.goto("/admin.html");
  await page.getByLabel("Admin token").fill(ADMIN_TOKEN);
  await page.getByRole("button", { name: "Show" }).click();
}

for (const [name, size] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 375, height: 812 } })) {
  test(`usage page, ${name}: the sections, a bar's number, and no accessibility problems`, async ({ page }) => {
    await uploaded({ hiscore: true });
    await page.setViewportSize(size);
    await open(page);
    await expect(page.locator("#service")).toContainText("of the free plan's space used");
    await expect(page.locator("#hiscores")).toContainText("joined now");
    await expect(page.locator(".chart")).toHaveCount(5);
    const first = page.locator(".chart").first();
    await first.locator(".bars span").nth(1).click({ position: { x: 2, y: 60 } });
    await expect(first.getByText(/: 110$/)).toBeVisible();
    await first.locator(".bars span").nth(2).click({ position: { x: 2, y: 60 } });
    await expect(first.getByText(/: nothing saved$/)).toBeVisible();
    await first.getByText("Show as a table").click();
    await expect(first.locator("tbody tr")).toHaveCount(10);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing sticks out sideways").toBe(true);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target)}`)).toEqual([]);
    if (process.env.ADMIN_SHOTS) await page.screenshot({ path: `${process.env.ADMIN_SHOTS}/admin-${name}.png`, fullPage: true });
  });
}

test("usage page: refresh keeps you signed in, signing out forgets the token", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator("#status")).toBeEmpty();
  await page.reload();
  await expect(page.locator("#out")).toBeVisible();
  await expect(page.locator("#login")).toBeHidden();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("#out")).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await page.reload();
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#out")).toBeHidden();
});

test("usage page: works with a service from before the new numbers", async ({ page }) => {
  await open(page, ({ service: _service, hiscores: _hiscores, history: _history, ...s }) => s);
  await expect(page.locator(".chart")).toHaveCount(2);
  await expect(page.locator("#service")).toBeHidden();
  await expect(page.locator("#hiscores")).toBeHidden();
});
