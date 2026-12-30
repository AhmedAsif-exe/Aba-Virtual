// Account security on the whole app (app.js, real sessions, mail to an
// in-memory outbox): consent before a supervisor links an existing account,
// forgot/reset password, and sessions ending after a password change.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const bcrypt = require("bcryptjs");
const request = require("supertest");

process.env.MONGODB_SESSION_SECRET = "test-session-secret-0123456789abcdef";
process.env.GOOGLE_CLIENT_ID = "test-google-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-secret";
process.env.SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || "test";
process.env.SANITY_DATASET = process.env.SANITY_DATASET || "test";
process.env.FRONTEND_URL = "http://localhost:3000";
process.env.MAIL_TRANSPORT = "json";

const cron = require("node-cron");
const db = require("./helpers/db");
const { makeSupervisor, makeBoard, makeSupervisee, daysFromNow } = require("./helpers/fixtures");
const { createApp } = require("../app");
const User = require("../Schema/User");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");
const SupervisionInvite = require("../Schema/SupervisionInvite");
const PasswordReset = require("../Schema/PasswordReset");
const { outbox } = require("../Services/mailer");

let app;
let counter = 0;
const PASSWORD = "correct-horse-battery";
const hash = (p) => bcrypt.hash(p, 4);

async function makeUser(extra = {}) {
  return User.create({ name: "Member", email: `member${++counter}@example.test`, password: await hash(PASSWORD), ...extra });
}
async function signedIn(user, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post("/auth/login").send({ email: user.email, password });
  assert.strictEqual(res.status, 200, res.text);
  return agent;
}
const waitForMail = async (count = 1) => {
  for (let i = 0; i < 50 && outbox.length < count; i++) await new Promise((r) => setTimeout(r, 10));
};
// The token from the last email's link (#fragment).
const tokenFromMail = (path) => {
  const html = outbox[outbox.length - 1].html;
  const m = html.match(new RegExp(`${path}#([A-Za-z0-9_-]{43})`));
  assert.ok(m, `no ${path} link in the email`);
  return m[1];
};

before(db.connect);
after(async () => {
  for (const task of cron.getTasks?.()?.values?.() || []) task.stop?.();
  await db.disconnect();
});
beforeEach(async () => {
  await db.clear();
  outbox.length = 0;
  // A fresh app per test, so rate-limit counters start at zero.
  app = createApp();
});

async function supervisorAgent(extra) {
  const supervisor = await makeSupervisor({ password: await hash(PASSWORD), ...extra });
  return { supervisor, agent: await signedIn(supervisor) };
}
async function addSupervisee(agent, email, name = "Trainee") {
  const board = await makeBoard();
  return agent.post("/supervision/supervisees").send({
    name,
    email,
    boardId: String(board._id),
    requiredTotalHours: 1500,
    supervisionStartDate: "2026-01-01",
  });
}

