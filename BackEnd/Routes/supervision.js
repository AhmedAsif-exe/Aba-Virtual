const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const multer = require("multer");

const User = require("../Schema/User");
const SupervisionBoard = require("../Schema/SupervisionBoard");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");
const WorkHoursEntry = require("../Schema/WorkHoursEntry");
const SupervisionMeeting = require("../Schema/SupervisionMeeting");
const SupervisionAssignment = require("../Schema/SupervisionAssignment");
const { ASSIGNMENT_STATUSES, SUPERVISEE_STATUSES, ASSIGNMENT_KINDS, DEFAULT_SKILLS } = SupervisionAssignment;
const SupervisionPayment = require("../Schema/SupervisionPayment");
const SupervisionShare = require("../Schema/SupervisionShare");
const { can, canWrite } = require("../Services/entitlements");
const { planContextFor } = require("../Services/planContext");
const { buildSuperviseeCsv, buildSupervisorCsv, exportFileName } = require("../Services/exportCsv");
const { quote } = require("../Services/planPurchase");
const {
  LIMITS,
  PERIOD_DAYS,
  PLAN_NAMES,
  PLAN_ORDER,
  PURCHASABLE,
  checkoutItemId,
  parseCheckoutItemId,
  pricesEur,
  showClinicPlan,
  yearlySavings,
} = require("../Config/plans");
const {
  sendPaymentReminder,
  sendShareInvite,
  sendSuperviseeInvite,
  sendSuperviseeLinkInvite,
} = require("../Services/mailer");
const SupervisionInvite = require("../Schema/SupervisionInvite");
const { limit } = require("../Services/entitlements");
const { securityLog } = require("../Services/securityLog");
const {
  normalizeWeekStart,
  buildSummary,
  buildMonthlyProgress,
} = require("../Services/supervision");
const {
  ensureAuth,
  ensureSupervisee,
  ensureSupervisor,
  requireActivePass,
  requireSupervisorActive,
  requireFeature,
  requireSlot,
  resolveSuperviseeScope,
} = require("../Middleware/supervisionAuth");

const router = express.Router();

/* ------------------------------------------------------------------ *
 * Scope resolution
 *
 * Two families of route, one permission path. `/me/*` carries no id, so a
 * supervisee cannot even express a request for someone else's data;
 * `/supervisees/:id/*` honours an id but only through a query that filters
 * on the caller's own supervisorId. Both funnel into req.profile, and every
 * handler below reads its superviseeId from there and never from the body.
 * ------------------------------------------------------------------ */

function notFound(res) {
  // 404 rather than 403 throughout: a supervisor's trainee list is not
  // something another account should be able to confirm by probing ids.
  return res.status(404).json({ message: "Supervisee not found" });
}

async function scopeFromSession(req, res, next) {
  try {
    const profile = await resolveSuperviseeScope(req);
    if (!profile) return notFound(res);
    req.profile = profile;
    next();
  } catch (err) {
    next(err);
  }
}

async function scopeFromParam(req, res, next) {
  try {
    const profile = await resolveSuperviseeScope(req, req.params.id);
    if (!profile) return notFound(res);
    req.profile = profile;
    next();
  } catch (err) {
    next(err);
  }
}

const isSupervisor = (req) => req.user.portalRole === "supervisor";

/* ------------------------------------------------------------------ *
 * Validation helpers
 * ------------------------------------------------------------------ */

function parseNumber(value, { min = -Infinity, max = Infinity }) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ------------------------------------------------------------------ *
 * Shared handlers — identical behaviour whichever family reached them
 * ------------------------------------------------------------------ */

async function loadRefs(profile) {
  const [user, board] = await Promise.all([
    User.findById(profile.userId).select("name email pfp").lean(),
    SupervisionBoard.findById(profile.boardId).lean(),
  ]);
  return { user, board };
}

async function serializeProfile(req, profile) {
  const refs = await loadRefs(profile);
  // A read-only viewer may be a supervisor in their own right, so their role
  // must not unlock the private notes on someone else's supervisee.
  return !req.readOnlyViewer && isSupervisor(req)
    ? profile.toSupervisorJSON(refs)
    : profile.toSuperviseeJSON(refs);
}

async function getDashboard(req, res, next) {
  try {
    const [profile, summary] = await Promise.all([
      serializeProfile(req, req.profile),
      buildSummary(req.profile),
    ]);
    const body = { profile, summary };
    // A supervisee's own dashboard also says whether they can log and reply,
    // so the page can explain why not. The routes enforce the same rules.
    if (!req.readOnlyViewer && req.user.portalRole === "supervisee") {
      body.logging = await loggingState(req.profile);
    }
    res.json(body);
  } catch (err) {
    next(err);
  }
}

/** @returns {Promise<{open: boolean, reason: "archived"|"supervisor_plan_ended"|null}>} */
async function loggingState(profile) {
  if (profile.archivedAt) return { open: false, reason: "archived" };
  const supervisor = await User.findById(profile.supervisorId).select("email supervisionPlan");
  const live = supervisor && canWrite(supervisor, await planContextFor(supervisor._id));
  return live ? { open: true, reason: null } : { open: false, reason: "supervisor_plan_ended" };
}

/** Month-by-month series for the progress charts, computed from the logs. */
async function getProgress(req, res, next) {
  try {
    res.json(await buildMonthlyProgress(req.profile));
  } catch (err) {
    next(err);
  }
}

async function listHours(req, res, next) {
  try {
    const entries = await WorkHoursEntry.find({ superviseeId: req.profile._id })
      .sort({ weekStartDate: -1 })
      .lean();
    res.json({ entries });
  } catch (err) {
    next(err);
  }
}

async function createHours(req, res, next) {
  try {
    const weekStartDate = normalizeWeekStart(req.body?.weekStartDate);
    if (!weekStartDate) {
      return res.status(400).json({ message: "A valid week date is required" });
    }

    const hours = parseNumber(req.body?.hours, { min: 0, max: 168 });
    if (hours === null) {
      return res.status(400).json({ message: "Hours must be between 0 and 168" });
    }

    const entry = await WorkHoursEntry.create({
      // From the resolved scope, never from the payload.
      superviseeId: req.profile._id,
      weekStartDate,
      hours,
      note: (req.body?.note || "").trim(),
      createdBy: req.user._id,
    });

    res.status(201).json({ entry });
  } catch (err) {
    // The unique (superviseeId, weekStartDate) index rejecting a duplicate is
    // an expected outcome of a double submit, not a server fault.
    if (err?.code === 11000) {
      return res.status(409).json({
        message: "That week is already logged. Edit the existing entry instead.",
      });
    }
    next(err);
  }
}

async function updateHours(req, res, next) {
  try {
    const entry = await WorkHoursEntry.findOne({
      _id: req.params.entryId,
      superviseeId: req.profile._id,
    });
    if (!entry) return res.status(404).json({ message: "Entry not found" });

    if (req.body?.hours !== undefined) {
      const hours = parseNumber(req.body.hours, { min: 0, max: 168 });
      if (hours === null) {
        return res.status(400).json({ message: "Hours must be between 0 and 168" });
      }
      entry.hours = hours;
    }

    if (req.body?.weekStartDate !== undefined) {
      const weekStartDate = normalizeWeekStart(req.body.weekStartDate);
      if (!weekStartDate) return res.status(400).json({ message: "Invalid week date" });
      entry.weekStartDate = weekStartDate;
    }

    if (req.body?.note !== undefined) entry.note = String(req.body.note).trim();

    entry.updatedBy = req.user._id;
    await entry.save();
    res.json({ entry });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: "That week is already logged." });
    }
    next(err);
  }
}

