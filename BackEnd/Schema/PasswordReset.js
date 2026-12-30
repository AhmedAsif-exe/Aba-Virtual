const mongoose = require("mongoose");

/**
 * A "forgot password" request. The emailed link carries a random token;
 * only its SHA-256 is kept, so a database copy can't be used to reset
 * anyone's password. A token works once (usedAt) and only until expiresAt.
 * Rows are removed by MongoDB a day after they expire.
 */
const RESET_MINUTES = 30;

const passwordResetSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

const PasswordReset = mongoose.model("PasswordReset", passwordResetSchema);
PasswordReset.RESET_MINUTES = RESET_MINUTES;
module.exports = PasswordReset;
