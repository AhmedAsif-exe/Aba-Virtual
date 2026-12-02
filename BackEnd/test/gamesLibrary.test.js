// The HTML games library: browsing is public, playing needs a login (free
// games too), paid games need their product, and the server, not just the
// website, refuses the game file to anyone who may not play it.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { connect, disconnect } = require("./helpers/db");
const { buildApp } = require("./helpers/app");
const User = require("../Schema/User");

process.env.FRONTEND_URL = "http://front.test/";

const { catalog, load, canPlay, GAMES_DIR } = require("../Services/gameCatalog");

let app;
let userId;
let buyerId;
before(async () => {
  await connect();
  app = buildApp({ "/games": require("../Routes/games") });
  const user = await User.create({ name: "Player", email: "player@example.test", password: "x".repeat(10) });
  userId = String(user._id);
  const buyer = await User.create({
    name: "Buyer",
    email: "buyer@example.test",
    password: "x".repeat(10),
    paidItems: [{ id: "sf-test-paid" }],
  });
  buyerId = String(buyer._id);
});
after(disconnect);

// The client's exact names: leading hyphens and lower-case words kept.
const NEW_GAMES = [
  ["build-the-sentence", "Build the Sentence", "sentence-formation"],
  ["sentence-making-level-1b", "Sentence making level 1b", "sentence-formation"],
  ["sentence-making-level-1c", "Sentence making level 1c", "sentence-formation"],
  ["at-word-family-game", "-at Word Family Game", "cvc-words"],
  ["an-word-family-game", "-an Word Family Game", "cvc-words"],
];
const FUN_GAMES = ["memory-game", "tic-tac-toe", "connect-4"];
const ALL = [...NEW_GAMES.map((g) => g[0]), ...FUN_GAMES];

test("catalog is public, names are exact, order follows the brief, all new games free", async () => {
  const res = await request(app).get("/games/catalog");
  assert.strictEqual(res.status, 200);
  const { domains, games } = res.body;
  assert.deepStrictEqual(
    domains.map((d) => d.slug),
    ["ffc", "sentence-formation", "cvc-words", "fun-and-play"],
  );
  assert.deepStrictEqual(
    domains.map((d) => d.name),
    ["Function, Feature & Class", "Sentence Formation", "CVC Words", "Fun & Play"],
  );
  for (const domain of ["sentence-formation", "cvc-words"]) {
    assert.deepStrictEqual(
      games.filter((g) => g.domain === domain).map((g) => [g.slug, g.name, g.domain]),
      NEW_GAMES.filter((g) => g[2] === domain),
    );
  }
  for (const g of games) {
    assert.strictEqual(g.access, "free", g.slug);
    assert.strictEqual(g.unlocked, true, `${g.slug}: free games are open to everyone`);
    assert.ok(!("filePath" in g) && !("fit" in g), `${g.slug}: server paths leaked`);
  }
  assert.deepStrictEqual(games.filter((g) => g.domain === "fun-and-play").map((g) => g.slug), FUN_GAMES);
});

test("logged out: every game URL answers 401 with a log-in link, never the game", async () => {
  for (const slug of ALL) {
    const res = await request(app).get(`/games/file/${slug}`);
    assert.strictEqual(res.status, 401, slug);
    assert.ok(!res.text.includes("<script"), `${slug}: game code sent`);
    assert.ok(res.text.includes(`http://front.test/games/play/${slug}`), `${slug}: log-in link`);
  }
});

test("logged in: each free game is sent, with no payment check", async () => {
  for (const slug of ALL) {
    const res = await request(app).get(`/games/file/${slug}`).set("x-test-user", userId);
    assert.strictEqual(res.status, 200, slug);
    assert.match(res.headers["content-type"], /^text\/html/);
    assert.match(res.text, /<title>/, slug);
  }
});

// The Fun & Play games' titles carry the site name.
const FUN_TITLES = [
  ["memory-game", "Memory Game | ABA Virtual"],
  ["tic-tac-toe", "Tic-Tac-Toe | ABA Virtual"],
  ["connect-4", "Connect 4 | ABA Virtual"],
];

test("every game is sent unchanged apart from the screen-fit layer in <head>", async () => {
  for (const [slug, name] of [...NEW_GAMES, ...FUN_TITLES]) {
    const game = catalog.bySlug.get(slug);
    const original = fs.readFileSync(game.filePath, "utf8");
    const res = await request(app).get(`/games/file/${slug}`).set("x-test-user", userId);
    assert.ok(res.text.includes(`<title>${name}</title>`), `${slug}: title`);
    assert.ok(res.text.includes('<style id="aba-fit">'), `${slug}: fit css`);
    assert.ok(res.text.includes("window.__abaFit="), `${slug}: fit script`);
    const stripped = res.text.replace(/<style id="aba-fit">[\s\S]*?<\/style>\n<script id="aba-fit-js">[\s\S]*?<\/script>\n/, "");
    assert.strictEqual(stripped, original, `${slug}: game content changed`);
  }
});

