const mongoose = require("mongoose");

/**
 * One row per blog post announced to the newsletter. The unique postId is
 * what stops a replayed or retried Sanity webhook from emailing everyone
 * twice: only the request that inserts the row sends anything.
 */
const announcedPostSchema = new mongoose.Schema(
  {
    postId: { type: String, required: true, unique: true },
    title: { type: String, default: "" },
    recipients: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AnnouncedPost", announcedPostSchema);
