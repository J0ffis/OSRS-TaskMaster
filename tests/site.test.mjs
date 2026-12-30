// The website as it's published (the web/ folder): every file the page loads is there, every
// import resolves, every element the code looks up exists, and the page never asks another site
// for anything. These catch a broken deploy (a renamed file or id) before players see it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "web");
const read = (...p) => readFileSync(join(web, ...p), "utf8");
const html = read("index.html");
// Every script the page loads: web/*.js, the suggestion engine's parts in web/engine/ and the page's own in web/ui/.
const scriptFiles = [...readdirSync(web).filter((f) => f.endsWith(".js")), ...["engine", "ui"].flatMap((d) => readdirSync(join(web, d)).map((f) => `${d}/${f}`))];
const scripts = Object.fromEntries(scriptFiles.map((f) => [f, read(f)]));
// The page's code as a whole: its entry file and every part in ui/.
const app = scriptFiles.filter((f) => f === "app.js" || f.startsWith("ui/")).map((f) => scripts[f]).join("\n");

test("site: every local file index.html links to exists", () => {
  const refs = [...html.matchAll(/\b(?:href|src)="([^"#]+)"/g)].map((m) => m[1]).filter((u) => !/^[a-z]+:/i.test(u) && u !== "./");
  assert.ok(refs.length >= 3, "found the page's stylesheet, icon and script");
  for (const r of refs) assert.ok(existsSync(join(web, r)), `index.html links to ${r}, which isn't in web/`);
});

test("site: every import between the page's modules resolves to a real export", async () => {
  for (const [file, src] of Object.entries(scripts)) {
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*"(\.[^"]+)"/g)) {
      const target = resolve(dirname(join(web, file)), m[2]);
      assert.ok(existsSync(target), `${file} imports ${m[2]}, which doesn't exist`);
      const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      if (target.startsWith(join(web, "ui"))) {
        // The page's parts set up the page as they load, so they can't be loaded here: read what they export.
        const exported = new Set([...readFileSync(target, "utf8").matchAll(/^export\s+(?:async\s+)?(?:function|const|let)\s+([\w$]+)/gm)].map((x) => x[1]));
        for (const name of names) assert.ok(exported.has(name), `${file} imports ${name} from ${m[2]}, which doesn't export it`);
        continue;
      }
      const mod = await import(new URL(`file:///${target.replace(/\\/g, "/")}`).href);
      for (const name of names) {
        assert.ok(name in mod, `${file} imports ${name} from ${m[2]}, which doesn't export it`);
      }
    }
  }
});

