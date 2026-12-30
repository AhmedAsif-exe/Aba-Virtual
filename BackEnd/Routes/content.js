// Paid content, by resource id:
//   GET /content/:resourceId/video       stream (HTTP Range supported)
//   GET /content/:resourceId/download    the book / bundle file
//   GET /content/:resourceId/transcript  a training's transcript
// Every request re-checks the signed-in user's purchases in the database.
const express = require("express");
const fs = require("fs");
const path = require("path");
const User = require("../Schema/User");
const { ensureAuth } = require("../Middleware/auth");
const { securityLog } = require("../Services/securityLog");
const {
  isResourceId,
  findResource,
  ownsResource,
  resolveProtectedFile,
} = require("../Services/protectedContent");

const router = express.Router();

const VIDEO_TYPES = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

/**
 * Loads the resource and the file it names after checking the purchase.
 * Sends the error response itself and returns null when access is refused.
 */
async function authorise(req, res, field) {
  const { resourceId } = req.params;
  if (!isResourceId(resourceId)) {
    securityLog("content_bad_id", req, { resourceId });
    res.status(400).json({ message: "Invalid resource" });
    return null;
  }

  // Fresh from the database, not the session's copy, so a purchase that
  // expired or was removed a moment ago is honoured.
  const user = await User.findById(req.user._id).select("paidItems siteAdmin").lean();
  const allowed = user && (user.siteAdmin === true || ownsResource(user, resourceId));
  if (!allowed) {
    securityLog("content_denied", req, { resourceId });
    res.status(403).json({ message: "You haven't purchased this item" });
    return null;
  }

  const resource = await findResource(resourceId);
  const fileName = resource?.[field];
  const file = fileName ? resolveProtectedFile(fileName) : null;
  if (!file) {
    if (fileName) securityLog("content_file_unavailable", req, { resourceId });
    res.status(404).json({ message: "File not found" });
    return null;
  }
  return { file, fileName };
}

function privateHeaders(res) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
}

/**
 * One "bytes=start-end" range (or a suffix "bytes=-N"). Returns null for no
 * usable Range (send everything), or "unsatisfiable".
 */
function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return null; // multi-range or malformed: a full 200 is allowed
  const [, from, to] = match;
  if (from === "" && to === "") return "unsatisfiable";
  let start;
  let end;
  if (from === "") {
    const suffix = Number(to);
    if (!(suffix > 0)) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(from);
    end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return "unsatisfiable";
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

function pipeFile(res, filePath, options) {
  const stream = fs.createReadStream(filePath, options);
  stream.on("error", (err) => {
    console.error("[CONTENT] read failed:", err.message);
    res.destroy();
  });
  stream.pipe(res);
}

router.get("/:resourceId/video", ensureAuth, async (req, res, next) => {
  try {
    const found = await authorise(req, res, "url");
    if (!found) return;
    const { file, fileName } = found;
    const type = VIDEO_TYPES[path.extname(fileName).toLowerCase()];
    if (!type) return res.status(404).json({ message: "File not found" });

    privateHeaders(res);
    res.set("Accept-Ranges", "bytes");
    res.set("Content-Type", type);

    const range = parseRange(req.headers.range, file.size);
    if (range === "unsatisfiable") {
      res.set("Content-Range", `bytes */${file.size}`);
      return res.status(416).end();
    }
    if (range) {
      res.status(206);
      res.set({
        "Content-Range": `bytes ${range.start}-${range.end}/${file.size}`,
        "Content-Length": String(range.end - range.start + 1),
      });
      return pipeFile(res, file.path, range);
    }
    res.status(200).set("Content-Length", String(file.size));
    return pipeFile(res, file.path);
  } catch (err) {
    return next(err);
  }
});

function sendDownload(field) {
  return async (req, res, next) => {
    try {
      const found = await authorise(req, res, field);
      if (!found) return;
      privateHeaders(res);
      return res.download(found.file.path, found.fileName, (err) => {
        if (err && !res.headersSent) next(err);
      });
    } catch (err) {
      return next(err);
    }
  };
}

router.get("/:resourceId/download", ensureAuth, sendDownload("url"));
router.get("/:resourceId/transcript", ensureAuth, sendDownload("transcripturl"));

module.exports = router;
module.exports.parseRange = parseRange;
