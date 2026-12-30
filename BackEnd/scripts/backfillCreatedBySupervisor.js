/**
 * One-off, after the 2026-12 security update: records which supervisee
 * logins a supervisor created with "Add supervisee", so that supervisor can
 * still reset their passwords (Routes/supervision.js reset-password).
 *
 *   node scripts/backfillCreatedBySupervisor.js           dry run: lists what would change
 *   node scripts/backfillCreatedBySupervisor.js --apply   writes it
 *
 * "Add supervisee" creates the login and the supervisee profile in the same
 * request, so their MongoDB ids (which carry the creation time, to the
 * second) are at most a second or two apart. An existing customer account
 * that was only linked was created long before its profile and never matches.
 *
 * Marking an account wrongly would let a supervisor reset a password that
 * isn't theirs to reset, so every doubt counts against marking: the window
 * is 10 seconds, and accounts with purchases, orders, Google sign-in or an
 * admin or supervisor role are never marked. An account left unmarked loses
 * nothing: its owner can use "Forgot password". Safe to re-run.
 */

require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../Schema/User");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");
const Order = require("../Schema/Order");

const SAME_REQUEST_MS = 10 * 1000;
const createdAt = (id) => new mongoose.Types.ObjectId(String(id)).getTimestamp().getTime();

/**
 * The {userId, supervisorId} pairs to record, plus how many near-misses
 * were left out and why (for the dry run). Reads only.
 */
async function findCreatedLogins({ withSkipped = false } = {}) {
  const profiles = await SuperviseeProfile.find({}).select("_id userId supervisorId").lean();
  const users = await User.find({
    _id: { $in: profiles.map((p) => p.userId) },
    createdBySupervisorId: null,
  })
    .select("_id googleId siteAdmin portalRole paidItems")
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const supervisors = new Set(
    (await User.find({ _id: { $in: profiles.map((p) => p.supervisorId) }, portalRole: "supervisor" }).select("_id").lean())
      .map((u) => String(u._id)),
  );
  const buyers = new Set((await Order.distinct("userId", { userId: { $in: users.map((u) => u._id) } })).map(String));

  const matches = [];
  const skipped = {};
  const skip = (reason) => (skipped[reason] = (skipped[reason] || 0) + 1);
  for (const profile of profiles) {
    const user = byId.get(String(profile.userId));
    if (!user || !profile.supervisorId) continue;
    const gap = createdAt(profile._id) - createdAt(user._id);
    if (!(gap >= 0 && gap <= SAME_REQUEST_MS)) continue; // linked, not created
    if (!supervisors.has(String(profile.supervisorId))) { skip("supervisor is no longer a supervisor account"); continue; }
    if (user.googleId) { skip("signs in with Google"); continue; }
    if (user.siteAdmin === true || user.portalRole === "supervisor") { skip("admin or supervisor account"); continue; }
    if ((user.paidItems || []).length > 0) { skip("has purchases"); continue; }
    if (buyers.has(String(user._id))) { skip("has orders"); continue; }
    matches.push({ userId: user._id, supervisorId: profile.supervisorId });
  }
  return withSkipped ? { matches, skipped } : matches;
}

async function apply(matches) {
  let updated = 0;
  for (const m of matches) {
    const res = await User.updateOne(
      { _id: m.userId, createdBySupervisorId: null },
      { $set: { createdBySupervisorId: m.supervisorId } },
    );
    updated += res.modifiedCount;
  }
  return updated;
}

async function main() {
  const write = process.argv.includes("--apply");
  await mongoose.connect(process.env.MONGODB_URI);
  const { matches, skipped } = await findCreatedLogins({ withSkipped: true });
  console.log(`${matches.length} supervisee login(s) were created by their supervisor:`);
  for (const m of matches) console.log(`  user ${m.userId} → supervisor ${m.supervisorId}`);
  for (const [reason, count] of Object.entries(skipped)) {
    console.log(`  left unmarked (${reason}): ${count}`);
  }
  if (write) {
    console.log(`Updated ${await apply(matches)} account(s).`);
  } else {
    console.log("Dry run: nothing changed. Re-run with --apply to save.");
  }
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { findCreatedLogins, apply, SAME_REQUEST_MS };
