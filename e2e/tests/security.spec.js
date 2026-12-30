// Browser checks for the 2026-12 security work: paid FFC levels load from
// the server only for buyers, forgot/reset password end to end (email read
// from the test outbox, never sent), and accepting a supervision invitation.
// Accounts come from e2e/server.js (SECURITY_USERS in testUser.js).
const { test, expect } = require("@playwright/test");
const { TEST_USER, SECURITY_USERS, INVITE_TOKENS } = require("../testUser");

const BACKEND = "http://localhost:5000";
const OUTBOX = "http://127.0.0.1:5055";

async function signIn(context, email, password = SECURITY_USERS.password) {
  const res = await context.request.post(`${BACKEND}/auth/login`, { data: { email, password } });
  expect(res.status(), `login ${email}`).toBe(200);
}

test("paid FFC level: a player who didn't buy it is sent back and gets no game code", async ({ page, context }) => {
  await signIn(context, TEST_USER.email, TEST_USER.password);
  const scriptRequests = [];
  page.on("request", (r) => r.url().includes("/games/ffc/") && scriptRequests.push(r.url()));
  await page.goto("/games/domain/1/3");
  // Sent back to the games (the app sends /games/domain/1 on to /games).
  await expect(page).toHaveURL(/\/games(\/domain\/1)?$/);
  expect(scriptRequests).toEqual([]);
  const direct = await context.request.get(`${BACKEND}/games/ffc/game3.js`);
  expect(direct.status()).toBe(403);
  expect(await direct.text()).not.toContain("register(");
});

test("paid FFC level: the buyer plays it, loaded from the server", async ({ page, context }) => {
  await signIn(context, SECURITY_USERS.buyer);
  const script = page.waitForResponse((r) => r.url().endsWith("/games/ffc/game4.js"));
  const background = page.waitForResponse((r) => r.url().endsWith("/games/ffc/assets/junglebg.jpg"));
  await page.goto("/games/domain/1/4");
  expect((await script).status()).toBe(200);
  await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
  expect((await background).status()).toBe(200);
  await expect(page).toHaveURL(/\/games\/domain\/1\/4$/);
});

test("forgot password: email link, new password, old one stops working", async ({ page, context, browserName }) => {
  const email = SECURITY_USERS.reset(browserName);
  await page.goto("/login");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.locator("#forgot-email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If an account exists for that email/)).toBeVisible();

  let link;
  await expect
    .poll(async () => {
      const mail = (await (await context.request.get(OUTBOX)).json()).filter((m) => m.to === email);
      link = mail.length ? mail[mail.length - 1].html.match(/\/reset-password#([A-Za-z0-9_-]{43})/) : null;
      return Boolean(link);
    })
    .toBe(true);

  await page.goto(`/reset-password#${link[1]}`);
  // The token is taken off the address bar straight away.
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.locator("#new-password").fill("Brand-New-Pass-2026");
  await page.locator("#confirm-password").fill("Brand-New-Pass-2026");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText(/Your password has been changed/)).toBeVisible();

  const oldLogin = await context.request.post(`${BACKEND}/auth/login`, { data: { email, password: SECURITY_USERS.password } });
  expect(oldLogin.status()).toBe(400);
  await signIn(context, email, "Brand-New-Pass-2026");
  // The link was single use.
  const again = await context.request.post(`${BACKEND}/auth/reset-password`, { data: { token: link[1], password: "Another-Pass-2026" } });
  expect(again.status()).toBe(400);
});

test("supervision invitation: nothing changes until the invitee accepts", async ({ page, context, browserName }) => {
  const token = INVITE_TOKENS[browserName];
  // Logged out: the link leads to login, not to the invitation.
  await page.goto(`/portal/invite#${token}`);
  await expect(page).toHaveURL(/\/login$/);

  await signIn(context, SECURITY_USERS.invitee(browserName));
  expect((await context.request.get(`${BACKEND}/supervision/me`)).status()).toBe(403);
  await page.goto(`/portal/invite#${token}`);
  await expect(page.getByText("Dr Example Supervisor")).toBeVisible();
  await expect(page).toHaveURL(/\/portal\/invite$/);
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page).toHaveURL(/\/portal$/);
  expect((await context.request.get(`${BACKEND}/supervision/me`)).status()).toBe(200);
});
