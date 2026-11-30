# Skill ratings and Observation Supervision Reports

Two supervision-portal features, both supervisor-facing.

## Skill-based ratings

The supervisor's assignment editor (each supervisee's page → Assignments →
edit) replaces the single "Rating" drop-down with ratings per skill:

- Four default skills, in this order: Presentation of the concept, Answered
  Supervisor's questions, Engagement, Understanding of the concept.
- Each skill has ten buttons, 1 to 10. You click a score; you can't type
  one. Clicking the chosen score again clears it. Each skill also has its own
  Details box.
- **Add Skill** adds a custom skill. Custom skills can be removed before
  saving, with a confirmation if they hold a score or details.
- Saved on the assignment as `skillRatings` (name, type default/custom,
  rating, details, created/updated time). Only skills with a score or details
  are stored. The server checks everything: scores are whole numbers 1–10,
  default names must match the list, there are no duplicate names, and
  there are at most 20 skills.
- The assignment's overall `rating`, which drives the "Average rating"
  progress chart, becomes the average of the scored skills to one decimal.
  Assignments rated before this change keep their single rating until
  someone scores their skills.
- Supervisees and shared viewers see the skill scores and details, as they
  already saw the rating and feedback.

No migration is needed: `skillRatings` defaults to an empty list.

## Observation Supervision Reports

The client's two-page Word form
(`Observation_Supervision_Report_Template.docx`), filled in on screen.

- **Where:** "Observation reports" on the supervisees page (all reports),
  and an "Observation reports" card on each supervisee's page with **New
  report**. The routes are `/portal/reports`, `/portal/reports/new` and
  `/portal/reports/:id`.
- **The form** is the template's layout: two sheets of paper, sections 1–9,
  the signature and date. Required fields are the full name, the observation
  date, the start and end times, the signature and the signature date.
  Comments and checkboxes are optional, as on paper. "Was not observed to
  collect data" can't be combined with the other Data options.
- **Submit** saves the report (collection `observationreports`), then builds
  the PDF and emails it. A failed email never removes the report. Its status
  (Emailed / Email failed / Email not set up) shows on the report and in the
  list, with **Retry** (one try per 20 seconds). Submitting twice, for
  example with a double click, files one report.
- **PDF:** made with pdfkit from the saved data each time (nothing is stored
  on disk). US Letter, Times, the template's colours and sections, with page
  2 starting at section 7 and the confidentiality footer with page numbers.
  Long comments carry on to more pages. The built-in Times font covers
  Western European text only; other characters print as "?".
- **Access:** only the supervisor who wrote a report can list, open,
  download or resend it. Everyone else gets a 404 (other supervisors, shared
  viewers), a 403 (supervisees) or a 401 (logged out). Filing and resending
  need an active plan; reading and downloading don't.

### Settings (BackEnd/.env)

| Variable | Meaning |
|---|---|
| `OBSERVATION_REPORT_EMAIL_TO` | Who gets the PDF: `supervisor`, `supervisee` or `both`. **Unset by default: nothing is emailed** until the client confirms the recipient. Reports are still saved and downloadable, marked "Email not set up", and can be sent later with Retry. |
| `REPORT_CONTACT_EMAIL` | Optional. The contact address printed at the top of every page. Defaults to the template's address. |
| `REPORT_WEBSITE` | Optional. The website printed at the top. Defaults to `abavirtual.net`. |

Email goes through the existing Hostinger mailbox (`EMAIL_USER` /
`EMAIL_PASS`, `Services/mailer.js`). The email body contains no report
content, only who it's from and the observation date. The report travels as
the PDF attachment. Logs show the subject line only.

`MAIL_TRANSPORT=json` (accept and keep, send nothing) and
`MAIL_TRANSPORT=fail` (refuse everything) exist for tests and local runs.
**Never set them on the live server.**

### Tests

Run `npm test` in `BackEnd/`. `test/skillRatings.test.js` and
`test/observationReports.test.js` cover saving, validation, duplicates,
every email outcome (no recipient, sent, failed, then retried), the PDF,
plan expiry, and access by other supervisors, supervisees and visitors.
