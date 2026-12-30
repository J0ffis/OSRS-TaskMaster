// The quest requirement snapshot (web/data/quest-reqs.json) and the script that makes it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRequirements, gameName, buildQuests, missingQuests, parseQuestPoints, parseQuestXp, parseLamps, parseBoostable, parseBoosts, BOOST_ITEMS, decode } from "../scripts/update-quest-reqs.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (...p) => JSON.parse(readFileSync(join(root, ...p), "utf8"));

// Shortened copies of the wiki's rendered requirement lists.
const scp = (skill, level) => `<span class="scp" data-skill="${skill}" data-level="${level}" style="x">[[File:${skill} icon.png|link=${skill}]] ${level} [[${skill}]]</span> <sup class="nowrap">[<span title="t">not boostable</span>]</sup>`;
const DS2 = [
  `*${scp("Quest points", 200)}`,
  `*${scp("Magic", 75)}`,
  `*${scp("Smithing", 70)}`,
  "*Completion of the following quests:",
  "**[[Legends' Quest]]",
  "***[[Family Crest]]",
  "***[[Heroes' Quest]]",
  "****[[Dragon Slayer I]]",
  "**[[Bone Voyage]]",
  "***[[The Dig Site]]",
  "***100 [[Kudos]]",
  "*Started the [[Barbarian_Training#Pyre_ships|pyre ship]] portion of the [[Barbarian Training]] [[miniquest]]",
  "*The ability to defeat a level 83 [[Elvarg|dragon]]",
].join("\n");
const QUESTS = new Set(["Legends' Quest", "Family Crest", "Heroes' Quest", "Dragon Slayer I", "Bone Voyage", "The Dig Site", "Barbarian Training", "Death Plateau"]);

test("quest requirements: skills, quest points, direct prerequisites, other lines", () => {
  const r = parseRequirements(DS2, (n) => QUESTS.has(n));
  assert.deepEqual(r.skills, { magic: 75, smithing: 70 });
  assert.equal(r.questPoints, 200);
  // Only the direct prerequisites: the chain is followed through each quest's own entry.
  assert.deepEqual(r.quests, ["Legends' Quest", "Bone Voyage", "Barbarian Training"]);
  assert.deepEqual(r.other, [], "Kudos belongs to Bone Voyage, under a quest");
  assert.deepEqual(r.fights, ["The ability to defeat a level 83 dragon"]);
});

test("quest requirements: 'Completion of' lines, notes and 'None'", () => {
  const troll = `* Completion of <span class="scp" data-skill="Quest points" style="x">[[File:Quest point icon.png|link=Quest points]] </span> [[Death Plateau]]\n* ${scp("Agility", 15)} (47 is recommended)`;
  const r = parseRequirements(troll, (n) => QUESTS.has(n));
  assert.deepEqual(r.quests, ["Death Plateau"], "an empty quest point icon doesn't make it a skill line");
  assert.deepEqual(r.skills, { agility: 15 });
  const note = parseRequirements("'''Note:''' The following skill levels are only for the end.\n*100 [[Kudos]]", () => false);
  assert.deepEqual(note.other, ["100 Kudos"]);
  assert.deepEqual(parseRequirements("None", () => false).quests, []);
});

