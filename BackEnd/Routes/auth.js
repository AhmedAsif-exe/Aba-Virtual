const express = require("express");
const passport = require("passport");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const User = require("../Schema/User");
const { summary: planSummary } = require("../Services/entitlements");
const { planContextFor } = require("../Services/planContext");
const SupervisionShare = require("../Schema/SupervisionShare");
const { securityLog } = require("../Services/securityLog");
const PasswordReset = require("../Schema/PasswordReset");
const { sendPasswordReset } = require("../Services/mailer");

const router = express.Router();

function backendBase() {
  return (process.env.BACKEND_PUBLIC_URL || "http://localhost:5000").replace(
    /\/+$/,
    "",
  );
}

function frontendBase() {
  return (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "");
}

// Same-site paths only: "//host" or "/\host" would be an open redirect.
const isSafePath = (p) =>
  typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && !p.startsWith("/\\");

// Where to land after logging in: the page they were heading to, else their
// own portal home, else the home page.
function landingPath(user, from) {
  if (isSafePath(from)) return from;
  if (user?.portalRole === "supervisor") return "/portal/supervisees";
  if (user?.portalRole === "supervisee") return "/portal";
  return "/";
}

// Passport 0.7 swaps the session on login, so the Google round trip carries
// the destination in its own short-lived cookie instead.
const RETURN_COOKIE = "loginReturnTo";
const RETURN_COOKIE_OPTS = { httpOnly: true, sameSite: "lax", path: "/" };

