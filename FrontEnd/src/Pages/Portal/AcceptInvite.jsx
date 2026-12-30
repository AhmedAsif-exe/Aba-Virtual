import * as React from "react";
import { Navigate, useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { toast } from "react-toastify";

import { useProjectContext } from "Utils/Context";
import { PortalContainer, PortalLoading } from "./PortalShared";
import { apiError, inviteApi } from "./portalApi";

/**
 * /portal/invite#<token>: a supervisor asked to add this (existing) account
 * as their supervisee. Nothing changes on the account unless its owner,
 * signed in, presses Accept here.
 *
 * The token comes in the link's #fragment, which browsers never send to a
 * server. It is moved to sessionStorage and taken off the address bar, so it
 * survives a detour through the login page without going into a URL.
 */
const KEY = "supervisionInviteToken";

function takeToken() {
  const fromHash = window.location.hash.replace(/^#/, "");
  if (/^[A-Za-z0-9_-]{43}$/.test(fromHash)) {
    try {
      sessionStorage.setItem(KEY, fromHash);
    } catch {
      // Private mode: the token still works for this visit.
    }
    window.history.replaceState(null, "", window.location.pathname);
    return fromHash;
  }
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function forgetToken() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing stored
  }
}

export default function AcceptInvite() {
  const { loggedIn, loading, refreshUser } = useProjectContext();
  const navigate = useNavigate();
  const [token] = React.useState(takeToken);
  const [invite, setInvite] = React.useState(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (loading || !loggedIn || !token) return;
    inviteApi
      .view(token)
      .then((res) => setInvite(res.data))
      .catch((err) => setError(apiError(err, "This invitation couldn't be opened.")));
  }, [loading, loggedIn, token]);

  if (loading) return <PortalLoading />;
  if (!loggedIn) return <Navigate to="/login" state={{ from: "/portal/invite" }} replace />;

  const answer = async (accept) => {
    setBusy(true);
    try {
      const res = accept ? await inviteApi.accept(token) : await inviteApi.decline(token);
      forgetToken();
      toast.success(res.data?.message || (accept ? "Invitation accepted" : "Invitation declined"));
      if (accept) {
        await refreshUser();
        navigate("/portal", { replace: true });
      } else {
        navigate("/", { replace: true });
      }
    } catch (err) {
      setError(apiError(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const who = invite?.supervisor?.name || "A supervisor";

  return (
    <PortalContainer sx={{ maxWidth: "560px" }}>
      <Card variant="outlined" sx={{ p: { xs: 3, sm: 4 } }}>
        <Typography variant="h5" sx={{ fontWeight: 600 }}>
          Supervision invitation
        </Typography>

        {!token && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            This invitation link is incomplete. Please open it again from the email.
          </Alert>
        )}
        {error && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {token && !invite && !error && <PortalLoading />}

        {invite && !error && (
          <>
            <Typography sx={{ mt: 2, overflowWrap: "anywhere" }}>
              <strong>{who}</strong> ({invite.supervisor.email}) would like to add your account as
              their supervisee in the ABA Virtual supervision portal.
            </Typography>
            <Alert severity="info" sx={{ mt: 2 }}>
              If you accept, they will see the fieldwork hours, meetings and assignments you keep in
              the portal. They won't see your password, purchases or anything else on your account.
            </Alert>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              This invitation expires on {new Date(invite.expiresAt).toLocaleDateString()}. If you
              weren't expecting it, decline it.
            </Typography>
            <Stack direction="row" spacing={2} sx={{ mt: 3 }} flexWrap="wrap" useFlexGap>
              <Button variant="contained" onClick={() => answer(true)} disabled={busy}>
                Accept
              </Button>
              <Button variant="outlined" onClick={() => answer(false)} disabled={busy}>
                Decline
              </Button>
            </Stack>
          </>
        )}
      </Card>
    </PortalContainer>
  );
}
