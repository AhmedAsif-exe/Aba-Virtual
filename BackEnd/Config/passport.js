const GoogleStrategy = require("passport-google-oauth20").Strategy;
const LocalStrategy = require("passport-local").Strategy;
const bcrypt = require("bcryptjs");
const User = require("../Schema/User");

module.exports = (passport) => {
  // Serialize user
  // The session keeps the account's sessionVersion from sign-in; a password
  // reset or change raises it, which ends every older session.
  passport.serializeUser((user, done) => done(null, { id: user.id, v: user.sessionVersion || 0 }));

  // Deserialize user
  passport.deserializeUser(async (stored, done) => {
    try {
      // Sessions from before sessionVersion stored the bare id (version 0).
      const id = typeof stored === "string" ? stored : stored?.id;
      const version = typeof stored === "string" ? 0 : Number(stored?.v) || 0;
      if (typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id)) return done(null, false);
      const user = await User.findById(id);
      // A deleted account's old session, or one from before a password
      // reset, simply isn't signed in.
      if (!user || (user.sessionVersion || 0) !== version) return done(null, false);
      done(null, user);
    } catch (err) {
      done(err);
    }
  });

  // Local Strategy (manual login)
  passport.use(
    new LocalStrategy(
      { usernameField: "email", passwordField: "password" },
      async (email, password, done) => {
        try {
          // Strings only: an object here would become a query operator.
          if (typeof email !== "string" || typeof password !== "string") {
            return done(null, false, { message: "Invalid email or password" });
          }
          const user = await User.findOne({ email: email.trim() });

          // One message for an unknown email and a wrong password, so the
          // form can't be used to find out who has an account.
          if (!user) {
            return done(null, false, { message: "Invalid email or password" });
          }

          if (!user.password) {
            return done(null, false, {
              message:
                "This account uses Google login. Please use Google to sign in.",
            });
          }

          const isMatch = await bcrypt.compare(password, user.password);
          return isMatch
            ? done(null, user)
            : done(null, false, { message: "Invalid email or password" });
        } catch (err) {
          return done(err);
        }
      }
    )
  );

  // Google Strategy
  //
  // callbackURL must be an absolute URL, not a relative one. A relative path
  // lets passport build it from the incoming request's own protocol/host,
  // which is wrong behind nginx: it reported plain http:// instead of https,
  // and dropped whatever path prefix nginx uses to route to this API,
  // producing a redirect_uri Google's console never had registered ("Error
  // 400: redirect_uri_mismatch"). Building it from BACKEND_PUBLIC_URL instead
  // — the same publicly-reachable base PayFast's callback already relies on
  // — makes it deterministic.
  const backendBase = (process.env.BACKEND_PUBLIC_URL || "http://localhost:5000").replace(
    /\/+$/,
    "",
  );
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: `${backendBase}/auth/google/callback`,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          // First try to find the user by googleId
          let user = await User.findOne({ googleId: profile.id });

          // If not found by googleId, check if email exists
          if (!user) {
            const existingEmailUser = await User.findOne({
              email: profile.emails[0].value,
            });

            if (existingEmailUser) {
              existingEmailUser.googleId = profile.id;
              existingEmailUser.pfp =
                existingEmailUser.pfp || profile.photos?.[0]?.value || null;
              await existingEmailUser.save();
              user = existingEmailUser;
            } else {
              // Create a new user
              user = await User.create({
                googleId: profile.id,
                name: profile.displayName,
                email: profile.emails[0].value,
                pfp: profile.photos?.[0]?.value || null,
              });
            }
          }

          return done(null, user);
        } catch (err) {
          return done(err, null);
        }
      }
    )
  );
};
