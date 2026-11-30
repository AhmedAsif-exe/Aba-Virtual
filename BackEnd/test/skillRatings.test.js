// Skill-based ratings on assignments: four default skills plus custom ones,
// each with its own 1-10 score and details, saved with the assignment; the
// overall rating (used by the progress chart) becomes their average.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");
const { connect, clear, disconnect } = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const { makeSupervisor, makeSupervisee } = require("./helpers/fixtures");
const SupervisionAssignment = require("../Schema/SupervisionAssignment");
const { DEFAULT_SKILLS } = SupervisionAssignment;

let app;
let supervisor;
let profile;
let superviseeUser;
before(async () => {
  await connect();
  app = buildApp({ "/supervision": require("../Routes/supervision") });
});
after(disconnect);
beforeEach(async () => {
  await clear();
  supervisor = await makeSupervisor();
  ({ profile, user: superviseeUser } = await makeSupervisee(supervisor));
});

const asSupervisor = (req) => req.set("x-test-user", String(supervisor._id));
const create = (body) =>
  asSupervisor(request(app).post(`/supervision/supervisees/${profile._id}/assignments`)).send({
    title: "Case presentation",
    kind: "presentation",
    ...body,
  });

test("the four default skills are the client's, in order", () => {
  assert.deepStrictEqual(DEFAULT_SKILLS, [
    "Presentation of the concept",
    "Answered Supervisor's questions",
    "Engagement",
    "Understanding of the concept",
  ]);
});

test("each skill keeps its own rating and details; custom skills are saved too", async () => {
  const res = await create({
    skillRatings: [
      { name: "Presentation of the concept", type: "default", rating: 8, details: "Clear slides" },
      { name: "Answered Supervisor's questions", type: "default", rating: 6, details: "" },
      { name: "Engagement", type: "default", rating: null, details: "Quiet at the start" },
      { name: "Understanding of the concept", type: "default", rating: null, details: "" }, // blank: not stored
      { name: "Use of data", type: "custom", rating: 9, details: "Graphs were accurate" },
      { name: "Time management", type: "custom", rating: 7, details: "" },
    ],
  });
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  const saved = await SupervisionAssignment.findById(res.body.assignment._id).lean();
  assert.deepStrictEqual(
    saved.skillRatings.map((s) => [s.name, s.type, s.rating, s.details]),
    [
      ["Presentation of the concept", "default", 8, "Clear slides"],
      ["Answered Supervisor's questions", "default", 6, ""],
      ["Engagement", "default", null, "Quiet at the start"],
      ["Use of data", "custom", 9, "Graphs were accurate"],
      ["Time management", "custom", 7, ""],
    ],
  );
  assert.ok(saved.skillRatings.every((s) => s.createdAt instanceof Date), "timestamped");
  // Overall = average of the rated skills: (8 + 6 + 9 + 7) / 4 = 7.5
  assert.strictEqual(saved.rating, 7.5);
  assert.ok(saved.ratedAt instanceof Date);
});

test("ratings can be changed and custom skills removed by saving again", async () => {
  const first = await create({
    skillRatings: [
      { name: "Engagement", type: "default", rating: 4 },
      { name: "Use of data", type: "custom", rating: 9 },
    ],
  });
  const id = first.body.assignment._id;
  const res = await asSupervisor(request(app).patch(`/supervision/supervisees/${profile._id}/assignments/${id}`)).send({
    skillRatings: [{ name: "Engagement", type: "default", rating: 10 }],
  });
  assert.strictEqual(res.status, 200);
  const saved = await SupervisionAssignment.findById(id).lean();
  assert.deepStrictEqual(saved.skillRatings.map((s) => [s.name, s.rating]), [["Engagement", 10]]);
  assert.strictEqual(saved.rating, 10);

  // Clearing every score clears the overall rating too.
  await asSupervisor(request(app).patch(`/supervision/supervisees/${profile._id}/assignments/${id}`)).send({
    skillRatings: [],
  });
  assert.strictEqual((await SupervisionAssignment.findById(id).lean()).rating, null);
});

