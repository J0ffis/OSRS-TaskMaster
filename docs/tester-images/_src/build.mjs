import fs from "node:fs";
const css = `
*{box-sizing:border-box;margin:0}
body{width:1600px;height:900px;background:#15100b;color:#efe6d2;font-family:'Segoe UI',Arial,sans-serif;position:relative;overflow:hidden}
.bg{position:absolute;inset:0;background:radial-gradient(900px 500px at 15% 0%,#2a2014 0%,transparent 70%)}
.wrap{position:absolute;inset:0;display:flex;align-items:center;padding:0 70px;gap:56px}
.txt{width:470px;flex:none}
.step{display:inline-block;background:#e0b050;color:#1a1208;font-weight:700;letter-spacing:.12em;font-size:20px;padding:6px 16px;border-radius:20px;margin-bottom:22px}
h1{font-family:Georgia,'Times New Roman',serif;font-size:50px;line-height:1.12;margin-bottom:22px;color:#f6ecd4}
p{font-size:26px;line-height:1.42;color:#d9cfb9;margin-bottom:16px}
p b,li b{color:#f0c866}
ul{list-style:none;padding:0}
li{font-size:25px;line-height:1.38;color:#d9cfb9;margin-bottom:14px;padding-left:44px;position:relative}
li i{position:absolute;left:0;top:2px;width:30px;height:30px;border-radius:50%;background:#e0b050;color:#1a1208;font-style:normal;font-weight:700;font-size:18px;text-align:center;line-height:30px}
.note{font-size:21px;color:#a99d84;border-left:4px solid #e0b050;padding-left:14px;margin-top:20px;line-height:1.4}
.shot{position:relative;flex:1;display:flex;justify-content:center}
.frame{position:relative;border:2px solid #4a3a22;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px #000a;background:#15100b}
.frame img{position:absolute;transform-origin:0 0}
.m{position:absolute;width:38px;height:38px;border-radius:50%;background:#e0b050;color:#1a1208;font-weight:800;font-size:22px;text-align:center;line-height:38px;border:3px solid #15100b;box-shadow:0 2px 8px #000c}
.foot{position:absolute;bottom:22px;left:70px;right:70px;display:flex;justify-content:space-between;font-size:18px;color:#7d7260}
.title{display:flex;flex-direction:column;justify-content:center;padding:0 140px}
.title h1{font-size:92px;margin-bottom:26px}
.title p{font-size:34px;max-width:1000px}
.card{background:#211a11;border:2px solid #4a3a22;border-radius:14px;padding:26px 30px;margin-bottom:20px}
kbd{background:#2c2316;border:1px solid #5a4829;border-bottom-width:3px;border-radius:6px;padding:2px 10px;font-family:Consolas,monospace;font-size:.9em;color:#f0c866}
`;
// crop: source image, source crop (x,y,w,h), display width; marks are in source coordinates
const crop = (img, x, y, w, h, dw, marks = [], sw = 1400) => {
  const s = dw / w, dh = Math.round(h * s);
  return `<div class="frame" style="width:${dw}px;height:${dh}px"><img src="${img}" style="left:${-x * s}px;top:${-y * s}px;width:${sw * s}px">${
    marks.map(([n, mx, my]) => `<div class="m" style="left:${(mx - x) * s - 19}px;top:${(my - y) * s - 19}px">${n}</div>`).join("")}</div>`;
};
const N = 12;
const slides = [];
const side = (n, step, title, body, shot, note) => ({ n, html: `<div class="bg"></div><div class="wrap"><div class="txt"><span class="step">${step}</span><h1>${title}</h1>${body}${note ? `<div class="note">${note}</div>` : ""}</div><div class="shot">${shot}</div></div>` });

slides.push({ n: 1, html: `<div class="bg"></div><div class="wrap title"><div><span class="step">TESTER QUICK START</span><h1>OSRS TaskMaster</h1><p>Tells you what to grind next in Old School RuneScape, using your own levels, quests, diaries, combat achievements, collection log and pets.</p><p style="color:#a99d84;font-size:26px">A short visual guide in __N__ slides &middot; about 10&ndash;15 minutes the first time</p></div></div>` });

