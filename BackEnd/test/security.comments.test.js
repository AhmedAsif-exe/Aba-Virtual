// Comments (Routes/comments.js): sign-in, author taken from the session,
// only the author or staff may edit/delete, and HTML is cleaned.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const request = require("supertest");

const db = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const User = require("../Schema/User");
const Comment = require("../Schema/Comment");
const commentsRouter = require("../Routes/comments");

const app = buildApp({ "/comments": commentsRouter });
const as = (user) => ({ "x-test-user": String(user._id) });
const POST = "blog-post-1";

let counter = 0;
const makeUser = (extra = {}) =>
  User.create({ name: `Reader ${++counter}`, email: `reader${counter}@example.test`, ...extra });

before(db.connect);
after(db.disconnect);
beforeEach(db.clear);

test("signed-out visitors can read but not post, reply, edit or delete", async () => {
  const author = await makeUser();
  const comment = await Comment.create({ blogId: POST, userId: author._id, text: "<p>hi</p>" });

  assert.strictEqual((await request(app).get(`/comments/${POST}`)).status, 200);
  assert.strictEqual((await request(app).post("/comments").send({ blogId: POST, text: "<p>x</p>" })).status, 401);
  assert.strictEqual(
    (await request(app).post("/comments/reply").send({ blogId: POST, text: "x", repliedToCommentId: String(comment._id) })).status,
    401,
  );
  assert.strictEqual((await request(app).put(`/comments/${comment._id}`).send({ text: "<p>changed</p>" })).status, 401);
  assert.strictEqual((await request(app).delete(`/comments/${comment._id}`)).status, 401);
  assert.strictEqual((await Comment.findById(comment._id)).text, "<p>hi</p>");
});

test("a comment is always posted as the signed-in user, whatever userId is sent", async () => {
  const victim = await makeUser();
  const attacker = await makeUser();
  const res = await request(app)
    .post("/comments")
    .set(as(attacker))
    .send({ blogId: POST, userId: String(victim._id), text: "<p>I am the victim</p>" });
  assert.strictEqual(res.status, 201);
  const saved = await Comment.findById(res.body._id);
  assert.strictEqual(String(saved.userId), String(attacker._id));
});

test("nobody can edit or delete someone else's comment", async () => {
  const author = await makeUser();
  const other = await makeUser();
  const comment = await Comment.create({ blogId: POST, userId: author._id, text: "<p>mine</p>" });

  const edit = await request(app).put(`/comments/${comment._id}`).set(as(other)).send({ text: "<p>defaced</p>" });
  assert.strictEqual(edit.status, 403);
  const del = await request(app).delete(`/comments/${comment._id}`).set(as(other));
  assert.strictEqual(del.status, 403);
  assert.strictEqual((await Comment.findById(comment._id)).text, "<p>mine</p>");
});

test("the author can edit and delete their own comment, with its replies", async () => {
  const author = await makeUser();
  const replier = await makeUser();
  const comment = await Comment.create({ blogId: POST, userId: author._id, text: "<p>mine</p>" });
  await Comment.create({ blogId: POST, userId: replier._id, text: "<p>re</p>", repliedToCommentId: comment._id });

  const edit = await request(app).put(`/comments/${comment._id}`).set(as(author)).send({ text: "<p>edited</p>" });
  assert.strictEqual(edit.status, 200);
  assert.strictEqual((await Comment.findById(comment._id)).text, "<p>edited</p>");

  const del = await request(app).delete(`/comments/${comment._id}`).set(as(author));
  assert.strictEqual(del.status, 200);
  assert.strictEqual(await Comment.countDocuments({}), 0);
});

test("site admins can remove anyone's comment", async () => {
  const author = await makeUser();
  const admin = await makeUser({ siteAdmin: true });
  const comment = await Comment.create({ blogId: POST, userId: author._id, text: "<p>spam</p>" });
  const res = await request(app).delete(`/comments/${comment._id}`).set(as(admin));
  assert.strictEqual(res.status, 200);
});

test("scripts and event handlers are stripped; simple formatting stays", async () => {
  const user = await makeUser();
  const res = await request(app)
    .post("/comments")
    .set(as(user))
    .send({
      blogId: POST,
      text:
        '<p>Hello <strong>world</strong><script>alert(1)</script><img src=x onerror="alert(2)">' +
        '<a href="javascript:alert(3)">bad</a> <a href="https://example.org">good</a></p>',
    });
  assert.strictEqual(res.status, 201);
  const { text } = await Comment.findById(res.body._id).lean();
  assert.ok(!/script|onerror|javascript:|<img/i.test(text), text);
  assert.match(text, /<strong>world<\/strong>/);
  assert.match(text, /href="https:\/\/example\.org"/);
  assert.match(text, /rel="noopener noreferrer nofollow"/);
});

test("older comments stored with HTML are cleaned when read, and reply names are escaped", async () => {
  const evilName = await makeUser({ name: '<img src=x onerror="alert(1)">' });
  const reader = await makeUser();
  const parent = await Comment.create({
    blogId: POST,
    userId: evilName._id,
    text: '<p>legacy<script>alert("x")</script></p>',
  });
  await Comment.create({ blogId: POST, userId: reader._id, text: "<p>reply</p>", repliedToCommentId: parent._id });

  const res = await request(app).get(`/comments/${POST}`);
  // `text` is the field react-comments-section renders as HTML
  // (dangerouslySetInnerHTML); fullName is rendered as a text node by React.
  const texts = [res.body[0].text, ...res.body[0].replies.map((r) => r.text)];
  const ALLOWED = /<(?!\/?(p|br|strong|b|em|i|u|s|ul|ol|li|blockquote|code|pre|a)\b)/i;
  for (const text of texts) {
    assert.ok(!ALLOWED.test(text), `only allowed tags: ${text}`);
    assert.ok(!/<[^>]*\son\w+\s*=/i.test(text), `no event handlers inside tags: ${text}`);
  }
  assert.ok(res.body[0].replies[0].text.includes("&lt;img"), "reply mention is escaped");
});

test("empty, oversized or non-text comments are refused", async () => {
  const user = await makeUser();
  for (const text of ["", "<p>   </p>", "<script>x</script>", "x".repeat(5001), { $gt: "" }, 42]) {
    const res = await request(app).post("/comments").set(as(user)).send({ blogId: POST, text });
    assert.strictEqual(res.status, 400, JSON.stringify(text).slice(0, 40));
  }
  assert.strictEqual(await Comment.countDocuments({}), 0);
});

test("replies must target a real comment on the same post", async () => {
  const user = await makeUser();
  const elsewhere = await Comment.create({ blogId: "another-post", userId: user._id, text: "<p>x</p>" });
  const crossPost = await request(app)
    .post("/comments/reply")
    .set(as(user))
    .send({ blogId: POST, text: "<p>r</p>", repliedToCommentId: String(elsewhere._id) });
  assert.strictEqual(crossPost.status, 404);

  const badId = await request(app)
    .post("/comments/reply")
    .set(as(user))
    .send({ blogId: POST, text: "<p>r</p>", repliedToCommentId: "not-an-id" });
  assert.strictEqual(badId.status, 400);
});

test("malformed ids are a 404, never a 500", async () => {
  const user = await makeUser();
  assert.strictEqual((await request(app).put("/comments/zzz").set(as(user)).send({ text: "<p>x</p>" })).status, 404);
  assert.strictEqual((await request(app).delete("/comments/zzz").set(as(user))).status, 404);
  assert.strictEqual((await request(app).get("/comments/..%2F..")).status, 400);
});