test("site: every element app.js looks up by id is on the page or made by app.js", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g), ...app.matchAll(/\bid="([^"$]+)"/g)].map((m) => m[1]));
  const used = new Set([...app.matchAll(/\$\("#([\w-]+)/g), ...app.matchAll(/closest\("#([\w-]+)/g)].map((m) => m[1]));
  assert.ok(used.size > 20);
  for (const id of used) assert.ok(ids.has(id), `app.js uses #${id}, but nothing has that id`);
  // Ids must be unique on the page.
  const onPage = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(onPage.filter((id, i) => onPage.indexOf(id) !== i), [], "duplicate ids in index.html");
});

test("site: the data files the page loads exist and have the shape the code expects", () => {
  const json = (...p) => JSON.parse(read(...p));
  const drops = json("data", "drop-rates.json");
  assert.equal(typeof drops.items, "object");
  for (const [name, rows] of Object.entries(drops.items)) {
    assert.ok(Array.isArray(rows) && rows.length, `${name} has drop rows`);
    for (const r of rows) {
      assert.equal(typeof r.from, "string", `${name}: source`);
      assert.ok(r.p == null || (r.p >= 0 && r.p <= 1), `${name}: chance ${r.p} from ${r.from}`);
      assert.ok(Number.isInteger(r.rolls) && r.rolls >= 1, `${name}: rolls ${r.rolls}`);
    }
  }
  // An item is either looked up with rates or remembered as having none, never both.
  const withRates = new Set(Object.keys(drops.items).map((n) => n.toLowerCase()));
  assert.deepEqual((drops.noDrops ?? []).filter((n) => withRates.has(n.toLowerCase())), [], "noDrops overlaps items");

  const quests = json("data", "quest-reqs.json").quests;
  assert.ok(Object.keys(quests).length > 150);
  for (const [name, q] of Object.entries(quests)) {
    for (const [s, lvl] of Object.entries(q.skills ?? {})) assert.ok(Number.isInteger(lvl) && lvl >= 1 && lvl <= 99, `${name}: ${s} ${lvl}`);
    for (const k of ["quests", "other", "fights"]) assert.ok(q[k] == null || Array.isArray(q[k]), `${name}: ${k}`);
  }

  const index = json("samples", "index.json");
  for (const a of index.accounts) {
    const snap = json("samples", `${a.id}.json`);
    assert.equal(typeof snap.player?.name, "string", `samples/${a.id}.json has a player name`);
    assert.ok(Array.isArray(a.goals), `samples/index.json: goals for ${a.id}`);
  }
  // app.js lists the same sample accounts as samples/index.json, in the same order.
  const inApp = [...app.matchAll(/\{ id: "(\w+)", label: "[^"]+" \}/g)].map((m) => m[1]);
  assert.deepEqual(inApp, index.accounts.map((a) => a.id));
});

test("site: the page only ever loads its own files", () => {
  // No scripts, styles or fonts from other sites, and no inline scripts.
  assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="https?:/i, "index.html loads something from another site");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "index.html has an inline script");
  assert.doesNotMatch(read("styles.css"), /url\(\s*["']?https?:|@import/i, "styles.css loads something from another site");
  // Every fetch goes to a path on the same site (data files, icons, samples).
  for (const [file, src] of Object.entries(scripts)) {
    for (const m of src.matchAll(/\b(?:fetch|api)\(\s*([`"'])([^`"']*)/g)) {
      assert.doesNotMatch(m[2], /^(https?:)?\/\//i, `${file} fetches ${m[2]}`);
    }
  }
  // Links out (the wiki) only open when clicked, in a new tab that can't reach back to this one.
  const links = [...(html + app).matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);
  assert.ok(links.length > 5);
  for (const a of links) assert.match(a, /rel="noopener noreferrer"/, a);
});

test("site: the Content-Security-Policy allows the page's own files and the upload service, nothing else", () => {
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta, "index.html has a Content-Security-Policy meta tag");
  assert.ok(html.indexOf(meta[0]) < html.indexOf("<link"), "it comes before anything the page loads");
  const csp = Object.fromEntries(meta[1].split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(csp["default-src"], ["'self'"]);
  assert.deepEqual(csp["script-src"], ["'self'", "https://static.cloudflareinsights.com"], "no inline scripts or eval; the one outside script is the visit counter");
  assert.deepEqual(csp["img-src"], ["'self'"], "icons are this site's own files");
  assert.deepEqual(csp["style-src"], ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(csp["base-uri"], ["'none'"]);
  // The upload service: every address config.js can pick, and no other site.
  // (Only the SYNC_API line: REPORT_URL is a link people click, not somewhere the page connects to.)
  const syncLine = scripts["config.js"].split(/\r?\n/).filter((l) => l.includes("SYNC_API =")).join("\n");
  const service = [...syncLine.matchAll(/"(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(service.length, 2, "config.js has the local and the live service address");
  assert.deepEqual(csp["connect-src"], ["'self'", ...service, "https://cloudflareinsights.com"]);
  // Cards set style attributes, which 'unsafe-inline' allows; inline event handlers it doesn't.
  assert.doesNotMatch(html + app, /\son[a-z]+="/, "an inline event handler (onclick=...) would be blocked");
});

test("site: the owner's usage page has the same Content-Security-Policy as the main page (minus the visit counter, which it never loads) and no inline script", () => {
  const admin = read("admin.html");
  const policy = (h) => h.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1].replace(/form-action [^;]+/, "").replace(/ https:\/\/(static\.)?cloudflareinsights\.com/g, "");
  assert.equal(policy(admin), policy(html));
  assert.doesNotMatch(admin, /<script(?![^>]*\bsrc=)[^>]*>/i, "admin.html has an inline script");
  assert.match(admin, /noindex/);
  assert.doesNotMatch(read("admin.js"), /innerHTML|localStorage/, "the token stays in this tab, and nothing from the service is markup");
});

test("site: the hiscores page has the same Content-Security-Policy as the main page (minus the visit counter) and draws names as text", () => {
  const page = read("hiscores.html");
  const policy = (h) => h.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1].replace(/form-action [^;]+/, "").replace(/ https:\/\/(static\.)?cloudflareinsights\.com/g, "");
  assert.equal(policy(page), policy(html));
  assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)[^>]*>/i, "hiscores.html has an inline script");
  assert.doesNotMatch(read("hiscores.js"), /innerHTML/, "nothing from the service is markup");
  const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of read("hiscores.js").matchAll(/\$\("(\w+)"\)/g)) assert.ok(ids.has(m[1]), `hiscores.js uses #${m[1]}`);
});

test("site: a stolen name is reported by email, to one address that is only in config.js", async () => {
  const { REPORT_EMAIL, reportMailto } = await import("../web/config.js");
  assert.equal(REPORT_EMAIL, "reports@taskmasterhq.app");
  assert.equal(reportMailto("Report a name"), "mailto:reports@taskmasterhq.app?subject=Report%20a%20name");
  const js = read("hiscores.js"), page = read("hiscores.html");
  assert.match(js, /\$\("report"\)\.href = reportMailto\("/);
  assert.match(js, /\$\("report"\)\.textContent = REPORT_EMAIL/);
  assert.match(page, /Report it privately to <a id="report"><\/a>/);
  assert.match(js, /\$\("issue"\)\.href = REPORT_URL/, "GitHub stays, as the public way for other problems");
  for (const text of [js, page, html, app]) assert.ok(!text.includes(REPORT_EMAIL), "the address is only written in config.js");
  // No Content-Security-Policy directive these pages use covers links; navigate-to or sandbox would.
  for (const h of [html, page]) assert.doesNotMatch(h.match(/Content-Security-Policy" content="([^"]+)"/)[1], /navigate-to|sandbox/);
});

test("site: every hiscores tab says what it counts, and is one the service knows", () => {
  const tabs = [...read("hiscores.html").matchAll(/data-by="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ["pts", "tasks", "alltime"]);
  const about = read("hiscores.js").match(/const ABOUT = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  assert.deepEqual([...about.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]), tabs);
});

test("site: the hiscores and the main website link to each other, live and on this PC", async () => {
  const java = readFileSync(new URL("../plugin/src/main/java/com/osrstaskmaster/TaskMasterConfig.java", import.meta.url), "utf8");
  const live = await import("../web/config.js");
  assert.equal(live.HISCORES_URL, "https://hiscores.taskmasterhq.app/");
  assert.equal(live.WEBSITE_URL, java.match(/DEFAULT_WEBSITE = "([^"]+)"/)?.[1], "the plugin opens the same website");
  const before = globalThis.location;
  try {
    globalThis.location = { hostname: "127.0.0.1" };
    const local = await import("../web/config.js?links");
    assert.equal(new URL(local.HISCORES_URL, "http://127.0.0.1:8790/").href, "http://127.0.0.1:8790/hiscores.html");
    assert.equal(new URL(local.WEBSITE_URL, "http://127.0.0.1:8790/hiscores.html").href, "http://127.0.0.1:8790/");
  } finally {
    if (before === undefined) delete globalThis.location; else globalThis.location = before;
  }
  const page = read("hiscores.html"), js = read("hiscores.js");
  assert.ok(html.includes(`id="hiscoreslink" href="${live.HISCORES_URL}"`), "the main page's link");
  assert.match(read("app.js"), /\$\("#hiscoreslink"\)\.href = HISCORES_URL/, "which a local run points at the local page");
  assert.ok(page.includes(`id="home" href="${live.WEBSITE_URL}"`), "the hiscores' logo");
  assert.ok(page.includes(`rel="canonical" href="${live.HISCORES_URL}"`));
  assert.match(js, /\$\("home"\)\.href = WEBSITE_URL/);
  // eslint-disable-next-line no-template-curly-in-string -- it is the page's own code
  assert.ok(js.includes("`${WEBSITE_URL}#${encodeURIComponent(p.name)}`"), "public names open on the main website");
  assert.match(js, /else location\.replace\(HISCORES_URL\)/, "opened on the main website, it forwards");
});

test("site: the hiscores badge is a link only on read-only pages; the owner's opens the picker", () => {
  const js = read("ui/showcase.js");
  assert.match(js, /if \(!preview && k === "hiscore" && isReadOnly\(\)\) \{\s*return `<a class=/);
  assert.match(js, /<button type="button" class="\$\{cls\}" data-showcase-open="\$\{k\}"/);
});

/** web/hiscores.js run on a stand-in page: `reply(params)` is the service. */
async function hiscoresPage(search, reply) {
  const made = [];
  const el = (tag = "div") => {
    const attrs = {}, kids = [], on = {};
    const e = { tag, attrs, kids, on, dataset: {}, hidden: false, textContent: "", setAttribute: (k, v) => { attrs[k] = v; }, append: (...c) => kids.push(...c),
      replaceChildren: (...c) => { kids.splice(0, kids.length, ...c); }, addEventListener: (k, f) => { on[k] = f; }, scrollIntoView: () => { e.scrolled = true; },
      querySelector: () => kids.find((k) => "aria-current" in k.attrs) ?? null };
    made.push(e);
    return e;
  };
  const byId = {}, tabs = ["pts", "tasks", "alltime"].map((by) => Object.assign(el("button"), { dataset: { by } }));
  const asked = [], saved = { document: globalThis.document, location: globalThis.location, fetch: globalThis.fetch };
  Object.assign(globalThis, {
    document: { getElementById: (id) => (byId[id] ??= el()), createElement: el, querySelectorAll: () => tabs },
    location: { hostname: "hiscores.taskmasterhq.app", origin: "https://hiscores.taskmasterhq.app", search, replace: () => {} },
    fetch: async (url) => { const q = new URL(url).searchParams; asked.push(Object.fromEntries(q)); return { ok: true, status: 200, json: async () => reply(q) }; },
  });
  const settle = () => new Promise((r) => setTimeout(r, 5));
  await import(`../web/hiscores.js?${Math.random()}`);
  await settle();
  return {
    asked, tabs, byId, click: async (e) => { e.on.click(); await settle(); },
    marked: () => byId.rows.kids.filter((r) => r.attrs["aria-current"] === "true"),
    done: () => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; },
  };
}
const hsRow = (name, rank = 1) => ({ rank, name, pts: 10, tasks: 1, public: false });

test("site: every page links to the page about data, which says what the plugin's README says", () => {
  assert.match(html, /<a href="your-data\.html">/);
  assert.match(read("admin.html"), /<a href="your-data\.html">/);
  // The hiscores have their own address, where only their own files are.
  assert.match(read("hiscores.html"), /id="yourdata" href="https:\/\/tasks\.taskmasterhq\.app\/your-data\.html"/);
  assert.match(read("hiscores.js"), /\$\("yourdata"\)\.href = `\$\{WEBSITE_URL\}your-data\.html`/);
  // Compared as plain words: the README's "Your data" lists, line by line.
  const plain = (t) => t.replace(/<[^>]+>/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`]/g, "").replace(/\s+/g, " ");
  const page = read("your-data.html"), readme = readFileSync(join(root, "plugin", "README.md"), "utf8").replace(/\r\n/g, "\n");
  const section = readme.match(/\n## Your data\n([\s\S]*?)\n## /)[1];
  const items = [...section.matchAll(/^- ([\s\S]*?)(?=\n- |\n\n|$(?![\s\S]))/gm)].map((m) => plain(m[1]).trim());
  assert.ok(items.length >= 15, `${items.length} points in the README`);
  const said = plain(page);
  for (const item of items) {
    const sentence = item.replace("reports@taskmasterhq.app", "").replace(" in the panel", "").replace(/\.$/, "").trim();
    assert.ok(said.replace(" in the plugin's panel", "").includes(sentence), `your-data.html doesn't say: ${item}`);
  }
  assert.ok(!page.includes("@"), "the address is only written in config.js");
  assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)[^>]*>|\sstyle=/i, "nothing inline: its policy blocks it");
  const js = read("your-data.js");
  for (const m of js.matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${m[1]}"`), `your-data.js uses #${m[1]}`);
});

test("site: a shared link has a description and a picture that is published", () => {
  for (const [name, page, url] of [["index.html", html, "https://tasks.taskmasterhq.app/"], ["hiscores.html", read("hiscores.html"), "https://hiscores.taskmasterhq.app/"]]) {
    const meta = Object.fromEntries([...page.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)">/g)].map((m) => [m[1], m[2]]));
    assert.ok(meta.description?.length > 50 && meta.description.length < 200, `${name}: description`);
    assert.equal(meta["og:description"], meta.description);
    assert.equal(meta["og:url"], url);
    assert.ok(meta["og:title"]);
    // Preview readers need a full address. The picture is the main website's, for both pages.
    const picture = meta["og:image"].replace("https://tasks.taskmasterhq.app/", "");
    const png = readFileSync(join(web, picture));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(meta["og:image:width"]), Number(meta["og:image:height"])], `${name}: picture size`);
  }
});

test("site: the help under the paste box names the plugin's folder and button", () => {
  const java = (f) => readFileSync(join(root, "plugin", "src", "main", "java", "com", "osrstaskmaster", f), "utf8");
  const help = read("ui/import.js");
  const folder = java("TaskMasterPlugin.java").match(/\.runelite\/(plugin-data\/[\w-]+)/)[1];
  assert.ok(help.includes(`.runelite\\\\${folder.replace("/", "\\\\")}</code>`), folder);
  const button = java("TaskMasterPanel.java").match(/new JButton\("(Save profile[^"]*)"\)/)[1];
  assert.ok(help.includes(`<b>${button}</b>`), button);
});

test("site: a badge's link opens the hiscores at that player, on that tab", async () => {
  const p = await hiscoresPage("?by=alltime&player=sample_03", (q) => (q.has("player")
    ? { by: q.get("by"), page: q.get("by") === "tasks" ? 1 : 2, pages: 3, total: 60, player: q.get("by") === "tasks" ? null : "Sample 03", players: q.get("by") === "tasks" ? [hsRow("Other")] : [hsRow("Other", 25), hsRow("Sample 03", 26)] }
    : { by: q.get("by"), page: Number(q.get("page")), pages: 3, total: 60, players: [hsRow("Someone")] }));
  try {
    assert.deepEqual(p.asked, [{ by: "alltime", page: "1", player: "sample_03" }]);
    assert.deepEqual(p.tabs.map((t) => t.attrs["aria-checked"]), ["false", "false", "true"]);
    assert.equal(p.marked().length, 1);
    assert.equal(p.marked()[0].kids[1].textContent, "Sample 03");
    assert.ok(p.marked()[0].scrolled);
    assert.equal(p.byId.page.textContent, "Page 2 of 3");
    await p.click(p.byId.next);
    assert.deepEqual(p.asked.at(-1), { by: "alltime", page: "3" }, "paging goes on from their page");
    assert.equal(p.marked().length, 0);
    await p.click(p.tabs[1]);
    assert.equal(p.marked().length, 0);
    assert.equal(p.byId.status.textContent, "60 players. sample_03 isn't on this list now.");
    await p.click(p.tabs[0]);
    assert.equal(p.marked().length, 1, "and back on a tab they are on");
    assert.equal(p.byId.status.textContent, "60 players");
  } finally { p.done(); }
});

test("site: the hiscores page copes with an older service, no player and odd addresses", async () => {
  const older = (q) => ({ by: q.get("by"), page: 1, pages: 1, total: 1, players: [hsRow("Someone")] });
  const says = async (search, reply) => { const p = await hiscoresPage(search, reply); try { return [p.asked, p.byId.status.textContent, p.marked().length, p.byId.rows.kids.length]; } finally { p.done(); } };
  assert.deepEqual(await says("?by=pts&player=Sample+03", older), [[{ by: "pts", page: "1", player: "Sample 03" }], "1 player", 0, 1], "page 1, with no claim about the player");
  assert.deepEqual(await says("", older), [[{ by: "pts", page: "1" }], "1 player", 0, 1]);
  const none = (q) => ({ ...older(q), player: null });
  const [asked, status] = await says("?by=constructor&player=" + encodeURIComponent("<img src=x>&page=9"), none);
  assert.deepEqual(asked, [{ by: "pts", page: "1", player: "<img src=x>&page=9" }]);
  assert.equal(status, "1 player. That player isn't on this list now.", "an odd name isn't repeated");
});

test("analytics: the visit counter loads only with a token, on the live bare start page, with no Do Not Track", async () => {
  const { beaconFor, BEACON_SRC } = await import("../web/analytics.js");
  const ok = { token: "abc123", local: false, hash: "", dnt: false, gpc: false };
  assert.deepEqual(beaconFor(ok), { src: BEACON_SRC, data: '{"token":"abc123","spa":false}' });
  for (const off of [{ token: "" }, { local: true }, { hash: "#id=AAAAAAAAAAAAAAAAAAAAAA" }, { hash: "#Joffis" }, { dnt: true }, { gpc: true }]) {
    assert.equal(beaconFor({ ...ok, ...off }), null, JSON.stringify(off));
  }
  assert.match(read("config.js").match(/ANALYTICS_TOKEN = "([^"]*)"/)?.[1] ?? "?", /^([0-9a-f]{32})?$/, "ANALYTICS_TOKEN is empty (off) or Cloudflare's 32-character site token");
  assert.doesNotMatch(read("admin.html") + read("admin.js"), /analytics|cloudflareinsights/i, "the owner's page is never counted");
});

test("the page asks for every file it always needs at once", () => {
  const read = (f) => readFileSync(new URL(`../web/${f}`, import.meta.url), "utf8");
  const needed = new Set();
  const follow = (f) => {
    for (const [, to] of read(f).matchAll(/^\s*(?:import\s*|(?:import|export)\b[^;"']*?\bfrom\s*)["'](\.[^"']+)["']/gm)) {
      const path = new URL(to, `http://x/${f}`).pathname.slice(1);
      if (!needed.has(path)) { needed.add(path); follow(path); }
    }
  };
  follow("app.js");
  assert.ok(needed.size > 25, `found ${needed.size}`);
  const page = read("index.html");
  const listed = [...page.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(listed.toSorted(), [...needed].sort(), "the modulepreload lines in index.html: one for each file app.js loads");
  const data = [...page.matchAll(/<link rel="preload" as="fetch" crossorigin href="([^"]+)">/g)].map((m) => m[1]);
  const fetched = [...read("app.js").matchAll(/api\("([^"]+)"\)/g), ...read("game-icons.js").matchAll(/fetch\("([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(data.toSorted(), fetched.sort());
});

test("the suggestion engine's parts only import parts above them in recommender.js's list", () => {
  const listed = [...read("recommender.js").matchAll(/^\/\/ {3}([\w-]+\.js) /gm)].map((m) => m[1]);
  assert.deepEqual(listed.toSorted(), readdirSync(join(web, "engine")).sort());
  for (const f of listed) {
    for (const [, from] of read("engine", f).matchAll(/ from "\.\/([^"]+)"/g)) assert.ok(listed.indexOf(from) < listed.indexOf(f), `engine/${f} imports ${from}`);
  }
});