slides.push(side(2, "WHAT IT IS", "A RuneLite plugin plus a website", `<p>The <b>plugin</b> reads your progress from your own game client.</p><p>The <b>website</b> turns it into suggestions: <b>levels, quests, diaries, combat achievements, collection log, pets</b>.</p>`,
  crop("full.png", 160, 98, 1080, 600, 900), "It never reads your bank, inventory, gear or wealth. Fan-made tool, not made by Jagex."));

slides.push(side(3, "STEP 1", "Download it", `<ul><li><i>1</i>Go to <b>github.com/J0ffis/OSRS-TaskMaster</b></li><li><i>2</i>Click the green <b>Code</b> button, then <b>Download ZIP</b></li><li><i>3</i>Right-click the ZIP in Downloads &rarr; <b>Extract All&hellip;</b></li></ul>`,
  `<div style="width:800px"><div class="card" style="text-align:center"><div style="font-size:24px;color:#a99d84;margin-bottom:14px">github.com/J0ffis/OSRS-TaskMaster</div><div style="display:inline-block;background:#2ea043;color:#fff;font-weight:700;font-size:30px;padding:14px 34px;border-radius:10px">&lt;&gt; Code &#9662;</div><div style="margin-top:22px;font-size:28px;color:#efe6d2">Download ZIP</div></div><div class="card"><div style="font-size:28px">&#128193; OSRS-TaskMaster-main</div><div style="font-size:24px;color:#d9cfb9;margin-top:10px;line-height:1.6">&#128196; <b style="color:#f0c866">Start TaskMaster.bat</b><br>&#128196; Local-TaskMaster Testing.bat<br>&#128193; plugin &nbsp;&#128193; web &nbsp;&#128193; scripts</div></div></div>`,
  "Don't run anything from inside the ZIP. Extract it first."));

slides.push(side(4, "STEP 2", "Double-click Start TaskMaster.bat", `<ul><li><i>1</i>In the extracted folder, double-click <b>Start TaskMaster.bat</b></li><li><i>2</i>If Windows says <b>&ldquo;Windows protected your PC&rdquo;</b>: <b>More info</b> &rarr; <b>Run anyway</b></li><li><i>3</i>If asked to download Java, type <b>Y</b> and press Enter</li></ul>`,
  `<div style="width:820px"><div class="card" style="background:#0c0c0c;font-family:Consolas,monospace;font-size:24px;line-height:1.6;color:#cfcfcf"><div style="color:#f0c866">OSRS TaskMaster</div>Java 17 not found. Download a private copy<br>(about 190 MB)?  <span style="color:#7fe08a">[Y/n]: Y</span><br>Downloading&hellip; checking checksum&hellip; OK<br>Upload service answers. Starting RuneLite&hellip;</div><div class="card" style="font-size:24px;color:#d9cfb9">&#128737; Windows protected your PC<br><span style="color:#8ab4ff">More info</span> &rarr; <b style="color:#f0c866">Run anyway</b></div></div>`,
  "Java is a private copy only TaskMaster uses: no admin rights, nothing installed system-wide. Wording above is illustrative."));

slides.push(side(5, "STEP 3", "Log in to the RuneLite window that opens", `<p>A separate copy of RuneLite starts. <b>The first start takes a few minutes.</b> Leave the black window open: it closes with RuneLite.</p><p><b>Jagex account?</b> Click the <b>Jagex Accounts</b> icon on the right sidebar &rarr; <b>Add Jagex Account</b> &rarr; sign in &rarr; pick your character &rarr; <b>Play Now</b>.</p>`,
  `<div style="width:760px"><div class="card"><div style="font-size:28px;color:#f0c866;margin-bottom:10px">Jagex Accounts (RuneLite sidebar)</div><div style="font-size:24px;line-height:1.9;color:#d9cfb9">1. Click <b style="color:#f0c866">Add Jagex Account</b><br>2. Sign in in the pop-up window<br>3. Pick your character<br>4. Click <b style="color:#f0c866">Play Now</b></div></div><div class="card" style="font-size:24px;color:#d9cfb9">Email + password login? Just log in as usual.</div></div>`,
  "You only add the account once. TaskMaster never reads or sends your login."));