describe("linking an existing account needs its owner's consent", () => {
  test("adding an existing customer only sends an invitation; nothing changes on the account", async () => {
    const customer = await makeUser({ paidItems: [{ id: "ffc-bundle", purchasedAt: new Date() }] });
    const { agent } = await supervisorAgent();
    const res = await addSupervisee(agent, customer.email.toUpperCase());
    assert.strictEqual(res.status, 202, res.text);
    assert.strictEqual(res.body.invitePending, true);
    assert.strictEqual(res.body.tempPassword, null);
    assert.strictEqual(res.body.supervisee, undefined);

    const after = await User.findById(customer._id).lean();
    assert.strictEqual(after.portalRole ?? null, null);
    assert.strictEqual(after.password, customer.password);
    assert.strictEqual(await SuperviseeProfile.countDocuments(), 0);
    // The supervisor's list and data routes don't show them.
    const list = await agent.get("/supervision/supervisees");
    assert.strictEqual(list.body.supervisees?.length ?? 0, 0);
    // Only the hash is stored.
    await waitForMail();
    const token = tokenFromMail("/portal/invite");
    const invite = await SupervisionInvite.findOne().lean();
    assert.notStrictEqual(invite.tokenHash, token);
    assert.ok(!JSON.stringify(invite).includes(token));
    assert.ok(!JSON.stringify(res.body).includes(token));
  });

  test("the invitee accepts while signed in and becomes the supervisee", async () => {
    const customer = await makeUser();
    const { supervisor, agent } = await supervisorAgent();
    await addSupervisee(agent, customer.email);
    await waitForMail();
    const token = tokenFromMail("/portal/invite");

    const mine = await signedIn(customer);
    const view = await mine.post("/supervision/invites/view").send({ token });
    assert.strictEqual(view.status, 200);
    assert.strictEqual(view.body.supervisor.email, supervisor.email);

    const ok = await mine.post("/supervision/invites/accept").send({ token });
    assert.strictEqual(ok.status, 200, ok.text);
    const profile = await SuperviseeProfile.findOne({ userId: customer._id });
    assert.strictEqual(String(profile.supervisorId), String(supervisor._id));
    assert.strictEqual(profile.requiredTotalHours, 1500);
    assert.strictEqual((await User.findById(customer._id)).portalRole, "supervisee");
    // Linked, not created: the supervisor still can't reset its password.
    const reset = await agent.post(`/supervision/supervisees/${profile._id}/reset-password`);
    assert.strictEqual(reset.status, 403);
    // Single use.
    assert.strictEqual((await mine.post("/supervision/invites/accept").send({ token })).status, 404);
  });

  test("signed-out visitors and other accounts can't use the link", async () => {
    const customer = await makeUser();
    const other = await makeUser();
    const { agent } = await supervisorAgent();
    await addSupervisee(agent, customer.email);
    await waitForMail();
    const token = tokenFromMail("/portal/invite");

    assert.strictEqual((await request(app).post("/supervision/invites/accept").send({ token })).status, 401);
    const stranger = await signedIn(other);
    assert.strictEqual((await stranger.post("/supervision/invites/view").send({ token })).status, 404);
    assert.strictEqual((await stranger.post("/supervision/invites/accept").send({ token })).status, 404);
    assert.strictEqual(await SuperviseeProfile.countDocuments(), 0);
    assert.strictEqual((await User.findById(other._id)).portalRole ?? null, null);
  });

  test("declining, expiry, cancelling and made-up tokens all leave the account alone", async () => {
    const customer = await makeUser();
    const { agent } = await supervisorAgent();
    const mine = await signedIn(customer);

    await addSupervisee(agent, customer.email);
    await waitForMail(1);
    const declined = tokenFromMail("/portal/invite");
    assert.strictEqual((await mine.post("/supervision/invites/decline").send({ token: declined })).status, 200);
    assert.strictEqual((await mine.post("/supervision/invites/accept").send({ token: declined })).status, 404);

    await addSupervisee(agent, customer.email);
    await waitForMail(2);
    const expired = tokenFromMail("/portal/invite");
    await SupervisionInvite.updateMany({ status: "pending" }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.strictEqual((await mine.post("/supervision/invites/accept").send({ token: expired })).status, 404);

    await addSupervisee(agent, customer.email);
    await waitForMail(3);
    const cancelled = tokenFromMail("/portal/invite");
    const pending = await agent.get("/supervision/invites");
    assert.strictEqual(pending.body.invites.length, 1);
    assert.ok(!JSON.stringify(pending.body).includes("tokenHash"));
    assert.strictEqual((await agent.delete(`/supervision/invites/${pending.body.invites[0].id}`)).status, 200);
    assert.strictEqual((await mine.post("/supervision/invites/accept").send({ token: cancelled })).status, 404);

    for (const token of ["x".repeat(43), "short", { $ne: null }, ["a"], ""]) {
      const res = await mine.post("/supervision/invites/accept").send({ token });
      assert.ok([400, 404].includes(res.status), JSON.stringify(token));
    }
    assert.strictEqual(await SuperviseeProfile.countDocuments(), 0);
    assert.strictEqual((await User.findById(customer._id)).portalRole ?? null, null);
  });

  test("supervisor, admin and already-linked accounts get the same answer and can't be linked", async () => {
    const { agent } = await supervisorAgent();
    const otherSupervisor = await makeSupervisor({ password: await hash(PASSWORD) });
    const admin = await makeUser({ siteAdmin: true });
    const elsewhere = await makeSupervisor();
    const { user: linkedElsewhere } = await makeSupervisee(elsewhere);
    await User.updateOne({ _id: linkedElsewhere._id }, { $set: { password: await hash(PASSWORD) } });

    for (const target of [otherSupervisor, admin, linkedElsewhere]) {
      outbox.length = 0;
      const res = await addSupervisee(agent, target.email);
      assert.strictEqual(res.status, 202, `${target.email}: ${res.text}`);
      await waitForMail();
      const token = tokenFromMail("/portal/invite");
      const them = await signedIn(target);
      const accept = await them.post("/supervision/invites/accept").send({ token });
      assert.strictEqual(accept.status, 409, target.email);
    }
    assert.strictEqual((await User.findById(otherSupervisor._id)).portalRole, "supervisor");
    assert.strictEqual((await User.findById(admin._id)).portalRole ?? null, null);
    assert.strictEqual(String((await SuperviseeProfile.findOne({ userId: linkedElsewhere._id })).supervisorId), String(elsewhere._id));
  });

  test("a supervisor whose plan ended can't gain a supervisee by acceptance", async () => {
    const customer = await makeUser();
    const { supervisor, agent } = await supervisorAgent();
    await addSupervisee(agent, customer.email);
    await waitForMail();
    const token = tokenFromMail("/portal/invite");
    await User.updateOne({ _id: supervisor._id }, { $set: { "supervisionPlan.expiresAt": daysFromNow(-40) } });
    const mine = await signedIn(customer);
    const res = await mine.post("/supervision/invites/accept").send({ token });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(await SuperviseeProfile.countDocuments(), 0);
  });

  test("new email addresses still get a login straight away, as before", async () => {
    const { agent } = await supervisorAgent();
    const res = await addSupervisee(agent, "brand.new@example.test");
    assert.strictEqual(res.status, 201, res.text);
    assert.ok(res.body.tempPassword);
  });
});

describe("forgot password", () => {
  test("the same answer whether or not the account exists, and mail only for real accounts", async () => {
    const user = await makeUser();
    const known = await request(app).post("/auth/forgot-password").send({ email: user.email });
    const unknown = await request(app).post("/auth/forgot-password").send({ email: "nobody@example.test" });
    assert.strictEqual(known.status, 200);
    assert.strictEqual(unknown.status, 200);
    assert.deepStrictEqual(known.body, unknown.body);
    await waitForMail();
    assert.strictEqual(outbox.length, 1);
    assert.strictEqual(outbox[0].to, user.email);
  });

  test("a reset link sets the new password once, ends old sessions and only stores a hash", async () => {
    const user = await makeUser({ mustChangePassword: true });
    const oldSession = await signedIn(user);
    assert.strictEqual((await oldSession.get("/auth/me")).status, 200);

    await request(app).post("/auth/forgot-password").send({ email: user.email });
    await waitForMail();
    const token = tokenFromMail("/reset-password");
    const stored = await PasswordReset.findOne({ userId: user._id }).lean();
    assert.notStrictEqual(stored.tokenHash, token);

    const res = await request(app).post("/auth/reset-password").send({ token, password: "a-brand-new-password" });
    assert.strictEqual(res.status, 200, res.text);
    const updated = await User.findById(user._id);
    assert.ok(await bcrypt.compare("a-brand-new-password", updated.password));
    assert.strictEqual(updated.mustChangePassword, false);

    // The session from before the reset is signed out.
    assert.strictEqual((await oldSession.get("/auth/me")).status, 401);
    // The link is used up.
    const again = await request(app).post("/auth/reset-password").send({ token, password: "another-password-1" });
    assert.strictEqual(again.status, 400);
    assert.ok(await bcrypt.compare("a-brand-new-password", (await User.findById(user._id)).password));
    // Signing in with the new password works.
    await signedIn(user, "a-brand-new-password");
  });

  test("expired, replaced, made-up and malformed tokens are refused", async () => {
    const user = await makeUser();
    await request(app).post("/auth/forgot-password").send({ email: user.email });
    await waitForMail(1);
    const first = tokenFromMail("/reset-password");
    await request(app).post("/auth/forgot-password").send({ email: user.email });
    await waitForMail(2);
    const second = tokenFromMail("/reset-password");
    // Asking again replaced the first link.
    assert.strictEqual((await request(app).post("/auth/reset-password").send({ token: first, password: "new-password-1" })).status, 400);
    await PasswordReset.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.strictEqual((await request(app).post("/auth/reset-password").send({ token: second, password: "new-password-1" })).status, 400);
    for (const token of ["A".repeat(43), "abc", { $gt: "" }, null, 123]) {
      const res = await request(app).post("/auth/reset-password").send({ token, password: "new-password-1" });
      assert.strictEqual(res.status, 400, JSON.stringify(token));
    }
    assert.ok(await bcrypt.compare(PASSWORD, (await User.findById(user._id)).password));
  });

  test("weak or oversized new passwords are refused without using up the link", async () => {
    const user = await makeUser();
    await request(app).post("/auth/forgot-password").send({ email: user.email });
    await waitForMail();
    const token = tokenFromMail("/reset-password");
    for (const password of ["short", "x".repeat(129), 12345678, null]) {
      const res = await request(app).post("/auth/reset-password").send({ token, password });
      assert.strictEqual(res.status, 400, String(password));
    }
    assert.strictEqual((await request(app).post("/auth/reset-password").send({ token, password: "long-enough-pw" })).status, 200);
  });

  test("bad input is refused and requests are rate limited per address", async () => {
    for (const email of ["", "not-an-email", { $ne: null }, ["a@b.co"]]) {
      const res = await request(app).post("/auth/forgot-password").send({ email });
      assert.strictEqual(res.status, 400, JSON.stringify(email));
    }
    const user = await makeUser();
    const statuses = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await request(app).post("/auth/forgot-password").send({ email: user.email })).status);
    }
    assert.deepStrictEqual(statuses.slice(0, 3), [200, 200, 200]);
    assert.strictEqual(statuses[3], 429);
  });
});

describe("changing the password", () => {
  test("signs out other sessions but keeps this one", async () => {
    const user = await makeUser();
    const here = await signedIn(user);
    const elsewhere = await signedIn(user);
    const res = await here.post("/auth/change-password").send({ currentPassword: PASSWORD, newPassword: "changed-password-1" });
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual((await here.get("/auth/me")).status, 200);
    assert.strictEqual((await elsewhere.get("/auth/me")).status, 401);
  });
});
