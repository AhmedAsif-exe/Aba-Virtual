import { Navigate, useLocation } from "react-router-dom";
import { useProjectContext } from "Utils/Context";

/**
 * Every game needs a login, free ones included. Wraps a game's route: logged
 * out, the visitor goes to the login page and comes straight back to this
 * game afterwards. The game isn't started until then.
 *
 * FFC's games are part of this app's code, so this is a website check only;
 * paid FFC levels are also checked against the server by useGameAccessGuard.
 */
export default function RequireLogin({ children }) {
  const { loggedIn, loading } = useProjectContext();
  const { pathname } = useLocation();
  if (loading) return null;
  if (!loggedIn) return <Navigate to="/login" state={{ from: pathname }} replace />;
  return children;
}