slides.push(side(6, "STEP 4", "Open the TaskMaster panel", `<ul><li><i>1</i>Log in to the game</li><li><i>2</i>On RuneLite&rsquo;s right-hand sidebar, click the <b>OSRS TaskMaster</b> icon (a small gold square with bars)</li><li><i>3</i>Click <b>Open website</b></li></ul>`,
  `<div style="width:560px"><div class="card"><div style="font-family:Georgia,serif;font-size:32px;color:#f6ecd4;margin-bottom:14px">OSRS TaskMaster</div><div style="font-size:21px;color:#7fe08a;margin-bottom:16px">&#9679; Automatic upload is on</div><div style="background:#e0b050;color:#1a1208;font-weight:700;font-size:24px;text-align:center;padding:12px;border-radius:8px;margin-bottom:12px">Open website</div><div style="background:#2c2316;border:1px solid #5a4829;font-size:22px;text-align:center;padding:10px;border-radius:8px;margin-bottom:12px">Copy share link</div><div style="font-size:22px;color:#d9cfb9;line-height:1.6;margin-top:16px"><b style="color:#f0c866">Your next grinds</b><br>Reset my links &middot; Delete my uploaded data</div></div></div>`,
  "Illustration of the panel; yours may look slightly different. The browser only opens when you click the button."));

slides.push(side(7, "STEP 5", "Your progress appears on the website", `<p>Just play. Your progress uploads by itself (levels and quests within about 10 minutes, kill counts within about 30, and again when you log out or hop worlds).</p><p>Switch back to the browser tab and it updates. Your name shows <b>Uploaded&hellip; ago</b> and <b>Owner</b>.</p>`,
  crop("full.png", 160, 98, 1080, 600, 900), "Sample data shown here. Your real levels, quests and diaries fill this in."));

slides.push(side(8, "STEP 5b", "Service down? Copy and paste instead", `<ul><li><i>1</i>In the RuneLite panel, click <b>Copy my profile</b></li><li><i>2</i>On the website, click the paste box (marked) and press <kbd>Ctrl</kbd>+<kbd>V</kbd></li><li><i>3</i>Suggestions appear straight away</li></ul>`,
  crop("start.png", 340, 645, 720, 235, 820, [[2, 960, 685]]), "To refresh later: <b>Copy my profile</b> again, then <b>Update profile</b> &rarr; Ctrl+V. Nothing is uploaded in this mode."));

slides.push(side(9, "READING THE PAGE", "Your next three grinds", `<ul><li><i>1</i><b>Quick wins / Balanced / Long haul / Mixed</b> pick how big a task you want</li><li><i>2</i>Category chips turn suggestion types on or off</li><li><i>3</i>On each card: <b>Swap</b>, <b>Make it a goal</b>, <b>Not for me</b></li><li><i>4</i><b>Shuffle</b> gives new picks</li></ul>`,
  crop("full.png", 150, 745, 1100, 835, 960, [[1, 954, 812], [2, 932, 844], [3, 462, 1506], [4, 1193, 812]]),
  "The Challenge card below is a weeks-to-months goal."));

slides.push(side(10, "GOALS", "Pin what you care about", `<p>Press <b>Make it a goal</b> on any card, or add your own (a skill level, for example). Goals push matching suggestions to the top.</p><p><b>Plan a route</b> orders your goals. <b>Clear all</b> removes them (it asks first).</p><p>Finish one in game and you should see <b>&ldquo;&hellip; completed!&rdquo;</b> above your character and a line in chat.</p>`,
  crop("full.png", 160, 1833, 443, 320, 620), "Goals are saved with your uploaded profile, or in that browser if you use copy and paste."));

slides.push(side(11, "EXPLORE", "The Account tabs", `<p><b>Skills, Quests, Diaries, Combat, Collection log, Pets.</b></p><ul><li><i>&#9679;</i>Combat: <b>Plan a tier</b> picks bosses to reach the next reward tier</li><li><i>&#9679;</i>Collection log: <b>+ Goal</b> next to a missing item</li><li><i>&#9679;</i><b>&#9733; Showcase</b> shows favourites on your share link</li></ul>`,
  crop("tab-combat.png", 620, 1833, 620, 500, 760), "Minigames, Wilderness and clue tasks are hidden until switched on under <b>Also include</b>."));

