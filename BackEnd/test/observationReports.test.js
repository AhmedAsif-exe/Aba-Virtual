// Observation Supervision Reports: saved first, then emailed as a PDF to the
// configured recipient; a failed email never loses the report; only the
// supervisor who wrote a report can see it.
process.env.MAIL_TRANSPORT = "json"; // before the mailer loads: nothing leaves this machine

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const { connect, clear, disconnect } = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const { makeSupervisor, makeSupervisee, daysFromNow } = require("./helpers/fixtures");
const ObservationReport = require("../Schema/ObservationReport");
const { outbox } = require("../Services/mailer");

let app;
let supervisor;
let profile;
let superviseeUser;
before(async () => {
  await connect();
  app = buildApp({
    "/supervision/reports": require("../Routes/observationReports"),
    "/supervision": require("../Routes/supervision"),
  });
});
after(disconnect);
beforeEach(async () => {
  await clear();
  outbox.length = 0;
  delete process.env.OBSERVATION_REPORT_EMAIL_TO;
  supervisor = await makeSupervisor();
  ({ profile, user: superviseeUser } = await makeSupervisee(supervisor));
});

let keys = 0;
const today = new Date().toISOString().slice(0, 10);
const valid = (over = {}) => ({
  superviseeId: String(profile._id),
  superviseeName: "Amna Siddiqui",
  credential: "RBT",
  registryNumber: "RBT-118734",
  observationDate: today,
  startTime: "09:30",
  endTime: "11:15",
  dataCollection: ["simultaneous", "end_of_target"],
  promptingComments: "Least-to-most prompting.",
  reinforcingComments: "",
  programImplementationComments: "Followed the plan.",
  ethics: ["assent", "confidentiality"],
  ethicsComments: "Offered breaks.",
  behaviorManagementComments: "",
  additionalComments: "Good session.",
  supervisorSignature: "Faiza Farooqui",
  signatureDate: today,
  submissionKey: `key-${Date.now()}-${++keys}`,
  ...over,
});
const as = (user) => (req) => req.set("x-test-user", String(user._id));
const submit = (body, user = supervisor) => as(user)(request(app).post("/supervision/reports")).send(body);

test("a valid report is saved with every section, exactly as entered", async () => {
  const body = valid();
  const res = await submit(body);
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  const saved = await ObservationReport.findById(res.body.report._id).lean();
  assert.strictEqual(String(saved.supervisorId), String(supervisor._id));
  assert.strictEqual(String(saved.superviseeId), String(profile._id));
  for (const f of ["superviseeName", "credential", "registryNumber", "startTime", "endTime", "promptingComments", "programImplementationComments", "ethicsComments", "additionalComments", "supervisorSignature"]) {
    assert.strictEqual(saved[f], body[f], f);
  }
  assert.deepStrictEqual(saved.dataCollection, ["simultaneous", "end_of_target"]);
  assert.deepStrictEqual(saved.ethics, ["assent", "confidentiality"]);
  assert.strictEqual(saved.observationDate.toISOString(), `${today}T00:00:00.000Z`);
  assert.ok(saved.submittedAt instanceof Date);
  assert.ok(!("submissionKey" in res.body.report), "key not sent back");
});

test("without a confirmed recipient nothing is emailed; the report is saved as 'not set up'", async () => {
  const res = await submit(valid());
  assert.strictEqual(res.status, 201);
  assert.strictEqual(res.body.report.email.status, "not_configured");
  assert.strictEqual(outbox.length, 0);
  assert.strictEqual(await ObservationReport.countDocuments(), 1);
});

test("recipient setting: supervisor, supervisee or both get the PDF attached", async () => {
  for (const [mode, expected] of [
    ["supervisor", [supervisor.email]],
    ["supervisee", [superviseeUser.email]],
    ["both", [supervisor.email, superviseeUser.email]],
  ]) {
    process.env.OBSERVATION_REPORT_EMAIL_TO = mode;
    outbox.length = 0;
    const res = await submit(valid());
    assert.strictEqual(res.body.report.email.status, "sent", mode);
    assert.deepStrictEqual(res.body.report.email.recipients, expected, mode);
    assert.strictEqual(outbox.length, 1);
    const [mail] = outbox;
    assert.strictEqual(mail.to, expected.join(", "));
    assert.strictEqual(mail.replyTo, supervisor.email);
    assert.strictEqual(mail.attachments.length, 1);
    const pdf = mail.attachments[0].content;
    assert.strictEqual(pdf.subarray(0, 5).toString(), "%PDF-", "a real PDF");
    assert.ok(pdf.length > 2000, "not empty");
    assert.strictEqual(mail.attachments[0].contentType, "application/pdf");
    // The email body carries no report content.
    assert.ok(!mail.html.includes("Least-to-most"));
    assert.ok(!mail.subject.includes("Amna"));
  }
});

