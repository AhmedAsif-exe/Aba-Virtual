// Settings for Observation Supervision Reports.
//
// WHO GETS THE PDF BY EMAIL is not decided yet: the client's brief says
// "the supervisee" in one place and "the supervisor" in another. So it is a
// setting, OBSERVATION_REPORT_EMAIL_TO, with no default:
//   supervisor   the supervisor who wrote the report
//   supervisee   the supervisee it is about
//   both         both of them
//   (unset)      nobody: reports are saved and downloadable, marked
//                "Email not set up", and can be sent later with Retry
// Set it in BackEnd/.env once the client confirms.

const RECIPIENT_MODES = ["supervisor", "supervisee", "both"];

function recipientMode() {
  const mode = String(process.env.OBSERVATION_REPORT_EMAIL_TO || "").trim().toLowerCase();
  return RECIPIENT_MODES.includes(mode) ? mode : null;
}

module.exports = {
  RECIPIENT_MODES,
  recipientMode,
  // The contact line printed at the top of every page, as in the template.
  REPORT_CONTACT_EMAIL: process.env.REPORT_CONTACT_EMAIL || "ffarooqui.aba@gmail.com",
  REPORT_WEBSITE: process.env.REPORT_WEBSITE || "abavirtual.net",
};