function readCookie(req, name) {
  const pair = String(req.headers.cookie || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  if (!pair) return null;
  try {
    return decodeURIComponent(pair.slice(name.length + 1));
  } catch {
    return null;
  }
}

const AVATAR_DIR = path.join(__dirname, "..", "uploads", "avatars");
fs.mkdirSync(AVATAR_DIR, { recursive: true });

// Avatars are served publicly from /uploads, on our own domain, so only
// plain raster images: never SVG or anything a browser could run. The saved
// extension comes from this list, not from the uploaded file's name.
const AVATAR_TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: AVATAR_DIR,
    filename: (req, file, cb) => {
      cb(null, `${req.user._id}-${crypto.randomBytes(6).toString("hex")}${AVATAR_TYPES[file.mimetype]}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!AVATAR_TYPES[file.mimetype]) {
      return cb(new Error("Please upload a JPG, PNG, GIF or WebP image"));
    }
    cb(null, true);
  },
});

// First bytes of each allowed type, checked after upload: the browser's
// stated type alone is easy to fake.
function looksLikeImage(filePath) {
  let header;
  try {
    const fd = fs.openSync(filePath, "r");
    header = Buffer.alloc(12);
    fs.readSync(fd, header, 0, 12, 0);
    fs.closeSync(fd);
  } catch {
    return false;
  }
  const hex = header.toString("hex");
  return (
    hex.startsWith("ffd8ff") || // JPEG
    hex.startsWith("89504e470d0a1a0a") || // PNG
    hex.startsWith("474946383761") || hex.startsWith("474946383961") || // GIF
    (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP")
  );
}

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128; // bcrypt ignores anything past 72 bytes anyway
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

// Manual Register
router.post("/register", async (req, res) => {
  const { name, email, password } = req.body || {};
  if (typeof name !== "string" || !name.trim() || name.length > 100) {
    return res.status(400).json({ message: "Please enter your name" });
  }
  if (typeof email !== "string" || email.length > 254 || !EMAIL_RE.test(email.trim())) {
    return res.status(400).json({ message: "Please enter a valid email address" });
  }
  if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    return res
      .status(400)
      .json({ message: `Password must be at least ${MIN_PASSWORD} characters long` });
  }

  try {
    let user = await User.findOne({ email: email.trim() });
    if (user) return res.status(400).json({ message: "User already exists" });

    const hashed = await bcrypt.hash(password, 10);
    user = new User({ name: name.trim(), email: email.trim(), password: hashed });
    await user.save();

    // Signed in straight away (sign-up has no email verification), so a plan
    // chosen before signing up carries on to checkout.
    req.logIn(user, (err) => {
      if (err) return res.status(201).json({ message: "User registered" });
      res.status(201).json({
        message: "User registered",
        user: { _id: user._id, name: user.name, email: user.email, portalRole: null },
      });
    });
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
});

// Manual Login
router.post("/login", (req, res, next) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return res.status(400).json({ message: "Please enter your email and password" });
  }
  passport.authenticate("local", (err, user, info) => {
    if (err) return next(err);
    if (!user) {
      securityLog("login_failed", req);
      return res.status(400).json({ message: info?.message || "Invalid email or password" });
    }
    req.logIn(user, (err) => {
      if (err) return next(err);
      // Serialise explicitly rather than echoing the Mongoose document, which
      // carried the bcrypt hash and googleId back to the browser. The client
      // reads its user from /auth/me anyway; this just stops the login
      // response being the one place a password hash leaves the server.
      res.json({
        message: "Login successful",
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          pfp: user.pfp,
          role: user.role,
          portalRole: user.portalRole || null,
          mustChangePassword: !!user.mustChangePassword,
        },
      });
    });
  })(req, res, next);
});

// Google OAuth
router.get(
  "/google",
  (req, res, next) => {
    if (isSafePath(req.query.from)) {
      res.cookie(RETURN_COOKIE, req.query.from, { ...RETURN_COOKIE_OPTS, maxAge: 10 * 60 * 1000 });
    } else {
      res.clearCookie(RETURN_COOKIE, RETURN_COOKIE_OPTS);
    }
    next();
  },
  passport.authenticate("google", { scope: ["profile", "email"] })
);

router.get(
  "/google/callback",
  passport.authenticate("google", { failureRedirect: "/" }),
  (req, res) => {
    const from = readCookie(req, RETURN_COOKIE);
    res.clearCookie(RETURN_COOKIE, RETURN_COOKIE_OPTS);
    res.redirect(`${frontendBase()}${landingPath(req.user, from)}`);
  }
);

// routes/auth.js
router.post("/logout", (req, res) => {
  req.logout((err) => {
    if (err) {
      return res.status(500).json({ message: "Error logging out" });
    }
    req.session.destroy(() => {
      res.clearCookie("connect.sid"); // clear the cookie
      res.json({ message: "Logged out successfully" });
    });
  });
});
router.get("/me", async (req, res) => {
  if (req.isAuthenticated && req.isAuthenticated()) {
    // How many supervisors have shared their portal with this email; drives
    // the "Shared with me" menu entry. Never blocks the response on failure.
    const sharedWithMe = await SupervisionShare.countDocuments({
      email: String(req.user.email || "").toLowerCase(),
    }).catch(() => 0);
    const { name, email, pfp, _id, paidItems, role, password, portalRole, mustChangePassword } =
      req.user;
    res.json({
      user: {
        name,
        email,
        pfp,
        _id,
        paidItems,
        role,
        hasPassword: !!password,
        // Supervision portal. `portalRole` drives which portal screens the
        // frontend offers; it is read-only here and set only by
        // scripts/promoteSupervisor.js or by a supervisor creating an
        // account. The frontend guard is cosmetic — every supervision route
        // re-checks this server-side (Middleware/supervisionAuth.js).
        portalRole: portalRole || null,
        mustChangePassword: !!mustChangePassword,
        // The supervisor's plan from Services/entitlements.js: plan key, end
        // date, whether they can write, and which features it includes. Drives
        // the plans page, banners and which controls show; every limit is
        // still enforced server-side.
        supervisionPlan: planSummary(req.user, await planContextFor(req.user._id)),
        sharedWithMe,
        // ABA Virtual staff (scripts/promoteAdmin.js). Shows the admin
        // screen; /admin re-checks it on every request.
        siteAdmin: req.user.siteAdmin === true,
      },
    });
  } else {
    res.status(401).json({ message: "Not authenticated" });
  }
});

function ensureAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  return res.status(401).json({ message: "Not authenticated" });
}

const ROLES = ["Parent", "Trainer", "Caretaker"];

// Update the caller's own profile. Only `role` is editable here today.
//
// Do NOT widen this to spread req.body, and do NOT add `portalRole` to ROLES.
// This route lets a user set their own value, so anything reachable from here
// is self-grantable: putting portal access in reach would let any customer
// hand themselves a supervisee's — or a supervisor's — view of every trainee's
// hour log. `role` is a self-declared descriptor; portalRole is a permission
// and is only ever written server-side.
router.patch("/profile", ensureAuth, async (req, res) => {
  const { role } = req.body || {};
  if (role !== undefined && role !== null && !ROLES.includes(role)) {
    return res.status(400).json({ message: "Invalid role" });
  }

  req.user.role = role || null;
  await req.user.save();
  res.json({ role: req.user.role });
});

// Change (or, for Google-only accounts with no password yet, set) the
// caller's password. Existing local accounts must prove they know the
// current password; Google-only accounts have none to prove.
router.post("/change-password", ensureAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};

  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD || newPassword.length > MAX_PASSWORD) {
    return res
      .status(400)
      .json({ message: `New password must be at least ${MIN_PASSWORD} characters long` });
  }

  if (req.user.password) {
    const isMatch = await bcrypt.compare(
      typeof currentPassword === "string" ? currentPassword : "",
      req.user.password,
    );
    if (!isMatch) {
      securityLog("password_change_failed", req);
      return res.status(400).json({ message: "Current password is incorrect" });
    }
  }

  req.user.password = await bcrypt.hash(newPassword, 10);
  // A supervisee created by the supervisor starts on a generated password and
  // is locked out of the portal until they replace it; this is where that
  // lock lifts.
  req.user.mustChangePassword = false;
  // Signs the account out everywhere else; this browser signs in again below.
  req.user.sessionVersion = (req.user.sessionVersion || 0) + 1;
  await req.user.save();
  await PasswordReset.updateMany({ userId: req.user._id, usedAt: null }, { $set: { usedAt: new Date() } });
  req.login(req.user, (err) => {
    if (err) return res.status(500).json({ message: "Something went wrong" });
    res.json({ message: "Password updated" });
  });
});

/* ------------------------------------------------------------------ *
 * Forgot password
 *
 * POST /auth/forgot-password { email } always gives the same answer, so it
 * can't be used to find out who has an account; the email is sent in the
 * background so the response time doesn't tell either. The link's token is
 * random (256 bits), stored only as a SHA-256, works once, and expires after
 * PasswordReset.RESET_MINUTES. Asking again replaces the earlier link.
 * Rate limited per IP and per address (app.js).
 *
 * POST /auth/reset-password { token, password } sets the new password, ends
 * every existing session for the account, and lifts a supervisor-issued
 * temporary password.
 * ------------------------------------------------------------------ */
const FORGOT_REPLY =
  "If an account exists for that email, we've sent a link to reset its password. Please check your inbox and spam folder.";
const RESET_INVALID = "This reset link is invalid or has expired. Please ask for a new one.";
const RESET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const hashResetToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const escapeForRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.post("/forgot-password", async (req, res, next) => {
  try {
    const raw = req.body?.email;
    if (typeof raw !== "string" || raw.length > 254 || !EMAIL_RE.test(raw.trim())) {
      return res.status(400).json({ message: "Please enter a valid email address" });
    }
    const email = raw.trim().toLowerCase();
    const user = await User.findOne({ email: new RegExp(`^${escapeForRegex(email)}$`, "i") });
    if (user) {
      await PasswordReset.deleteMany({ userId: user._id, usedAt: null });
      const token = crypto.randomBytes(32).toString("base64url");
      await PasswordReset.create({
        userId: user._id,
        tokenHash: hashResetToken(token),
        expiresAt: new Date(Date.now() + PasswordReset.RESET_MINUTES * 60 * 1000),
      });
      // Not awaited: the reply must take as long with or without an account.
      sendPasswordReset({ user: { name: user.name, email: user.email }, token, minutes: PasswordReset.RESET_MINUTES })
        .then((sent) => { if (!sent) console.warn(`[AUTH] reset email not sent for user ${user._id}`); })
        .catch(() => {});
      securityLog("password_reset_requested", req, { userId: String(user._id) });
    } else {
      securityLog("password_reset_unknown_email", req);
    }
    res.json({ message: FORGOT_REPLY });
  } catch (err) {
    next(err);
  }
});

router.post("/reset-password", async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    if (typeof token !== "string" || !RESET_TOKEN_RE.test(token)) {
      securityLog("password_reset_invalid", req);
      return res.status(400).json({ message: RESET_INVALID });
    }
    if (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
      return res.status(400).json({ message: `Password must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters long` });
    }
    // Used up here, before anything else, so the same link can't win twice.
    const reset = await PasswordReset.findOneAndUpdate(
      { tokenHash: hashResetToken(token), usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { new: true },
    );
    if (!reset) {
      securityLog("password_reset_invalid", req);
      return res.status(400).json({ message: RESET_INVALID });
    }
    const hash = await bcrypt.hash(password, 10);
    const result = await User.updateOne(
      { _id: reset.userId },
      { $set: { password: hash, mustChangePassword: false }, $inc: { sessionVersion: 1 } },
    );
    if (!result.matchedCount) return res.status(400).json({ message: RESET_INVALID });
    // Any other links still out for this account stop working too.
    await PasswordReset.updateMany({ userId: reset.userId, usedAt: null }, { $set: { usedAt: new Date() } });
    securityLog("password_reset_done", req, { userId: String(reset.userId) });
    res.json({ message: "Your password has been changed. Please sign in with your new password." });
  } catch (err) {
    next(err);
  }
});

// Upload/replace the caller's profile picture.
router.post("/avatar", ensureAuth, (req, res) => {
  avatarUpload.single("avatar")(req, res, async (err) => {
    if (err) {
      return res.status(400).json({
        message: err.code === "LIMIT_FILE_SIZE" ? "The image must be under 5 MB" : err.message,
      });
    }
    if (!req.file) return res.status(400).json({ message: "No file uploaded" });
    if (!looksLikeImage(req.file.path)) {
      fs.unlink(req.file.path, () => {});
      securityLog("avatar_rejected", req, { mimetype: req.file.mimetype });
      return res.status(400).json({ message: "Please upload a JPG, PNG, GIF or WebP image" });
    }

    const previousPfp = req.user.pfp;
    req.user.pfp = `${backendBase()}/uploads/avatars/${req.file.filename}`;
    await req.user.save();

    // Best-effort cleanup of the previous locally-hosted avatar (never a
    // Google photo URL, which lives outside AVATAR_DIR and must not be touched).
    if (previousPfp?.includes("/uploads/avatars/")) {
      const oldPath = path.join(AVATAR_DIR, path.basename(previousPfp));
      fs.unlink(oldPath, () => {});
    }

    res.json({ pfp: req.user.pfp });
  });
});

module.exports = router;
