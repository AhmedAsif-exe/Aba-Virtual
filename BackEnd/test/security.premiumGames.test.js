// Paid FFC games (Domain 1, levels 3-10): their scripts and images are only
// sent to signed-in players who bought the level or the bundle, checked
// from the database on every request. Files are fixtures in a temp folder.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "aba-ffc-"));
const DIR = path.join(ROOT, "ffc");
fs.mkdirSync(path.join(DIR, "assets"), { recursive: true });
for (let n = 3; n <= 10; n++) fs.writeFileSync(path.join(DIR, `game${n}.js`), `/* game ${n} */`);
fs.writeFileSync(path.join(DIR, "assets", "junglebg.jpg"), "jungle");
fs.writeFileSync(path.join(DIR, "assets", "forest.jpg"), "forest");
fs.writeFileSync(path.join(DIR, ".env"), "SECRET=not-real");
fs.writeFileSync(path.join(ROOT, "outside.js"), "outside");
process.env.PREMIUM_GAMES_DIR = DIR;

const db = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const User = require("../Schema/User");
const gamesRouter = require("../Routes/games");

const app = buildApp({ "/games": gamesRouter });
const as = (user) => ({ "x-test-user": String(user._id) });
const bought = (id) => ({ id, purchasedAt: new Date() });
let counter = 0;
const makeUser = (paidItems = [], extra = {}) =>
  User.create({ name: "Player", email: `player${++counter}@example.test`, paidItems, ...extra });

before(db.connect);
after(async () => {
  await db.disconnect();
  fs.rmSync(ROOT, { recursive: true, force: true });
});
beforeEach(db.clear);

describe("paid FFC game scripts", () => {
  test("signed-out visitors get 401", async () => {
    const res = await request(app).get("/games/ffc/game3.js");
    assert.strictEqual(res.status, 401);
    assert.ok(!res.text.includes("game 3"));
  });

  test("a signed-in player who didn't buy it gets 403", async () => {
    const user = await makeUser();
    for (let n = 3; n <= 10; n++) {
      const res = await request(app).get(`/games/ffc/game${n}.js`).set(as(user));
      assert.strictEqual(res.status, 403, `game ${n}`);
    }
  });

  test("buying one level opens that level only", async () => {
    const user = await makeUser([bought("domain1-game-5")]);
    const ok = await request(app).get("/games/ffc/game5.js").set(as(user));
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.text, "/* game 5 */");
    assert.match(ok.headers["content-type"], /^application\/javascript/);
    assert.strictEqual(ok.headers["cache-control"], "private, no-store");
    assert.strictEqual(ok.headers["x-content-type-options"], "nosniff");
    const other = await request(app).get("/games/ffc/game6.js").set(as(user));
    assert.strictEqual(other.status, 403);
  });

  test("the levels 3-10 bundle opens all eight", async () => {
    const user = await makeUser([bought("domain1-bundle-levels-3-10")]);
    for (let n = 3; n <= 10; n++) {
      const res = await request(app).get(`/games/ffc/game${n}.js`).set(as(user));
      assert.strictEqual(res.status, 200, `game ${n}`);
    }
  });

  test("someone else's purchase doesn't unlock it", async () => {
    await makeUser([bought("domain1-bundle-levels-3-10")]);
    const user = await makeUser();
    const res = await request(app).get("/games/ffc/game3.js").set(as(user));
    assert.strictEqual(res.status, 403);
  });

  test("a purchase removed from the account stops working at once", async () => {
    const user = await makeUser([bought("domain1-game-3")]);
    assert.strictEqual((await request(app).get("/games/ffc/game3.js").set(as(user))).status, 200);
    await User.updateOne({ _id: user._id }, { $set: { paidItems: [] } });
    assert.strictEqual((await request(app).get("/games/ffc/game3.js").set(as(user))).status, 403);
  });

  test("free levels, other names and path tricks are not served", async () => {
    const user = await makeUser([bought("domain1-bundle-levels-3-10")]);
    for (const name of ["game1.js", "game2.js", "game11.js", "game3.js.map", ".env", "..%2Foutside.js", "..%2F..%2Fpackage.json", "GAME3.JS", "game03.js"]) {
      const res = await request(app).get(`/games/ffc/${name}`).set(as(user));
      assert.strictEqual(res.status, 404, name);
      assert.ok(!res.text.includes("SECRET") && !res.text.includes("outside"), name);
    }
  });
});

describe("paid FFC game images", () => {
  test("only buyers of that image's level get it", async () => {
    const none = await makeUser();
    const level4 = await makeUser([bought("domain1-game-4")]);
    assert.strictEqual((await request(app).get("/games/ffc/assets/junglebg.jpg")).status, 401);
    assert.strictEqual((await request(app).get("/games/ffc/assets/junglebg.jpg").set(as(none))).status, 403);
    const ok = await request(app).get("/games/ffc/assets/junglebg.jpg").set(as(level4));
    assert.strictEqual(ok.status, 200);
    assert.match(ok.headers["content-type"], /^image\/jpeg/);
    assert.match(ok.headers["cache-control"], /^private/);
    // forest.jpg belongs to level 9.
    assert.strictEqual((await request(app).get("/games/ffc/assets/forest.jpg").set(as(level4))).status, 403);
  });

  test("unknown names and path tricks get 404", async () => {
    const user = await makeUser([bought("domain1-bundle-levels-3-10")]);
    for (const name of ["pool.jpg", "..%2F.env", "..%2Fgame3.js", "junglebg.JPG"]) {
      const res = await request(app).get(`/games/ffc/assets/${name}`).set(as(user));
      assert.strictEqual(res.status, 404, name);
    }
  });
});

describe("access checks fail closed", () => {
  test("a database error refuses the level instead of trusting the session", async () => {
    const user = await makeUser([bought("domain1-bundle-levels-3-10")]);
    const original = User.findById;
    // The test harness loads the user first; only the route's lookup fails.
    let calls = 0;
    User.findById = function (...args) {
      calls += 1;
      if (calls === 1) return original.apply(this, args);
      throw new Error("database down");
    };
    try {
      const res = await request(app).get("/games/ffc/game3.js").set(as(user));
      assert.strictEqual(res.status, 503);
      assert.ok(!res.text.includes("game 3"));
      calls = 0;
      const access = await request(app).get("/games/access/1/3").set(as(user));
      assert.strictEqual(access.status, 503);
      assert.strictEqual(access.body.allowed, false);
      calls = 0;
      const map = await request(app).get("/games/access-map/1").set(as(user));
      assert.deepStrictEqual(map.body.allowed, [1, 2]);
    } finally {
      User.findById = original;
    }
  });
});

describe("the built game files", () => {
  test("every paid level and its images exist in premium-games/ffc", () => {
    const real = path.join(__dirname, "..", "premium-games", "ffc");
    for (let n = 3; n <= 10; n++) {
      const file = path.join(real, `game${n}.js`);
      assert.ok(fs.existsSync(file), `game${n}.js missing: run npm run build:premium in FrontEnd`);
      assert.ok(fs.readFileSync(file, "utf8").includes(`register(${n},`), `game${n}.js doesn't register level ${n}`);
    }
    for (const img of ["junglebg.jpg", "checkers.jpg", "hospital.jpg", "school.jpg", "forest.jpg"]) {
      assert.ok(fs.existsSync(path.join(real, "assets", img)), img);
    }
  });
});
