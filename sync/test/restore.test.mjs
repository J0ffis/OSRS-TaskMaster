// scripts/keep-deletes.mjs: after the database goes back to an earlier copy, what players deleted or made
// private since stays that way. The copy here is a second scratch database, as it was before those changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { api, player, scratch, script, sql, upload } from "./helpers.mjs";

const TABLES = ["profiles", "hiscores", "hiscore_tasks", "hiscore_alltime", "hiscore_names", "upload_flags", "name_blocks"];

test("restore: deleted players, private profiles, bank counts, hiscores and blocks stay as they were left", scratch, async () => {
  const dir = mkdtempSync(join(tmpdir(), "taskmaster-restore-test-"));
  const file = join(dir, "before.json");
  try {
    const [gone, hidden, bank, left, same, blocked] = await Promise.all(Array.from({ length: 6 }, () => player()));
    const extra = { supplies: { asOf: 5, counts: { Coal: 7 } } };
    for (const p of [gone, hidden, left, same, blocked]) assert.equal((await upload(p, { public: true, hiscore: true, account: p.name })).status, 200);
    assert.equal((await upload(bank, { extra })).status, 200);
    // The earlier copy.
    sql(`${TABLES.map((t) => `CREATE TABLE old_${t} AS SELECT * FROM ${t}`).join("; ")}; SELECT 1`);

    // What happens after it: the changes a restore would undo.
    await api("DELETE", "/v1/profile", { key: gone.key });
    await api("POST", "/v1/profile/off", { key: hidden.key, body: { hiscore: true } });
    await api("POST", "/v1/profile/off", { key: bank.key, body: {} });
    await api("POST", "/v1/profile/off", { key: left.key, body: { hiscore: false } });
    assert.equal(script("remove-public.mjs", blocked.name, "--block").status, 0);

    const saved = script("keep-deletes.mjs", "save", "--file", file);
    assert.equal(saved.status, 0, saved.stderr);
    assert.equal(script("keep-deletes.mjs", "save", "--file", file).status, 1, "never over an unfinished one");
    const seen = async () => Promise.all([gone, hidden, bank, left, same, blocked].map(async (p) => [
      (await api("GET", `/v1/profile/${p.id}`)).status, (await api("GET", `/v1/public/${p.name}`)).status,
      (await api("GET", `/v1/profile/${p.id}`, { edit: p.edit })).data.profile?.supplies ?? null,
      (await api("GET", `/v1/hiscores?player=${p.name}&by=alltime`)).data.player]));
    const before = await seen();

    // The restore.
    sql(`${TABLES.map((t) => `DELETE FROM ${t}; INSERT INTO ${t} SELECT * FROM old_${t}`).join("; ")}; SELECT 1`);
    assert.equal((await api("GET", `/v1/public/${gone.name}`)).status, 200, "the deleted profile is back");
    const dry = script("keep-deletes.mjs", "apply", "--file", file);
    assert.match(dry.stdout, /1 to be deleted again[\s\S]*Nothing was changed/);
    assert.equal((await api("GET", `/v1/public/${gone.name}`)).status, 200);

    const done = script("keep-deletes.mjs", "apply", "--yes", "--file", file);
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /1 deleted again\n\s+3 made private again\n\s+1 bank counts taken out again\n\s+2 taken off the hiscores again\n\s+1 names blocked again\n\s+0 blocks lifted again/);
    for (const p of [gone, hidden, bank, left, same, blocked]) assert.ok(!(saved.stdout + done.stdout).includes(p.id), "no ids printed");
    assert.deepEqual(await seen(), before);
    assert.equal(sql(`SELECT ${TABLES.map((t) => `(SELECT COUNT(*) FROM ${t} WHERE id = '${gone.id}')`).join(" + ")} AS n`)[0].n, 0);
    assert.equal((await upload({ ...blocked, key: blocked.key }, {})).status, 429, "still the same upload as before");
    assert.ok(existsSync(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restore: the script needs to be told what to do and on which database", () => {
  assert.equal(script("keep-deletes.mjs").status, 2);
  assert.equal(script("keep-deletes.mjs", "save", "--remote").status, 2, "both");
});