async function deleteHours(req, res, next) {
  try {
    const result = await WorkHoursEntry.deleteOne({
      _id: req.params.entryId,
      superviseeId: req.profile._id,
    });
    if (!result.deletedCount) return res.status(404).json({ message: "Entry not found" });
    res.json({ message: "Entry deleted" });
  } catch (err) {
    next(err);
  }
}

async function listMeetings(req, res, next) {
  try {
    const order = req.query.sort === "asc" ? 1 : -1;
    const meetings = await SupervisionMeeting.find({ superviseeId: req.profile._id })
      .sort({ date: order })
      .lean();
    res.json({ meetings });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Supervisor-only handlers
 * ------------------------------------------------------------------ */

async function createMeeting(req, res, next) {
  try {
    const date = parseDate(req.body?.date);
    if (!date) return res.status(400).json({ message: "A valid meeting date is required" });

    const durationMinutes = parseNumber(req.body?.durationMinutes, { min: 1, max: 1440 });
    if (durationMinutes === null) {
      return res.status(400).json({ message: "Duration must be between 1 and 1440 minutes" });
    }

    const format = req.body?.format;
    if (!["individual", "group"].includes(format)) {
      return res.status(400).json({ message: "Format must be individual or group" });
    }

    const meeting = await SupervisionMeeting.create({
      superviseeId: req.profile._id,
      date,
      durationMinutes,
      format,
      notes: req.body?.notes || "",
      createdBy: req.user._id,
    });

    res.status(201).json({ meeting });
  } catch (err) {
    next(err);
  }
}

async function updateMeeting(req, res, next) {
  try {
    const meeting = await SupervisionMeeting.findOne({
      _id: req.params.meetingId,
      superviseeId: req.profile._id,
    });
    if (!meeting) return res.status(404).json({ message: "Meeting not found" });

    if (req.body?.date !== undefined) {
      const date = parseDate(req.body.date);
      if (!date) return res.status(400).json({ message: "Invalid meeting date" });
      meeting.date = date;
    }

    if (req.body?.durationMinutes !== undefined) {
      const durationMinutes = parseNumber(req.body.durationMinutes, { min: 1, max: 1440 });
      if (durationMinutes === null) {
        return res.status(400).json({ message: "Duration must be between 1 and 1440 minutes" });
      }
      meeting.durationMinutes = durationMinutes;
    }

    if (req.body?.format !== undefined) {
      if (!["individual", "group"].includes(req.body.format)) {
        return res.status(400).json({ message: "Format must be individual or group" });
      }
      meeting.format = req.body.format;
    }

    if (req.body?.notes !== undefined) meeting.notes = String(req.body.notes);

    await meeting.save();
    res.json({ meeting });
  } catch (err) {
    next(err);
  }
}

async function deleteMeeting(req, res, next) {
  try {
    const result = await SupervisionMeeting.deleteOne({
      _id: req.params.meetingId,
      superviseeId: req.profile._id,
    });
    if (!result.deletedCount) return res.status(404).json({ message: "Meeting not found" });
    res.json({ message: "Meeting deleted" });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Assignments — optional. Every field may be left blank; only a wholly
 * empty assignment is refused, since it would show as a row of dashes.
 * ------------------------------------------------------------------ */

const ASSIGNMENT_LIMITS = { title: 200, description: 5000, response: 5000, feedback: 5000 };

/** "" clears the link; anything else must be http(s), so it can't be a
 *  javascript: URL rendered as a clickable link on the other person's screen. */
function parseLink(value) {
  const link = String(value ?? "").trim();
  if (!link) return "";
  try {
    const url = new URL(link);
    return ["http:", "https:"].includes(url.protocol) ? link : null;
  } catch {
    return null;
  }
}

/** Copies the supervisor-editable fields from the body onto `assignment`.
 *  Returns an error message, or null when everything present was valid. */
function applyAssignmentFields(assignment, body = {}) {
  for (const key of ["title", "description", "feedback"]) {
    if (body[key] === undefined) continue;
    const text = key === "title" ? String(body[key]).trim() : String(body[key]);
    if (text.length > ASSIGNMENT_LIMITS[key]) {
      return `${key[0].toUpperCase()}${key.slice(1)} is too long`;
    }
    assignment[key] = text;
  }

  if (body.dueDate !== undefined) {
    if (!body.dueDate) {
      assignment.dueDate = null;
    } else {
      const due = parseDate(body.dueDate);
      if (!due) return "Invalid due date";
      assignment.dueDate = due;
    }
  }

  if (body.link !== undefined) {
    const link = parseLink(body.link);
    if (link === null) return "The link must start with http:// or https://";
    assignment.link = link;
  }

  if (body.status !== undefined) {
    if (!ASSIGNMENT_STATUSES.includes(body.status)) return "Invalid status";
    assignment.status = body.status;
  }

  if (body.kind !== undefined) {
    if (!ASSIGNMENT_KINDS.includes(body.kind)) return "Invalid type";
    assignment.kind = body.kind;
  }

  // Optional 1-10 score; "" or null clears it.
  if (body.rating !== undefined) {
    if (body.rating === null || body.rating === "") {
      assignment.rating = null;
    } else {
      const rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
        return "Rating must be a whole number from 1 to 10";
      }
      assignment.rating = rating;
    }
  }

  // Per-skill ratings. When given, they replace the list, and the overall
  // rating becomes their average.
  if (body.skillRatings !== undefined) {
    const parsed = parseSkillRatings(body.skillRatings);
    if (typeof parsed === "string") return parsed;
    const hadSkills = assignment.skillRatings.length > 0;
    assignment.skillRatings = parsed;
    const scores = parsed.map((s) => s.rating).filter((r) => r != null);
    if (scores.length) {
      assignment.rating = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
    } else if (hadSkills) {
      // Every skill score was cleared.
      assignment.rating = null;
    }
    // Rated before skill ratings existed and no skill rated now: the old
    // overall score stays as it was.
  }

  return null;
}

const MAX_SKILLS = 20;
const SKILL_NAME_MAX = 100;
const SKILL_DETAILS_MAX = 2000;

/**
 * The skill ratings in a request body, checked. Returns the list to store
 * (only skills with a score or details), or an error message.
 * Default skills must be one of DEFAULT_SKILLS; custom skills need a name;
 * a name appears once (ignoring case); a score is a whole number 1-10.
 */
function parseSkillRatings(input) {
  if (!Array.isArray(input)) return "Skill ratings must be a list";
  if (input.length > MAX_SKILLS) return `Up to ${MAX_SKILLS} skills can be rated`;
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return "Invalid skill rating";
    const type = raw.type === "default" ? "default" : raw.type === "custom" ? "custom" : null;
    if (!type) return "Skill type must be default or custom";
    const name = String(raw.name ?? "").trim().replace(/\s+/g, " ");
    if (!name) return "Each custom skill needs a name";
    if (name.length > SKILL_NAME_MAX) return `Skill names can be up to ${SKILL_NAME_MAX} characters`;
    if (type === "default" && !DEFAULT_SKILLS.includes(name)) return `Unknown default skill: ${name}`;
    const key = name.toLowerCase();
    if (seen.has(key)) return `"${name}" is listed twice`;
    seen.add(key);

    let rating = null;
    if (raw.rating !== null && raw.rating !== undefined && raw.rating !== "") {
      rating = Number(raw.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
        return `Rating for "${name}" must be a whole number from 1 to 10`;
      }
    }
    const details = String(raw.details ?? "");
    if (details.length > SKILL_DETAILS_MAX) return `Details for "${name}" are too long`;

    if (rating != null || details.trim()) out.push({ name, type, rating, details });
  }
  return out;
}

/** What leaves the server: everything except where files sit on disk. */
function assignmentJSON(assignment) {
  const a = typeof assignment.toObject === "function" ? assignment.toObject() : assignment;
  return {
    ...a,
    attachments: (a.attachments || []).map(({ storedName, ...rest }) => rest),
  };
}

const isBlankAssignment = (a) =>
  !a.title && !a.description.trim() && !a.link && !a.attachments?.length;

async function findAssignment(req, res) {
  // Checked here so a malformed id is a 404, not a CastError 500.
  if (!mongoose.isValidObjectId(req.params.assignmentId)) {
    res.status(404).json({ message: "Assignment not found" });
    return null;
  }
  const assignment = await SupervisionAssignment.findOne({
    _id: req.params.assignmentId,
    superviseeId: req.profile._id,
  });
  if (!assignment) res.status(404).json({ message: "Assignment not found" });
  return assignment;
}

async function listAssignments(req, res, next) {
  try {
    const assignments = await SupervisionAssignment.find({ superviseeId: req.profile._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ assignments: assignments.map(assignmentJSON) });
  } catch (err) {
    next(err);
  }
}

async function createAssignment(req, res, next) {
  try {
    const assignment = new SupervisionAssignment({
      superviseeId: req.profile._id,
      createdBy: req.user._id,
    });
    const error = applyAssignmentFields(assignment, req.body);
    if (error) return res.status(400).json({ message: error });
    if (isBlankAssignment(assignment)) {
      return res.status(400).json({ message: "Add a title, a description or a link" });
    }

    await assignment.save();
    res.status(201).json({ assignment: assignmentJSON(assignment) });
  } catch (err) {
    next(err);
  }
}

async function updateAssignment(req, res, next) {
  try {
    const assignment = await findAssignment(req, res);
    if (!assignment) return;

    const error = applyAssignmentFields(assignment, req.body);
    if (error) return res.status(400).json({ message: error });
    if (isBlankAssignment(assignment)) {
      return res.status(400).json({ message: "Add a title, a description or a link" });
    }

    await assignment.save();
    res.json({ assignment: assignmentJSON(assignment) });
  } catch (err) {
    next(err);
  }
}

async function deleteAssignment(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.assignmentId)) {
      return res.status(404).json({ message: "Assignment not found" });
    }
    const assignment = await SupervisionAssignment.findOneAndDelete({
      _id: req.params.assignmentId,
      superviseeId: req.profile._id,
    });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    // Its files go with it; a file nothing points at can never be served.
    assignment.attachments.forEach((file) => removeStoredFile(file.storedName));
    res.json({ message: "Assignment deleted" });
  } catch (err) {
    next(err);
  }
}

