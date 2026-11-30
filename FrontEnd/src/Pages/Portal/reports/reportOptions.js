// Observation Supervision Report: the template's options and wording.
// Mirrors BackEnd/Schema/ObservationReport.js (the server checks the keys).

export const DATA_COLLECTION_OPTIONS = [
  ["simultaneous", "Supervisee collected data simultaneously"],
  ["end_of_target", "Supervisee collected data at the end of each target"],
  ["end_of_session", "Supervisee collected data at the end of running the whole session"],
  ["not_observed", "Supervisee was not observed to collect data"],
];

export const ETHICS_OPTIONS = [
  ["assent", "Respected assent/withdrawal of assent"],
  ["confidentiality", "Maintained confidentiality"],
  ["respectful", "Used respectful, non-coercive interactions"],
  ["individual_needs", "Considered individual needs and preferences"],
];

// The template's header line.
export const REPORT_CONTACT_EMAIL = "ffarooqui.aba@gmail.com";
export const REPORT_WEBSITE = "abavirtual.net";

export const EMAIL_STATUS = {
  sent: { label: "Emailed", color: "success" },
  pending: { label: "Sending…", color: "default" },
  failed: { label: "Email failed", color: "error" },
  not_configured: { label: "Email not set up", color: "warning" },
};

export const RECIPIENT_LABEL = {
  supervisor: "you",
  supervisee: "the supervisee",
  both: "you and the supervisee",
};

/** "09:30" -> "9:30 AM" */
export function time12(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "November 27, 2026", as on the PDF. */
export const longDate = (value) =>
  value
    ? new Date(value).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
    : "";

export const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function newSubmissionKey() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
