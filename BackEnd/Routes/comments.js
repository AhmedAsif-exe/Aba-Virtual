const express = require("express");
const mongoose = require("mongoose");
const sanitizeHtml = require("sanitize-html");
const router = express.Router();
const Comment = require("../Schema/Comment");
const { ensureAuth } = require("../Middleware/auth");
const { securityLog } = require("../Services/securityLog");

// The comment box (react-comments-section) sends a little HTML and the page
// renders it as HTML, so only simple formatting survives, on the way in and
// again on the way out (older comments were stored unfiltered).
const SANITIZE = {
  allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "blockquote", "code", "pre", "a"],
  allowedAttributes: { a: ["href", "target", "rel"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
  },
};
const clean = (html) => sanitizeHtml(String(html ?? ""), SANITIZE);
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const MAX_TEXT = 5000;
// Sanity document ids (the blog post a comment belongs to).
const isBlogId = (id) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
const isId = (id) => typeof id === "string" && mongoose.isValidObjectId(id);

/** Cleaned text, or null when nothing readable is left. */
function acceptText(raw) {
  if (typeof raw !== "string" || raw.length > MAX_TEXT) return null;
  const html = clean(raw).trim();
  const visible = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).trim();
  return visible ? html : null;
}

const isAdmin = (req) => req.user?.siteAdmin === true;
const canChange = (req, comment) => isAdmin(req) || String(comment.userId) === String(req.user._id);

router.get("/:blogId", async (req, res) => {
  try {
    const { blogId } = req.params;
    if (!isBlogId(blogId)) return res.status(400).json({ error: "Invalid post" });

    const allComments = await Comment.find({ blogId })
      .populate("userId", "_id name pfp")
      .populate({
        path: "repliedToCommentId",
        populate: { path: "userId", select: "_id name" },
      })
      .sort({ timestamp: 1 })
      .lean();
    const commentMap = {};
    const topLevelComments = [];
    allComments.forEach((comment) => {
      const text = clean(comment.text);
      const replyTo = comment.repliedToCommentId?.userId?.name;
      commentMap[comment._id.toString()] = {
        comId: comment._id,
        userId: comment.userId?._id,
        fullName: comment.userId?.name,
        avatarUrl: comment.userId?.pfp,
        text: replyTo ? text.replace(/<p>/, `<p>@${escapeHtml(replyTo)} `) : text,
        parentOfRepliedCommentId: comment.parentOfRepliedCommentId,
        repliedToCommentId: comment.repliedToCommentId?._id || comment.repliedToCommentId,
        timestamp: comment.timestamp,
        userProfile: "#",
        replies: [],
      };
    });

    Object.values(commentMap).forEach((comment) => {
      if (comment.repliedToCommentId) {
        const parent = commentMap[comment.parentOfRepliedCommentId || comment.repliedToCommentId];
        if (parent) parent.replies.push(comment);
      } else {
        topLevelComments.push(comment);
      }
    });
    res.json(topLevelComments);
  } catch (err) {
    console.error("[COMMENTS] fetch failed:", err.message);
    res.status(500).json({ error: "Failed to fetch comments" });
  }
});

// New comment. The author is whoever is signed in; a `userId` in the body is
// ignored, so nobody can post as someone else.
router.post("/", ensureAuth, async (req, res) => {
  const { blogId } = req.body || {};
  if (!isBlogId(blogId)) return res.status(400).json({ error: "Invalid post" });
  const text = acceptText(req.body?.text);
  if (!text) return res.status(400).json({ error: `Write a comment (up to ${MAX_TEXT} characters)` });
  try {
    const comment = await Comment.create({
      blogId,
      userId: req.user._id,
      text,
      parentOfRepliedCommentId: null,
      repliedToCommentId: null,
    });
    res.status(201).json(comment);
  } catch (err) {
    console.error("[COMMENTS] create failed:", err.message);
    res.status(500).json({ error: "Could not save the comment" });
  }
});

// Reply to a comment on the same post.
router.post("/reply", ensureAuth, async (req, res) => {
  const { blogId, parentOfRepliedCommentId, repliedToCommentId } = req.body || {};
  if (!isBlogId(blogId)) return res.status(400).json({ error: "Invalid post" });
  if (!isId(repliedToCommentId)) return res.status(400).json({ error: "Invalid comment" });
  if (parentOfRepliedCommentId != null && !isId(parentOfRepliedCommentId)) {
    return res.status(400).json({ error: "Invalid comment" });
  }
  const text = acceptText(req.body?.text);
  if (!text) return res.status(400).json({ error: `Write a reply (up to ${MAX_TEXT} characters)` });
  try {
    const targetIds = [repliedToCommentId, parentOfRepliedCommentId].filter(Boolean);
    const found = await Comment.countDocuments({ _id: { $in: targetIds }, blogId });
    if (found !== new Set(targetIds.map(String)).size) {
      return res.status(404).json({ error: "Comment not found" });
    }
    const reply = await Comment.create({
      blogId,
      userId: req.user._id,
      text,
      parentOfRepliedCommentId: parentOfRepliedCommentId || null,
      repliedToCommentId,
    });
    res.status(201).json(reply);
  } catch (err) {
    console.error("[COMMENTS] reply failed:", err.message);
    res.status(500).json({ error: "Could not save the reply" });
  }
});

// Edit: the author only (or ABA Virtual staff).
router.put("/:_id", ensureAuth, async (req, res) => {
  if (!isId(req.params._id)) return res.status(404).json({ error: "Comment not found" });
  const text = acceptText(req.body?.text);
  if (!text) return res.status(400).json({ error: `Write a comment (up to ${MAX_TEXT} characters)` });
  try {
    const comment = await Comment.findById(req.params._id);
    if (!comment) return res.status(404).json({ error: "Comment not found" });
    if (!canChange(req, comment)) {
      securityLog("comment_edit_denied", req, { commentId: req.params._id });
      return res.status(403).json({ error: "You can only edit your own comments" });
    }
    comment.text = text;
    await comment.save();
    res.json(comment);
  } catch (err) {
    console.error("[COMMENTS] edit failed:", err.message);
    res.status(500).json({ error: "Could not edit the comment" });
  }
});

// Delete a comment and its replies: the author only (or ABA Virtual staff).
router.delete("/:_id", ensureAuth, async (req, res) => {
  if (!isId(req.params._id)) return res.status(404).json({ error: "Comment not found" });
  try {
    const comment = await Comment.findById(req.params._id);
    if (!comment) return res.status(404).json({ error: "Comment not found" });
    if (!canChange(req, comment)) {
      securityLog("comment_delete_denied", req, { commentId: req.params._id });
      return res.status(403).json({ error: "You can only delete your own comments" });
    }
    await comment.deleteOne();
    await Comment.deleteMany({
      $or: [{ parentOfRepliedCommentId: comment._id }, { repliedToCommentId: comment._id }],
    });
    res.json({ success: true });
  } catch (err) {
    console.error("[COMMENTS] delete failed:", err.message);
    res.status(500).json({ error: "Could not delete the comment" });
  }
});

module.exports = router;
module.exports.clean = clean;
