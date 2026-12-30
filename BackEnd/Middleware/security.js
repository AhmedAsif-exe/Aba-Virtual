// App-wide request hardening, wired up in app.js.
const rateLimit = require("express-rate-limit");
const { securityLog } = require("../Services/securityLog");

/* ------------------------------------------------------------------ *
 * Allowed browser origins (CORS and the Origin check below)
 * ------------------------------------------------------------------ */

const trimOrigin = (value) => String(value || "").trim().replace(/\/+$/, "");

/**
 * FRONTEND_URL plus any comma-separated CORS_EXTRA_ORIGINS. Empty means no
 * cross-origin browser access at all, which is the safe failure.
 */
function allowedOrigins() {
  return [process.env.FRONTEND_URL, ...String(process.env.CORS_EXTRA_ORIGINS || "").split(",")]
    .map(trimOrigin)
    .filter(Boolean);
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF backstop on top of the SameSite=Lax session cookie: a state-changing
 * request that names a foreign Origin is refused. Requests without an Origin
 * (server-to-server calls, PayFast's IPN, Sanity's webhook) pass, and so do
 * the paths in `exempt`, which are verified by their own signatures.
 */
function originCheck({ exempt = [] } = {}) {
  return (req, res, next) => {
    if (!UNSAFE_METHODS.has(req.method)) return next();
    if (exempt.some((p) => req.path === p || req.path.startsWith(`${p}/`))) return next();
    const origin = req.get("origin");
    if (!origin) return next();
    if (allowedOrigins().includes(trimOrigin(origin))) return next();
    securityLog("origin_rejected", req, { origin });
    return res.status(403).json({ message: "Request not allowed" });
  };
}

/* ------------------------------------------------------------------ *
 * NoSQL operator injection
 * ------------------------------------------------------------------ */

// A JSON body like {"email": {"$ne": null}} would reach Mongoose as a query
// operator. No legitimate request uses "$"-keys, so refuse them outright.
function hasOperatorKey(value, depth = 0) {
  if (depth > 20 || value === null || typeof value !== "object") return false;
  if (Buffer.isBuffer(value)) return false;
  for (const key of Object.keys(value)) {
    if (key.startsWith("$")) return true;
    if (hasOperatorKey(value[key], depth + 1)) return true;
  }
  return false;
}

function rejectOperatorKeys(req, res, next) {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
    securityLog("operator_key_rejected", req);
    return res.status(400).json({ message: "Invalid request" });
  }
  return next();
}

/* ------------------------------------------------------------------ *
 * Rate limits (in memory: fine for the single pm2 process)
 * ------------------------------------------------------------------ */

function limiter({ name, windowMinutes, max, keyGenerator, skip, message, failuresOnly = false }) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // Count only failed attempts (status >= 400), so signing in normally
    // never uses up the allowance.
    skipSuccessfulRequests: failuresOnly,
    ...(keyGenerator ? { keyGenerator } : {}),
    ...(skip ? { skip } : {}),
    handler: (req, res) => {
      securityLog("rate_limited", req, { limiter: name });
      res.status(429).json({ message: message || "Too many requests. Please wait a few minutes and try again." });
    },
  });
}

const emailOf = (req) =>
  typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
const userOrIp = (req) => (req.user?._id ? `user:${req.user._id}` : `ip:${req.ip}`);
const readsOnly = (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS";

function buildLimiters() {
  return {
    // Per address and account, so one attacker can't lock out a real user
    // and a shared office IP isn't blocked by one person's typos.
    login: limiter({
      name: "login",
      windowMinutes: 15,
      max: 10,
      keyGenerator: (req) => `${req.ip}|${emailOf(req)}`,
      message: "Too many sign-in attempts. Please wait 15 minutes and try again.",
      failuresOnly: true,
    }),
    loginPerIp: limiter({ name: "login_ip", windowMinutes: 15, max: 50, failuresOnly: true }),
    register: limiter({ name: "register", windowMinutes: 60, max: 10 }),
    passwordChange: limiter({ name: "password_change", windowMinutes: 15, max: 10, keyGenerator: userOrIp, failuresOnly: true }),
    contactForm: limiter({ name: "contact_form", windowMinutes: 60, max: 5 }),
    newsletter: limiter({ name: "newsletter", windowMinutes: 60, max: 10 }),
    commentWrites: limiter({ name: "comment_writes", windowMinutes: 10, max: 20, keyGenerator: userOrIp, skip: readsOnly }),
    adminKey: limiter({ name: "admin_key", windowMinutes: 15, max: 10 }),
    // Forgot password: per address, so many reset emails can't be sent to one
    // inbox from many IPs, and per IP, so one client can't email everyone.
    // The answer is the same either way (see Routes/auth.js).
    forgotPerIp: limiter({ name: "forgot_password_ip", windowMinutes: 60, max: 10 }),
    forgotPerEmail: limiter({
      name: "forgot_password_email",
      windowMinutes: 60,
      max: 3,
      keyGenerator: (req) => `email:${emailOf(req)}`,
    }),
    resetPassword: limiter({ name: "reset_password", windowMinutes: 15, max: 10, failuresOnly: true }),
    supervisionInvites: limiter({ name: "supervision_invites", windowMinutes: 15, max: 30, keyGenerator: userOrIp, skip: readsOnly }),
    webhook: limiter({ name: "webhook", windowMinutes: 1, max: 30 }),
    // A ceiling for everything else. Generous, and it skips video streaming
    // (many Range requests per view) and PayFast's callbacks.
    general: limiter({
      name: "general",
      windowMinutes: 5,
      max: 1500,
      skip: (req) => req.path.startsWith("/content/") || req.path.startsWith("/payfast/callback"),
    }),
  };
}

/* ------------------------------------------------------------------ *
 * Errors
 * ------------------------------------------------------------------ */

function notFound(req, res) {
  res.status(404).json({ message: "Not found" });
}

/**
 * Last stop for errors. Client errors keep their status (bad JSON, body too
 * large); everything else is a plain 500. Stack traces stay in the log.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = Number(err?.status || err?.statusCode) || 500;
  if (res.headersSent) return req.socket?.destroy();
  if (status >= 400 && status < 500) {
    const message =
      err.type === "entity.parse.failed"
        ? "Invalid JSON"
        : err.type === "entity.too.large"
          ? "Request too large"
          : err.expose && err.message
            ? err.message
            : "Invalid request";
    return res.status(status).json({ message });
  }
  console.error(`[ERROR] ${req.method} ${req.baseUrl || ""}${req.path}:`, err);
  return res.status(500).json({ message: "Something went wrong" });
}

module.exports = {
  allowedOrigins,
  originCheck,
  hasOperatorKey,
  rejectOperatorKeys,
  buildLimiters,
  notFound,
  errorHandler,
};