slides.push(side(12, "HELP US TEST", "What to try, and what to tell us", `<ul><li><i>1</i>Add and finish a goal</li><li><i>2</i>Try <b>Not for me</b> and <b>Shuffle</b></li><li><i>3</i><b>Copy share link</b>, open it in a private window (view only)</li><li><i>4</i>Finish a Slayer task: <b>&ldquo;&hellip; task completed!&rdquo;</b> should rise above you in red</li></ul><p style="font-size:23px">Note anything wrong, slow or confusing and roughly <b>when</b>. A screenshot of the black window or website helps a lot.</p>`,
  `<div style="width:700px"><div class="card"><div style="font-size:26px;color:#f0c866;margin-bottom:12px">Your data, your call</div><div style="font-size:24px;line-height:1.55;color:#d9cfb9">&bull; <b style="color:#f0c866">Reset my links</b>: old share links stop working<br>&bull; <b style="color:#f0c866">Delete my uploaded data</b>: removes your profile from the service<br>&bull; Close RuneLite to stop everything</div></div></div>`));

// ---- Extra slides: category chips, route planner, combat achievement planner -----------------
const X = (img, ...a) => crop(img, ...a);
const wide = (step, title, cards, note) => ({ html: `<div class="bg"></div><div style="position:absolute;inset:0;padding:60px 70px"><span class="step">${step}</span><h1 style="font-size:46px;margin-bottom:26px">${title}</h1><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:18px">${cards.map(([c, h, t]) => `<div class="card" style="margin:0;border-top:5px solid ${c};padding:20px 22px"><div style="font-family:Georgia,serif;font-size:25px;color:#f6ecd4;margin-bottom:8px">${h}</div><div style="font-size:20px;line-height:1.38;color:#d9cfb9">${t}</div></div>`).join("")}</div>${note ? `<div class="note" style="max-width:1300px;font-size:22px">${note}</div>` : ""}</div>` });
const cap = (t) => `<div style="font-size:19px;color:#a99d84;margin:14px 0 6px">${t}</div>`;

const chips = [
  side(0, "FILTER CHIPS 1/4", "The category chips", `<p>Each coloured chip is a <b>kind of suggestion</b>. Click a chip to switch it <b>off</b> (it greys out); click again to bring it back.</p><p>Use them to focus: only <b>Collection log</b> and <b>Pets</b> if you&rsquo;re hunting slots, or switch those off to hear about quests and diaries instead.</p>`,
    `<div style="width:900px">${cap("All categories on")}${X("chips-default.png", 0, 70, 760, 40, 900, [], 1080)}${cap("Only Collection log and Pets on")}${X("fastest.png", 0, 70, 760, 40, 900, [], 1080)}</div>`),
  wide("FILTER CHIPS 2/4", "What each chip can suggest", [
    ["#6aa3e8", "Levels", "The next milestone for a skill (70, 80, 99&hellip;), and XP past 99."],
    ["#e0b050", "Quests", "Notable quests, ones you&rsquo;ve started, and the last few for the cape. Checked against <b>every</b> requirement the wiki lists."],
    ["#8bc34a", "Achievement diaries", "The <b>next tier</b> of each region."],
    ["#f08060", "Combat achievements", "Single tasks, or &ldquo;every Easy task at a boss&rdquo;."],
    ["#b08ae8", "Collection log", "Finish a page, get a missing item, or a group of similar items."],
    ["#f060c0", "Pets", "Pets you&rsquo;re missing."],
    ["#40c0a0", "Goals", "A card for each unfinished goal you set yourself."],
    ["#a99d84", "Quests you can&rsquo;t start", "A quest you haven&rsquo;t started with anything missing isn&rsquo;t suggested: it waits under &ldquo;hidden until unlocked&rdquo;."],
  ], "Requirements come from the OSRS Wiki. Everything runs in your browser; nothing is fetched while it works out your picks."),
  side(0, "FILTER CHIPS 3/4", "Also include, and hidden until unlocked", `<ul><li><i>1</i><b>Minigames, Wilderness, Clues</b> are off until you switch them on under <b>Also include</b></li><li><i>2</i>Wilderness tasks are marked <b>&#9760; PvP risk</b>: you can lose what you carry. Hardcore accounts get a stronger warning</li><li><i>3</i><b>&ldquo;N hidden until unlocked&rdquo;</b> lists content you can&rsquo;t reach yet, and what unlocks it</li></ul>`,
    `<div style="width:740px">${X("fastest.png", 0, 142, 400, 32, 740, [], 1080)}${cap("Click &ldquo;hidden until unlocked&rdquo; to see why")}${X("locked.png", 0, 0, 660, 403, 740, [], 660)}</div>`,
    "<b>Make it a goal</b> adds what unlocks the row (the quest, or the missing levels). Close the list afterwards and it offers to plan a route."),
  side(0, "FILTER CHIPS 4/4", "Fastest logs first", `<p>For <b>collection log hunters</b>. Switch it on and log and pet cards come <b>quickest first</b>, each with a rough time.</p><ul><li><i>1</i><b>Shuffle</b> and <b>Swap</b> move on to the next quickest</li><li><i>2</i>Switch off the other chips to see <b>only log cards</b></li><li><i>3</i>&ldquo;<b>~12 h</b>&rdquo; comes from the wiki drop rate and kill rate. &ldquo;<b>(guess)</b>&rdquo; means TaskMaster had no figure and says so</li></ul>`,
    X("fastest.png", 0, 0, 1080, 840, 900, [], 1080),
    "Numbers on cards always say where they come from: your own measured pace, the OSRS Wiki, or a labelled rough guess."),
];

