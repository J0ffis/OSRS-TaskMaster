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
const crop = (img, x, y, w, h, dw, marks = []) => {
  const s = dw / w, dh = Math.round(h * s);
  return `<div class="frame" style="width:${dw}px;height:${dh}px"><img src="${img}" style="left:${-x * s}px;top:${-y * s}px;width:${1400 * s}px">${
    marks.map(([n, mx, my]) => `<div class="m" style="left:${(mx - x) * s - 19}px;top:${(my - y) * s - 19}px">${n}</div>`).join("")}</div>`;
};
const N = 12;
const slides = [];
const side = (n, step, title, body, shot, note) => ({ n, html: `<div class="bg"></div><div class="wrap"><div class="txt"><span class="step">${step}</span><h1>${title}</h1>${body}${note ? `<div class="note">${note}</div>` : ""}</div><div class="shot">${shot}</div></div>` });

slides.push({ n: 1, html: `<div class="bg"></div><div class="wrap title"><div><span class="step">TESTER QUICK START</span><h1>OSRS TaskMaster</h1><p>Tells you what to grind next in Old School RuneScape, using your own levels, quests, diaries, combat achievements, collection log and pets.</p><p style="color:#a99d84;font-size:26px">A short visual guide in ${N} steps &middot; about 10&ndash;15 minutes the first time</p></div></div>` });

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

slides.push(side(7, "STEP 5", "Your progress appears on the website", `<p>Just play. Your progress uploads by itself (at most every 5 minutes as it changes, and again when you log out or hop worlds).</p><p>Switch back to the browser tab and it updates. Your name shows <b>Uploaded&hellip; ago</b> and <b>Owner</b>.</p>`,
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

for (const s of slides) {
  const f = String(s.n).padStart(2, "0");
  fs.writeFileSync(`slide${f}.html`, `<!doctype html><meta charset=utf-8><style>${css}</style>${s.html}<div class="foot"><span>OSRS TaskMaster &middot; tester quick start</span><span>${s.n} / ${N}</span></div>`);
}
