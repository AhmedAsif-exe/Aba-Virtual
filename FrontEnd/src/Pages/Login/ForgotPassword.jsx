import * as React from "react";
import { useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import FormControl from "@mui/material/FormControl";
import FormLabel from "@mui/material/FormLabel";
import Link from "@mui/material/Link";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import api from "axiosInstance";
import { Card, SignInContainer } from "./Login";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const errorText = (err, fallback) => err?.response?.data?.message || fallback;

/**
 * /forgot-password: asks for an email and sends a one-time reset link.
 * The answer is the same whether or not the address has an account.
 */
export function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = React.useState("");
  const [sent, setSent] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!EMAIL_RE.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    setBusy(true);
    try {
      const res = await api.post("/auth/forgot-password", { email: email.trim() });
      setSent(res.data?.message || "If an account exists for that email, we've sent a reset link.");
    } catch (err) {
      setError(errorText(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SignInContainer direction="column" justifyContent="center">
      <Card variant="outlined">
        <Typography component="h1" variant="h4" sx={{ width: "100%", fontSize: "clamp(1.8rem, 8vw, 2.1rem)" }}>
          Forgot your password?
        </Typography>
        {sent ? (
          <Alert severity="success" sx={{ textAlign: "left" }}>
            {sent} The link works once and expires in 30 minutes.
          </Alert>
        ) : (
          <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography color="text.secondary">
              Enter the email you use for ABA Virtual and we'll send you a link to choose a new password.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
            <FormControl>
              <FormLabel htmlFor="forgot-email">Email</FormLabel>
              <TextField
                id="forgot-email"
                type="email"
                name="email"
                placeholder="your@email.com"
                autoComplete="email"
                autoFocus
                required
                fullWidth
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </FormControl>
            <Button type="submit" fullWidth variant="contained" size="large" disabled={busy}>
              {busy ? "Sending…" : "Send reset link"}
            </Button>
          </Box>
        )}
        <Link component="button" type="button" variant="body2" onClick={() => navigate("/login")} sx={{ alignSelf: "center" }}>
          Back to log in
        </Link>
      </Card>
    </SignInContainer>
  );
}

// The token moves from the address bar to sessionStorage (this tab only),
// so reading it twice (React's development double render) still finds it.
const RESET_KEY = "passwordResetToken";
function takeResetToken() {
  const fromHash = window.location.hash.replace(/^#/, "");
  if (/^[A-Za-z0-9_-]{43}$/.test(fromHash)) {
    try {
      sessionStorage.setItem(RESET_KEY, fromHash);
    } catch {
      // Private mode: still works for this render.
    }
    window.history.replaceState(null, "", window.location.pathname);
    return fromHash;
  }
  try {
    return sessionStorage.getItem(RESET_KEY);
  } catch {
    return null;
  }
}
function forgetResetToken() {
  try {
    sessionStorage.removeItem(RESET_KEY);
  } catch {
    // nothing stored
  }
}

/**
 * /reset-password#<token>: choose a new password from the emailed link.
 * The token is in the #fragment (never sent to a server or kept in its
 * logs) and is taken off the address bar as soon as the page reads it.
 */
export function ResetPassword() {
  const navigate = useNavigate();
  const [token] = React.useState(takeResetToken);
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (password.length < 8) return setError("Your new password must be at least 8 characters long.");
    if (password.length > 128) return setError("Your new password must be at most 128 characters long.");
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    try {
      const res = await api.post("/auth/reset-password", { token, password });
      forgetResetToken();
      try {
        localStorage.removeItem("user");
      } catch {
        // nothing stored
      }
      setDone(res.data?.message || "Your password has been changed.");
    } catch (err) {
      setError(errorText(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SignInContainer direction="column" justifyContent="center">
      <Card variant="outlined">
        <Typography component="h1" variant="h4" sx={{ width: "100%", fontSize: "clamp(1.8rem, 8vw, 2.1rem)" }}>
          Choose a new password
        </Typography>
        {!token && !done && (
          <Alert severity="warning" sx={{ textAlign: "left" }}>
            This reset link is incomplete or invalid. Please ask for a new one.
          </Alert>
        )}
        {done && (
          <>
            <Alert severity="success" sx={{ textAlign: "left" }}>
              {done}
            </Alert>
            <Button variant="contained" size="large" onClick={() => navigate("/login")}>
              Log in
            </Button>
          </>
        )}
        {token && !done && (
          <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <FormControl>
              <FormLabel htmlFor="new-password">New password</FormLabel>
              <TextField
                id="new-password"
                type="password"
                autoComplete="new-password"
                helperText="At least 8 characters"
                required
                fullWidth
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormControl>
            <FormControl>
              <FormLabel htmlFor="confirm-password">Confirm new password</FormLabel>
              <TextField
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                fullWidth
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </FormControl>
            <Button type="submit" fullWidth variant="contained" size="large" disabled={busy}>
              {busy ? "Saving…" : "Save new password"}
            </Button>
          </Box>
        )}
        {(!token || error) && !done && (
          <Link component="button" type="button" variant="body2" onClick={() => navigate("/forgot-password")} sx={{ alignSelf: "center" }}>
            Ask for a new link
          </Link>
        )}
      </Card>
    </SignInContainer>
  );
}