test("the game page can't make requests, is sandboxed and can only be framed by the site", async () => {
  const res = await request(app).get("/games/file/build-the-sentence").set("x-test-user", userId);
  const csp = res.headers["content-security-policy"];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /sandbox allow-scripts/);
  assert.match(csp, /frame-ancestors 'self' http:\/\/front\.test/);
  assert.doesNotMatch(csp, /connect-src/);
  assert.strictEqual(res.headers["cache-control"], "private, no-store");
  assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
});

test("only listed games can be fetched: other names and paths are 404", async () => {
  for (const bad of ["chess", "..%2Fmanifest.json", "..%2F..%2F.env", "memory-game.html", "%2E%2E", "fit", "-at-word-family-game"]) {
    const res = await request(app).get(`/games/file/${bad}`).set("x-test-user", userId);
    assert.strictEqual(res.status, 404, bad);
  }
});

test("old /games/free/<slug> addresses redirect to the new route", async () => {
  for (const slug of FUN_GAMES) {
    const res = await request(app).get(`/games/free/${slug}`);
    assert.strictEqual(res.status, 301, slug);
    assert.strictEqual(res.headers.location, `../file/${slug}`);
  }
  assert.strictEqual((await request(app).get("/games/free/chess")).status, 404);
});

// Paid games: added to the live catalog for this test only.
test("paid games: locked without the product, sent to a buyer, locked if not for sale yet", async () => {
  const base = catalog.bySlug.get("build-the-sentence");
  const paid = { ...base, slug: "paid-test", name: "Paid test", access: "paid", productId: "sf-test-paid" };
  const soon = { ...base, slug: "soon-test", name: "Soon test", access: "paid", productId: null };
  catalog.bySlug.set(paid.slug, paid);
  catalog.bySlug.set(soon.slug, soon);
  try {
    assert.strictEqual((await request(app).get("/games/file/paid-test")).status, 401);
    const locked = await request(app).get("/games/file/paid-test").set("x-test-user", userId);
    assert.strictEqual(locked.status, 403);
    assert.ok(!locked.text.includes("<script"), "locked game code sent");
    assert.strictEqual((await request(app).get("/games/file/paid-test").set("x-test-user", buyerId)).status, 200);
    assert.strictEqual((await request(app).get("/games/file/soon-test").set("x-test-user", buyerId)).status, 403);
  } finally {
    catalog.bySlug.delete(paid.slug);
    catalog.bySlug.delete(soon.slug);
  }
});

// The manifest's rules, on throwaway manifests.
function withManifest(games, domains = [{ slug: "d", name: "D", order: 1 }]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "games-"));
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, JSON.stringify({ domains, games }));
  return () => load(file);
}
const realFile = "sentence-formation/build-the-sentence.html";

test("manifest: a game with no access flag is paid; free only when it says so", () => {
  const { bySlug } = withManifest([
    { slug: "a", name: "A", domain: "d", file: realFile },
    { slug: "b", name: "B", domain: "d", file: realFile, access: "free" },
  ])();
  assert.strictEqual(bySlug.get("a").access, "paid");
  assert.strictEqual(canPlay(bySlug.get("a"), { paidItems: [] }), false);
  assert.strictEqual(bySlug.get("b").access, "free");
});

test("manifest: bad slugs, unknown domains, missing files and paths outside games/ stop the load", () => {
  const bad = [
    [{ slug: "-at-word-family-game", name: "x", domain: "d", file: realFile }],
    [{ slug: "Has Spaces", name: "x", domain: "d", file: realFile }],
    [{ slug: "ok", name: "x", domain: "nope", file: realFile }],
    [{ slug: "ok", name: "x", domain: "d", file: "nope/missing.html" }],
    [{ slug: "ok", name: "x", domain: "d", file: "../server.js" }],
    [{ slug: "ok", name: "x", domain: "d", file: realFile, access: "maybe" }],
    [
      { slug: "ok", name: "x", domain: "d", file: realFile },
      { slug: "ok", name: "y", domain: "d", file: realFile },
    ],
  ];
  for (const games of bad) assert.throws(withManifest(games), JSON.stringify(games));
  assert.ok(GAMES_DIR.endsWith("games"));
});
