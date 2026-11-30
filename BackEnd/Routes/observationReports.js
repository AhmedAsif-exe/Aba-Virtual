// Observation Supervision Reports, mounted at /supervision/reports.
//
// Supervisor-only, like the rest of the supervisor portal
// (Middleware/supervisionAuth.js): a report is only ever found through a
// query on the signed-in supervisor's own id, so another supervisor, a
// supervisee or someone the portal is shared with gets a 404, the same as a
// report that doesn't exist. Writes need an active plan (requireActivePass);
// reading and downloading stay open after a plan ends, as for every record.
const express = require("express");
const mongoose = require("mongoose");
const ObservationReport = require("../Schema/ObservationReport");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");
const { ensureAuth, ensureSupervisor, requireActivePass } = require("../Middleware/supervisionAuth");
const { validateReport, emailReport, pdfFileName } = require("../Services/observationReports");
const { buildObservationReportPdf } = require("../Services/observationReportPdf");
const { recipientMode } = require("../Config/observationReport");

const router = express.Router();
const supervisorOnly = [ensureAuth, ensureSupervisor];
const RESEND_COOLDOWN_MS = 20 * 1000;

const notFound = (res) => res.status(404).json({ message: "Report not found" });

/** What leaves the server: everything but the idempotency key. */
function reportJSON(report) {
  const r = typeof report.toObject === "function" ? report.toObject() : report;
  const { submissionKey, __v, ...rest } = r;
  return rest;
}

const SUMMARY_FIELDS =
  "superviseeId superviseeName credential registryNumber observationDate startTime endTime submittedAt email";

async function findOwnReport(req, res) {
  if (!mongoose.isValidObjectId(req.params.reportId)) {
    notFound(res);
    return null;
  }
  const report = await ObservationReport.findOne({ _id: req.params.reportId, supervisorId: req.user._id });
  if (!report) notFound(res);
  return report;
}

// GET /supervision/reports/settings -> who reports are emailed to (or null).
router.get("/settings", ...supervisorOnly, (req, res) => {
  res.json({ emailTo: recipientMode() });
});

// GET /supervision/reports[?superviseeId=] -> this supervisor's reports, newest first.
router.get("/", ...supervisorOnly, async (req, res, next) => {
  try {
    const filter = { supervisorId: req.user._id };
    if (req.query.superviseeId) {
      if (!mongoose.isValidObjectId(req.query.superviseeId)) return res.json({ reports: [] });
      filter.superviseeId = req.query.superviseeId;
    }
    const reports = await ObservationReport.find(filter)
      .select(SUMMARY_FIELDS)
      .sort({ submittedAt: -1 })
      .limit(500)
      .lean();
    res.json({ reports });
  } catch (err) {
    next(err);
  }
});

// POST /supervision/reports -> save the report, then email the PDF.
router.post("/", ...supervisorOnly, requireActivePass, async (req, res, next) => {
  try {
    const { superviseeId } = req.body || {};
    const profile = mongoose.isValidObjectId(superviseeId)
      ? await SuperviseeProfile.findOne({ _id: superviseeId, supervisorId: req.user._id }).select("_id")
      : null;
    if (!profile) return res.status(404).json({ message: "Supervisee not found" });

    const { values, errors } = validateReport(req.body);
    if (errors) return res.status(400).json({ message: "Please check the highlighted fields", errors });

    // The same submission again (double click, a retried request): hand
    // back the report already saved rather than filing a copy.
    const existing = await ObservationReport.findOne({
      supervisorId: req.user._id,
      submissionKey: values.submissionKey,
    });
    if (existing) return res.json({ report: reportJSON(existing), duplicate: true });

    let report = new ObservationReport({ ...values, supervisorId: req.user._id, superviseeId: profile._id });
    try {
      await report.save();
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // Two identical submissions raced; the other one won.
      const winner = await ObservationReport.findOne({
        supervisorId: req.user._id,
        submissionKey: values.submissionKey,
      });
      return res.json({ report: reportJSON(winner), duplicate: true });
    }

    // Saved. Email is attempted only now, and its outcome is recorded on
    // the report; a failure never undoes the save.
    report = await emailReport(report, req.user);
    res.status(201).json({ report: reportJSON(report) });
  } catch (err) {
    next(err);
  }
});

// GET /supervision/reports/:reportId -> the whole report.
router.get("/:reportId", ...supervisorOnly, async (req, res, next) => {
  try {
    const report = await findOwnReport(req, res);
    if (report) res.json({ report: reportJSON(report) });
  } catch (err) {
    next(err);
  }
});

// GET /supervision/reports/:reportId/pdf[?download=1] -> the PDF, built
// from the saved report.
router.get("/:reportId/pdf", ...supervisorOnly, async (req, res, next) => {
  try {
    const report = await findOwnReport(req, res);
    if (!report) return;
    const pdf = await buildObservationReportPdf(report);
    const disposition = req.query.download ? "attachment" : "inline";
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${pdfFileName(report)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// POST /supervision/reports/:reportId/send -> email it again (after a
// failure, or once the recipient has been set up).
router.post("/:reportId/send", ...supervisorOnly, requireActivePass, async (req, res, next) => {
  try {
    let report = await findOwnReport(req, res);
    if (!report) return;
    const last = report.email?.lastAttemptAt?.getTime() || 0;
    if (Date.now() - last < RESEND_COOLDOWN_MS) {
      return res.status(429).json({ message: "Please wait a few seconds before trying again" });
    }
    report = await emailReport(report, req.user);
    res.json({ report: reportJSON(report) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