test("quest requirements: a line of OR alternatives is kept as text, not as hard levels", () => {
  const line = `* Ability to enter the [[Warriors' Guild]] (Attack and Strength at least 130; OR ${scp("Attack", 99)}, OR ${scp("Strength", 99)})\n* ${scp("Thieving", 72)}`;
  const r = parseRequirements(line, () => false);
  assert.deepEqual(r.skills, { thieving: 72 }, "99 Attack / 99 Strength are alternatives, not requirements");
  assert.equal(r.other.length, 1);
  assert.match(r.other[0], /Warriors' Guild/);
});

test("wiki text: each character code is read once", () => {
  assert.equal(decode("Cook&#39;s &quot;A&nbsp;&amp;&nbsp;B&quot; &#91;1&#93;"), 'Cook\'s "A & B" [1]');
  assert.equal(decode("&amp;nbsp; &amp;quot; &amp;#39; &amp;amp;"), "&nbsp; &quot; &#39; &amp;", "an escaped code stays as text");
});

test("quest requirements: wiki page names become the game's names", () => {
  assert.equal(gameName("Recipe for Disaster/Freeing King Awowogei"), "Recipe for Disaster - King Awowogei");
  assert.equal(gameName("Recipe for Disaster/Defeating the Culinaromancer"), "Recipe for Disaster - Culinaromancer");
  assert.equal(gameName("Recipe for Disaster/Freeing the Goblin generals"), "Recipe for Disaster - Wartface & Bentnoze");
  assert.equal(gameName("Recipe for Disaster/Full guide"), null);
  assert.equal(gameName("Vale Totems (miniquest)"), "Vale Totems");
  const built = buildQuests([
    { page_name: "Monkey Madness II", requirements: "*Completion of the following quests:\n**[[Recipe for Disaster/Freeing King Awowogei]]" },
    { page_name: "Recipe for Disaster/Freeing King Awowogei", requirements: "None" },
    { page_name: "Recipe for Disaster/Full guide", requirements: "None" },
  ]);
  assert.deepEqual(Object.keys(built), ["Monkey Madness II", "Recipe for Disaster - King Awowogei"]);
  assert.deepEqual(built["Monkey Madness II"].quests, ["Recipe for Disaster - King Awowogei"]);
});

test("quest requirements script: only asks the wiki about quests the file doesn't cover", () => {
  const file = { quests: { "Cook's Assistant": {}, "Dragon Slayer I": {} }, notOnWiki: ["Odd Name"] };
  assert.deepEqual(missingQuests(["Cook's Assistant", "Dragon Slayer I", "Odd Name"], file), [], "nothing new: no request");
  assert.deepEqual(missingQuests(["Cook's Assistant", "A Brand New Quest"], file), ["A Brand New Quest"]);
  assert.deepEqual(missingQuests(["Cook's Assistant"], null), ["Cook's Assistant"], "no file yet: everything is missing");
  // The real snapshot covers the game names, so a normal re-run sends nothing.
  assert.deepEqual(missingQuests(readJson("tests", "fixtures", "game-names.json").quests, readJson("web", "data", "quest-reqs.json")), []);
});

test("quest requirement snapshot: covers every quest in the game, with no broken links or loops", () => {
  const { quests } = readJson("web", "data", "quest-reqs.json");
  const game = readJson("tests", "fixtures", "game-names.json").quests;
  assert.deepEqual(game.filter((q) => !quests[q]), [], "every quest the game lists has an entry");
  for (const [name, q] of Object.entries(quests)) {
    for (const p of q.quests ?? []) assert.ok(quests[p], `${name} needs ${p}, which has no entry`);
  }
  // No quest needs itself, however far down the chain.
  const state = new Map();
  const visit = (n, path) => {
    if (state.get(n) === "done") return;
    assert.notEqual(state.get(n), "open", `loop: ${[...path, n].join(" -> ")}`);
    state.set(n, "open");
    for (const p of quests[n]?.quests ?? []) visit(p, [...path, n]);
    state.set(n, "done");
  };
  for (const n of Object.keys(quests)) visit(n, []);
});

test("quest points: read from the wiki's quest list rows, and kept in the snapshot", () => {
  const html = `<table><tr><th>#</th></tr>
<tr data-rowid="Druidic Ritual">
<td data-sort-value="18">18
</td>
<td data-sort-value="Druidic Ritual"><a href="/w/Druidic_Ritual" title="Druidic Ritual">Druidic Ritual</a></td>
<td data-sort-value="1">Novice
</td>
<td data-sort-value="1">Very Short</td>
<td>4</td>
<td>N/A</td></tr>
<tr data-rowid="Romeo &amp; Juliet"><td>1</td><td>Romeo &amp; Juliet</td><td>Novice</td><td>Short</td><td>5</td></tr>
<tr data-rowid="Broken"><td>1</td><td>Broken</td></tr></table>`;
  assert.deepEqual(parseQuestPoints(html), { "Druidic Ritual": 4, "Romeo & Juliet": 5 });
  const built = buildQuests([{ page_name: "Druidic Ritual", requirements: "None", official_length: "Very Short" }], { "Druidic Ritual": 4 });
  assert.deepEqual(built["Druidic Ritual"], { length: "Very Short", points: 4 });
  // The real snapshot has a reward for (nearly) every quest.
  const file = JSON.parse(readFileSync(new URL("../web/data/quest-reqs.json", import.meta.url), "utf8"));
  assert.ok(Object.values(file.quests).filter((q) => q.points > 0).length > 150);
});

// ---- Experience rewards ("Quest experience rewards" page: a table per skill, and one of lamps) ----

const xpRow = (rowid, name, xp) => `<tr data-rowid="${rowid}"><td><a href="/w/x">${name}</a></td><td>Yes</td><td>${xp}</td><td>-</td><td>None</td></tr>`;
const XP_HTML = `
<h2 id="Set_experience">Set experience<span class="mw-editsection">[edit | edit source]</span></h2>
<h3 id="Defence">Defence<span>[edit | edit source]</span></h3>
<table><tr><th>Quest</th><th>Members</th><th>Experience reward</th></tr>
${xpRow("Dragon Slayer I", "Dragon Slayer I", "18,650")}
${xpRow("Recipe for Disaster/Freeing the Mountain Dwarf", "Recipe for Disaster<br>(Mountain Dwarf subquest)", "1,000")}
<tr><td>Total</td><td></td><td>19,650</td></tr></table>
<h3 id="Agility">Agility<span>[edit | edit source]</span></h3>
<table>${xpRow("Recruitment Drive", "Recruitment Drive", "1,000.5")}
<tr><td>Natural history quiz (miniquest)</td><td>Yes</td><td>1,000</td></tr>
<tr><td>Some Invented Quest</td><td>Yes</td><td>5</td></tr></table>
<h2 id="Skill_choice">Skill choice<span>[edit | edit source]</span></h2>
<table><tr><th>Quest</th><th>Experience reward</th><th>Skills available</th></tr>
<tr><td>Client of Kourend</td><td>500 twice</td><td>Any</td></tr>
<tr><td>Sins of the Father</td><td>15,000 six times</td><td>Any skill above 60</td></tr>
<tr><td>Monkey Madness I</td><td>35,000 &amp; 20,000&#91;sc 2&#93;</td><td></td></tr>
<tr><td>Total</td><td>1,451,600</td><td></td></tr></table>`;
const KNOWN = new Set(["Dragon Slayer I", "Recipe for Disaster - Mountain Dwarf", "Recruitment Drive", "Client of Kourend", "Sins of the Father", "Monkey Madness I"]);

test("quest XP: fixed rewards are read per skill, lamps are kept apart", () => {
  const r = parseQuestXp(XP_HTML, KNOWN);
  assert.deepEqual(r.xp["Dragon Slayer I"], { defence: 18650 });
  assert.deepEqual(r.xp["Recipe for Disaster - Mountain Dwarf"], { defence: 1000 }, "subquest rows use the game's name");
  assert.deepEqual(r.xp["Recruitment Drive"], { agility: 1000.5 });
  assert.deepEqual(r.unmatched.sort(), ["Natural history quiz (miniquest)", "Some Invented Quest"], "rows that match no quest are reported, not stored");
  assert.deepEqual(r.lamps["Client of Kourend"], [{ xp: 500, times: 2 }]);
  assert.deepEqual(r.lamps["Sins of the Father"], [{ xp: 15000, times: 6, minLevel: 60 }]);
  assert.deepEqual(r.lamps["Monkey Madness I"], [{ xp: 35000, times: 1 }, { xp: 20000, times: 1 }]);
  assert.equal(r.xp["Client of Kourend"], undefined, "a lamp is never counted towards a skill");
  assert.equal(r.xp["Sins of the Father"], undefined);
});

test("quest XP: lamp text", () => {
  assert.deepEqual(parseLamps("2,500 three times"), [{ xp: 2500, times: 3 }]);
  assert.deepEqual(parseLamps("300"), [{ xp: 300, times: 1 }]);
  assert.deepEqual(parseLamps("Some players will need 31"), [], "unreadable text gives nothing");
});

test("quest XP snapshot: stored for quests, lamps never in xp, and the words-only quests are flagged", () => {
  const { quests } = readJson("web", "data", "quest-reqs.json");
  assert.deepEqual(quests["Dragon Slayer I"].xp, { defence: 18650, strength: 18650 });
  assert.equal(quests["Desert Treasure I"].xp.magic, 20000);
  assert.ok(Object.values(quests).filter((q) => q.xp).length > 150);
  for (const [name, q] of Object.entries(quests)) {
    for (const [skill, xp] of Object.entries(q.xp ?? {})) assert.ok(xp > 0 && /^[a-z]+$/.test(skill), `${name}: ${skill} ${xp}`);
  }
  assert.ok(quests["Sins of the Father"].lamps && !quests["Sins of the Father"].xp, "lamp-only quests have no skill XP");
  assert.match(quests["While Guthix Sleeps"].xpVaries, /15 times your level/);
  assert.ok(quests["Observatory Quest"].xpVaries);
  // The buildQuests step carries all three through.
  const built = buildQuests([{ page_name: "Cook's Assistant", requirements: "" }], {}, { xp: { "Cook's Assistant": { cooking: 300 } }, lamps: {} });
  assert.deepEqual(built["Cook's Assistant"].xp, { cooking: 300 });
});

// ---- Boosts ---------------------------------------------------------------------------------

const boostRow = (q, level, flag) => `<tr data-rowid="${q}"><td><a href="/w/x">${q}</a></td><td>${level}</td><td>${flag}</td></tr>`;
const BOOSTABLE_HTML = `
<h2>Herblore<span>[edit | edit source]</span></h2>
<table><tr><th>Quest</th><th>Level</th><th>Boostable</th></tr>
${boostRow("The Dig Site", "10 Herblore", "Yes")}
${boostRow("Song of the Elves", "70 Herblore", "")}
${boostRow("Some Hard Quest", "40 Herblore", "No")}</table>
<h2>Agility<span>[edit | edit source]</span></h2>
<table><tr><th>Quest</th><th>Level</th><th>Boostable</th></tr>
${boostRow("The Dig Site", "10 Agility", "Yes")}</table>
<h2>Quest points<span>[edit | edit source]</span></h2>
<table><tr><th>Quest</th><th>Level</th><th>Boostable</th></tr>${boostRow("The Dig Site", "5 Quest points", "Yes")}</table>`;

test("boosts: only requirements the wiki marks boostable are kept", () => {
  const known = new Set(["The Dig Site", "Song of the Elves", "Some Hard Quest"]);
  assert.deepEqual(parseBoostable(BOOSTABLE_HTML, known), { "The Dig Site": ["herblore", "agility"] },
    "'No' and an empty cell are left out, and so is a section that isn't a skill");
});

const flatRow = (item, amount, visibility = "Visible") => `<tr><td></td><td>${item}</td><td>${amount}</td><td>${visibility}</td><td>Hitpoints 1</td></tr>`;
const boostPage = (rows) => Object.entries(rows).map(([skill, list]) => `<h3>${skill}<span>[edit | edit source]</span></h3><table><tr><th>Boost</th></tr>${list.join("")}</table>`).join("");

test("boosts: the chosen items are read from the wiki's tables, and a missing one is an error", () => {
  const rows = {};
  for (const [skill, item] of Object.entries(BOOST_ITEMS)) rows[skill] = [flatRow("Something else", 9), flatRow(item, 4)];
  rows.agility = [flatRow("Summer pie", 5), flatRow("Summer pie", 7, "Invisible")];
  const b = parseBoosts(boostPage(rows));
  assert.deepEqual(b.agility, { item: "Summer pie", amount: 5 }, "visible rows only");
  assert.deepEqual(b.herblore, { item: "Botanical pie", amount: 4 });
  delete rows.herblore;
  assert.throws(() => parseBoosts(boostPage(rows)), /Botanical pie/);
});

test("boost snapshot: the stored boosts match the wiki page's flat numbers", () => {
  const file = readJson("web", "data", "quest-reqs.json");
  assert.deepEqual(Object.keys(file.boosts).sort(), Object.keys(BOOST_ITEMS).sort());
  for (const [skill, b] of Object.entries(file.boosts)) assert.ok(b.item === BOOST_ITEMS[skill] && b.amount >= 1 && b.amount <= 10, skill);
  assert.deepEqual(file.quests["The Dig Site"].boostable, ["agility", "herblore"]);
  assert.equal(file.quests["Song of the Elves"].boostable, undefined, "not marked boostable by the wiki");
});
