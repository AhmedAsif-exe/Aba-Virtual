// Account takeover through the supervisor's "Reset password" button: a
// supervisor may reset only logins they created, never an existing
// customer's account that was linked as a supervisee.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const bcrypt = require("bcryptjs");
const request = require("supertest");

process.env.MAIL_TRANSPORT = "json";

const db = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const { makeSupervisor, makeBoard, makeSupervisee } = require("./helpers/fixtures");
const supervisionRouter = require("../Routes/supervision");
const User = require("../Schema/User");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");

const app = buildApp({ "/supervision": supervisionRouter });
const as = (user) => ({ "x-test-user": String(user._id) });

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

async function addSupervisee(supervisor, email, expected = 201) {
  const board = await makeBoard();
  const res = await request(app).post("/supervision/supervisees").set(as(supervisor)).send({
    name: "Trainee",
    email,
    boardId: String(board._id),
    requiredTotalHours: 1500,
    supervisionStartDate: "2026-01-01",
  });
  assert.strictEqual(res.status, expected, res.text);
  return res.body;
}

test("a supervisor can reset the password of a login they created", async () => {
  const supervisor = await makeSupervisor();
  const created = await addSupervisee(supervisor, "new.trainee@example.test");
  assert.ok(created.tempPassword);
  const user = await User.findOne({ email: "new.trainee@example.test" });
  assert.strictEqual(String(user.createdBySupervisorId), String(supervisor._id));

  const res = await request(app)
    .post(`/supervision/supervisees/${created.supervisee._id || created.supervisee.id}/reset-password`)
    .set(as(supervisor));
  assert.strictEqual(res.status, 200, res.text);
  assert.ok(res.body.tempPassword);
});

test("linking an existing customer's email never lets the supervisor take over the account", async () => {
  const victim = await User.create({
    name: "Customer",
    email: "customer@example.test",
    password: await bcrypt.hash("customers-own-password", 4),
    paidItems: [{ id: "ffc-bundle" }],
  });
  const attacker = await makeSupervisor();
  // Only an invitation: no profile, so no supervisee id to reset.
  const linked = await addSupervisee(attacker, "customer@example.test", 202);
  assert.strictEqual(linked.tempPassword, null);
  assert.strictEqual(linked.invitePending, true);
  assert.strictEqual(await SuperviseeProfile.countDocuments({ userId: victim._id }), 0);

  // Even once the customer has accepted, the login isn't the supervisor's to reset.
  const profile = await SuperviseeProfile.create({
    userId: victim._id, supervisorId: attacker._id, boardId: (await makeBoard())._id,
    requiredTotalHours: 1, supervisionStartDate: new Date("2026-01-01"),
  });
  const res = await request(app)
    .post(`/supervision/supervisees/${profile._id}/reset-password`)
    .set(as(attacker));
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.tempPassword, undefined);
  const after = await User.findById(victim._id);
  assert.ok(await bcrypt.compare("customers-own-password", after.password), "password unchanged");
  assert.strictEqual(after.portalRole ?? null, null);
});

test("site admins can't be reset through the portal", async () => {
  const admin = await User.create({ name: "Staff", email: "staff@example.test", siteAdmin: true });
  const supervisor = await makeSupervisor();
  await addSupervisee(supervisor, "staff@example.test", 202);
  assert.strictEqual(await SuperviseeProfile.countDocuments({ userId: admin._id }), 0);
  // A profile made some other way still can't be used to reset an admin.
  const profile = await SuperviseeProfile.create({
    userId: admin._id, supervisorId: supervisor._id, boardId: (await makeBoard())._id,
    requiredTotalHours: 1, supervisionStartDate: new Date("2026-01-01"),
  });
  const res = await request(app)
    .post(`/supervision/supervisees/${profile._id}/reset-password`)
    .set(as(supervisor));
  assert.strictEqual(res.status, 403);
  assert.strictEqual((await User.findById(admin._id)).password, undefined);
});

test("older supervisor-made logins still on their temporary password can be reset", async () => {
  const supervisor = await makeSupervisor();
  const { user, profile } = await makeSupervisee(supervisor);
  // Made before createdBySupervisorId existed.
  await User.updateOne(
    { _id: user._id },
    { $set: { mustChangePassword: true, password: "x", createdBySupervisorId: null } },
  );
  const res = await request(app).post(`/supervision/supervisees/${profile._id}/reset-password`).set(as(supervisor));
  assert.strictEqual(res.status, 200, res.text);
});

