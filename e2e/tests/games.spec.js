// Every new game, at every screen size, in Chromium and WebKit: the whole
// game fits (or, at worst, scrolls with nothing locked away), tap targets
// and text are big enough, the picture is a good size, a full round can be
// played by tapping, and audio is triggered by the taps.
const { test, expect } = require("@playwright/test");
const { VIEWPORTS, GAMES, playRound, login, openGame, measure, countSpeech, saveResult, shot } = require("./helpers");

for (const game of GAMES) {
  for (const vp of VIEWPORTS) {
    test(`${game.slug} @ ${vp.name}`, async ({ browser, browserName }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: Boolean(vp.touch),
        // WebKit on Windows can't emulate a mobile browser; touch is still on.
        isMobile: Boolean(vp.mobile) && browserName === "chromium",
      });
      const page = await context.newPage();
      await login(context);
      const { frame, iframe } = await openGame(page, game.slug);
      await expect(page.locator("h1")).toHaveText(game.name);

      const speechHooked = await countSpeech(frame);
      await game.start(frame, vp.touch);
      await frame.waitForSelector(game.tiles, { state: "visible" });
      await page.waitForTimeout(400); // let fit.js settle
      const m = await measure(frame, game);
      const box = await iframe.boundingBox();
      await page.screenshot({ path: shot("games", browserName, `${game.slug}--${vp.name}.png`) });

      // Play one full round by tapping.
      const before = await game.progress(frame);
      await playRound(game, frame, vp.touch);
      await expect.poll(() => game.progress(frame), { timeout: game.roundMs + 4000 }).toBe(before + 1);
      const spoken = speechHooked ? await frame.evaluate(() => window.__spoken) : null;

      // Rotate tablets mid-game: the layout redraws and progress stays.
      let rotated = null;
      if (vp.name.startsWith("tablet")) {
        await page.setViewportSize({ width: vp.height, height: vp.width });
        await page.waitForTimeout(500);
        rotated = { progress: await game.progress(frame), ...(await measure(frame, game)) };
        await page.screenshot({ path: shot("games", browserName, `${game.slug}--${vp.name}--rotated.png`) });
      }

      const fits = !m.vScroll;
      const allowedScroll = game.slug === "sentence-making-level-1c" && vp.name === "phone-landscape-844x390";
      const result = {
        game: game.slug,
        viewport: vp.name,
        browser: browserName,
        iframe: box && { x: Math.round(box.x), w: Math.round(box.width), h: Math.round(box.height) },
        ...m,
        fits,
        roundPlayed: true,
        spoken,
        rotated,
      };
      saveResult(`${browserName}--${game.slug}--${vp.name}`, result);

      expect(m.hScroll, "no sideways scrolling").toBe(false);
      expect(m.offSide, "nothing cut off at the sides").toBe(0);
      expect(m.reachable, "every tile can be reached").toBe(true);
      if (!allowedScroll) expect(fits, `fits without scrolling (page ${m.scrollHeight}px, screen ${m.height}px)`).toBe(true);
      expect(m.smallTargets, "tap targets at least 44x44").toEqual([]);
      expect(m.minTileText, "word/letter text at least 18px").toBeGreaterThanOrEqual(18);
      expect(m.pic && m.pic.h, "picture clearly visible").toBeGreaterThanOrEqual(90);
      if (vp.width >= 1440) {
        // Centred, capped at 1000px, not stretched edge to edge.
        expect(box.width).toBeLessThanOrEqual(1000);
        expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThanOrEqual(2);
      }
      if (speechHooked) expect(spoken, "audio started by a tap").toBeGreaterThan(0);
      if (rotated) {
        expect(rotated.progress, "rotating keeps progress").toBe(before + 1);
        expect(rotated.hScroll).toBe(false);
        expect(rotated.reachable).toBe(true);
      }
      await context.close();
    });
  }
}
