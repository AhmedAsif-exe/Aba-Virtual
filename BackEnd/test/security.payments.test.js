// Payment tampering (Routes/payfast.js): prices come from the server, the
// buyer is the signed-in user, callbacks need a valid hash, a reported amount
// or currency that doesn't match holds the order, and a payment is applied
// exactly once. PayFast and the FX API are stubbed; nothing leaves the machine.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const request = require("supertest");

process.env.PAYFAST_ENV = "sandbox";
process.env.PAYFAST_SANDBOX_MERCHANT_ID = "TEST-MERCHANT";
process.env.PAYFAST_SANDBOX_SECURED_KEY = "test-secret";
process.env.SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || "test";
process.env.SANITY_DATASET = process.env.SANITY_DATASET || "test";

global.fetch = async () => ({
  ok: true,
  json: async () => ({ result: "success", rates: { PKR: 325 } }),
});
const payfast = require("../Services/payfast");
payfast.getAccessToken = async () => ({ token: "test-token" });

const db = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const payfastRouter = require("../Routes/payfast");
const Order = require("../Schema/Order");
const User = require("../Schema/User");

const app = buildApp({ "/payfast": payfastRouter });
const as = (user) => ({ "x-test-user": String(user._id) });
const hashFor = (basketId, errCode = "000") =>
  crypto.createHash("sha256").update(`${basketId}|test-secret|TEST-MERCHANT|${errCode}`).digest("hex");

let counter = 0;
const makeUser = () => User.create({ name: "Buyer", email: `pay${++counter}@example.test` });

async function startOrder(user, body) {
  const res = await request(app).post("/payfast/initiate").set(as(user)).send(body);
  assert.strictEqual(res.status, 200, res.text);
  return Order.findOne({ basketId: res.body.basketId }).lean();
}

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("the browser can't set the price or the buyer", async () => {
  const buyer = await makeUser();
  const victim = await makeUser();
  const order = await startOrder(buyer, {
    itemIds: ["domain1-game-3"],
    displayCurrency: "EUR",
    // Everything below is ignored or only displayed.
    price: 0.01,
    amount: 1,
    pkrAmount: 1,
    userId: String(victim._id),
    items: [{ id: "domain1-game-3", priceEur: 0.01 }],
  });
  assert.strictEqual(String(order.userId), String(buyer._id));
  assert.strictEqual(order.amounts.eurTotal, 4);
  assert.ok(order.amounts.pkrAmount > 1000, `charged ${order.amounts.pkrAmount} PKR`);
});

test("signed-out visitors can't start a checkout", async () => {
  const res = await request(app).post("/payfast/initiate").send({ itemIds: ["domain1-game-3"] });
  assert.strictEqual(res.status, 401);
});

test("a callback without a valid hash grants nothing", async () => {
  const buyer = await makeUser();
  const order = await startOrder(buyer, { itemIds: ["domain1-game-3"], displayCurrency: "EUR" });
  for (const validation_hash of [undefined, "", "deadbeef", hashFor("other-basket")]) {
    const res = await request(app)
      .post("/payfast/callback")
      .send({ basket_id: order.basketId, err_code: "000", validation_hash });
    assert.strictEqual(res.status, 401);
  }
  // A failure's hash can't be turned into a success.
  const flipped = await request(app)
    .post("/payfast/callback")
    .send({ basket_id: order.basketId, err_code: "000", validation_hash: hashFor(order.basketId, "999") });
  assert.strictEqual(flipped.status, 401);

  assert.strictEqual((await User.findById(buyer._id)).paidItems.length, 0);
  assert.strictEqual((await Order.findById(order._id)).status, "pending");
});

test("a valid payment is applied once, however often the callback arrives", async () => {
  const buyer = await makeUser();
  const order = await startOrder(buyer, { itemIds: ["domain1-game-3"], displayCurrency: "EUR" });
  const body = { basket_id: order.basketId, err_code: "000", validation_hash: hashFor(order.basketId) };

  const results = await Promise.all([
    request(app).post("/payfast/callback").send(body),
    request(app).post("/payfast/callback").send(body),
    request(app).get("/payfast/callback").query({ ...body, redirect: "Y" }),
  ]);
  for (const r of results) assert.ok([200, 302].includes(r.status), String(r.status));

  // Replayed later, too.
  await request(app).post("/payfast/callback").send(body);

  const user = await User.findById(buyer._id).lean();
  assert.deepStrictEqual(user.paidItems.map((i) => i.id), ["domain1-game-3"]);
  assert.strictEqual((await Order.findById(order._id)).status, "paid");
});

test("a paid amount that doesn't match the order holds it and grants nothing", async () => {
  const buyer = await makeUser();
  const order = await startOrder(buyer, { itemIds: ["ffc-bundle"], displayCurrency: "EUR" });
  const res = await request(app).post("/payfast/callback").send({
    basket_id: order.basketId,
    err_code: "000",
    validation_hash: hashFor(order.basketId),
    transaction_amount: "10.00",
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await Order.findById(order._id)).status, "review");
  assert.strictEqual((await User.findById(buyer._id)).paidItems.length, 0);
});

test("a matching reported amount is accepted", async () => {
  const buyer = await makeUser();
  const order = await startOrder(buyer, { itemIds: ["domain1-game-3"], displayCurrency: "EUR" });
  const res = await request(app).post("/payfast/callback").send({
    basket_id: order.basketId,
    err_code: "000",
    validation_hash: hashFor(order.basketId),
    transaction_amount: order.amounts.pkrAmount.toFixed(2),
    transaction_currency: "PKR",
  });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await Order.findById(order._id)).status, "paid");
});

test("buyers can only see their own orders", async () => {
  const buyer = await makeUser();
  const other = await makeUser();
  const order = await startOrder(buyer, { itemIds: ["domain1-game-3"], displayCurrency: "EUR" });
  assert.strictEqual((await request(app).get(`/payfast/order/${order.basketId}`).set(as(other))).status, 404);
  assert.strictEqual((await request(app).get(`/payfast/order/${order.basketId}`).set(as(buyer))).status, 200);
});

test("the paid-items audit lists purchases no paid order backs, and writes nothing", async () => {
  const { findUnbacked } = require("../scripts/auditPaidItems");
  const User = require("../Schema/User");
  const Order = require("../Schema/Order");
  const when = new Date("2026-11-01");
  const paidFor = await User.create({ name: "A", email: "audit-a@example.test", paidItems: [{ id: "ffc-bundle", purchasedAt: when }] });
  await Order.collection.insertOne({ basketId: "audit-1", userId: paidFor._id, items: [{ id: "ffc-bundle" }], status: "paid" });
  const granted = await User.create({ name: "B", email: "audit-b@example.test", paidItems: [{ id: "ffc-bundle", purchasedAt: when }] });
  const failedOnly = await User.create({ name: "C", email: "audit-c@example.test", paidItems: [{ id: "domain1-game-3", purchasedAt: when }] });
  await Order.collection.insertOne({ basketId: "audit-2", userId: failedOnly._id, items: [{ id: "domain1-game-3" }], status: "failed" });
  const before = JSON.stringify(await User.find().lean());

  const rows = await findUnbacked();
  assert.deepStrictEqual(rows.map((r) => [r.userId, r.itemId]).sort(), [
    [String(granted._id), "ffc-bundle"],
    [String(failedOnly._id), "domain1-game-3"],
  ].sort());
  assert.strictEqual((await findUnbacked({ since: new Date("2026-12-01") })).length, 0);
  assert.strictEqual(JSON.stringify(await User.find().lean()), before);
});
