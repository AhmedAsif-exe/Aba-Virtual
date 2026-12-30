/**
 * Stops a build that would publish a secret.
 *
 * Create React App puts EVERY REACT_APP_* variable into the public bundle as
 * soon as any code (ours or a library's, e.g. react-router 7.18) reads an
 * unknown process.env key, so a token kept in FrontEnd/.env "just in case"
 * ends up on the website even if no code uses it. That is how the Sanity
 * token leaked.
 *
 *   node scripts/check-build-secrets.js --env    (prebuild) refuses secret-looking REACT_APP_* variables
 *   node scripts/check-build-secrets.js --build  (postbuild) scans the output for any secret value
 *
 * Values are never printed, only variable and file names.
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const FRONTEND = path.join(__dirname, "..");
const ROOT = path.join(FRONTEND, "..");
// Names that hold secrets. Publishable/public ids are fine in a browser.
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASS|PRIVATE|CREDENTIAL|_KEY|HASHKEY|MONGODB_URI)/i;
const PUBLIC_NAME = /(PUBLISHABLE|PUBLIC_KEY|CLIENT_ID$|PROJECT_ID$|CLOUD_NAME$)/i;

function readEnvFile(file) {
  try {
    return dotenv.parse(fs.readFileSync(file));
  } catch {
    return {};
  }
}

// The files CRA reads for a production build, then the real environment
// (which wins, as in CRA).
function frontendEnv() {
  const env = {};
  for (const name of [".env", ".env.production", ".env.local", ".env.production.local"]) {
    Object.assign(env, readEnvFile(path.join(FRONTEND, name)));
  }
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith("REACT_APP_")) env[k] = v;
  return env;
}

const isSecretName = (name) => SECRET_NAME.test(name) && !PUBLIC_NAME.test(name);

function checkEnv() {
  const bad = Object.entries(frontendEnv())
    .filter(([name, value]) => name.startsWith("REACT_APP_") && isSecretName(name) && String(value || "").trim() !== "")
    .map(([name]) => name);
  if (bad.length) {
    console.error(
      `check-build-secrets: refusing to build. These would be published in the website's JavaScript:\n` +
        bad.map((n) => `  ${n}`).join("\n") +
        `\nRemove them from FrontEnd/.env (the site doesn't use them), or set them to an empty value.`,
    );
    process.exit(1);
  }
  console.log("check-build-secrets: no secret REACT_APP_* variables set");
}

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(p);
    else if (/\.(js|html|json|txt|xml|css)$/i.test(entry.name)) yield p;
  }
}

function checkBuild() {
  // Every secret-named value from the frontend and backend env files.
  const sources = { ...frontendEnv(), ...readEnvFile(path.join(ROOT, "BackEnd", ".env")) };
  const secrets = Object.entries(sources).filter(
    ([name, value]) => isSecretName(name) && typeof value === "string" && value.trim().length >= 8,
  );
  const dirs = [path.join(FRONTEND, "build"), path.join(ROOT, "BackEnd", "premium-games")].filter((d) => fs.existsSync(d));
  const hits = [];
  for (const dir of dirs) {
    for (const file of files(dir)) {
      const text = fs.readFileSync(file, "utf8");
      for (const [name, value] of secrets) {
        if (text.includes(value.trim())) hits.push(`${name} in ${path.relative(ROOT, file)}`);
      }
    }
  }
  if (hits.length) {
    console.error(`check-build-secrets: SECRET FOUND in the build output. Do not deploy or commit it:\n${hits.map((h) => `  ${h}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`check-build-secrets: ${secrets.length} secret value(s) checked, none in the build output`);
}

if (process.argv.includes("--env")) checkEnv();
else if (process.argv.includes("--build")) checkBuild();
else {
  console.error("usage: check-build-secrets.js --env | --build");
  process.exit(2);
}
