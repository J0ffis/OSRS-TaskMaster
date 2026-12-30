// The page about data (your-data.html) is plain text. This fills in the two things config.js keeps:
// the report address, and the hiscores link (the local page on a local run).
import { HISCORES_URL, REPORT_EMAIL, reportMailto } from "./config.js";

const $ = (id) => document.getElementById(id);
$("report").href = reportMailto("Report a TaskMaster profile");
$("report").textContent = REPORT_EMAIL;
$("hiscoreslink").href = HISCORES_URL;