const rules = side(0, "HOW CARDS ARE PICKED", "Effort tiers and the picking rules", `<ul><li><i>1</i>Every possible suggestion gets a <b>score</b> and an <b>effort tier</b></li><li><i>2</i>Chips and locked content are filtered out</li><li><i>3</i>Anything that moves one of <b>your goals</b> forward gets a boost, and the card names the goal</li><li><i>4</i>The top three are taken, preferring <b>different categories</b> and different bosses, so you don&rsquo;t get three Zulrah cards</li></ul>`,
  `<div style="width:760px">${[["Quick win", "A session or two (3 hours or less)", "#e0b050"], ["Balanced", "A few sessions (up to 20 hours)", "#6aa3e8"], ["Long haul", "Weeks of grinding or rare drops", "#f08060"], ["Challenge", "A huge log page: weeks to months. Shown on its own, never among the regular picks", "#b08ae8"]].map(([h, t, c]) => `<div class="card" style="border-left:8px solid ${c};margin-bottom:16px;padding:20px 26px"><div style="font-family:Georgia,serif;font-size:30px;color:#f6ecd4">${h}</div><div style="font-size:23px;color:#d9cfb9;margin-top:4px">${t}</div></div>`).join("")}</div>`,
  "<b>Shuffle</b> adds a little repeatable randomness. <b>Not for me</b> hides a card for a week or for good.");

const routeSteps = side(0, "ROUTE PLANNER 1/3", "Plan a route: one ordered list", `<p>In the <b>Goals</b> panel, click <b>Plan a route</b>. Tick the goals you want and TaskMaster turns them into <b>one list of steps</b>.</p><ul><li><i>1</i>Each goal is expanded into what it needs, <b>all the way down the quest chain</b></li><li><i>2</i>Anything you already meet is dropped</li><li><i>3</i>Shared requirements appear <b>once</b></li><li><i>4</i>Every step comes after what it depends on</li></ul>`,
  X("iron-route.png", 0, 0, 680, 525, 760, [], 680),
  "Sample Ironman shown: 6 goals became 16 steps.");

const routeRead = side(0, "ROUTE PLANNER 2/3", "Reading the steps", `<ul><li><i>1</i><b>Green &ldquo;&check; goal&rdquo;</b> steps finish one of your goals. The goal closest to done comes first</li><li><i>2</i>Other steps say <b>what they&rsquo;re for</b></li><li><i>3</i>Training steps show a <b>time</b> from the wiki&rsquo;s XP rates</li><li><i>4</i><b>Ironman</b> tag: items you can&rsquo;t buy become their own step</li></ul>`,
  X("iron-route.png", 0, 170, 680, 700, 760, [[1, 660, 232], [2, 660, 262], [3, 660, 412], [4, 660, 453]].map(([n, x, y]) => [n, x, y]), 680),
  "Quests and some skills have no time estimate, and the total says how many. Boosts and items you already own aren&rsquo;t counted.");

