// Paid videos, books and transcripts (Routes/content.js): sign-in, purchase
// checks on every request, expiry, bundles, other people's purchases, path
// traversal and symlinks, and Range streaming. Files are harmless fixtures
// in a temporary folder; Sanity is stubbed.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

process.env.SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || "test";
process.env.SANITY_DATASET = process.env.SANITY_DATASET || "test";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "aba-content-"));
const PROTECTED = path.join(ROOT, "protected");
fs.mkdirSync(PROTECTED);
process.env.PROTECTED_FILES_DIR = PROTECTED;

const VIDEO = Buffer.from(Array.from({ length: 100 }, (_, i) => i));
fs.writeFileSync(path.join(PROTECTED, "Training #3 Rate.mp4"), VIDEO);
fs.writeFileSync(path.join(PROTECTED, "book.pdf"), "%PDF-1.4 fixture book");
fs.writeFileSync(path.join(PROTECTED, "transcript.txt"), "fixture transcript");
fs.writeFileSync(path.join(PROTECTED, "FFC-Bundle.zip"), "PK fixture bundle");
// Outside the protected folder: must never be served.
fs.writeFileSync(path.join(ROOT, "secret.env"), "EMAIL_PASS=not-a-real-secret");

let symlinkMade = false;
try {
  fs.symlinkSync(path.join(ROOT, "secret.env"), path.join(PROTECTED, "linked.mp4"));
  symlinkMade = true;
} catch {
  // Windows without symlink rights: that case is skipped below.
}

const db = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const User = require("../Schema/User");
const contentRouter = require("../Routes/content");
const { parseRange } = require("../Routes/content");
const protectedContent = require("../Services/protectedContent");

// Sanity stand-in: resource id → file names.
const RESOURCES = {
  "video-1": { url: "Training #3 Rate.mp4", transcripturl: "transcript.txt" },
  "book-1": { url: "book.pdf" },
  // A Training Bundle video (BUNDLE_CONTENTS in Services/pricing.js).
  "556722fa-61b3-40e0-a7ec-3e246e50c238": { url: "Training #3 Rate.mp4" },
  // Hostile or broken file names, as if someone edited them in the Studio.
  "evil-dotdot": { url: "../secret.env" },
  "evil-absolute": { url: path.join(ROOT, "secret.env") },
  "evil-backslash": { url: "..\\secret.env" },
  "evil-hidden": { url: ".env" },
  "evil-symlink": { url: "linked.mp4" },
  "missing-file": { url: "nope.mp4" },
};
protectedContent.setResourceLookup(async (id) => (RESOURCES[id] ? { _id: id, ...RESOURCES[id] } : null));

const app = buildApp({ "/content": contentRouter });
const as = (user) => ({ "x-test-user": String(user._id) });
const DAY = 24 * 60 * 60 * 1000;
const bought = (id, daysAgo = 1) => ({ id, purchasedAt: new Date(Date.now() - daysAgo * DAY) });

let counter = 0;
const makeUser = (paidItems = [], extra = {}) =>
  User.create({ name: "Buyer", email: `buyer${++counter}@example.test`, paidItems, ...extra });

before(db.connect);
after(async () => {
  await db.disconnect();
  fs.rmSync(ROOT, { recursive: true, force: true });
});
beforeEach(db.clear);

describe("who can open paid content", () => {
  test("signed-out visitors get 401 for video, download and transcript", async () => {
    for (const kind of ["video", "download", "transcript"]) {
      const res = await request(app).get(`/content/video-1/${kind}`);
      assert.strictEqual(res.status, 401, kind);
    }
  });

  test("a signed-in user who didn't buy it gets 403", async () => {
    const user = await makeUser();
    const res = await request(app).get("/content/video-1/video").set(as(user));
    assert.strictEqual(res.status, 403);
  });

  test("someone else's purchase doesn't unlock it", async () => {
    await makeUser([bought("video-1")]);
    const other = await makeUser([bought("book-1")]);
    const res = await request(app).get("/content/video-1/video").set(as(other));
    assert.strictEqual(res.status, 403);
  });

  test("a purchase over a year old no longer unlocks it", async () => {
    const user = await makeUser([bought("video-1", 400)]);
    const res = await request(app).get("/content/video-1/video").set(as(user));
    assert.strictEqual(res.status, 403);
  });

  test("a purchase removed after sign-in is honoured at once", async () => {
    const user = await makeUser([bought("video-1")]);
    await User.updateOne({ _id: user._id }, { $set: { paidItems: [] } });
    const res = await request(app).get("/content/video-1/video").set(as(user));
    assert.strictEqual(res.status, 403);
  });

  test("a bundle unlocks what it contains, and nothing else", async () => {
    const user = await makeUser([bought("training-bundle")]);
    const inBundle = await request(app)
      .get("/content/556722fa-61b3-40e0-a7ec-3e246e50c238/video")
      .set(as(user));
    assert.strictEqual(inBundle.status, 200);
    const notInBundle = await request(app).get("/content/book-1/download").set(as(user));
    assert.strictEqual(notInBundle.status, 403);
  });

  test("site admins can open anything", async () => {
    const admin = await makeUser([], { siteAdmin: true });
    const res = await request(app).get("/content/book-1/download").set(as(admin));
    assert.strictEqual(res.status, 200);
  });
});

