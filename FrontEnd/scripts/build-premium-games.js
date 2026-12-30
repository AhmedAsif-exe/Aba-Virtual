/**
 * Builds the paid FFC games (Domain 1, levels 3-10) into separate scripts
 * that only the backend hands out, after checking the player bought them
 * (BackEnd/Routes/games.js, GET /games/ffc/:file).
 *
 * The main site no longer imports Game3-Game10 (see App.js and
 * Pages/Games/Domain/1/PremiumGame.jsx), so their code is not in
 * FrontEnd/build. Each script here bundles one game plus the small helpers
 * it uses; React, MUI, Phaser, the router and the login context come from
 * the page that loads it (window.__ffcHost), so the game shares the site's
 * React and login state.
 *
 *   npm run build:premium      (also run by `npm run build`)
 *
 * Output: BackEnd/premium-games/ffc/game3.js ... game10.js
 */
const path = require("path");
const fs = require("fs");
const esbuild = require("esbuild");

const SRC = path.join(__dirname, "..", "src");
const GAMES_DIR = path.join(SRC, "Pages", "Games", "Domain", "1");
const OUT_DIR = path.join(__dirname, "..", "..", "BackEnd", "premium-games", "ffc");
const PAID_GAMES = [3, 4, 5, 6, 7, 8, 9, 10];

// Packages and app modules supplied by the host page (PremiumGame.jsx).
// Anything else that isn't a relative import fails the build, so a game
// can't quietly pull a second copy of React or of the login context.
const HOST_MODULES = new Set([
  "react",
  "react/jsx-runtime",
  "@mui/material",
  "@mui/material/styles",
  "react-router-dom",
  "phaser",
  "recharts",
  "axiosInstance",
  "Utils/Context",
  "Utils/ProgressTracker",
]);

const hostModules = {
  name: "host-modules",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (HOST_MODULES.has(args.path)) return { path: args.path, namespace: "host" };
      return { errors: [{ text: `"${args.path}" is not provided by the host page; add it to HOST_MODULES and PremiumGame.jsx` }] };
    });
    build.onLoad({ filter: /.*/, namespace: "host" }, (args) => ({
      contents: `module.exports = window.__ffcHost.require(${JSON.stringify(args.path)});`,
      loader: "js",
    }));
  },
};

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const old of fs.readdirSync(OUT_DIR)) {
    if (/^game\d+\.js$/.test(old)) fs.unlinkSync(path.join(OUT_DIR, old));
  }
  for (const n of PAID_GAMES) {
    const entry = `
      import Game from ${JSON.stringify(`./Game${n}`)};
      window.__ffcPremium && window.__ffcPremium.register(${n}, Game);
    `;
    await esbuild.build({
      stdin: { contents: entry, resolveDir: GAMES_DIR, sourcefile: `premium-game${n}.js`, loader: "js" },
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["es2018"],
      minify: true,
      legalComments: "none",
      sourcemap: false,
      jsx: "automatic",
      loader: { ".js": "jsx", ".jsx": "jsx" },
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [hostModules],
      outfile: path.join(OUT_DIR, `game${n}.js`),
      logLevel: "warning",
    });
  }
  console.log(`Built ${PAID_GAMES.length} paid games into ${path.relative(process.cwd(), OUT_DIR)}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
