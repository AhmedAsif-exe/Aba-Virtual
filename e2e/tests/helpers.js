const fs = require("fs");
const path = require("path");
const { TEST_USER } = require("../testUser");

const BACKEND = "http://localhost:5000";
const SHOTS = path.join(__dirname, "..", "artifacts", "screenshots");
const RESULTS = path.join(__dirname, "..", "artifacts", "results");

// width x height; phones and tablets get touch.
const VIEWPORTS = [
  { name: "phone-360x640", width: 360, height: 640, touch: true, mobile: true },
  { name: "phone-390x844", width: 390, height: 844, touch: true, mobile: true },
  { name: "phone-landscape-844x390", width: 844, height: 390, touch: true, mobile: true },
  { name: "tablet-768x1024", width: 768, height: 1024, touch: true, mobile: true },
  { name: "tablet-1024x768", width: 1024, height: 768, touch: true, mobile: true },
  { name: "tablet-820x1180", width: 820, height: 1180, touch: true, mobile: true },
  { name: "laptop-1280x800", width: 1280, height: 800 },
  { name: "laptop-1366x768", width: 1366, height: 768 },
  { name: "desktop-1440x900", width: 1440, height: 900 },
  { name: "desktop-1920x1080", width: 1920, height: 1080 },
];

// Where a tap goes: touch screens tap, the rest click.
const press = (locator, touch) => (touch ? locator.tap() : locator.click());

const exact = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/**
 * The five new games. start() gets past the first screen; answer() reads the
 * current question from the game's own variables and returns the taps that
 * answer it; progress() says how many questions are done (to check a round
 * finished and that rotating didn't lose it).
 */
const GAMES = [
  {
    slug: "build-the-sentence",
    name: "Build the Sentence",
    tiles: "#bank .w",
    pic: ".pic",
    start: async () => {}, // starts straight away
    answer: async (frame) => {
      const [s, v] = await frame.evaluate(() => D[i]); // eslint-disable-line no-undef
      return [s, v].map((w) => frame.locator("#bank .w:not(.used)", { hasText: exact(w) }).first());
    },
    progress: (frame) => frame.evaluate(() => i), // eslint-disable-line no-undef
    roundMs: 2600,
  },
  {
    slug: "sentence-making-level-1b",
    name: "Sentence making level 1b",
    tiles: "#bank .word",
    pic: "#pic",
    start: async (frame, touch) => press(frame.locator("#menu .word", { hasText: exact("5") }), touch),
    answer: async (frame) => {
      const [, s, v] = await frame.evaluate(() => deck[i]); // eslint-disable-line no-undef
      return ["The", s, "is", v].map((w) => frame.locator("#bank .word", { hasText: exact(w) }).first());
    },
    progress: (frame) => frame.evaluate(() => i), // eslint-disable-line no-undef
    roundMs: 3200,
  },
  {
    slug: "sentence-making-level-1c",
    name: "Sentence making level 1c",
    tiles: "#bank .word",
    pic: "#pic",
    start: async (frame, touch) => press(frame.locator("#menu .word", { hasText: exact("5") }), touch),
    answer: async (frame) => {
      const { q, article } = await frame.evaluate(() => ({ q: deck[i], article: art })); // eslint-disable-line no-undef
      const [, ty, n, a] = q;
      const words = ty === "a" ? [article, n, "is", a] : ["This", "is", "a", a, n];
      return words.map((w) => ({ w }));
    },
    progress: (frame) => frame.evaluate(() => i), // eslint-disable-line no-undef
    roundMs: 3200,
  },
  {
    slug: "at-word-family-game",
    name: "-at Word Family Game",
    tiles: ".tile",
    pic: ".card svg",
    start: async (frame, touch) => press(frame.locator("#go"), touch),
    answer: async (frame) => {
      const word = await frame.evaluate(() => order[idx]); // eslint-disable-line no-undef
      return word.split("").map((c) => frame.locator(`.tile[data-c="${c}"]:not(.used)`).first());
    },
    progress: (frame) => frame.evaluate(() => done), // eslint-disable-line no-undef
    roundMs: 2600,
  },
  {
    slug: "an-word-family-game",
    name: "-an Word Family Game",
    tiles: ".tile",
    pic: ".card svg",
    start: async (frame, touch) => press(frame.locator("#go"), touch),
    answer: async (frame) => {
      const word = await frame.evaluate(() => order[idx]); // eslint-disable-line no-undef
      return word.split("").map((c) => frame.locator(`.tile[data-c="${c}"]:not(.used)`).first());
    },
    progress: (frame) => frame.evaluate(() => done), // eslint-disable-line no-undef
    roundMs: 2600,
  },
];

