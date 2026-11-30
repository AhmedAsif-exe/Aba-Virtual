// Browser tests for the games library. `npm test` in e2e/ starts the backend
// (e2e/server.js, in-memory database) and the website's dev server, then runs
// every spec on Chromium and on WebKit (the engine behind Safari).
const { defineConfig, devices } = require("@playwright/test");
const path = require("path");

const FRONTEND = "http://localhost:3100";
const BACKEND = "http://localhost:5000";

module.exports = defineConfig({
  testDir: "./tests",
  outputDir: "./artifacts/test-output",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 4,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "artifacts/results.json" }]],
  use: { baseURL: FRONTEND, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1366, height: 768 } } },
  ],
  webServer: [
    {
      command: "node server.js",
      url: `${BACKEND}/games/catalog`,
      reuseExistingServer: true,
      timeout: 120_000,
      stdout: "pipe",
    },
    {
      command: "npm start",
      cwd: path.join(__dirname, "..", "FrontEnd"),
      url: FRONTEND,
      reuseExistingServer: true,
      timeout: 300_000,
      env: { PORT: "3100", BROWSER: "none", REACT_APP_BACKEND_URI: `${BACKEND}/` },
    },
  ],
});

module.exports.FRONTEND = FRONTEND;
module.exports.BACKEND = BACKEND;