test("a failed email keeps the report, marks it failed, and Retry sends it", async () => {
  process.env.OBSERVATION_REPORT_EMAIL_TO = "supervisor";
  process.env.MAIL_TRANSPORT = "fail"; // the mail server refuses
  let res;
  try {
    res = await submit(valid());
  } finally {
    process.env.MAIL_TRANSPORT = "json";
  }
  assert.strictEqual(res.status, 201, "saving still succeeds");
  assert.strictEqual(res.body.report.email.status, "failed");
  assert.match(res.body.report.email.error, /couldn't be sent/);
  assert.strictEqual(res.body.report.email.attempts, 1);
  const id = res.body.report._id;
  assert.ok(await ObservationReport.findById(id), "report kept");

  // Retry straight away is throttled; after the cool-down it sends.
  const soon = await as(supervisor)(request(app).post(`/supervision/reports/${id}/send`));
  assert.strictEqual(soon.status, 429);
  await ObservationReport.updateOne({ _id: id }, { "email.lastAttemptAt": new Date(Date.now() - 60_000) });
  const retry = await as(supervisor)(request(app).post(`/supervision/reports/${id}/send`));
  assert.strictEqual(retry.status, 200);
  assert.strictEqual(retry.body.report.email.status, "sent");
  assert.strictEqual(retry.body.report.email.attempts, 2);
  assert.strictEqual(outbox.length, 1);
});

test("a report saved before the recipient was set can be sent later with Retry", async () => {
  const res = await submit(valid());
  assert.strictEqual(res.body.report.email.status, "not_configured");
  process.env.OBSERVATION_REPORT_EMAIL_TO = "supervisee";
  await ObservationReport.updateOne({ _id: res.body.report._id }, { "email.lastAttemptAt": new Date(0) });
  const retry = await as(supervisor)(request(app).post(`/supervision/reports/${res.body.report._id}/send`));
  assert.strictEqual(retry.body.report.email.status, "sent");
  assert.deepStrictEqual(retry.body.report.email.recipients, [superviseeUser.email]);
});

test("the same submission twice files one report (double click, retried request)", async () => {
  const body = valid();
  const [a, b] = await Promise.all([submit(body), submit(body)]);
  assert.deepStrictEqual([a.status, b.status].sort(), [200, 201]);
  assert.strictEqual(a.body.report._id, b.body.report._id);
  const again = await submit(body);
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.body.duplicate, true);
  assert.strictEqual(await ObservationReport.countDocuments(), 1);
});

