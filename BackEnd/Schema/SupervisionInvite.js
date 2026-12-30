const mongoose = require("mongoose");

/**
 * A supervisor asking someone who already has an ABA Virtual account to
 * become their supervisee.
 *
 * Nothing about that account changes until its owner, signed in, accepts:
 * no portal role, no profile, nothing the supervisor can see. The emailed
 * link carries a random token; only its SHA-256 is stored, so the database
 * alone can't be used to accept. An invite is good once, for 7 days, and
 * only for the account it was sent to.
 *
 * The profile details the supervisor typed are kept here and become the
 * SuperviseeProfile on acceptance.
 */
const INVITE_DAYS = 7;

const supervisionInviteSchema = new mongoose.Schema(
  {
    supervisorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // The existing account invited, fixed when the invite is made.
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    tokenHash: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "cancelled"],
      default: "pending",
      index: true,
    },
    expiresAt: { type: Date, required: true },
    respondedAt: { type: Date, default: null },
    profile: {
      name: { type: String, default: "" },
      boardId: { type: mongoose.Schema.Types.ObjectId, ref: "SupervisionBoard", required: true },
      requiredTotalHours: { type: Number, required: true, min: 0 },
      supervisionRatio: { type: String, default: "" },
      supervisionStartDate: { type: Date, required: true },
      contactPhone: { type: String, default: "" },
      supervisorNotes: { type: String, default: "" },
    },
  },
  { timestamps: true },
);

supervisionInviteSchema.index({ supervisorId: 1, userId: 1, status: 1 });

supervisionInviteSchema.methods.isOpen = function isOpen(now = new Date()) {
  return this.status === "pending" && this.expiresAt > now;
};

/** What the supervisor's list shows: never the token or its hash. */
supervisionInviteSchema.methods.toSupervisorJSON = function toSupervisorJSON() {
  return {
    id: String(this._id),
    name: this.profile?.name || "",
    email: this.email,
    status: this.isOpen() ? "pending" : this.status === "pending" ? "expired" : this.status,
    expiresAt: this.expiresAt,
    createdAt: this.createdAt,
  };
};

const SupervisionInvite = mongoose.model("SupervisionInvite", supervisionInviteSchema);
SupervisionInvite.INVITE_DAYS = INVITE_DAYS;
module.exports = SupervisionInvite;