test("ratings must be whole numbers from 1 to 10, checked by the server", async () => {
  for (const rating of [0, 11, 7.5, "ten", -1, 100]) {
    const res = await create({ skillRatings: [{ name: "Engagement", type: "default", rating }] });
    assert.strictEqual(res.status, 400, `rating ${rating}`);
    assert.match(res.body.message, /whole number from 1 to 10/);
  }
  assert.strictEqual(await SupervisionAssignment.countDocuments(), 0);
});

test("skill names: defaults must be real defaults, customs need a name, no duplicates", async () => {
  const bad = [
    [{ name: "Made up default", type: "default", rating: 5 }],
    [{ name: "   ", type: "custom", rating: 5 }],
    [{ name: "Engagement", type: "other", rating: 5 }],
    [
      { name: "Use of data", type: "custom", rating: 5 },
      { name: "use of DATA", type: "custom", rating: 6 },
    ],
    [{ name: "x".repeat(101), type: "custom", rating: 5 }],
    [{ name: "Notes", type: "custom", details: "x".repeat(2001) }],
    Array.from({ length: 21 }, (_, i) => ({ name: `Skill ${i}`, type: "custom", rating: 5 })),
    "not a list",
  ];
  for (const skillRatings of bad) {
    const res = await create({ skillRatings });
    assert.strictEqual(res.status, 400, JSON.stringify(skillRatings).slice(0, 80));
  }
});

test("an assignment rated before skill ratings keeps its score until skills are rated", async () => {
  const legacy = await SupervisionAssignment.create({
    superviseeId: profile._id,
    createdBy: supervisor._id,
    title: "Old reading",
    rating: 6,
  });
  const url = `/supervision/supervisees/${profile._id}/assignments/${legacy._id}`;
  // Saving the dialog with no skill scored leaves the old rating alone.
  await asSupervisor(request(app).patch(url)).send({ feedback: "Good", skillRatings: [] });
  assert.strictEqual((await SupervisionAssignment.findById(legacy._id).lean()).rating, 6);
  // Rating a skill replaces it with the skill average.
  await asSupervisor(request(app).patch(url)).send({ skillRatings: [{ name: "Engagement", type: "default", rating: 9 }] });
  assert.strictEqual((await SupervisionAssignment.findById(legacy._id).lean()).rating, 9);
});

test("the supervisee sees the skill ratings but can't set them", async () => {
  const made = await create({ skillRatings: [{ name: "Engagement", type: "default", rating: 8, details: "Great" }] });
  const asSupervisee = (req) => req.set("x-test-user", String(superviseeUser._id));
  const list = await asSupervisee(request(app).get("/supervision/me/assignments"));
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(
    list.body.assignments[0].skillRatings.map((s) => [s.name, s.rating, s.details]),
    [["Engagement", 8, "Great"]],
  );
  await asSupervisee(request(app).patch(`/supervision/me/assignments/${made.body.assignment._id}`)).send({
    status: "in_progress",
    skillRatings: [{ name: "Engagement", type: "default", rating: 10 }],
  });
  const saved = await SupervisionAssignment.findById(made.body.assignment._id).lean();
  assert.strictEqual(saved.skillRatings[0].rating, 8);
});

test("another supervisor can't rate this supervisee's assignments", async () => {
  const made = await create({ skillRatings: [{ name: "Engagement", type: "default", rating: 8 }] });
  const other = await makeSupervisor();
  const res = await request(app)
    .patch(`/supervision/supervisees/${profile._id}/assignments/${made.body.assignment._id}`)
    .set("x-test-user", String(other._id))
    .send({ skillRatings: [{ name: "Engagement", type: "default", rating: 1 }] });
  assert.strictEqual(res.status, 404);
  assert.strictEqual((await SupervisionAssignment.findById(made.body.assignment._id).lean()).rating, 8);
});
