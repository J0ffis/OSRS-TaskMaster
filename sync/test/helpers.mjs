// What the newer service tests share: a player with a key, calls to the running service, and its scratch
// database. `npm run test:local` gives SYNC_URL and SYNC_STATE.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const BASE = process.env.SYNC_URL ?? "http://127.0.0.1:8789";
export const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
export const scratch = { skip: !process.env.SYNC_STATE && "needs npm run test:local" };

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const sha = async (t) => new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
export const newKey = () => b64url(webcrypto.getRandomValues(new Uint8Array(32)));
export const uniq = (first = "T") => first + Math.random().toString(36).slice(2, 10);
export const address = () => `10.${[8, 8, 8].map(() => Math.floor(Math.random() * 256)).join(".")}`;

/** One call, as `ip` (another visitor each time unless given). Connection: close, because the scripts below block for longer than an idle connection lives. */
export async function api(method, path, { key, edit, body, ip = address() } = {}) {
  const headers = { Connection: "close", "CF-Connecting-IP": ip, ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(edit ? { "X-Edit-Token": edit } : {}) };
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, data: JSON.parse(text), headers: r.headers };
}

export async function player(name = uniq(), key = newKey()) {
  return { name, key, id: b64url(await sha("tm-id:" + key)).slice(0, 22), edit: b64url(await sha("tm-edit:" + key)).slice(0, 32) };
}
export const profile = (name, extra = {}) => ({ schema: 1, syncedAt: Date.now(), player: { name }, skills: { attack: { level: 50, xp: 101333 } }, ...extra });
export const upload = (p, { extra, ip, ...settings } = {}) => api("PUT", "/v1/profile", { key: p.key, ip, body: { profile: profile(p.name, extra), public: false, ...settings } });

export function script(name, ...args) {
  return spawnSync(process.execPath, [join(sync, "scripts", name), ...args, "--local", "--persist-to", process.env.SYNC_STATE],
    { cwd: sync, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
}
/** Runs SQL (several statements at once are quicker than several calls); the last one's rows. */
export function sql(command) {
  const r = spawnSync(process.execPath, [join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), "d1", "execute", "taskmaster", "--local", "--json", "--persist-to", process.env.SYNC_STATE, "--command", command],
    { cwd: sync, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout).at(-1).results;
}
/** Run the hourly clean-up now, the way Cloudflare's cron does. */
export async function cron() {
  const r = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=17+*+*+*+*`, { headers: { Connection: "close" } });
  assert.equal(r.status, 200, await r.text());
}
export const DAY = 24 * 3600_000;
export const HOUR = 3600_000;
/**
 * The limits start counting again on every clock minute (new profiles: every hour), so requests that run
 * across one are split over two counts. Waits for the next one if less than `need` ms of this one is left.
 */
export async function clearOf(period, need) {
  const left = period - (Date.now() % period);
  if (left < need) await new Promise((r) => setTimeout(r, left + 100));
}
