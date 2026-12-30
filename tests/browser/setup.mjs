// Starts what the browser tests need, on free ports, and stops it afterwards (playwright.config.mjs).

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort, startService } from "../../sync/test/scratch-service.mjs";

export default async function setup() {
  const service = await startService({ vars: ["ALLOWED_ORIGINS:http://127.0.0.1:8790"] });
  const port = await freePort();
  const website = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/serve-website.mjs", import.meta.url)), String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => { website.stdout.once("data", resolve); website.once("exit", () => reject(new Error("The website didn't start."))); });
  // The tests run in processes started after this, which get these.
  Object.assign(process.env, { TM_WEBSITE_PORT: String(port), TM_SERVICE_PORT: new URL(service.url).port, SYNC_URL: service.url, SYNC_STATE: service.state });
  return () => { website.kill(); service.stop(); };
}
