// Shared sign-in checks. Routes that still define their own `ensureAuth`
// behave the same; new code should use these.
const { securityLog } = require("../Services/securityLog");

function ensureAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated() && req.user) return next();
  return res.status(401).json({ message: "Not authenticated" });
}

/** ABA Virtual staff only (User.siteAdmin, set by scripts/promoteAdmin.js). */
function ensureSiteAdmin(req, res, next) {
  if (req.user?.siteAdmin === true) return next();
  securityLog("admin_denied", req);
  return res.status(403).json({ message: "Not available" });
}

module.exports = { ensureAuth, ensureSiteAdmin };
