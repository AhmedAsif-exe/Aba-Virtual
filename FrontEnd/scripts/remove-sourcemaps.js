// Runs after `react-scripts build` (see package.json "postbuild"): deletes the
// .map files so the site doesn't publish its original source code and
// comments, and drops the sourceMappingURL comments that point at them.
const fs = require("fs");
const path = require("path");

const BUILD = path.join(__dirname, "..", "build");
let removed = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".map")) {
      fs.unlinkSync(full);
      removed += 1;
    } else if (/\.(js|css)$/.test(entry.name)) {
      const text = fs.readFileSync(full, "utf8");
      const stripped = text.replace(/\n?\/[/*][#@] sourceMappingURL=[^\n]*?(\*\/)?\s*$/, "");
      if (stripped !== text) fs.writeFileSync(full, stripped);
    }
  }
}

if (fs.existsSync(BUILD)) walk(BUILD);
console.log(`remove-sourcemaps: ${removed} source map(s) removed`);
