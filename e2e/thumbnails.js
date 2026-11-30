// Makes the catalog card pictures: a screenshot of each game's first screen
// (past any "Play" or "How many questions?" menu), 16:10, saved as
// FrontEnd/public/Games/thumbs/<slug>.png, the path the manifest names.
//
// Needs the backend and website running (as for `npm test`), then:
//   npm run thumbs              every game in the manifest
//   npm run thumbs -- <slug>    just one
const path = require("path");
const { chromium } = require("@playwright/test");
const { GAMES, login, openGame } = require("./tests/helpers");
const manifest = require("../BackEnd/games/manifest.json");

const OUT = path.join(__dirname, "..", "FrontEnd", "public", "Games", "thumbs");
const BAR = 52; // the player's top bar

(async () => {
  const only = process.argv[2];
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 960, height: 600 + BAR }, baseURL: "http://localhost:3100" });
  await login(context);
  const page = await context.newPage();
  for (const entry of manifest.games) {
    if (only && entry.slug !== only) continue;
    const { frame, iframe } = await openGame(page, entry.slug);
    const game = GAMES.find((g) => g.slug === entry.slug);
    if (game) {
      await game.start(frame, false);
      await frame.waitForSelector(game.tiles, { state: "visible" });
    }
    await page.waitForTimeout(600);
    await iframe.screenshot({ path: path.join(OUT, `${entry.slug}.png`) });
    console.log(`thumb: ${entry.slug}`);
  }
  await browser.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
