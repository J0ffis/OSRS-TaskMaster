// Importing a profile: paste box, file drop, the list of known profiles.

import { UPLOAD_LIVE } from "../config.js";
import { cleanServerText } from "../server-text.js";
import { cleanProfile } from "../clean-profile.js";
import { store } from "../storage.js";
import { keyOf, links, load, local } from "./data.js";
import { $, esc } from "./dom.js";
import { state } from "./state.js";
import { showError } from "./progress.js";

const importBoxHTML = () => `
  <div class="importbox">
    <textarea class="pastebox" rows="3" spellcheck="false" aria-label="Paste your profile here"
      placeholder="Click here and press Ctrl+V to paste the profile you copied in RuneLite"></textarea>
    <div class="importrow">
      <label class="btn tiny">Choose profile file<input type="file" accept=".json,application/json" hidden></label>
      <span class="muted small">or drag the file onto this page. RuneLite keeps it in <code>.runelite\\plugin-data\\osrs-taskmaster</code>, or click <b>Save profile as...</b> in the panel.</span>
    </div>
    <p class="error importerr" role="alert" hidden></p>
  </div>`;

function importError(msg) {
  document.querySelectorAll(".importerr").forEach((el) => { el.hidden = !msg; el.textContent = msg ?? ""; });
}

/** Read a profile the plugin copied or saved, keep it in this browser, and show it. */
function importProfile(text) {
  importError(null);
  let snap;
  // Cleaned like the upload service's replies: a pasted profile may be somebody else's file.
  try { snap = cleanServerText(cleanProfile(JSON.parse(String(text).trim()))); } catch { snap = null; }
  if (!snap || typeof snap !== "object" || typeof snap.player?.name !== "string" || !snap.skills) {
    return importError("That isn't an OSRS TaskMaster profile. In RuneLite, click Copy my profile in the OSRS TaskMaster panel, then paste here.");
  }
  delete snap.wealth; // never kept, even from an old plugin
  try { local.put(snap); } catch {
    return importError("This browser's storage is full. Remove a profile you no longer need (Update profile → Remove) and try again.");
  }
  document.querySelectorAll(".pastebox").forEach((t) => { t.value = ""; });
  $("#importdlg").close();
  refreshKnown();
  $("#name").value = snap.player.name;
  load(snap.player.name, { local: true });
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 20e6) return importError("That file is too big to be a profile.");
  importProfile(await file.text());
}

export function refreshKnown() {
  // Profiles this browser knows about: pasted ones, plus opened links.
  const names = [];
  for (const n of [...local.names().map((n) => n.replace(/_/g, " ")), ...links.all().map((l) => l.name)]) {
    if (n && !names.some((m) => keyOf(m) === keyOf(n))) names.push(n);
  }
  $("#known").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  const list = $("#knownlist");
  if (names.length) {
    list.hidden = false;
    list.innerHTML = `Profiles in this browser: ${names.map((n) => `<button type="button" class="link" data-open="${esc(n)}">${esc(n)}</button>`).join(", ")}`;
  } else list.hidden = true;
}

/**
 * Back to the start page without reloading. The profile stays saved in this browser, and it's
 * listed on the start page so it's one click to open again.
 */
export function goHome() {
  state.name = null;
  history.replaceState(null, "", location.pathname);
  showError(null);
  refreshKnown();
  $("#app").hidden = true;
  $("#intro").hidden = false;
  window.scrollTo(0, 0);
}

export function setupImport() {
  $("#uploadhint").hidden = !UPLOAD_LIVE;
  $("#importslot").innerHTML = importBoxHTML();
  $("#importdlgslot").innerHTML = importBoxHTML();
  document.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text") ?? "";
    // In a paste box, or anywhere outside a text field.
    const field = e.target.closest?.("input, textarea, select");
    if (field && !field.classList.contains("pastebox")) return;
    // Outside a paste box, only react to something that looks like a profile.
    if (!field && !text.trim().startsWith("{")) return;
    e.preventDefault();
    importProfile(text);
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches(".importbox input[type=file]")) importFile(e.target.files[0]).finally(() => { e.target.value = ""; });
  });
  document.addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) e.preventDefault(); });
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    importFile(e.dataTransfer.files[0]);
  });
  $("#importbtn").addEventListener("click", () => {
    importError(null);
    $("#forget").parentElement.hidden = !["local", "sync"].includes(state.source?.kind);
    $("#importdlg").showModal();
  });
  $("#importdlg").addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target === e.currentTarget) e.currentTarget.close();
  });
  $("#forget").addEventListener("click", () => {
    const synced = state.source?.kind === "sync";
    if (!state.name || !confirm(synced
      ? `Forget ${state.name}'s link in this browser? The uploaded profile itself stays on the server; delete it from the RuneLite plugin's panel.`
      : `Remove ${state.name}'s profile and goals from this browser?`)) return;
    if (synced) links.remove(state.source.id);
    else local.forget(state.name);
    state.source = null;
    store.remove("tm.last");
    $("#importdlg").close();
    $("#name").value = "";
    goHome();
  });
  $("#knownlist").addEventListener("click", (e) => {
    const b = e.target.closest("[data-open]");
    if (b) { $("#name").value = b.dataset.open; load(b.dataset.open); }
  });
}