/** Taps the answer, one word or letter at a time (each tap redraws the bank). */
async function playRound(game, frame, touch) {
  const taps = await game.answer(frame);
  for (const t of taps) {
    // 1c's bank has words like "a" and "A": find each one when it's its turn.
    const loc = t.w ? frame.locator("#bank .word", { hasText: exact(t.w) }).first() : t;
    await press(loc, touch);
  }
}

async function login(context) {
  const res = await context.request.post(`${BACKEND}/auth/login`, {
    data: { email: TEST_USER.email, password: TEST_USER.password },
  });
  if (!res.ok()) throw new Error(`login failed: ${res.status()}`);
}

/** Opens the player and returns the game's frame once its page has loaded. */
async function openGame(page, slug) {
  await page.goto(`/games/play/${slug}`);
  const handle = await page.waitForSelector("iframe", { timeout: 30_000 });
  const frame = await handle.contentFrame();
  await frame.waitForLoadState("load");
  await frame.waitForSelector("body");
  return { frame, iframe: handle };
}

/**
 * Layout checks inside the game, on what's on screen now:
 * scrolling, clipping, tap target and text sizes, picture size.
 */
function measure(frame, game) {
  return frame.evaluate(
    ({ tilesSel, picSel }) => {
      const doc = document.scrollingElement;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      };
      const targets = [...document.querySelectorAll("button, .slot, .tile, .word, .w")].filter(visible);
      const small = targets
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { text: (el.textContent || "").trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((t) => t.w < 44 || t.h < 44);
      const tiles = [...document.querySelectorAll(tilesSel)].filter(visible);
      const minText = Math.min(...tiles.map((el) => parseFloat(getComputedStyle(el).fontSize)));
      // Anything off the side of the screen (horizontal clipping).
      const offSide = targets.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < -1 || r.right > W + 1;
      }).length;
      const pic = document.querySelector(picSel);
      const pr = pic ? pic.getBoundingClientRect() : null;
      // The lowest thing to tap: reachable if inside the page (scrolling allowed if it must).
      const lowest = Math.max(...targets.map((el) => el.getBoundingClientRect().bottom + window.scrollY));
      return {
        width: W,
        height: H,
        fit: getComputedStyle(document.documentElement).getPropertyValue("--fit").trim(),
        hScroll: doc.scrollWidth > W + 1,
        vScroll: doc.scrollHeight > H + 1,
        scrollHeight: doc.scrollHeight,
        lowestTarget: Math.round(lowest),
        reachable: lowest <= doc.scrollHeight + 1,
        smallTargets: small,
        offSide,
        minTileText: Number.isFinite(minText) ? minText : null,
        tileCount: tiles.length,
        pic: pr ? { w: Math.round(pr.width), h: Math.round(pr.height) } : null,
        speech: "speechSynthesis" in window,
      };
    },
    { tilesSel: game.tiles, picSel: game.pic },
  );
}

/** Counts speechSynthesis.speak() calls in the frame (the game's audio). */
function countSpeech(frame) {
  return frame.evaluate(() => {
    window.__spoken = 0;
    if (!("speechSynthesis" in window)) return false;
    const real = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (u) => {
      window.__spoken++;
      try {
        real(u);
      } catch (e) {
        /* headless browsers may have no voices */
      }
    };
    return true;
  });
}

function saveResult(name, data) {
  fs.mkdirSync(RESULTS, { recursive: true });
  fs.writeFileSync(path.join(RESULTS, `${name}.json`), JSON.stringify(data, null, 2));
}

function shot(...parts) {
  const file = path.join(SHOTS, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

module.exports = { VIEWPORTS, GAMES, BACKEND, press, exact, playRound, login, openGame, measure, countSpeech, saveResult, shot };