const routePin = side(0, "ROUTE PLANNER 3/3", "Pin it to the page", `<p>Click <b>Pin this route to the page</b> and it stays above your Goals as <b>Your route</b>.</p><ul><li><i>1</i>Shows the <b>next few steps</b>, how many are done and the time left</li><li><i>2</i><b>See all steps</b>, <b>Change goals</b>, <b>Unpin</b></li><li><i>3</i>A step only counts as done when your <b>profile shows it</b> (a level reached, a quest finished)</li></ul>`,
  X("iron-pinned.png", 0, 0, 443, 436, 640, [], 443),
  "The route is planned again each time you sync, so finished steps drop off by themselves. With Automatic upload it shows in the RuneLite panel too.");

const ca1 = side(0, "COMBAT PLANNER 1/3", "Plan a combat achievement tier", `<p>Open the <b>Combat</b> tab and click <b>Plan a tier</b>.</p><ul><li><i>1</i><b>Reward tier</b>: the one you&rsquo;re aiming for</li><li><i>2</i><b>Count tasks up to</b>: the hardest task tier to include. Aiming for Elite counts Easy to Elite only, so you stay below Master content</li><li><i>3</i>Points you have, the points needed, and what&rsquo;s left</li><li><i>4</i><b>Pick for me</b> ticks the fewest bosses that cover the gap</li></ul>`,
  X("ca1.png", 0, 0, 680, 400, 800, [[1, 150, 128], [2, 397, 128], [3, 330, 209], [4, 210, 255]], 680),
  "Combat achievement points come from the game itself, read by the plugin.");

const ca2 = side(0, "COMBAT PLANNER 2/3", "Pick bosses, or single tasks", `<ul><li><i>1</i>Tick the <b>bosses</b> you&rsquo;re willing to fight, best points-for-the-work first</li><li><i>2</i>Each row shows points, tasks by tier and an effort label. Locked bosses say what they need and come last</li><li><i>3</i><b>Tasks</b> opens a boss&rsquo;s individual tasks</li><li><i>4</i>Tick just the tasks you want. The boss box shows a dash and counts only those points</li></ul>`,
  X("ca3.png", 0, 170, 680, 560, 790, [[1, 12, 312], [2, 524, 324], [3, 608, 448], [4, 28, 497]], 680),
  "The bar and the line above it say &ldquo;N more points needed&rdquo; until you&rsquo;ve ticked enough, then &ldquo;Enough to reach Elite&rdquo;.");

const ca3 = side(0, "COMBAT PLANNER 3/3", "Add as goals and plan a route", `<p>Click <b>Add as goals and plan a route</b>. TaskMaster adds:</p><ul><li><i>1</i>The <b>tier</b> as a goal</li><li><i>2</i>&ldquo;Every task up to Elite at <b>Tombs of Amascut</b>&rdquo; for each fully ticked boss</li><li><i>3</i>One goal per task for bosses you only part-ticked</li></ul><p>Then the route planner opens with them ticked. Each boss&rsquo;s <b>quest and Slayer unlocks</b> are put before it, and the tier goal last.</p>`,
  X("route1.png", 0, 100, 680, 600, 760, [], 680),
  "Goals you already have are reused. Click <b>Pick bosses</b> on a tier goal later to change the plan.");

const order = [...slides.slice(0, 9), ...chips.slice(0, 2), rules, ...chips.slice(2), slides[9], routeSteps, routeRead, routePin, ca1, ca2, ca3, slides[10], slides[11]];
const N2 = order.length;
order.forEach((s, i) => { s.n = i + 1; });
for (const s of order) {
  const f = String(s.n).padStart(2, "0");
  fs.writeFileSync(`slide${f}.html`, `<!doctype html><meta charset=utf-8><style>${css}</style>${s.html.replace("__N__", N2)}<div class="foot"><span>OSRS TaskMaster &middot; tester quick start</span><span>${s.n} / ${N2}</span></div>`);
}
console.log("slides", N2);
