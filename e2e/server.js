// Starts the real backend (BackEnd/server.js) for the browser tests, on an
// in-memory MongoDB, so no test ever touches the database in BackEnd/.env.
// Seeds one test account:
//   email: e2e-player@abavirtual.test   password: PlayTest-2026
const path = require("path");
const { createRequire } = require("module");

const BACKEND = path.join(__dirname, "..", "BackEnd");
const backendRequire = createRequire(path.join(BACKEND, "package.json"));
// Use the MongoDB binary the backend tests already downloaded (in
// BackEnd/node_modules/.cache), instead of fetching another from here.
process.env.MONGOMS_DOWNLOAD_DIR =
  process.env.MONGOMS_DOWNLOAD_DIR || path.join(BACKEND, "node_modules", ".cache", "mongodb-memory-server");
const { MongoMemoryServer } = backendRequire("mongodb-memory-server");

const { TEST_USER } = require("./testUser");

(async () => {
  const mongo = await MongoMemoryServer.create();
  // Set before the backend loads: dotenv never overrides variables already set.
  process.env.MONGODB_URI = mongo.getUri();
  process.env.MONGODB_SESSION_SECRET = "e2e-only-session-secret";
  // Never real email from browser tests: messages go to an in-memory outbox.
  process.env.MAIL_TRANSPORT = "json";
  // PayFast sandbox only, whatever BackEnd/.env says.
  process.env.PAYFAST_ENV = "sandbox";
  process.env.FRONTEND_URL = process.env.E2E_FRONTEND_URL || "http://localhost:3100";
  process.chdir(BACKEND);
  require(path.join(BACKEND, "server.js"));

  const mongoose = backendRequire("mongoose");
  const bcrypt = backendRequire("bcryptjs");
  const User = require(path.join(BACKEND, "Schema", "User"));
  if (mongoose.connection.readyState !== 1) await new Promise((ok) => mongoose.connection.once("connected", ok));
  await User.create({ name: TEST_USER.name, email: TEST_USER.email, password: await bcrypt.hash(TEST_USER.password, 10) });
  await seedSecurityAccounts({ mongoose, bcrypt, User });
  console.log(`E2E backend ready; test login ${TEST_USER.email}`);

  const stop = async () => {
    await mongoose.disconnect().catch(() => {});
    await mongo.stop().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});


/**
 * Accounts for e2e/tests/security.spec.js (see SECURITY_USERS in testUser.js):
 * a buyer of the FFC levels 3-10 bundle, and per browser an account for the
 * password reset and one with a supervision invitation waiting. Plus the
 * test mail outbox on 127.0.0.1:5055, so a test can follow an emailed link.
 */
async function seedSecurityAccounts({ mongoose, bcrypt, User }) {
  const crypto = require("crypto");
  const http = require("http");
  const { SECURITY_USERS, INVITE_TOKENS } = require("./testUser");
  const SupervisionBoard = require(path.join(BACKEND, "Schema", "SupervisionBoard"));
  const SupervisionInvite = require(path.join(BACKEND, "Schema", "SupervisionInvite"));
  const { outbox } = require(path.join(BACKEND, "Services", "mailer"));
  const hash = await bcrypt.hash(SECURITY_USERS.password, 10);

  await User.create({
    name: "FFC Buyer",
    email: SECURITY_USERS.buyer,
    password: hash,
    paidItems: [{ id: "domain1-bundle-levels-3-10", purchasedAt: new Date() }],
  });
  const supervisor = await User.create({
    name: "Dr Example Supervisor",
    email: SECURITY_USERS.supervisor,
    password: hash,
    portalRole: "supervisor",
    supervisionPlan: { planKey: "professional", expiresAt: new Date(Date.now() + 30 * 864e5) },
  });
  const board = await SupervisionBoard.create({ name: "E2E Board", defaultRequiredHours: 1000, defaultRatio: "" });
  for (const browser of ["chromium", "webkit"]) {
    await User.create({ name: `Reset ${browser}`, email: SECURITY_USERS.reset(browser), password: hash });
    const invitee = await User.create({ name: `Invitee ${browser}`, email: SECURITY_USERS.invitee(browser), password: hash });
    await SupervisionInvite.create({
      supervisorId: supervisor._id,
      userId: invitee._id,
      email: invitee.email,
      tokenHash: crypto.createHash("sha256").update(INVITE_TOKENS[browser]).digest("hex"),
      expiresAt: new Date(Date.now() + 7 * 864e5),
      profile: { name: invitee.name, boardId: board._id, requiredTotalHours: 1500, supervisionStartDate: new Date("2026-01-01") },
    });
  }
  // Test-only, localhost-only: the messages the json mail transport kept.
  http
    .createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(outbox.map((m) => ({ to: m.to, subject: m.subject, html: m.html }))));
    })
    .listen(5055, "127.0.0.1");
}
