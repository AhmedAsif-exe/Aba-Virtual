// The Games page around the games: filters, the login gate (website and
// server), coming back to the same game after logging in, old links.
const { test, expect } = require("@playwright/test");
const { TEST_USER } = require("../testUser");
const { BACKEND, login, shot } = require("./helpers");

const cardNames = (page) => page.locator("article h4").allInnerTexts();

test.describe("catalog filters", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("All domains, Free games and each domain; the filter is in the address", async ({ page, browserName }) => {
    await page.goto("/games");
    const chips = page.getByRole("navigation", { name: "Filter games" });
    await expect(chips.getByRole("button", { name: "All domains" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("article")).toHaveCount(18); // 10 FFC + 5 new + 3 Fun & Play
    const all = await cardNames(page);
    for (const name of ["Build the Sentence", "Sentence making level 1b", "Sentence making level 1c", "-at Word Family Game", "-an Word Family Game"]) {
      expect(all).toContain(name);
    }
    await page.screenshot({ path: shot("catalog", browserName, "1-all-domains.png"), fullPage: true });

    await chips.getByRole("button", { name: "Free games" }).click();
    await expect(page).toHaveURL(/\?filter=free$/);
    // Free from every domain: FFC's 2 free games, the 5 new ones, Fun & Play's 3.
    await expect(page.locator("article")).toHaveCount(10);
    const free = await cardNames(page);
    expect(free).toEqual(expect.arrayContaining(["Pick the Purpose", "Function Hunt", "Build the Sentence", "-an Word Family Game", "Memory Game"]));
    expect(free).not.toContain("Find the Feature");
    await page.screenshot({ path: shot("catalog", browserName, "2-free-games.png"), fullPage: true });

    await chips.getByRole("button", { name: "Sentence Formation" }).click();
    await expect(page).toHaveURL(/\?domain=sentence-formation$/);
    await expect(page.locator("article h4")).toHaveText(["Build the Sentence", "Sentence making level 1b", "Sentence making level 1c"]);
    await expect(page.locator("article").filter({ hasText: "Free" })).toHaveCount(3);
    await page.screenshot({ path: shot("catalog", browserName, "3-sentence-formation.png"), fullPage: true });

    await chips.getByRole("button", { name: "CVC Words" }).click();
    await expect(page.locator("article h4")).toHaveText(["-at Word Family Game", "-an Word Family Game"]);
    await page.screenshot({ path: shot("catalog", browserName, "4-cvc-words.png"), fullPage: true });

    await chips.getByRole("button", { name: "FFC" }).click();
    await expect(page).toHaveURL(/\?domain=ffc$/);
    await expect(page.locator("article")).toHaveCount(10); // free and paid
    await expect(page.locator("article").filter({ hasText: "Locked" })).toHaveCount(8);
    await page.screenshot({ path: shot("catalog", browserName, "5-ffc.png"), fullPage: true });

    // Domain + Free only.
    await page.getByRole("switch", { name: "Free only" }).click();
    await expect(page).toHaveURL(/\?domain=ffc&free=1$/);
    await expect(page.locator("article h4")).toHaveText(["Pick the Purpose", "Function Hunt"]);
    await page.screenshot({ path: shot("catalog", browserName, "6-ffc-free-only.png"), fullPage: true });

    // A shared link opens on the same filter.
    await page.goto("/games?domain=cvc-words");
    await expect(chips.getByRole("button", { name: "CVC Words" })).toHaveAttribute("aria-pressed", "true");
    // Old addresses.
    await page.goto("/games/domain/sentence-formation");
    await expect(page).toHaveURL(/\/games\?domain=sentence-formation$/);
    await page.goto("/games/free");
    await expect(page).toHaveURL(/\/games\?domain=fun-and-play$/);
  });
});

test("phone: the filter chips scroll sideways and can be tapped", async ({ browser, browserName }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/games");
  const list = page.getByRole("navigation", { name: "Filter games" }).locator("ul");
  const overflow = await list.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, style: getComputedStyle(el).overflowX }));
  expect(overflow.style).toBe("auto");
  expect(overflow.scroll).toBeGreaterThan(overflow.client); // more chips than fit: scrolls
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: shot("catalog", browserName, "7-phone-chips.png") });
  await page.getByRole("button", { name: "CVC Words" }).tap();
  await expect(page).toHaveURL(/\?domain=cvc-words$/);
  await page.screenshot({ path: shot("catalog", browserName, "8-phone-cvc.png"), fullPage: true });
  await context.close();
});

test("logged out: Play -> log in -> straight back to that game", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/games?domain=cvc-words");
  const card = page.locator("article").filter({ hasText: "-at Word Family Game" });
  await expect(card.getByRole("button")).toContainText("Log in to play");
  await page.screenshot({ path: shot("login-flow", browserName, "1-catalog-logged-out.png") });
  await card.getByRole("button").click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("Please log in to play the game.")).toBeVisible();
  await page.screenshot({ path: shot("login-flow", browserName, "2-login.png") });
  await page.locator("#email").fill(TEST_USER.email);
  await page.locator("#password").fill(TEST_USER.password);
  await page.locator("#password").press("Enter");
  await expect(page).toHaveURL(/\/games\/play\/at-word-family-game$/);
  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  await expect(frame.locator("h1")).toHaveText("-at Word Family");
  await page.screenshot({ path: shot("login-flow", browserName, "3-back-in-the-game.png") });
});

test("logged out: a player link goes to log in; FFC games need a login too", async ({ page }) => {
  await page.goto("/games/play/build-the-sentence");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/games/domain/1/1");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("Please log in to play the game.")).toBeVisible();
});

test("the server refuses game files to logged-out visitors (direct URL)", async ({ request }) => {
  for (const slug of ["build-the-sentence", "sentence-making-level-1b", "sentence-making-level-1c", "at-word-family-game", "an-word-family-game", "memory-game"]) {
    const res = await request.get(`${BACKEND}/games/file/${slug}`);
    expect(res.status(), slug).toBe(401);
    expect(await res.text()).not.toContain("<script");
  }
});

test("logged in: old Free Games links open the game in the new player", async ({ page, context }) => {
  await login(context);
  await page.goto("/games/free/memory-game");
  await expect(page).toHaveURL(/\/games\/play\/memory-game$/);
  await expect(page.locator("h1")).toHaveText("Memory Game");
  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  await expect(frame.locator("body")).toContainText(/Memory/i);
});
