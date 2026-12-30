// The Express app: security middleware, sessions, routes and error handling.
// server.js connects to MongoDB and starts it; tests build it directly.
const path = require("path");
const express = require("express");
const session = require("express-session");
const passport = require("passport");
const cors = require("cors");
const helmet = require("helmet");

const {
  allowedOrigins,
  originCheck,
  rejectOperatorKeys,
  buildLimiters,
  notFound,
  errorHandler,
} = require("./Middleware/security");

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {object} [options]
 * @param {import("express-session").Store} [options.sessionStore] the Mongo
 *   store in production; omitted in tests (in-memory).
 */
function createApp({ sessionStore } = {}) {
  const sessionSecret = process.env.MONGODB_SESSION_SECRET;
  if (!sessionSecret || sessionSecret.length < 16) {
    throw new Error("MONGODB_SESSION_SECRET must be set (at least 16 characters)");
  }

  require("./Config/passport")(passport);

  const app = express();
  app.disable("x-powered-by");
  // nginx is the one proxy in front of the API. Its X-Forwarded-* headers
  // give the real visitor IP (rate limits, logs) and https (secure cookies).
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 1));

  // Security headers. The page CSP for the website itself belongs in nginx
  // (it serves the HTML); API responses are JSON, files and PDFs, and a
  // blanket CSP here would stop PDFs opening in the browser's viewer.
  // Uploaded files and games get their own strict CSP below / in games.js.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      // Images and video are loaded from the site's own pages (same site in
      // production, localhost:3000 → :5000 in development).
      crossOriginResourcePolicy: { policy: "same-site" },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Credentialed CORS for the site's own origin(s) only.
  app.use(
    cors({
      origin: (origin, callback) =>
        callback(null, Boolean(origin) && allowedOrigins().includes(String(origin).replace(/\/+$/, ""))),
      credentials: true,
      // Content-Disposition is exposed so CSV downloads keep the server's file name.
      exposedHeaders: ["Content-Disposition"],
    }),
  );

  // Bodies: JSON (the raw bytes are kept for webhook signatures) and flat
  // form posts (PayFast). Small limits; files go through multer.
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  app.use(rejectOperatorKeys);

  // Public uploads (avatars). Never run as a page, even if something slips
  // past the upload checks.
  app.use(
    "/uploads",
    express.static(path.join(__dirname, "uploads"), {
      dotfiles: "deny",
      index: false,
      redirect: false,
      setHeaders: (res) => {
        res.set("Content-Security-Policy", "default-src 'none'; img-src 'self'; sandbox");
        res.set("X-Content-Type-Options", "nosniff");
      },
    }),
  );

  app.use(
    session({
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      ...(sessionStore ? { store: sessionStore } : {}),
      cookie: {
        httpOnly: true,
        // Lax: sent on normal navigation (Google sign-in comes back as one),
        // not on another site's POSTs: the main CSRF defence.
        sameSite: "lax",
        // Secure whenever the request arrived over https (via nginx).
        secure: "auto",
        maxAge: SEVEN_DAYS_MS,
      },
    }),
  );

  app.use(passport.initialize());
  app.use(passport.session());

  // CSRF backstop: refuse state changes from foreign origins. PayFast and
  // Sanity post from their own servers and are checked by signature.
  app.use(originCheck({ exempt: ["/payfast/callback", "/mail/announce"] }));

  // Rate limits (after passport, so per-user limits know the user).
  const limits = buildLimiters();
  app.use(limits.general);
  app.use("/auth/login", limits.loginPerIp, limits.login);
  app.use("/auth/register", limits.register);
  app.use("/auth/change-password", limits.passwordChange);
  app.use("/mail/send", limits.contactForm);
  app.use("/mail/announce", limits.webhook);
  app.use("/newsletter/subscribe", limits.newsletter);
  app.use("/comments", limits.commentWrites);
  app.use("/games/admin", limits.adminKey);
  app.use("/auth/forgot-password", limits.forgotPerIp, limits.forgotPerEmail);
  app.use("/auth/reset-password", limits.resetPassword);
  app.use("/supervision/invites", limits.supervisionInvites);

  app.use("/auth", require("./Routes/auth"));
  app.use("/comments", require("./Routes/comments"));
  app.use("/paypal", require("./Routes/gateway")); // only /paypal/currency is left here
  app.use("/content", require("./Routes/content"));
  app.use("/mail", require("./Routes/mail"));
  app.use("/newsletter", require("./Routes/newsletter"));
  app.use("/games", require("./Routes/games"));
  app.use("/scores", require("./Routes/scores"));
  app.use("/payfast", require("./Routes/payfast"));
  app.use("/supervision/reports", require("./Routes/observationReports"));
  app.use("/supervision", require("./Routes/supervision"));
  app.use("/boards", require("./Routes/boards"));
  app.use("/admin", require("./Routes/admin"));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
