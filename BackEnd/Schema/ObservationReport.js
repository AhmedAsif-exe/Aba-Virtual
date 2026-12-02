const mongoose = require("mongoose");

/**
 * An Observation Supervision Report: the client's two-page Word form
 * ("Observation_Supervision_Report_Template"), filled in by a supervisor
 * about one of their supervisees. The nine sections are stored as they were
 * submitted, including a snapshot of the supervisee's name and credentials,
 * so a report stays exactly as signed even if the profile changes later.
 *
 * Supervisor-only: every route reads and writes through a query that
 * filters on the signed-in supervisor's own id (Routes/observationReports.js).
 */

// Section 3. Stored as these keys; the labels are the template's wording.
const DATA_COLLECTION_OPTIONS = {
  simultaneous: "Supervisee collected data simultaneously",
  end_of_target: "Supervisee collected data at the end of each target",
  end_of_session: "Supervisee collected data at the end of running the whole session",
  not_observed: "Supervisee was not observed to collect data",
};

// Section 7.
const ETHICS_OPTIONS = {
  assent: "Respected assent/withdrawal of assent",
  confidentiality: "Maintained confidentiality",
  respectful: "Used respectful, non-coercive interactions",
  individual_needs: "Considered individual needs and preferences",
};

// Email delivery of the PDF. "not_configured": no recipient has been set
// yet (OBSERVATION_REPORT_EMAIL_TO), so nothing was sent; the report is
// saved either way and can be sent later.
const EMAIL_STATUSES = ["pending", "sent", "failed", "not_configured"];

const observationReportSchema = new mongoose.Schema(
  {
    supervisorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    superviseeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SuperviseeProfile",
      required: true,
      index: true,
    },

    // 1. Credentials of the Supervisee (as written on the form).
    superviseeName: { type: String, required: true, trim: true, maxlength: 120 },
    credential: { type: String, default: "", trim: true, maxlength: 120 },
    registryNumber: { type: String, default: "", trim: true, maxlength: 120 },

    // 2. Observation Details. The date at UTC midnight, like every portal
    // date; the times as "HH:MM" (24-hour), as entered.
    observationDate: { type: Date, required: true },
    startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },

    // 3. Data
    dataCollection: {
      type: [{ type: String, enum: Object.keys(DATA_COLLECTION_OPTIONS) }],
      default: [],
    },

    // 4-6
    promptingComments: { type: String, default: "", maxlength: 5000 },
    reinforcingComments: { type: String, default: "", maxlength: 5000 },
    programImplementationComments: { type: String, default: "", maxlength: 5000 },

    // 7. Ethics and Client-Centered Practice
    ethics: { type: [{ type: String, enum: Object.keys(ETHICS_OPTIONS) }], default: [] },
    ethicsComments: { type: String, default: "", maxlength: 5000 },

    // 8-9
    behaviorManagementComments: { type: String, default: "", maxlength: 5000 },
    additionalComments: { type: String, default: "", maxlength: 10000 },

    // Closing block: the supervisor's name (shown as "Supervisor's Name"; the
    // key keeps its old name so earlier reports still load) and the date.
    supervisorSignature: { type: String, required: true, trim: true, maxlength: 120 },
    signatureDate: { type: Date, required: true },

    // Sent by the form once per submission; a repeated submit (double click,
    // retried request) returns the report already saved instead of a copy.
    submissionKey: { type: String, required: true, maxlength: 64 },

    email: {
      status: { type: String, enum: EMAIL_STATUSES, default: "pending" },
      recipients: { type: [String], default: [] },
      attempts: { type: Number, default: 0 },
      lastAttemptAt: { type: Date, default: null },
      sentAt: { type: Date, default: null },
      // Short, content-free reason shown to the supervisor.
      error: { type: String, default: "" },
    },
  },
  { timestamps: { createdAt: "submittedAt", updatedAt: true } },
);

observationReportSchema.index({ supervisorId: 1, submissionKey: 1 }, { unique: true });
observationReportSchema.index({ supervisorId: 1, submittedAt: -1 });
observationReportSchema.index({ superviseeId: 1, submittedAt: -1 });

const ObservationReport = mongoose.model("ObservationReport", observationReportSchema);

module.exports = ObservationReport;
module.exports.DATA_COLLECTION_OPTIONS = DATA_COLLECTION_OPTIONS;
module.exports.ETHICS_OPTIONS = ETHICS_OPTIONS;
module.exports.EMAIL_STATUSES = EMAIL_STATUSES;
