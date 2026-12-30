// Deploys the service and tells it which commit it comes from, so https://sync.taskmasterhq.app/v1 can
// say what is live. `npm run deploy` runs it, after the tables and before the hiscores page.
// "+changes" after the commit: something in sync/ or web/ wasn't committed.

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sync = join(dirname(fileURLToPath(import.meta.url)), "..");
// Git for Windows isn't always on the PATH.
const GITS = ["git", "C:\\Program Files\\Git\\cmd\\git.exe"];

function git(...args) {
  for (const program of GITS) {
    const r = spawnSync(program, args, { cwd: sync, encoding: "utf8" });
    if (r.status === 0) return r.stdout.trim();
  }
  return null;
}

export function commit() {
  const sha = git("rev-parse", "--short=12", "HEAD");
  if (!sha) return "unknown";
  return git("status", "--porcelain", "--", ".", "../web") === "" ? sha : `${sha}+changes`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const from = commit();
  console.log(`Deploying the service from commit ${from}`);
  const r = spawnSync(process.execPath, [join(sync, "node_modules", "wrangler", "bin", "wrangler.js"), "deploy", "--var", `COMMIT:${from}`],
    { cwd: sync, stdio: "inherit" });
  process.exitCode = r.status ?? 1;
}
