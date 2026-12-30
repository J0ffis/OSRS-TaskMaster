// What the browser tests share: a page that must stay free of errors, and ways to open a profile in it.

import { test as base, expect } from "@playwright/test";
import { api, player, uniq } from "../../sync/test/helpers.mjs";
import { sampleAccount } from "../test-account.mjs";

export { api, expect, player, uniq };

/** The page fixture, which fails the test if the page logged an error, or asked for a file that isn't there. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const wrong = [];
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") wrong.push(m.text()); });
    page.on("pageerror", (e) => wrong.push(String(e.stack ?? e)));
    page.on("requestfailed", (r) => { if (r.failure()?.errorText !== "net::ERR_ABORTED") wrong.push(`${r.url()}: ${r.failure()?.errorText}`); });
    await use(page);
    expect(wrong, "the page's errors").toEqual([]);
  },
});

/** A sample account under a player's name, as the plugin copies or uploads it. */
export function account(name = uniq(), id = "main") {
  const p = sampleAccount(id);
  p.player.name = name;
  p.syncedAt = Date.now();
  return p;
}

/** Open a sample account (web/samples/). */
export async function openSample(page, id = "main") {
  await page.goto(`/#sample=${id}`);
  await expect(page.locator("#cards .card h3").first()).toBeVisible();
}

/** Give the page a profile file, on the start page. */
export const importFile = (page, text) => page.locator("#importslot input[type=file]").setInputFiles({ name: "profile.json", mimeType: "application/json", buffer: Buffer.from(typeof text === "string" ? text : JSON.stringify(text)) });

/** Upload a profile to the test service, as the plugin does; the player, with the links' ids. */
export async function uploaded(settings = {}, id = "main") {
  const p = await player();
  const r = await api("PUT", "/v1/profile", { key: p.key, body: { profile: account(p.name, id), public: false, ...settings } });
  expect(r.status, r.text).toBe(200);
  return p;
}
