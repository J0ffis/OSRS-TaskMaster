// The website in a real browser (Chromium): npm run test:browser. Needs `npm install` here and in sync/,
// and `npx playwright install chromium --only-shell` once. Only for these tests: the website has no packages.
//
// setup.mjs starts a copy of the upload service with an empty database, and this folder's website. The
// pages use the addresses they use on this PC (8790 and 8789, web/config.js); the browser is told where
// those really are, and that no other address exists, so a test can't reach the live service.

import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  globalSetup: "./setup.mjs",
  outputDir: "../../test-results",
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0, // a test that only sometimes passes is a mistake to find, not to try again
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8790/",
    launchOptions: {
      args: [`--host-resolver-rules=MAP 127.0.0.1:8790 127.0.0.1:${process.env.TM_WEBSITE_PORT}, MAP 127.0.0.1:8789 127.0.0.1:${process.env.TM_SERVICE_PORT}, MAP * ~NOTFOUND`],
    },
  },
});
