// Prints the games x screen sizes x browsers table from artifacts/results/.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "artifacts", "results");
// Same checks as tests/games.spec.js, from the measurements each run saved.
const ok = (r) => {
  const scrollOk = !r.vScroll || (r.game === "sentence-making-level-1c" && r.viewport === "phone-landscape-844x390");
  const centred = !r.iframe || r.width < 1440 || r.iframe.w <= 1000;
  const rot = !r.rotated || (!r.rotated.hScroll && r.rotated.reachable);
  return !r.hScroll && r.offSide === 0 && r.reachable && scrollOk && r.smallTargets.length === 0 &&
    r.minTileText >= 18 && r.pic && r.pic.h >= 90 && r.roundPlayed && (r.spoken === null || r.spoken > 0) && centred && rot;
};
const rows = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
const games = [...new Set(rows.map((r) => r.game))];
const vps = [...new Set(rows.map((r) => r.viewport))];
const order = ["phone-360x640","phone-390x844","phone-landscape-844x390","tablet-768x1024","tablet-1024x768","tablet-820x1180","laptop-1280x800","laptop-1366x768","desktop-1440x900","desktop-1920x1080"];
vps.sort((a, b) => order.indexOf(a) - order.indexOf(b));
const cell = (g, v) => ["chromium", "webkit"].map((b) => {
  const r = rows.find((x) => x.game === g && x.viewport === v && x.browser === b);
  return r && ok(r) ? `✅${r && r.vScroll ? "↕" : ""}` : `❌`;
}).join(" ");
console.log(`| Game | ${vps.map((v) => v.replace(/^[a-z-]+-/, "")).join(" | ")} |`);
console.log(`|---|${vps.map(() => "---").join("|")}|`);
for (const g of games) console.log(`| ${g} | ${vps.map((v) => cell(g, v)).join(" | ")} |`);
console.log("\nPicture height (px), Chromium:");
for (const g of games) console.log(g.padEnd(26), vps.map((v) => rows.find((x) => x.game === g && x.viewport === v && x.browser === "chromium")?.pic?.h).join(" "));
console.log("\nSpeech API present: chromium", rows.filter((r) => r.browser === "chromium").every((r) => r.speech), "| webkit", rows.filter((r) => r.browser === "webkit").every((r) => r.speech), "| any page scrolled:", rows.filter((r) => r.vScroll).map((r) => `${r.browser}/${r.game}/${r.viewport}`).join(", ") || "none");