test("validation: required fields, dates, times and options, with a message per field", async () => {
  const cases = [
    [{ superviseeName: "  " }, "superviseeName", /required/],
    [{ observationDate: "" }, "observationDate", /required/],
    [{ observationDate: "2026-02-30" }, "observationDate", /valid/],
    [{ observationDate: "30/11/2026" }, "observationDate", /valid/],
    [{ observationDate: daysFromNow(5).toISOString().slice(0, 10) }, "observationDate", /future/],
    [{ startTime: "" }, "startTime", /required/],
    [{ startTime: "25:00" }, "startTime", /valid/],
    [{ startTime: "11:00", endTime: "10:00" }, "endTime", /after the start/],
    [{ dataCollection: ["made_up"] }, "dataCollection", /Invalid/],
    [{ dataCollection: ["not_observed", "simultaneous"] }, "dataCollection", /can't be combined/],
    [{ ethics: ["nope"] }, "ethics", /Invalid/],
    [{ ethics: "assent" }, "ethics", /Invalid/],
    [{ supervisorSignature: "" }, "supervisorSignature", /required/],
    [{ signatureDate: "" }, "signatureDate", /required/],
    [{ observationDate: "2026-11-20", signatureDate: "2026-11-19" }, "signatureDate", /before the observation/],
    [{ additionalComments: "x".repeat(10001) }, "additionalComments", /up to/],
    [{ submissionKey: "" }, "submissionKey", /reload/],
  ];
  for (const [over, field, message] of cases) {
    const res = await submit(valid(over));
    assert.strictEqual(res.status, 400, JSON.stringify(over).slice(0, 60));
    assert.match(res.body.errors?.[field] || "", message, `${field}: ${JSON.stringify(res.body.errors)}`);
  }
  assert.strictEqual(await ObservationReport.countDocuments(), 0);
});

test("comment fields and checkboxes are optional, as on the paper form", async () => {
  const res = await submit(
    valid({
      credential: "",
      registryNumber: "",
      dataCollection: [],
      ethics: [],
      promptingComments: "",
      programImplementationComments: "",
      ethicsComments: "",
      additionalComments: "",
    }),
  );
  assert.strictEqual(res.status, 201);
});

test("history lists this supervisor's reports, newest first, filterable by supervisee", async () => {
  const { profile: second } = await makeSupervisee(supervisor);
  await submit(valid());
  await submit(valid({ superviseeId: String(second._id), superviseeName: "Second Person" }));
  const all = await as(supervisor)(request(app).get("/supervision/reports"));
  assert.strictEqual(all.status, 200);
  assert.deepStrictEqual(all.body.reports.map((r) => r.superviseeName), ["Second Person", "Amna Siddiqui"]);
  assert.ok(all.body.reports.every((r) => r.email && r.submittedAt && !("promptingComments" in r)), "summaries only");
  const one = await as(supervisor)(request(app).get(`/supervision/reports?superviseeId=${second._id}`));
  assert.deepStrictEqual(one.body.reports.map((r) => r.superviseeName), ["Second Person"]);
});

const asBuffer = (req) =>
  req.buffer(true).parse((r, cb) => {
    const chunks = [];
    r.on("data", (c) => chunks.push(c));
    r.on("end", () => cb(null, Buffer.concat(chunks)));
  });

test("the PDF opens for its supervisor: inline, or as a download", async () => {
  const { body } = await submit(valid());
  const id = body.report._id;
  const view = await asBuffer(as(supervisor)(request(app).get(`/supervision/reports/${id}/pdf`)));
  assert.strictEqual(view.status, 200);
  assert.strictEqual(view.headers["content-type"], "application/pdf");
  assert.match(view.headers["content-disposition"], /^inline; filename="observation-supervision-report-\d{4}-\d{2}-\d{2}\.pdf"$/);
  assert.strictEqual(view.body.subarray(0, 5).toString(), "%PDF-");
  const pages = (view.body.toString("latin1").match(/\/Type \/Page\b/g) || []).length;
  assert.strictEqual(pages, 2, "two pages, like the template");
  assert.strictEqual(view.headers["cache-control"], "private, no-store");
  const dl = await asBuffer(as(supervisor)(request(app).get(`/supervision/reports/${id}/pdf?download=1`)));
  assert.match(dl.headers["content-disposition"], /^attachment;/);
});

test("access: other supervisors, supervisees and visitors can't see or create reports", async () => {
  const { body } = await submit(valid());
  const id = body.report._id;
  const other = await makeSupervisor();
  for (const path of [`/supervision/reports/${id}`, `/supervision/reports/${id}/pdf`]) {
    assert.strictEqual((await as(other)(request(app).get(path))).status, 404, `${path} as another supervisor`);
  }
  assert.strictEqual((await as(other)(request(app).post(`/supervision/reports/${id}/send`))).status, 404);
  assert.deepStrictEqual((await as(other)(request(app).get("/supervision/reports"))).body.reports, []);
  // Can't file a report about someone else's supervisee either.
  assert.strictEqual((await submit(valid(), other)).status, 404);

  for (const path of ["/supervision/reports", `/supervision/reports/${id}`, `/supervision/reports/${id}/pdf`]) {
    assert.strictEqual((await as(superviseeUser)(request(app).get(path))).status, 403, `${path} as the supervisee`);
    assert.strictEqual((await request(app).get(path)).status, 401, `${path} logged out`);
  }
  assert.strictEqual((await as(superviseeUser)(request(app).post("/supervision/reports")).send(valid())).status, 403);
  for (const bad of ["not-an-id", "000000000000000000000000"]) {
    assert.strictEqual((await as(supervisor)(request(app).get(`/supervision/reports/${bad}`))).status, 404);
  }
});

test("a supervisor whose plan has ended can read and download, but not file or send", async () => {
  const { body } = await submit(valid());
  await supervisor.updateOne({ "supervisionPlan.expiresAt": daysFromNow(-3) });
  assert.strictEqual((await submit(valid())).status, 402);
  assert.strictEqual((await as(supervisor)(request(app).post(`/supervision/reports/${body.report._id}/send`))).status, 402);
  assert.strictEqual((await as(supervisor)(request(app).get(`/supervision/reports/${body.report._id}`))).status, 200);
  assert.strictEqual((await as(supervisor)(request(app).get(`/supervision/reports/${body.report._id}/pdf`))).status, 200);
});
