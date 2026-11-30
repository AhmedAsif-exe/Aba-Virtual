// The games library: domains and the HTML games, read from games/manifest.json.
//
// One manifest entry per game (docs/adding-games.md). The file is checked when
// it loads, so a typo stops the server at start-up instead of showing a broken
// card: slugs are explicit and URL-safe (never derived from a name like
// "-at Word Family Game"), every game names a real domain and a real file
// inside games/, and anything without access: "free" is PAID.
const fs = require("fs");
const path = require("path");

const GAMES_DIR = path.join(__dirname, "..", "games");
const MANIFEST = path.join(GAMES_DIR, "manifest.json");
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Inside games/ and nowhere else: no "..", no absolute paths.
function resolveInside(rel, what) {
  if (typeof rel !== "string" || !rel) throw new Error(`${what}: missing path`);
  const full = path.resolve(GAMES_DIR, rel);
  if (!full.startsWith(GAMES_DIR + path.sep)) throw new Error(`${what}: path leaves games/: ${rel}`);
  if (!fs.existsSync(full)) throw new Error(`${what}: file not found: ${rel}`);
  return full;
}

// A game's fit settings: its CSS file, the picture to shrink first when space
// is short (CSS selector) with its height range in px, and the size it was
// designed at (refW x refH), from which the 0.75-1.6 scale is worked out.
function readFit(fit, where) {
  const num = (v, name) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${where} fit: ${name} must be a positive number`);
    return n;
  };
  if (typeof fit.pic !== "string" || !fit.pic || /[<>]/.test(fit.pic)) throw new Error(`${where} fit: bad pic selector`);
  return {
    cssPath: resolveInside(fit.css, `${where} fit css`),
    config: {
      pic: fit.pic,
      picMin: num(fit.picMin, "picMin"),
      picMax: num(fit.picMax, "picMax"),
      refW: num(fit.refW, "refW"),
      refH: num(fit.refH, "refH"),
    },
  };
}

function load(manifestPath = MANIFEST) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const domains = (raw.domains || []).map((d) => {
    if (!SLUG.test(d.slug || "")) throw new Error(`domain slug not URL-safe: ${d.slug}`);
    if (!d.name) throw new Error(`domain ${d.slug}: missing name`);
    return {
      slug: d.slug,
      name: d.name,
      shortName: d.shortName || d.name,
      order: Number(d.order) || 0,
      builtIn: Boolean(d.builtIn),
    };
  });
  const domainSlugs = new Set(domains.map((d) => d.slug));
  if (domainSlugs.size !== domains.length) throw new Error("duplicate domain slug");

  const seen = new Set();
  const games = (raw.games || []).map((g) => {
    const where = `game ${g.slug}`;
    if (!SLUG.test(g.slug || "")) throw new Error(`game slug not URL-safe: ${g.slug}`);
    if (seen.has(g.slug)) throw new Error(`duplicate game slug: ${g.slug}`);
    seen.add(g.slug);
    if (!g.name) throw new Error(`${where}: missing name`);
    if (!domainSlugs.has(g.domain)) throw new Error(`${where}: unknown domain ${g.domain}`);
    if (g.access !== undefined && g.access !== "free" && g.access !== "paid") {
      throw new Error(`${where}: access must be "free" or "paid"`);
    }
    // Paid unless the entry says free, so a forgotten flag never gives a game away.
    const access = g.access === "free" ? "free" : "paid";
    if (access === "paid" && g.productId !== undefined && !SLUG.test(g.productId)) {
      throw new Error(`${where}: productId not URL-safe`);
    }
    return {
      slug: g.slug,
      name: g.name, // shown exactly as written, never re-cased
      domain: g.domain,
      order: Number(g.order) || 0,
      access,
      description: g.description || "",
      thumb: g.thumb || null,
      // What unlocks a paid game (an id in User.paidItems). Without one the
      // game is "coming soon": listed, locked, not for sale yet.
      productId: access === "paid" ? g.productId || null : null,
      price: access === "paid" && g.price ? { eur: g.price.eur ?? null, pkr: g.price.pkr ?? null } : null,
      // Server-only: where the files are, and the screen-fit layer added
      // when the game is sent (games/fit/README.md).
      filePath: resolveInside(g.file, `${where} file`),
      fit: g.fit ? readFit(g.fit, where) : null,
    };
  });

  domains.sort((a, b) => a.order - b.order);
  games.sort((a, b) => a.order - b.order);
  const bySlug = new Map(games.map((g) => [g.slug, g]));
  return { domains, games, bySlug };
}

const catalog = load();

/** Has this user unlocked this game? Free games: yes. Paid: they own its productId. */
function canPlay(game, user) {
  if (game.access === "free") return true;
  if (!game.productId || !user) return false;
  return Array.isArray(user.paidItems) && user.paidItems.some((item) => item?.id === game.productId);
}

/** What the browser may see: no file paths. */
function publicGame(game, user) {
  return {
    slug: game.slug,
    name: game.name,
    domain: game.domain,
    order: game.order,
    access: game.access,
    description: game.description,
    thumb: game.thumb,
    productId: game.productId,
    price: game.price,
    comingSoon: game.access === "paid" && !game.productId,
    unlocked: canPlay(game, user),
  };
}

module.exports = { catalog, load, canPlay, publicGame, GAMES_DIR };