test("the backfill marks supervisor-made logins and never linked customer accounts", async () => {
  const mongoose = require("mongoose");
  const { findCreatedLogins, apply } = require("../scripts/backfillCreatedBySupervisor");
  const supervisor = await makeSupervisor();
  const board = await makeBoard();
  const at = (ms) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));
  const now = Date.now();

  // Made by "Add supervisee": login and profile in the same second.
  const made = await User.create({ _id: at(now), name: "Made", email: "made@example.test", portalRole: "supervisee" });
  await SuperviseeProfile.create({
    _id: at(now + 1000), userId: made._id, supervisorId: supervisor._id, boardId: board._id,
    requiredTotalHours: 1, supervisionStartDate: new Date("2026-01-01"),
  });
  // A customer from last year, linked today.
  const linked = await User.create({ _id: at(now - 400 * 864e5), name: "Linked", email: "linked@example.test", portalRole: "supervisee" });
  await SuperviseeProfile.create({
    _id: at(now + 2000), userId: linked._id, supervisorId: supervisor._id, boardId: board._id,
    requiredTotalHours: 1, supervisionStartDate: new Date("2026-01-01"),
  });

  const matches = await findCreatedLogins();
  assert.deepStrictEqual(matches.map((m) => String(m.userId)), [String(made._id)]);
  assert.strictEqual(await apply(matches), 1);
  assert.strictEqual(String((await User.findById(made._id)).createdBySupervisorId), String(supervisor._id));
  assert.strictEqual((await User.findById(linked._id)).createdBySupervisorId, null);
  assert.strictEqual(await apply(await findCreatedLogins()), 0, "re-running changes nothing");
});

test("another supervisor can't reset someone else's supervisee", async () => {
  const supervisor = await makeSupervisor();
  const created = await addSupervisee(supervisor, "mine@example.test");
  const other = await makeSupervisor();
  const profile = await SuperviseeProfile.findOne({});
  const res = await request(app).post(`/supervision/supervisees/${profile._id}/reset-password`).set(as(other));
  assert.strictEqual(res.status, 404);
  assert.ok(created);
});

test("the backfill never marks self-made, paying, Google or orphaned accounts", async () => {
  const mongoose = require("mongoose");
  const { findCreatedLogins } = require("../scripts/backfillCreatedBySupervisor");
  const supervisor = await makeSupervisor();
  const board = await makeBoard();
  const at = (ms) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));
  const now = Date.now();
  let n = 0;
  const pair = async (userMs, profileMs, userExtra = {}, supervisorId = supervisor._id) => {
    n += 1;
    const user = await User.create({ _id: at(userMs), name: `U${n}`, email: `u${n}@example.test`, portalRole: "supervisee", ...userExtra });
    await SuperviseeProfile.create({
      _id: at(profileMs), userId: user._id, supervisorId, boardId: board._id,
      requiredTotalHours: 1, supervisionStartDate: new Date("2026-01-01"),
    });
    return user;
  };
  const made = await pair(now, now + 1000);
  // Signed up themselves a minute before the supervisor linked the email.
  await pair(now - 60 * 1000, now + 2000);
  await pair(now + 3000, now + 4000, { paidItems: [{ id: "ffc-bundle", purchasedAt: new Date() }] });
  const withOrder = await pair(now + 5000, now + 6000);
  await mongoose.connection.collection("orders").insertOne({ userId: withOrder._id, status: "paid" });
  await pair(now + 7000, now + 8000, { googleId: "g-123" });
  const former = await User.create({ name: "Former", email: "former@example.test", portalRole: null });
  await pair(now + 9000, now + 10000, {}, former._id);

  const { matches, skipped } = await findCreatedLogins({ withSkipped: true });
  assert.deepStrictEqual(matches.map((m) => String(m.userId)), [String(made._id)]);
  assert.deepStrictEqual(skipped, {
    "has purchases": 1,
    "has orders": 1,
    "signs in with Google": 1,
    "supervisor is no longer a supervisor account": 1,
  });
});
