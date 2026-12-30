// Who is asking: upload keys, edit tokens and what is derived from them (index.js says how), and player names.

import { HAS_BANK } from "./bank.js";
import { HttpError } from "./http.js";

export const KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;

/** Whether the request carries this profile's edit token. */
export async function isOwner(request, editHash) {
  const token = request.headers.get("X-Edit-Token") ?? "";
  return !!token && await timingSafeEqualHex(await sha256Hex(token), editHash);
}

/**
 * Only the owner's link (with the edit token) may change goals or picks. `bank` in the reply: the
 * stored profile has bank counts. If not, a page still open from before they were switched off must
 * not save them back, so what it sends is stored without them.
 */
export async function requireEditToken(request, env, id) {
  if (!ID_RE.test(id)) throw new HttpError(404, "No profile here");
  const row = await env.DB.prepare(`SELECT edit_hash, ${HAS_BANK} AS bank FROM profiles WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "No profile here");
  if (!(await isOwner(request, row.edit_hash))) throw new HttpError(403, "This link can view the profile but not change it");
  return row;
}

export function bearer(request) {
  const m = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(\S+)$/);
  if (!m || !KEY_RE.test(m[1])) throw new HttpError(401, "Missing or invalid upload key");
  return m[1];
}

/** Same derivation as the plugin (UploadKeys.deriveId / deriveEditToken). */
export async function deriveIds(key) {
  const id = (await sha256B64url("tm-id:" + key)).slice(0, 22);
  const editToken = (await sha256B64url("tm-edit:" + key)).slice(0, 32);
  return { id, editToken, editHash: await sha256Hex(editToken) };
}

export const NAME_RE = /^[A-Za-z0-9 _-]{1,12}$/;
export const normName = (n) => n.trim().toLowerCase().replace(/[\s_-]+/g, " ");

/** A name from the address; a broken %-escape ("%E0%A4%A") is no name at all (404, not a 500). */
export function decodeName(s) {
  try { return decodeURIComponent(s); } catch { return ""; }
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export async function sha256Hex(text) {
  return [...(await sha256Bytes(text))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256B64url(text) {
  const bin = String.fromCharCode(...(await sha256Bytes(text)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
