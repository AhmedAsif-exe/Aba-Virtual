// Observation Supervision Reports: checking a submission, and emailing the
// PDF. The report is always saved before any email is attempted, and a
// failed email never removes it; the result is recorded on the report.
const User = require("../Schema/User");
const SuperviseeProfile = require("../Schema/SuperviseeProfile");
const ObservationReport = require("../Schema/ObservationReport");
const { DATA_COLLECTION_OPTIONS, ETHICS_OPTIONS } = ObservationReport;
const { buildObservationReportPdf, longDate } = require("./observationReportPdf");
const { sendObservationReport } = require("./mailer");
const { recipientMode } = require("../Config/observationReport");

const LIMITS = {
  superviseeName: 120,
  credential: 120,
  registryNumber: 120,
  supervisorSignature: 120,
  promptingComments: 5000,
  reinforcingComments: 5000,
  programImplementationComments: 5000,
  ethicsComments: 5000,
  behaviorManagementComments: 5000,
  additionalComments: 10000,
};
const COMMENT_FIELDS = [
  "promptingComments",
  "reinforcingComments",
  "programImplementationComments",
  "ethicsComments",
  "behaviorManagementComments",
  "additionalComments",
];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" -> that day at UTC midnight, or null. Nothing else accepted. */
function parseDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}

/** A day may be today in any time zone: up to one day past UTC today. */
const isFuture = (day) => day.getTime() > Date.now() + DAY_MS;

function pickOptions(input, allowed) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const keys = [...new Set(input.map(String))];
  return keys.every((k) => Object.prototype.hasOwnProperty.call(allowed, k)) ? keys : null;
}

/**
 * Checks a submitted report. Returns { values } ready to save, or
 * { errors: { field: message } }. Comment fields are optional, as on the
 * paper form; names, the observation date and times, and the signature and
 * its date are required.
 */
function validateReport(body = {}) {
  const errors = {};
  const values = {};
  const text = (field, { required = false, label } = {}) => {
    const raw = body[field] === undefined || body[field] === null ? "" : String(body[field]);
    const v = COMMENT_FIELDS.includes(field) ? raw.replace(/\r\n?/g, "\n") : raw.trim();
    if (required && !v.trim()) errors[field] = `${label} is required`;
    else if (v.length > LIMITS[field]) errors[field] = `${label} can be up to ${LIMITS[field]} characters`;
    values[field] = v;
  };

  text("superviseeName", { required: true, label: "Full name" });
  text("credential", { label: "Credential" });
  text("registryNumber", { label: "Number of registry" });

  const observationDate = parseDay(body.observationDate);
  if (!body.observationDate) errors.observationDate = "Date of observation is required";
  else if (!observationDate) errors.observationDate = "Enter a valid date of observation";
  else if (isFuture(observationDate)) errors.observationDate = "The observation date can't be in the future";
  else if (observationDate.getUTCFullYear() < 2000) errors.observationDate = "Enter a valid date of observation";
  values.observationDate = observationDate;

  for (const [field, label] of [
    ["startTime", "Start time"],
    ["endTime", "End time"],
  ]) {
    const v = String(body[field] ?? "").trim();
    if (!v) errors[field] = `${label} is required`;
    else if (!TIME.test(v)) errors[field] = `Enter a valid ${label.toLowerCase()}`;
    values[field] = v;
  }
  if (!errors.startTime && !errors.endTime && values.endTime <= values.startTime) {
    errors.endTime = "The end time must be after the start time";
  }

  const dataCollection = pickOptions(body.dataCollection, DATA_COLLECTION_OPTIONS);
  if (!dataCollection) errors.dataCollection = "Invalid data collection option";
  else if (dataCollection.includes("not_observed") && dataCollection.length > 1) {
    errors.dataCollection = "“Not observed to collect data” can't be combined with the other options";
  }
  values.dataCollection = dataCollection || [];

  const ethics = pickOptions(body.ethics, ETHICS_OPTIONS);
  if (!ethics) errors.ethics = "Invalid ethics option";
  values.ethics = ethics || [];

  for (const field of COMMENT_FIELDS) text(field, { label: "Comments" });

  text("supervisorSignature", { required: true, label: "Supervisor signature" });
  const signatureDate = parseDay(body.signatureDate);
  if (!body.signatureDate) errors.signatureDate = "Signature date is required";
  else if (!signatureDate) errors.signatureDate = "Enter a valid signature date";
  else if (isFuture(signatureDate)) errors.signatureDate = "The signature date can't be in the future";
  else if (observationDate && signatureDate < observationDate) {
    errors.signatureDate = "The signature date can't be before the observation";
  }
  values.signatureDate = signatureDate;

  const key = String(body.submissionKey ?? "");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) errors.submissionKey = "Missing submission key; please reload the form";
  values.submissionKey = key;

  return Object.keys(errors).length ? { errors } : { values };
}

/** The file name, without the supervisee's name (it travels by email). */
const pdfFileName = (report) =>
  `observation-supervision-report-${new Date(report.observationDate).toISOString().slice(0, 10)}.pdf`;

/**
 * Who the PDF goes to, by OBSERVATION_REPORT_EMAIL_TO. Empty when it isn't
 * set: nothing is sent until the client confirms the recipient.
 */
async function recipientsFor(report, supervisor) {
  const mode = recipientMode();
  if (!mode) return [];
  const list = [];
  if (mode === "supervisor" || mode === "both") list.push(supervisor.email);
  if (mode === "supervisee" || mode === "both") {
    const profile = await SuperviseeProfile.findById(report.superviseeId).select("userId").lean();
    const user = profile && (await User.findById(profile.userId).select("email").lean());
    if (user?.email) list.push(user.email);
  }
  return [...new Set(list.filter(Boolean))];
}

/**
 * Emails the report's PDF and records the outcome on the report. Never
 * throws for a mail problem; the report stays saved whatever happens.
 */
async function emailReport(report, supervisor) {
  const recipients = await recipientsFor(report, supervisor);
  report.email.lastAttemptAt = new Date();
  report.email.recipients = recipients;
  if (!recipients.length) {
    report.email.status = "not_configured";
    report.email.error = recipientMode()
      ? "No email address on file for the recipient."
      : "Email delivery isn't set up yet. The report is saved; send it once the recipient is confirmed.";
    await report.save();
    return report;
  }

  report.email.attempts += 1;
  let result;
  try {
    const pdf = await buildObservationReportPdf(report);
    result = await sendObservationReport({
      to: recipients.join(", "),
      supervisor,
      observationDateLabel: longDate(report.observationDate),
      pdf,
      fileName: pdfFileName(report),
    });
  } catch (err) {
    console.error("[REPORT] PDF or email failed:", err.message);
    result = { ok: false, reason: "rejected" };
  }
  if (result.ok) {
    report.email.status = "sent";
    report.email.sentAt = new Date();
    report.email.error = "";
  } else {
    report.email.status = result.reason === "not_configured" ? "not_configured" : "failed";
    report.email.error =
      result.reason === "not_configured"
        ? "The mail server isn't configured on this server."
        : "The email couldn't be sent. Try again in a few minutes.";
  }
  await report.save();
  return report;
}

module.exports = { validateReport, emailReport, recipientsFor, pdfFileName, parseDay, COMMENT_FIELDS };
