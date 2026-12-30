/**
 * Incident check, READ ONLY: purchases on accounts that no paid order backs.
 *
 * Until the 2026-12 security update, POST /paypal/callback granted whatever
 * cart it was sent, to whichever user id it was sent, without any payment.
 * A purchase granted that way has no matching PayFast order. So do purchases
 * made before orders existed (before 2026-08-07, PayPal/Stripe era) and
 * access a site admin granted (/games/admin), so every line here needs a
 * human look, not automatic removal.
 *
 *   node scripts/auditPaidItems.js            summary + user ids (no emails)
 *   node scripts/auditPaidItems.js --since 2026-08-07
 *
 * Writes nothing.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../Schema/User");
const Order = require("../Schema/Order");

async function findUnbacked({ since = null } = {}) {
  const users = await User.find({ "paidItems.0": { $exists: true } }).select("_id paidItems").lean();
  const orders = await Order.find({ status: "paid" }).select("userId items.id").lean();
  const backed = new Set();
  for (const o of orders) for (const item of o.items || []) backed.add(`${o.userId}|${item.id}`);

  const rows = [];
  for (const u of users) {
    for (const item of u.paidItems || []) {
      if (!item?.id || backed.has(`${u._id}|${item.id}`)) continue;
      const at = item.purchasedAt ? new Date(item.purchasedAt) : null;
      if (since && (!at || at < since)) continue;
      rows.push({ userId: String(u._id), itemId: item.id, purchasedAt: at });
    }
  }
  rows.sort((a, b) => (b.purchasedAt?.getTime() || 0) - (a.purchasedAt?.getTime() || 0));
  return rows;
}

async function main() {
  const i = process.argv.indexOf("--since");
  const since = i > 0 ? new Date(process.argv[i + 1]) : null;
  if (since && Number.isNaN(since.getTime())) throw new Error("--since needs a date like 2026-08-07");
  await mongoose.connect(process.env.MONGODB_URI);
  const rows = await findUnbacked({ since });
  const byItem = {};
  for (const r of rows) byItem[r.itemId] = (byItem[r.itemId] || 0) + 1;
  console.log(`${rows.length} purchase(s) with no paid order${since ? ` since ${since.toISOString().slice(0, 10)}` : ""}:`);
  for (const [item, n] of Object.entries(byItem)) console.log(`  ${item}: ${n}`);
  console.log("Most recent first (user id, item, granted at):");
  for (const r of rows.slice(0, 200)) {
    console.log(`  ${r.userId}  ${r.itemId}  ${r.purchasedAt ? r.purchasedAt.toISOString() : "no date"}`);
  }
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err.message || err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { findUnbacked };
