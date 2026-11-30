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
  process.env.FRONTEND_URL = process.env.E2E_FRONTEND_URL || "http://localhost:3100";
  process.chdir(BACKEND);
  require(path.join(BACKEND, "server.js"));

  const mongoose = backendRequire("mongoose");
  const bcrypt = backendRequire("bcryptjs");
  const User = require(path.join(BACKEND, "Schema", "User"));
  if (mongoose.connection.readyState !== 1) await new Promise((ok) => mongoose.connection.once("connected", ok));
  await User.create({ name: TEST_USER.name, email: TEST_USER.email, password: await bcrypt.hash(TEST_USER.password, 10) });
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

