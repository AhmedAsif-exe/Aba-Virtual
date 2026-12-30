// The whole app as server.js builds it (app.js), with real sessions:
// removed legacy routes, headers, cookies, CSRF origin check, NoSQL operator
// injection, login rate limits, session tampering, error responses, the
// Sanity webhook and the contact form. Mail goes to an in-memory outbox.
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
process.env.SANITY_WEBHOOK_SECRET = "test-webhook-secret";
process.env.MAIL_TRANSPORT = "json";

const cron = require("node-cron");
const { encodeSignatureHeader } = require("@sanity/webhook");
const db = require("./helpers/db");
const { createApp } = require("../app");
const User = require("../Schema/User");
const Subscriber = require("../Schema/Subscriber");
const AnnouncedPost = require("../Schema/AnnouncedPost");
const { outbox } = require("../Services/mailer");

let app;
let counter = 0;
const PASSWORD = "correct-horse-battery";

async function makeUser(extra = {}) {
  return User.create({
    name: "Member",
    email: `member${++counter}@example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    ...extra,
  });
}

async function signedIn(user) {
  const agent = request.agent(app);
  const res = await agent.post("/auth/login").send({ email: user.email, password: PASSWORD });
  assert.strictEqual(res.status, 200, res.text);
  return agent;
}

before(async () => {
  await db.connect();
  app = createApp();
});
after(async () => {
  // gateway.js schedules the nightly purchase-expiry job; stop it so the
  // test process can exit.
  for (const task of cron.getTasks?.()?.values?.() || []) task.stop?.();
  await db.disconnect();
});
beforeEach(async () => {
  await db.clear();
  outbox.length = 0;
});

describe("legacy payment and file routes are gone", () => {
  test("nothing can grant paid items or serve files outside the new checks", async () => {
    const victim = await makeUser();
    const attempts = [
      ["post", "/paypal/callback", { cart: [{ id: "ffc-bundle" }], user: { _id: String(victim._id) } }],
      ["post", "/paypal/create-order", { cart: [{ title: "x", price: 0.01 }] }],
      ["post", "/paypal/create-stripe-session", { cart: [{ title: "x", price: 0.01 }] }],
      ["get", "/paypal/FFC-class.pdf"],
      ["get", "/paypal/..%2F..%2F..%2Fetc%2Fpasswd"],
      ["get", "/paypal/videos/stream/..%2F..%2F..%2Fetc%2Fpasswd"],
    ];
    for (const [method, path, body] of attempts) {
      const res = await request(app)[method](path).send(body);
      assert.strictEqual(res.status, 404, `${method} ${path}`);
    }
    assert.strictEqual((await User.findById(victim._id)).paidItems.length, 0);
  });

  test("the currency endpoint still answers", async () => {
    const realFetch = global.fetch;
    global.fetch = async () => ({ ok: true, json: async () => ({ result: "success", rates: { PKR: 300 } }) });
    try {
      const res = await request(app).get("/paypal/currency");
      assert.strictEqual(res.status, 200);
      assert.ok(res.body.currency);
    } finally {
      global.fetch = realFetch;
    }
  });
});

describe("headers, cookies and errors", () => {
  test("security headers are set and Express isn't advertised", async () => {
    const res = await request(app).get("/auth/me");
    assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
    assert.ok(res.headers["strict-transport-security"]);
    assert.ok(res.headers["x-frame-options"]);
    assert.strictEqual(res.headers["x-powered-by"], undefined);
  });

  test("the session cookie is HttpOnly and SameSite=Lax", async () => {
    const user = await makeUser();
    const res = await request(app).post("/auth/login").send({ email: user.email, password: PASSWORD });
    const cookie = (res.headers["set-cookie"] || []).find((c) => c.startsWith("connect.sid="));
    assert.ok(cookie, "session cookie set");
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
  });

  test("CORS only answers the site's own origin", async () => {
    const good = await request(app).get("/auth/me").set("Origin", "http://localhost:3000");
    assert.strictEqual(good.headers["access-control-allow-origin"], "http://localhost:3000");
    const bad = await request(app).get("/auth/me").set("Origin", "https://evil.example");
    assert.strictEqual(bad.headers["access-control-allow-origin"], undefined);
  });

  test("bad JSON is a short 400 with no stack trace; unknown routes are JSON 404s", async () => {
    const res = await request(app).post("/auth/login").set("Content-Type", "application/json").send("{bad json");
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(res.body, { message: "Invalid JSON" });
    assert.ok(!/at |node_modules|\\|\//.test(res.text.replace(/"message":"[^"]*"/, "")));

    const missing = await request(app).get("/no/such/route");
    assert.strictEqual(missing.status, 404);
    assert.deepStrictEqual(missing.body, { message: "Not found" });
  });

  test("oversized bodies are refused", async () => {
    const res = await request(app).post("/mail/send").send({ message: "x".repeat(1.5 * 1024 * 1024) });
    assert.strictEqual(res.status, 413);
  });
});

describe("authentication", () => {
  test("an unknown email and a wrong password get the same answer", async () => {
    const user = await makeUser();
    const unknown = await request(app).post("/auth/login").send({ email: "nobody@example.test", password: "whatever-123" });
    const wrong = await request(app).post("/auth/login").send({ email: user.email, password: "wrong-password" });
    assert.strictEqual(unknown.status, 400);
    assert.strictEqual(wrong.status, 400);
    assert.strictEqual(unknown.body.message, wrong.body.message);
  });

  test("query operators in the body are refused before they reach MongoDB", async () => {
    await makeUser();
    for (const body of [
      { email: { $ne: null }, password: { $ne: null } },
      { email: { $gt: "" }, password: PASSWORD },
    ]) {
      const res = await request(app).post("/auth/login").send(body);
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.headers["set-cookie"], undefined);
    }
    const sub = await request(app).post("/newsletter/subscribe").send({ email: { $gt: "" } });
    assert.strictEqual(sub.status, 400);
  });

  test("login is rate limited per account and address", async () => {
    const user = await makeUser();
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      const res = await request(app).post("/auth/login").send({ email: user.email, password: "wrong-password" });
      statuses.push(res.status);
    }
    assert.deepStrictEqual(statuses.slice(0, 10), Array(10).fill(400));
    assert.strictEqual(statuses[10], 429);
    // Even the right password waits out the limit.
    const right = await request(app).post("/auth/login").send({ email: user.email, password: PASSWORD });
    assert.strictEqual(right.status, 429);
  });

  test("successful sign-ins never use up the limit", async () => {
    const user = await makeUser();
    for (let i = 0; i < 15; i++) {
      const res = await request(app).post("/auth/login").send({ email: user.email, password: PASSWORD });
      assert.strictEqual(res.status, 200, `sign-in ${i + 1}`);
    }
  });

  test("registration checks its input and never accepts weak passwords", async () => {
    const cases = [
      { name: "A", email: "not-an-email", password: "longenough1" },
      { name: "A", email: "a@example.test", password: "short" },
      { name: "", email: "a@example.test", password: "longenough1" },
      { name: "A", email: ["a@example.test"], password: "longenough1" },
    ];
    for (const body of cases) {
      const res = await request(app).post("/auth/register").send(body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
    }
    const ok = await request(app).post("/auth/register").send({ name: "A", email: "a@example.test", password: "longenough1" });
    assert.strictEqual(ok.status, 201);
  });

  test("a tampered session cookie is not signed in", async () => {
    const user = await makeUser();
    const res = await request(app).post("/auth/login").send({ email: user.email, password: PASSWORD });
    const cookie = res.headers["set-cookie"].find((c) => c.startsWith("connect.sid=")).split(";")[0];
    const tampered = cookie.slice(0, -4) + (cookie.endsWith("AAAA") ? "BBBB" : "AAAA");
    const me = await request(app).get("/auth/me").set("Cookie", tampered);
    assert.strictEqual(me.status, 401);
    const forged = await request(app).get("/auth/me").set("Cookie", "connect.sid=s%3Aforged.invalidsignature");
    assert.strictEqual(forged.status, 401);
  });

  test("a session for a deleted account is no longer signed in", async () => {
    const user = await makeUser();
    const agent = await signedIn(user);
    assert.strictEqual((await agent.get("/auth/me")).status, 200);
    await User.deleteOne({ _id: user._id });
    assert.strictEqual((await agent.get("/auth/me")).status, 401);
  });

  test("after logging out the old cookie no longer works", async () => {
    const user = await makeUser();
    const agent = await signedIn(user);
    const login = await request(app).post("/auth/login").send({ email: user.email, password: PASSWORD });
    const oldCookie = login.headers["set-cookie"].find((c) => c.startsWith("connect.sid=")).split(";")[0];
    await request(app).post("/auth/logout").set("Cookie", oldCookie);
    assert.strictEqual((await request(app).get("/auth/me").set("Cookie", oldCookie)).status, 401);
    assert.strictEqual((await agent.get("/auth/me")).status, 200, "other sessions are unaffected");
  });

  test("users can't make themselves supervisors or admins", async () => {
    const user = await makeUser();
    const agent = await signedIn(user);
    const res = await agent
      .patch("/auth/profile")
      .set("Origin", "http://localhost:3000")
      .send({ role: "Parent", portalRole: "supervisor", siteAdmin: true });
    assert.strictEqual(res.status, 200);
    const after = await User.findById(user._id).lean();
    assert.strictEqual(after.portalRole ?? null, null);
    assert.strictEqual(after.siteAdmin, false);
    assert.strictEqual((await agent.get("/admin/organisations")).status, 403);
  });
});

describe("avatar uploads", () => {
  const fs = require("fs");
  const path = require("path");
  // Smallest valid PNG (1x1 transparent).
  const PNG = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
      "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
    "hex",
  );

  test("SVG and HTML-pretending-to-be-PNG are refused; a real PNG is kept with a safe name", async () => {
    const user = await makeUser();
    const agent = await signedIn(user);

    const svg = await agent
      .post("/auth/avatar")
      .attach("avatar", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), {
        filename: "x.svg",
        contentType: "image/svg+xml",
      });
    assert.strictEqual(svg.status, 400);

    const fake = await agent
      .post("/auth/avatar")
      .attach("avatar", Buffer.from("<html><script>alert(1)</script></html>"), {
        filename: "x.html",
        contentType: "image/png",
      });
    assert.strictEqual(fake.status, 400);

    const real = await agent.post("/auth/avatar").attach("avatar", PNG, { filename: "me.html", contentType: "image/png" });
    assert.strictEqual(real.status, 200, real.text);
    assert.match(real.body.pfp, /\.png$/);
    const saved = path.join(__dirname, "..", "uploads", "avatars", path.basename(real.body.pfp));
    try {
      const served = await request(app).get(`/uploads/avatars/${path.basename(real.body.pfp)}`);
      assert.strictEqual(served.status, 200);
      assert.match(served.headers["content-security-policy"], /sandbox/);
    } finally {
      fs.rmSync(saved, { force: true });
    }
  });
});

describe("CSRF origin check", () => {
  test("a state change from another site is refused, from our own site it works", async () => {
    const user = await makeUser();
    const agent = await signedIn(user);
    const evil = await agent.patch("/auth/profile").set("Origin", "https://evil.example").send({ role: "Parent" });
    assert.strictEqual(evil.status, 403);
    assert.strictEqual((await User.findById(user._id)).role ?? null, null);

    const ours = await agent.patch("/auth/profile").set("Origin", "http://localhost:3000").send({ role: "Parent" });
    assert.strictEqual(ours.status, 200);
  });

  test("PayFast's callback isn't blocked by the origin check", async () => {
    const res = await request(app).post("/payfast/callback").set("Origin", "https://ipg.apps.net.pk").send({});
    assert.notStrictEqual(res.status, 403);
  });
});

describe("Sanity webhook: POST /mail/announce", () => {
  const SECRET = "test-webhook-secret";
  const payload = (extra = {}) =>
    JSON.stringify({
      _type: "blog",
      _id: "post-123",
      title: 'New post <img src=x onerror="alert(1)">',
      description: "About <script>alert(2)</script> training",
      _createdAt: "2026-12-01T10:00:00Z",
      authors: [{ name: "Faiza" }],
      ...extra,
    });
  const signed = async (body, { secret = SECRET, timestamp = Date.now() } = {}) =>
    request(app)
      .post("/mail/announce")
      .set("Content-Type", "application/json")
      .set("sanity-webhook-signature", await encodeSignatureHeader(body, timestamp, secret))
      .send(body);

  beforeEach(async () => {
    await Subscriber.create([{ email: "sub1@example.test" }, { email: "sub2@example.test" }]);
  });

  test("no signature, a wrong secret or a changed body: refused, nobody emailed", async () => {
    const body = payload();
    const none = await request(app).post("/mail/announce").set("Content-Type", "application/json").send(body);
    assert.strictEqual(none.status, 401);

    assert.strictEqual((await signed(body, { secret: "wrong-secret" })).status, 401);

    const header = await encodeSignatureHeader(body, Date.now(), SECRET);
    const changed = await request(app)
      .post("/mail/announce")
      .set("Content-Type", "application/json")
      .set("sanity-webhook-signature", header)
      .send(payload({ title: "Something else" }));
    assert.strictEqual(changed.status, 401);

    const garbage = await request(app)
      .post("/mail/announce")
      .set("Content-Type", "application/json")
      .set("sanity-webhook-signature", "t=abc,v1=zzz")
      .send(body);
    assert.strictEqual(garbage.status, 401);

    assert.strictEqual(outbox.length, 0);
  });

  test("an old signature (replayed later) is refused", async () => {
    const res = await signed(payload(), { timestamp: Date.now() - 60 * 60 * 1000 });
    assert.strictEqual(res.status, 401);
    assert.strictEqual(outbox.length, 0);
  });

  test("a valid webhook emails every subscriber once, with everything escaped", async () => {
    const res = await signed(payload());
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(outbox.length, 2);
    const html = outbox[0].html;
    assert.ok(!html.includes("<script"), "description escaped");
    assert.ok(!html.includes('<img src=x onerror'), "title escaped");
    assert.ok(html.includes("&lt;img"));
    assert.ok(html.includes("http://localhost:3000/blogs/post-123"));
  });

  test("the same post sent again (retry or replay) emails nobody a second time", async () => {
    assert.strictEqual((await signed(payload())).status, 200);
    const again = await signed(payload());
    assert.strictEqual(again.status, 200);
    assert.match(again.body.message, /Already announced/);
    assert.strictEqual(outbox.length, 2);
    assert.strictEqual(await AnnouncedPost.countDocuments({}), 1);
  });

  test("drafts and other document types never send", async () => {
    assert.strictEqual((await signed(payload({ _id: "drafts.post-123" }))).status, 400);
    assert.strictEqual((await signed(payload({ _type: "author" }))).status, 202);
    assert.strictEqual(outbox.length, 0);
  });

  test("with no secret configured, every request is refused", async () => {
    const saved = process.env.SANITY_WEBHOOK_SECRET;
    delete process.env.SANITY_WEBHOOK_SECRET;
    try {
      const res = await signed(payload());
      assert.strictEqual(res.status, 503);
      assert.strictEqual(outbox.length, 0);
    } finally {
      process.env.SANITY_WEBHOOK_SECRET = saved;
    }
  });
});

describe("contact form: POST /mail/send", () => {
  test("visitor input is escaped in the email", async () => {
    const res = await request(app).post("/mail/send").send({
      firstName: "<b>Eve</b>",
      lastName: "",
      email: "eve@example.test",
      phone: "123",
      enquiryType: "Therapy\r\nBcc: victim@example.test",
      message: 'Hi <a href="https://phish.example">click</a>',
    });
    assert.strictEqual(res.status, 200, res.text);
    const mail = outbox.at(-1);
    assert.strictEqual(mail.to, "contact@abavirtual.net");
    assert.ok(!mail.html.includes("<b>Eve</b>"));
    assert.ok(!mail.html.includes('<a href="https://phish.example"'));
    assert.ok(!/[\r\n]/.test(mail.subject));
  });

  test("missing or malformed fields are refused", async () => {
    for (const body of [{}, { firstName: "A", email: "bad", message: "x" }, { firstName: "A", email: "a@b.co", message: { $gt: "" } }]) {
      const res = await request(app).post("/mail/send").send(body);
      assert.strictEqual(res.status, 400, JSON.stringify(body));
    }
  });
});