describe("legitimate use", () => {
  test("a buyer streams the whole video", async () => {
    const user = await makeUser([bought("video-1")]);
    const res = await request(app)
      .get("/content/video-1/video")
      .set(as(user))
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers["content-type"], "video/mp4");
    assert.strictEqual(res.headers["accept-ranges"], "bytes");
    assert.match(res.headers["cache-control"], /no-store/);
    assert.deepStrictEqual(res.body, VIDEO);
  });

  test("Range requests return the right bytes (206)", async () => {
    const user = await makeUser([bought("video-1")]);
    const res = await request(app)
      .get("/content/video-1/video")
      .set(as(user))
      .set("Range", "bytes=10-19")
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    assert.strictEqual(res.status, 206);
    assert.strictEqual(res.headers["content-range"], "bytes 10-19/100");
    assert.deepStrictEqual(res.body, VIDEO.subarray(10, 20));
  });

  test("an impossible range is 416, not a crash", async () => {
    const user = await makeUser([bought("video-1")]);
    const res = await request(app).get("/content/video-1/video").set(as(user)).set("Range", "bytes=500-600");
    assert.strictEqual(res.status, 416);
    assert.strictEqual(res.headers["content-range"], "bytes */100");
  });

  test("a buyer downloads the book and the transcript", async () => {
    const user = await makeUser([bought("book-1"), bought("video-1")]);
    const book = await request(app).get("/content/book-1/download").set(as(user));
    assert.strictEqual(book.status, 200);
    assert.match(book.headers["content-disposition"], /attachment; filename="book\.pdf"/);
    const transcript = await request(app).get("/content/video-1/transcript").set(as(user));
    assert.strictEqual(transcript.status, 200);
    assert.strictEqual(transcript.text, "fixture transcript");
  });

  test("the FFC Bundle (not a Sanity document) downloads for its buyer", async () => {
    const user = await makeUser([bought("ffc-bundle")]);
    const res = await request(app).get("/content/ffc-bundle/download").set(as(user));
    assert.strictEqual(res.status, 200);
    assert.match(res.headers["content-disposition"], /FFC-Bundle\.zip/);
  });
});

describe("file names can't escape the protected folder", () => {
  test("traversal in the resource id is refused", async () => {
    const user = await makeUser([], { siteAdmin: true });
    for (const id of ["..%2F..%2Fsecret.env", "..%5Csecret.env", "%2Fetc%2Fpasswd", ".env", "drafts.video-1"]) {
      const res = await request(app).get(`/content/${id}/download`).set(as(user));
      assert.ok([400, 404].includes(res.status), `${id} → ${res.status}`);
      assert.ok(!String(res.text).includes("not-a-real-secret"), id);
    }
  });

  test("hostile file names stored on a resource are never served", async () => {
    const user = await makeUser([], { siteAdmin: true });
    for (const id of ["evil-dotdot", "evil-absolute", "evil-backslash", "evil-hidden", "missing-file"]) {
      const res = await request(app).get(`/content/${id}/download`).set(as(user));
      assert.strictEqual(res.status, 404, id);
      assert.ok(!String(res.text).includes("not-a-real-secret"), id);
    }
  });

  test("a symlink pointing outside the folder is not followed", { skip: !symlinkMade && "no symlink rights" }, async () => {
    const user = await makeUser([], { siteAdmin: true });
    const res = await request(app).get("/content/evil-symlink/video").set(as(user));
    assert.strictEqual(res.status, 404);
  });

  test("isSafeFileName accepts real names and refuses paths", () => {
    const { isSafeFileName } = protectedContent;
    assert.ok(isSafeFileName("Training #3 Rate Measurement.mp4"));
    assert.ok(isSafeFileName("FFC-class.pdf"));
    for (const bad of ["../a", "a/b", "a\\b", ".env", "..", "", "a\u0000b", "/etc/passwd", "C:\\x"]) {
      assert.ok(!isSafeFileName(bad), JSON.stringify(bad));
    }
  });

  test("parseRange handles suffixes, open ends and garbage", () => {
    assert.deepStrictEqual(parseRange("bytes=0-", 100), { start: 0, end: 99 });
    assert.deepStrictEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
    assert.deepStrictEqual(parseRange("bytes=90-500", 100), { start: 90, end: 99 });
    assert.strictEqual(parseRange("bytes=50-10", 100), "unsatisfiable");
    assert.strictEqual(parseRange("bytes=-", 100), "unsatisfiable");
    assert.strictEqual(parseRange("bytes=0-1,5-6", 100), null);
    assert.strictEqual(parseRange("nonsense", 100), null);
  });
});