/**
 * The supervisee's half: progress and a response, nothing else. Title, due
 * date and feedback are the supervisor's, so they are ignored if sent, and
 * "completed" is her sign-off — a supervisee can't award it to themselves,
 * nor reopen work she has already signed off.
 */
async function respondToAssignment(req, res, next) {
  try {
    const assignment = await findAssignment(req, res);
    if (!assignment) return;

    if (req.body?.status !== undefined) {
      if (!SUPERVISEE_STATUSES.includes(req.body.status)) {
        return res.status(400).json({ message: "Invalid status" });
      }
      if (assignment.status === "completed") {
        return res
          .status(400)
          .json({ message: "Your supervisor has marked this complete" });
      }
      assignment.status = req.body.status;
    }

    if (req.body?.response !== undefined) {
      const response = String(req.body.response);
      if (response.length > ASSIGNMENT_LIMITS.response) {
        return res.status(400).json({ message: "Response is too long" });
      }
      assignment.response = response;
    }

    await assignment.save();
    res.json({ assignment: assignmentJSON(assignment) });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Assignment attachments — articles, worksheets, images
 *
 * Kept in private-uploads/, NOT uploads/: server.js serves uploads/ to
 * anyone with the URL, while these go out only through the routes below,
 * after the same scope check as the assignment they belong to.
 * ------------------------------------------------------------------ */

const ATTACHMENT_DIR = path.join(__dirname, "..", "private-uploads", "assignments");
fs.mkdirSync(ATTACHMENT_DIR, { recursive: true });

const MAX_ATTACHMENT_MB = 25;
const MAX_ATTACHMENTS_PER_ASSIGNMENT = 20;
// Documents and pictures only. No HTML/SVG/scripts: anything a browser
// would run must never be served back from our own domain.
const ATTACHMENT_TYPES = new Set([
  ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".txt", ".rtf", ".odt",
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic",
]);
// Opened in the browser tab rather than downloaded.
const INLINE_TYPES = new Set([".pdf", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".txt"]);

const storedPath = (storedName) => path.join(ATTACHMENT_DIR, path.basename(storedName));

function removeStoredFile(storedName) {
  fs.unlink(storedPath(storedName), (err) => {
    if (err && err.code !== "ENOENT") console.error("[ATTACHMENT] delete failed:", err.message);
  });
}

const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: ATTACHMENT_DIR,
    filename: (req, file, cb) =>
      cb(null, `${crypto.randomBytes(16).toString("hex")}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_ATTACHMENT_MB * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => {
    const ok = ATTACHMENT_TYPES.has(path.extname(file.originalname).toLowerCase());
    cb(ok ? null : new Error("UNSUPPORTED_TYPE"), ok);
  },
}).array("files", 10);

/** Multer's errors become readable 400s instead of a 500. */
function receiveAttachments(req, res, next) {
  attachmentUpload(req, res, (err) => {
    if (!err) return next();
    (req.files || []).forEach((f) => removeStoredFile(f.filename));
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: `Each file must be under ${MAX_ATTACHMENT_MB} MB` });
    }
    if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(400).json({ message: "Upload up to 10 files at a time" });
    }
    if (err.message === "UNSUPPORTED_TYPE") {
      return res.status(400).json({
        message: "Only PDF, Word, PowerPoint, Excel, text and image files can be attached",
      });
    }
    return next(err);
  });
}

async function addAttachments(req, res, next) {
  const uploaded = req.files || [];
  try {
    if (!uploaded.length) return res.status(400).json({ message: "Choose a file to attach" });

    const assignment = await findAssignment(req, res);
    if (!assignment) {
      uploaded.forEach((f) => removeStoredFile(f.filename));
      return;
    }
    if (assignment.attachments.length + uploaded.length > MAX_ATTACHMENTS_PER_ASSIGNMENT) {
      uploaded.forEach((f) => removeStoredFile(f.filename));
      return res.status(400).json({
        message: `An assignment can hold up to ${MAX_ATTACHMENTS_PER_ASSIGNMENT} files`,
      });
    }

    for (const file of uploaded) {
      assignment.attachments.push({
        // Browsers send UTF-8 names that multer reads as latin1.
        originalName: Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 200),
        storedName: file.filename,
        mimeType: file.mimetype,
        size: file.size,
        uploadedBy: req.user._id,
      });
    }
    await assignment.save();
    res.status(201).json({ assignment: assignmentJSON(assignment) });
  } catch (err) {
    uploaded.forEach((f) => removeStoredFile(f.filename));
    next(err);
  }
}

function findAttachment(assignment, attachmentId) {
  if (!mongoose.isValidObjectId(attachmentId)) return null;
  return assignment.attachments.id(attachmentId) || null;
}

async function downloadAttachment(req, res, next) {
  try {
    const assignment = await findAssignment(req, res);
    if (!assignment) return;
    const file = findAttachment(assignment, req.params.attachmentId);
    if (!file) return res.status(404).json({ message: "File not found" });

    const fullPath = storedPath(file.storedName);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ message: "File not found" });

    const ext = path.extname(file.storedName).toLowerCase();
    const disposition = INLINE_TYPES.has(ext) ? "inline" : "attachment";
    res.set({
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
}

async function deleteAttachment(req, res, next) {
  try {
    const assignment = await findAssignment(req, res);
    if (!assignment) return;
    const file = findAttachment(assignment, req.params.attachmentId);
    if (!file) return res.status(404).json({ message: "File not found" });

    const { storedName } = file;
    file.deleteOne();
    await assignment.save();
    removeStoredFile(storedName);
    res.json({ assignment: assignmentJSON(assignment) });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Supervisee payments — the supervisor's paid / unpaid record per month
 * ------------------------------------------------------------------ */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const monthLabel = (key) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const currentMonthKey = () => new Date().toISOString().slice(0, 7);

/** A real month, and not absurdly far ahead (a typo, not a prepayment). */
function parseMonth(value) {
  const month = String(value || "");
  if (!MONTH_RE.test(month)) return null;
  const [y, m] = month.split("-").map(Number);
  const now = new Date();
  const ahead = (y - now.getUTCFullYear()) * 12 + (m - 1 - now.getUTCMonth());
  return ahead > 12 ? null : month;
}

async function listPayments(req, res, next) {
  try {
    const payments = await SupervisionPayment.find({ superviseeId: req.profile._id })
      .sort({ month: -1 })
      .lean();
    res.json({ payments, currentMonth: currentMonthKey() });
  } catch (err) {
    next(err);
  }
}

/**
 * A supervisee sees no payments while their supervisor's plan lacks payment
 * tracking. An empty list rather than an error: the dashboard simply hides
 * the section, and the records are back when the supervisor upgrades.
 */
async function hidePaymentsUnlessTracked(req, res, next) {
  try {
    const supervisor = await User.findById(req.profile.supervisorId).select(
      "email supervisionPlan",
    );
    if (!supervisor || !can(supervisor, "payment_tracking", await planContextFor(supervisor._id))) {
      return res.json({ payments: [], currentMonth: currentMonthKey() });
    }
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * The supervisee's records as one CSV download. Reading only, so it stays
 * open while the supervisor's pass has ended; private notes only for the
 * supervisor.
 */
async function exportRecords(req, res, next) {
  try {
    const includePrivate = !req.readOnlyViewer && isSupervisor(req);
    const { csv, name } = await buildSuperviseeCsv(req.profile, { includePrivate });
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="${exportFileName(name)}"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
}

/** Emails the supervisee about one unpaid month; records when it went. */
async function remindAboutPayment(req, payment) {
  const supervisee = await User.findById(req.profile.userId).select("name email").lean();
  if (!supervisee?.email) return false;
  const sent = await sendPaymentReminder({
    supervisee,
    supervisor: { name: req.user.name, email: req.user.email },
    monthLabel: monthLabel(payment.month),
    amount: payment.amount,
  });
  if (sent) {
    payment.reminderSentAt = new Date();
    await payment.save();
  }
  return sent;
}

/**
 * Set one month to paid or unpaid. Turning a month red emails the supervisee
 * a reminder straight away (unless `notify: false`); re-saving a month that
 * was already unpaid does not, so editing the amount doesn't spam them.
 */
async function setPayment(req, res, next) {
  try {
    const month = parseMonth(req.params.month);
    if (!month) return res.status(400).json({ message: "Invalid month" });

    const { status } = req.body || {};
    if (!["paid", "unpaid"].includes(status)) {
      return res.status(400).json({ message: "Status must be paid or unpaid" });
    }

    let payment = await SupervisionPayment.findOne({ superviseeId: req.profile._id, month });
    const wasUnpaid = payment?.status === "unpaid";
    if (!payment) payment = new SupervisionPayment({ superviseeId: req.profile._id, month });

    payment.status = status;
    if (req.body.amount !== undefined) payment.amount = String(req.body.amount).slice(0, 50);
    if (req.body.note !== undefined) payment.note = String(req.body.note).slice(0, 500);
    payment.updatedBy = req.user._id;
    await payment.save();

    let emailSent = null;
    if (status === "unpaid" && !wasUnpaid && req.body.notify !== false) {
      emailSent = await remindAboutPayment(req, payment);
    }
    res.json({ payment, emailSent });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: "Please try again" });
    next(err);
  }
}

async function sendPaymentReminderNow(req, res, next) {
  try {
    const month = parseMonth(req.params.month);
    if (!month) return res.status(400).json({ message: "Invalid month" });
    const payment = await SupervisionPayment.findOne({ superviseeId: req.profile._id, month });
    if (!payment || payment.status !== "unpaid") {
      return res.status(400).json({ message: "Only an unpaid month can be reminded" });
    }
    const emailSent = await remindAboutPayment(req, payment);
    if (!emailSent) return res.status(502).json({ message: "The reminder email could not be sent" });
    res.json({ payment, emailSent });
  } catch (err) {
    next(err);
  }
}

async function clearPayment(req, res, next) {
  try {
    const month = parseMonth(req.params.month);
    if (!month) return res.status(400).json({ message: "Invalid month" });
    await SupervisionPayment.deleteOne({ superviseeId: req.profile._id, month });
    res.json({ message: "Cleared" });
  } catch (err) {
    next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Read-only sharing — e.g. the supervisor's own supervisor
 *
 * A share is (supervisorId, email). Anyone signed in with that email gets
 * GET access to every one of that supervisor's supervisees, through the
 * /shared/:supervisorId/... routes below and nothing else: there are no
 * write routes under /shared, so "read-only" is structural, not a flag.
 * ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SHARES = 20;

async function listShares(req, res, next) {
  try {
    const shares = await SupervisionShare.find({ supervisorId: req.user._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ shares });
  } catch (err) {
    next(err);
  }
}

async function createShare(req, res, next) {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ message: "Enter a valid email" });
    if (email === String(req.user.email || "").toLowerCase()) {
      return res.status(400).json({ message: "That's your own email" });
    }
    if ((await SupervisionShare.countDocuments({ supervisorId: req.user._id })) >= MAX_SHARES) {
      return res.status(400).json({ message: `You can share with up to ${MAX_SHARES} people` });
    }

    const share = await SupervisionShare.create({ supervisorId: req.user._id, email });
    const emailSent = await sendShareInvite({
      email,
      supervisor: { name: req.user.name, email: req.user.email },
    });
    res.status(201).json({ share, emailSent });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: "Already shared with that email" });
    }
    next(err);
  }
}

async function deleteShare(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.shareId)) {
      return res.status(404).json({ message: "Not found" });
    }
    const result = await SupervisionShare.deleteOne({
      _id: req.params.shareId,
      supervisorId: req.user._id,
    });
    if (!result.deletedCount) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Access removed" });
  } catch (err) {
    next(err);
  }
}

/** Supervisors who have shared with the signed-in email. */
async function listSharedWithMe(req, res, next) {
  try {
    const shares = await SupervisionShare.find({
      email: String(req.user.email || "").toLowerCase(),
    }).lean();
    const supervisors = await User.find({ _id: { $in: shares.map((s) => s.supervisorId) } })
      .select("name email pfp supervisionPlan")
      .lean();
    const contexts = await Promise.all(supervisors.map((u) => planContextFor(u._id)));
    res.json({
      supervisors: supervisors.map((u, i) => ({
        _id: u._id,
        name: u.name,
        email: u.email,
        pfp: u.pfp,
        // Open while the owner's plan includes sharing, ended pass or not.
        available: can(u, "view_only_sharing", contexts[i]),
      })),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Gate for every /shared/:supervisorId route: the caller's email must hold a
 * share from that supervisor, and the supervisor's plan must include
 * view-only sharing. An ended pass doesn't close it — viewers keep read
 * access, as the owner does (§4.4). Sets
 * `req.readOnlyViewer` so shared handlers never treat the viewer as the
 * supervisor (private notes stay private).
 */
async function ensureViewer(req, res, next) {
  try {
    const { supervisorId } = req.params;
    const deny = () => res.status(404).json({ message: "Nothing has been shared with you here" });
    if (!mongoose.isValidObjectId(supervisorId)) return deny();

    const share = await SupervisionShare.exists({
      supervisorId,
      email: String(req.user.email || "").toLowerCase(),
    });
    if (!share) return deny();

    const supervisor = await User.findById(supervisorId).select(
      "name email supervisionPlan portalRole",
    );
    if (!supervisor || supervisor.portalRole !== "supervisor") return deny();
    if (!can(supervisor, "view_only_sharing", await planContextFor(supervisor._id))) {
      return res.status(403).json({ message: "This shared portal isn't available right now" });
    }

    req.readOnlyViewer = true;
    req.sharedSupervisor = supervisor;
    next();
  } catch (err) {
    next(err);
  }
}

/** Like scopeFromParam, but scoped to the sharing supervisor, not the caller. */
async function scopeFromShare(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
    const profile = await SuperviseeProfile.findOne({
      _id: req.params.id,
      supervisorId: req.sharedSupervisor._id,
    });
    if (!profile) return notFound(res);
    req.profile = profile;
    next();
  } catch (err) {
    next(err);
  }
}

/** The shared roster: same totals as the supervisor's list, no private notes. */
async function listSharedSupervisees(req, res, next) {
  try {
    const profiles = await SuperviseeProfile.find({
      supervisorId: req.sharedSupervisor._id,
    }).sort({ createdAt: -1 });
    const rows = await Promise.all(
      profiles.map(async (profile) => {
        const [refs, summary] = await Promise.all([loadRefs(profile), buildSummary(profile)]);
        return { ...profile.toSuperviseeJSON(refs), summary };
      }),
    );
    res.json({
      supervisor: { _id: req.sharedSupervisor._id, name: req.sharedSupervisor.name },
      supervisees: rows,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * A temporary password for an account the supervisor creates. Random from
 * crypto, not Math.random, and drawn from an alphabet with no 0/O/1/l so it
 * survives being read down the phone.
 */
function generateTempPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(crypto.randomBytes(12), (b) => alphabet[b % alphabet.length]).join("");
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------------ *
 * Plans — what the pricing page shows and what checkout will do
 * ------------------------------------------------------------------ */

/** Public: plans, prices and savings, all from Config/plans.js. */
router.get("/plans", (req, res) => {
  const prices = pricesEur();
  const plans = PLAN_ORDER.filter((key) => key !== "clinic" || showClinicPlan()).map((key) => {
    const max = LIMITS[key]?.max_active_supervisees;
    return {
      key,
      name: PLAN_NAMES[key],
      checkout: PURCHASABLE.includes(key) ? "payfast" : key === "supervisee" ? "invite" : "manual",
      featured: key === "professional",
      prices: prices[key]
        ? Object.fromEntries(
            Object.entries(PERIOD_DAYS).map(([period, days]) => [
              period,
              { priceEur: prices[key][period], days },
            ]),
          )
        : null,
      yearly: prices[key] ? yearlySavings(key) : null,
      // null means unlimited (JSON has no Infinity).
      maxActiveSupervisees: max === undefined ? null : Number.isFinite(max) ? max : null,
      // Supervisor logins; null when set per customer (Custom) or not a supervisor plan.
      seatLimit: LIMITS[key]?.seat_limit ?? null,
    };
  });
  res.json({ plans, showClinicPlan: showClinicPlan() });
});

/**
 * What buying a pass would do for the signed-in user — renewal, change or
 * new, the days credited and the new end date — shown before payment
 * (§4.3). Nothing is changed.
 */
router.get("/plans/quote", ensureAuth, async (req, res, next) => {
  try {
    const pass = parseCheckoutItemId(`plan:${req.query.plan}:${req.query.period}`);
    if (!pass) return res.status(400).json({ message: "Choose a plan and a period" });

    const quoted = await quote(req.user, pass);
    if (!quoted.ok) return res.status(quoted.status).json({ message: quoted.message });

    res.json({
      itemId: checkoutItemId(pass.planKey, pass.period),
      planKey: pass.planKey,
      planName: PLAN_NAMES[pass.planKey],
      period: pass.period,
      priceEur: pass.priceEur,
      days: pass.days,
      kind: quoted.kind,
      creditedDays: quoted.creditedDays,
      expiresAt: quoted.expiresAt,
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Supervisee routes — no id in the path, scope comes from the session
 * ------------------------------------------------------------------ */

router.get("/me", ensureAuth, ensureSupervisee, scopeFromSession, getDashboard);
router.get("/me/progress", ensureAuth, ensureSupervisee, scopeFromSession, getProgress);
router.get("/me/export.csv", ensureAuth, ensureSupervisee, scopeFromSession, exportRecords);
router.get("/me/hours", ensureAuth, ensureSupervisee, scopeFromSession, listHours);
// An archived supervisee keeps read access but no longer logs, or archiving
// would be a way round the plan's supervisee limit.
function rejectArchived(req, res, next) {
  if (req.profile.archivedAt) {
    return res
      .status(403)
      .json({
        message:
          "Your supervisor has archived your record. You can still view your records. Contact your supervisor if this is a mistake.",
      });
  }
  return next();
}

// Logging pauses while the supervisor's pass has ended (§4.4).
const superviseeLogging = [
  ensureAuth,
  ensureSupervisee,
  scopeFromSession,
  rejectArchived,
  requireSupervisorActive,
];
router.post("/me/hours", ...superviseeLogging, createHours);
router.patch("/me/hours/:entryId", ...superviseeLogging, updateHours);
router.delete("/me/hours/:entryId", ...superviseeLogging, deleteHours);

// Read-only: supervision hours are the supervisor's record of contact time.
router.get("/me/meetings", ensureAuth, ensureSupervisee, scopeFromSession, listMeetings);

// Assignments: read, plus progress and a response — never the brief itself.
router.get("/me/assignments", ensureAuth, ensureSupervisee, scopeFromSession, listAssignments);
router.patch(
  "/me/assignments/:assignmentId",
  ensureAuth,
  ensureSupervisee,
  scopeFromSession,
  // Replies pause with hour logging while the supervisor's pass has ended.
  requireSupervisorActive,
  respondToAssignment,
);

/* ------------------------------------------------------------------ *
 * Supervisor routes
 * ------------------------------------------------------------------ */

/** The supervisor's roster, each row carrying the totals for the list view. */
router.get("/supervisees", ensureAuth, ensureSupervisor, async (req, res, next) => {
  try {
    const profiles = await SuperviseeProfile.find({ supervisorId: req.user._id }).sort({
      createdAt: -1,
    });

    // This month's payment and any unpaid months, for the green/red marker.
    // Left empty on plans without payment tracking; the records are kept.
    const month = currentMonthKey();
    const payments = can(req.user, "payment_tracking", await planContextFor(req.user._id))
      ? await SupervisionPayment.find({
          superviseeId: { $in: profiles.map((p) => p._id) },
          $or: [{ month }, { status: "unpaid" }],
        })
          .select("superviseeId month status")
          .lean()
      : [];

    const rows = await Promise.all(
      profiles.map(async (profile) => {
        const [refs, summary] = await Promise.all([loadRefs(profile), buildSummary(profile)]);
        const mine = payments.filter((p) => String(p.superviseeId) === String(profile._id));
        return {
          ...profile.toSupervisorJSON(refs),
          summary,
          payment: {
            thisMonth: mine.find((p) => p.month === month)?.status || null,
            unpaidMonths: mine.filter((p) => p.status === "unpaid").map((p) => p.month).sort(),
          },
        };
      }),
    );

    res.json({ supervisees: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * Every supervisee's records (archived ones too) in one CSV. Reading only,
 * so it stays open while the supervisor's pass has ended.
 */
router.get("/export.csv", ensureAuth, ensureSupervisor, async (req, res, next) => {
  try {
    const profiles = await SuperviseeProfile.find({ supervisorId: req.user._id });
    const { csv } = await buildSupervisorCsv(profiles);
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="${exportFileName("all-supervisees")}"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/**
 * Create a supervisee. There is no self-registration: this route is the only
 * place a portalRole of "supervisee" is ever granted.
 *
 * An email already on the site (a training customer, say) is linked rather
 * than rejected — they keep their password and their purchases and simply
 * gain the portal. Only a genuinely new account gets a generated password.
 */
router.post("/supervisees", ensureAuth, ensureSupervisor, requireActivePass, requireSlot, async (req, res, next) => {
  try {
    const name = (req.body?.name || "").trim();
    const email = (req.body?.email || "").trim().toLowerCase();

    if (!name) return res.status(400).json({ message: "Name is required" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "A valid email is required" });
    }

    const board = await SupervisionBoard.findById(req.body?.boardId);
    if (!board) return res.status(400).json({ message: "Select a certifying board" });

    const requiredTotalHours = parseNumber(req.body?.requiredTotalHours, { min: 0, max: 100000 });
    if (requiredTotalHours === null) {
      return res.status(400).json({ message: "Required total hours must be a positive number" });
    }

    const supervisionStartDate = parseDate(req.body?.supervisionStartDate);
    if (!supervisionStartDate) {
      return res.status(400).json({ message: "A valid supervision start date is required" });
    }

    // Case-insensitive so an account registered as "Foo@Bar.com" is linked
    // rather than duplicated into a second login that the unique index on a
    // lowercased email would happily let through.
    let user = await User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, "i") });
    let tempPassword = null;

    if (user) {
      // An account that already exists is never changed or linked here: its
      // owner gets an invitation and decides (SupervisionInvite, the
      // /invites routes below). The answer is the same whatever kind of
      // account it is, so this form can't be used to learn who is a
      // supervisor or an admin; an account that can't be a supervisee is
      // refused when its owner tries to accept.
      if (String(user._id) === String(req.user._id)) {
        return res.status(400).json({ message: "You can't add your own account" });
      }
      const mine = await SuperviseeProfile.exists({ userId: user._id, supervisorId: req.user._id });
      if (mine) return res.status(409).json({ message: "That person is already your supervisee" });
      return inviteExistingAccount(req, res, { user, name, email, board, requiredTotalHours, supervisionStartDate });
    } else {
      tempPassword = generateTempPassword();
      user = await User.create({
        name,
        email,
        password: await bcrypt.hash(tempPassword, 10),
        portalRole: "supervisee",
        mustChangePassword: true,
        createdBySupervisorId: req.user._id,
      });
    }

    const profile = await SuperviseeProfile.create({
      userId: user._id,
      // The creating supervisor, from the session — never a field anyone sends.
      supervisorId: req.user._id,
      boardId: board._id,
      requiredTotalHours,
      supervisionRatio: (req.body?.supervisionRatio || board.defaultRatio || "").trim(),
      supervisionStartDate,
      contactPhone: (req.body?.contactPhone || "").trim(),
      supervisorNotes: req.body?.supervisorNotes || "",
    });

    // Welcome email with their login details. The account already exists by
    // now, so a failed send is reported, not fatal: the temporary password
    // is still shown on the supervisor's screen as the fallback.
    const inviteEmailSent = await sendSuperviseeInvite({
      supervisee: { name: user.name || name, email: user.email },
      supervisor: { name: req.user.name, email: req.user.email },
      tempPassword,
    });

    res.status(201).json({
      supervisee: profile.toSupervisorJSON({ user, board }),
      // Shown once, at creation. Only the hash is stored, so if she loses it
      // the way back is a reset, not a lookup.
      tempPassword,
      linkedExistingAccount: !tempPassword,
      inviteEmailSent,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: "That person is already a supervisee" });
    }
    next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Invitations for accounts that already exist
 *
 * "Add supervisee" with the email of an existing account sends its owner an
 * invitation instead of linking it. Accepting needs that account signed in;
 * until then the supervisor sees only the email they typed, marked pending.
 * The token travels in the body (never a URL the server logs) and only its
 * SHA-256 is stored.
 * ------------------------------------------------------------------ */

const hashInviteToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const INVITE_GONE = "This invitation is no longer valid. Ask your supervisor to send a new one.";

async function inviteExistingAccount(req, res, { user, name, email, board, requiredTotalHours, supervisionStartDate }) {
  // A new invite replaces any earlier one from this supervisor to this account.
  await SupervisionInvite.updateMany(
    { supervisorId: req.user._id, userId: user._id, status: "pending" },
    { $set: { status: "cancelled", respondedAt: new Date() } },
  );
  const token = crypto.randomBytes(32).toString("base64url");
  const invite = await SupervisionInvite.create({
    supervisorId: req.user._id,
    userId: user._id,
    email: user.email,
    tokenHash: hashInviteToken(token),
    expiresAt: new Date(Date.now() + SupervisionInvite.INVITE_DAYS * 24 * 60 * 60 * 1000),
    profile: {
      name,
      boardId: board._id,
      requiredTotalHours,
      supervisionRatio: (req.body?.supervisionRatio || board.defaultRatio || "").trim(),
      supervisionStartDate,
      contactPhone: (req.body?.contactPhone || "").trim(),
      supervisorNotes: req.body?.supervisorNotes || "",
    },
  });
  const inviteEmailSent = await sendSuperviseeLinkInvite({
    // The name the supervisor typed, not the account's own.
    supervisee: { name, email: user.email },
    supervisor: { name: req.user.name, email: req.user.email },
    token,
    expiresAt: invite.expiresAt,
  });
  console.log(`[SUPERVISION] supervisor ${req.user._id} invited an existing account (invite ${invite._id})`);
  return res.status(202).json({
    invitePending: true,
    invite: invite.toSupervisorJSON(),
    inviteEmailSent,
    tempPassword: null,
    linkedExistingAccount: false,
    email,
  });
}

/** The open invite this token names, for the signed-in account only. */
async function openInviteFor(req) {
  const token = req.body?.token;
  if (typeof token !== "string" || !INVITE_TOKEN_RE.test(token)) return null;
  const invite = await SupervisionInvite.findOne({ tokenHash: hashInviteToken(token) });
  if (!invite || !invite.isOpen()) return null;
  if (String(invite.userId) !== String(req.user._id)) {
    // A real token used from another account: someone forwarded or stole it.
    securityLog("supervision_invite_wrong_account", req, { inviteId: String(invite._id) });
    return null;
  }
  return invite;
}

/** Supervisor's free slots and active plan, checked again at acceptance. */
async function supervisorCanTake(supervisor) {
  const ctx = await planContextFor(supervisor._id);
  if (!canWrite(supervisor, ctx)) return false;
  const max = limit(supervisor, "max_active_supervisees", ctx);
  if (!Number.isFinite(max)) return true;
  const active = await SuperviseeProfile.countDocuments({ supervisorId: supervisor._id, archivedAt: null });
  return active < max;
}

// The invitee, signed in: who is asking, before choosing.
router.post("/invites/view", ensureAuth, async (req, res, next) => {
  try {
    const invite = await openInviteFor(req);
    if (!invite) return res.status(404).json({ message: INVITE_GONE });
    const supervisor = await User.findById(invite.supervisorId).select("name email").lean();
    if (!supervisor) return res.status(404).json({ message: INVITE_GONE });
    res.json({
      supervisor: { name: supervisor.name || "", email: supervisor.email },
      expiresAt: invite.expiresAt,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/invites/accept", ensureAuth, async (req, res, next) => {
  try {
    const invite = await openInviteFor(req);
    if (!invite) return res.status(404).json({ message: INVITE_GONE });

    const me = await User.findById(req.user._id);
    if (!me || me.siteAdmin || me.portalRole === "supervisor") {
      return res.status(409).json({ message: "This account can't be added as a supervisee." });
    }
    if (await SuperviseeProfile.exists({ userId: me._id })) {
      return res.status(409).json({ message: "Your account is already linked to a supervisor." });
    }
    const supervisor = await User.findById(invite.supervisorId);
    if (!supervisor || supervisor.portalRole !== "supervisor") {
      return res.status(404).json({ message: INVITE_GONE });
    }
    if (!(await supervisorCanTake(supervisor))) {
      return res.status(409).json({
        message: "Your supervisor can't add supervisees right now. Ask them to check their plan, then try again.",
      });
    }
    if (!(await SupervisionBoard.exists({ _id: invite.profile.boardId }))) {
      return res.status(404).json({ message: INVITE_GONE });
    }

    // Claim it first, so the same link can't be accepted twice at once.
    const claimed = await SupervisionInvite.findOneAndUpdate(
      { _id: invite._id, status: "pending", expiresAt: { $gt: new Date() } },
      { $set: { status: "accepted", respondedAt: new Date() } },
      { new: true },
    );
    if (!claimed) return res.status(404).json({ message: INVITE_GONE });

    let profile;
    try {
      profile = await SuperviseeProfile.create({
        userId: me._id,
        supervisorId: supervisor._id,
        boardId: invite.profile.boardId,
        requiredTotalHours: invite.profile.requiredTotalHours,
        supervisionRatio: invite.profile.supervisionRatio,
        supervisionStartDate: invite.profile.supervisionStartDate,
        contactPhone: invite.profile.contactPhone,
        supervisorNotes: invite.profile.supervisorNotes,
      });
    } catch (err) {
      await SupervisionInvite.updateOne({ _id: invite._id }, { $set: { status: "pending", respondedAt: null } });
      if (err?.code === 11000) {
        return res.status(409).json({ message: "Your account is already linked to a supervisor." });
      }
      throw err;
    }
    // Only ever from no role to supervisee; never touches another role.
    await User.updateOne({ _id: me._id, portalRole: { $in: [null, "supervisee"] } }, { $set: { portalRole: "supervisee" } });
    console.log(`[SUPERVISION] user ${me._id} accepted invite ${invite._id} (supervisor ${supervisor._id})`);
    res.json({ message: "You're now linked to your supervisor.", superviseeId: String(profile._id) });
  } catch (err) {
    next(err);
  }
});

router.post("/invites/decline", ensureAuth, async (req, res, next) => {
  try {
    const invite = await openInviteFor(req);
    if (!invite) return res.status(404).json({ message: INVITE_GONE });
    await SupervisionInvite.updateOne(
      { _id: invite._id, status: "pending" },
      { $set: { status: "declined", respondedAt: new Date() } },
    );
    res.json({ message: "Invitation declined." });
  } catch (err) {
    next(err);
  }
});

// The supervisor's own invitations that are still waiting.
router.get("/invites", ensureAuth, ensureSupervisor, async (req, res, next) => {
  try {
    const invites = await SupervisionInvite.find({
      supervisorId: req.user._id,
      status: "pending",
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });
    res.json({ invites: invites.map((i) => i.toSupervisorJSON()) });
  } catch (err) {
    next(err);
  }
});

router.delete("/invites/:inviteId", ensureAuth, ensureSupervisor, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.inviteId)) return res.status(404).json({ message: "Invitation not found" });
    const result = await SupervisionInvite.updateOne(
      { _id: req.params.inviteId, supervisorId: req.user._id, status: "pending" },
      { $set: { status: "cancelled", respondedAt: new Date() } },
    );
    if (!result.matchedCount) return res.status(404).json({ message: "Invitation not found" });
    res.json({ message: "Invitation cancelled" });
  } catch (err) {
    next(err);
  }
});

router.get("/supervisees/:id", ensureAuth, ensureSupervisor, scopeFromParam, getDashboard);
router.get(
  "/supervisees/:id/progress",
  ensureAuth,
  ensureSupervisor,
  scopeFromParam,
  getProgress,
);
router.get(
  "/supervisees/:id/export.csv",
  ensureAuth,
  ensureSupervisor,
  scopeFromParam,
  exportRecords,
);

router.patch(
  "/supervisees/:id",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  async (req, res, next) => {
    try {
      const profile = req.profile;

      if (req.body?.boardId !== undefined) {
        const board = await SupervisionBoard.findById(req.body.boardId);
        if (!board) return res.status(400).json({ message: "Unknown board" });
        profile.boardId = board._id;
      }

      if (req.body?.requiredTotalHours !== undefined) {
        const hours = parseNumber(req.body.requiredTotalHours, { min: 0, max: 100000 });
        if (hours === null) {
          return res
            .status(400)
            .json({ message: "Required total hours must be a positive number" });
        }
        profile.requiredTotalHours = hours;
      }

      if (req.body?.supervisionStartDate !== undefined) {
        const date = parseDate(req.body.supervisionStartDate);
        if (!date) return res.status(400).json({ message: "Invalid start date" });
        profile.supervisionStartDate = date;
      }

      if (req.body?.status !== undefined) {
        if (!["active", "paused", "completed"].includes(req.body.status)) {
          return res.status(400).json({ message: "Invalid status" });
        }
        profile.status = req.body.status;
      }

      if (req.body?.supervisionRatio !== undefined) {
        profile.supervisionRatio = String(req.body.supervisionRatio).trim();
      }
      if (req.body?.contactPhone !== undefined) {
        profile.contactPhone = String(req.body.contactPhone).trim();
      }
      if (req.body?.supervisorNotes !== undefined) {
        profile.supervisorNotes = String(req.body.supervisorNotes);
      }

      await profile.save();
      const refs = await loadRefs(profile);
      res.json({ supervisee: profile.toSupervisorJSON(refs) });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Remove a supervisee and their whole supervision record: hours, meetings,
 * assignments (and their files on disk) and payments. Irreversible.
 *
 * Their site login is kept on purpose: the same account may be a customer
 * with purchases, so it only loses the portal (portalRole cleared). Adding
 * the same email again later links that account to a fresh record.
 */
router.delete("/supervisees/:id", ensureAuth, ensureSupervisor, requireActivePass, scopeFromParam, async (req, res, next) => {
  try {
    const profile = req.profile;
    const assignments = await SupervisionAssignment.find({ superviseeId: profile._id })
      .select("attachments.storedName")
      .lean();

    await Promise.all([
      WorkHoursEntry.deleteMany({ superviseeId: profile._id }),
      SupervisionMeeting.deleteMany({ superviseeId: profile._id }),
      SupervisionAssignment.deleteMany({ superviseeId: profile._id }),
      SupervisionPayment.deleteMany({ superviseeId: profile._id }),
    ]);
    assignments.forEach((a) => (a.attachments || []).forEach((f) => removeStoredFile(f.storedName)));

    await SuperviseeProfile.deleteOne({ _id: profile._id });
    // Only demote a supervisee login; never touch any other role.
    await User.updateOne(
      { _id: profile.userId, portalRole: "supervisee" },
      { $set: { portalRole: null } },
    );

    console.log(`[SUPERVISION] supervisor ${req.user._id} deleted supervisee ${profile._id}`);
    res.json({ message: "Supervisee deleted" });
  } catch (err) {
    next(err);
  }
});

/**
 * Archive frees a slot on a plan with a supervisee limit (§4.5). Nothing is
 * deleted: the supervisee keeps their login and can still view every record.
 */
router.post(
  "/supervisees/:id/archive",
  ensureAuth,
  ensureSupervisor,
  // Allowed while read-only, so a lapsed supervisor can get down to a
  // smaller plan's limit before renewing on it. Restore is not.
  scopeFromParam,
  async (req, res, next) => {
    try {
      const profile = req.profile;
      if (!profile.archivedAt) {
        profile.archivedAt = new Date();
        await profile.save();
      }
      res.json({ supervisee: profile.toSupervisorJSON(await loadRefs(profile)) });
    } catch (err) {
      next(err);
    }
  },
);

/** Restore takes a slot back, so it needs one free, like adding someone. */
router.post(
  "/supervisees/:id/restore",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  async (req, res, next) => {
    try {
      // Already active: nothing to restore, and no slot to take.
      if (!req.profile.archivedAt) {
        return res.json({ supervisee: req.profile.toSupervisorJSON(await loadRefs(req.profile)) });
      }
      return requireSlot(req, res, next);
    } catch (err) {
      return next(err);
    }
  },
  async (req, res, next) => {
    try {
      const profile = req.profile;
      profile.archivedAt = null;
      await profile.save();
      res.json({ supervisee: profile.toSupervisorJSON(await loadRefs(profile)) });
    } catch (err) {
      next(err);
    }
  },
);

/** Issues a fresh temporary password when a supervisee is locked out. */
router.post(
  "/supervisees/:id/reset-password",
  ensureAuth,
  ensureSupervisor,
  scopeFromParam,
  async (req, res, next) => {
    try {
      const user = await User.findById(req.profile.userId);
      if (!user) return notFound(res);

      // Only a login this supervisor created: either recorded as theirs, or
      // (accounts from before that was recorded) still on the temporary
      // password the supervisor was given. An existing customer's account
      // that was merely linked as a supervisee can never be reset here,
      // otherwise linking any email would be an account takeover.
      const createdHere = user.createdBySupervisorId
        ? String(user.createdBySupervisorId) === String(req.user._id)
        : user.mustChangePassword === true && String(req.profile.supervisorId) === String(req.user._id);
      if (!createdHere || user.siteAdmin === true || user.portalRole === "supervisor") {
        securityLog("supervisee_reset_denied", req, { superviseeUser: user._id });
        return res.status(403).json({
          message:
            "This person signed up for their own ABA Virtual account, so only they can change its password. Ask them to use their own login.",
        });
      }

      const tempPassword = generateTempPassword();
      user.password = await bcrypt.hash(tempPassword, 10);
      user.mustChangePassword = true;
      await user.save();

      res.json({ tempPassword });
    } catch (err) {
      next(err);
    }
  },
);

// Work hours: the supervisee self-reports, the supervisor corrects. Shared
// handlers, so a correction is validated exactly like a self-report and the
// unique-week rule holds for both.
router.get("/supervisees/:id/hours", ensureAuth, ensureSupervisor, scopeFromParam, listHours);
router.post(
  "/supervisees/:id/hours",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  createHours,
);
router.patch(
  "/supervisees/:id/hours/:entryId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  updateHours,
);
router.delete(
  "/supervisees/:id/hours/:entryId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  deleteHours,
);

// Meetings are supervisor-authored throughout.
router.get("/supervisees/:id/meetings", ensureAuth, ensureSupervisor, scopeFromParam, listMeetings);
router.post(
  "/supervisees/:id/meetings",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  createMeeting,
);
router.patch(
  "/supervisees/:id/meetings/:meetingId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  updateMeeting,
);
router.delete(
  "/supervisees/:id/meetings/:meetingId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  deleteMeeting,
);

// Assignments are supervisor-authored; the supervisee only responds (above).
router.get(
  "/supervisees/:id/assignments",
  ensureAuth,
  ensureSupervisor,
  scopeFromParam,
  listAssignments,
);
router.post(
  "/supervisees/:id/assignments",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  createAssignment,
);
router.patch(
  "/supervisees/:id/assignments/:assignmentId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  updateAssignment,
);
router.delete(
  "/supervisees/:id/assignments/:assignmentId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  deleteAssignment,
);

// Attachments: the supervisor uploads and removes; anyone who can see the
// assignment can open its files.
router.post(
  "/supervisees/:id/assignments/:assignmentId/attachments",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  receiveAttachments,
  addAttachments,
);
router.get(
  "/supervisees/:id/assignments/:assignmentId/attachments/:attachmentId",
  ensureAuth,
  ensureSupervisor,
  scopeFromParam,
  downloadAttachment,
);
router.delete(
  "/supervisees/:id/assignments/:assignmentId/attachments/:attachmentId",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  scopeFromParam,
  deleteAttachment,
);
router.get(
  "/me/assignments/:assignmentId/attachments/:attachmentId",
  ensureAuth,
  ensureSupervisee,
  scopeFromSession,
  downloadAttachment,
);

// Payments: the supervisor records, the supervisee reads their own. Plans
// without payment tracking (Starter) keep the records but can't reach them.
const paymentTracking = requireFeature("payment_tracking");
router.get(
  "/me/payments",
  ensureAuth,
  ensureSupervisee,
  scopeFromSession,
  hidePaymentsUnlessTracked,
  listPayments,
);
router.get(
  "/supervisees/:id/payments",
  ensureAuth,
  ensureSupervisor,
  paymentTracking,
  scopeFromParam,
  listPayments,
);
router.put(
  "/supervisees/:id/payments/:month",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  paymentTracking,
  scopeFromParam,
  setPayment,
);
router.post(
  "/supervisees/:id/payments/:month/remind",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  paymentTracking,
  scopeFromParam,
  sendPaymentReminderNow,
);
router.delete(
  "/supervisees/:id/payments/:month",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  paymentTracking,
  scopeFromParam,
  clearPayment,
);

// Sharing: the supervisor manages who can view...
router.get("/shares", ensureAuth, ensureSupervisor, listShares);
router.post(
  "/shares",
  ensureAuth,
  ensureSupervisor,
  requireActivePass,
  requireFeature("view_only_sharing"),
  createShare,
);
router.delete("/shares/:shareId", ensureAuth, ensureSupervisor, deleteShare);

// ...and a viewer reads. GET only, by design; payments are not shared.
router.get("/shared", ensureAuth, listSharedWithMe);
router.get("/shared/:supervisorId/supervisees", ensureAuth, ensureViewer, listSharedSupervisees);
const viewerScope = [ensureAuth, ensureViewer, scopeFromShare];
router.get("/shared/:supervisorId/supervisees/:id", ...viewerScope, getDashboard);
router.get("/shared/:supervisorId/supervisees/:id/progress", ...viewerScope, getProgress);
router.get("/shared/:supervisorId/supervisees/:id/hours", ...viewerScope, listHours);
router.get("/shared/:supervisorId/supervisees/:id/meetings", ...viewerScope, listMeetings);
router.get("/shared/:supervisorId/supervisees/:id/assignments", ...viewerScope, listAssignments);
router.get(
  "/shared/:supervisorId/supervisees/:id/assignments/:assignmentId/attachments/:attachmentId",
  ...viewerScope,
  downloadAttachment,
);

module.exports = router;
