import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { useProjectContext } from "Utils/Context";
import Seo from "Utils/Seo";
import { gameFileUrl, playPath, useGameCatalog } from "./catalog";

const BAR = 52; // px, the slim bar above the game

/**
 * /games/play/:slug: one game from the library, filling the screen.
 *
 * Layout (the site header and footer are left out on this route, see
 * Layout.jsx): a slim bar (back to games, the game's name, full screen where
 * the browser supports it) and the game below it, 100dvh minus the bar
 * (100vh where dvh isn't supported), inside the notch's safe area. On wide
 * screens the game is centred and at most 1000px wide.
 *
 * This page only decides what to show. The backend is what actually refuses
 * the game file to anyone not logged in or not allowed to play it
 * (BackEnd/Routes/games.js), so the file's URL can't be used to skip this.
 */
export default function GamePlayer() {
  const { slug } = useParams();
  const location = useLocation();
  const { loggedIn, loading: authLoading } = useProjectContext();
  const { games, domains, loading } = useGameCatalog();
  const shell = useRef(null);
  const [isFull, setIsFull] = useState(false);
  const canFull = typeof document !== "undefined" && Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

  useEffect(() => {
    const onChange = () => setIsFull(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  // The page itself never scrolls; the game scrolls inside its frame if it must.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const toggleFull = useCallback(() => {
    const el = shell.current;
    if (!el) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    } else {
      (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
    }
  }, []);

  if (!authLoading && !loggedIn) return <Navigate to="/login" state={{ from: playPath(slug) }} replace />;

  const game = games.find((g) => g.slug === slug);
  if (!loading && !game) return <Navigate to="/games" replace />;

  const domain = game && domains.find((d) => d.slug === game.domain);
  const backTo = location.state?.backTo || (game ? `/games?domain=${game.domain}` : "/games");
  const ready = game && !authLoading;

  return (
    <div
      ref={shell}
      className="fixed inset-0 z-[1200] flex flex-col bg-ds-navy-900 text-white"
      style={{ height: "100vh", maxHeight: "100dvh", minHeight: "100dvh" }}
    >
      <Seo title={game ? game.name : "Game"} noindex />
      <header
        className="flex shrink-0 items-center gap-2 border-b border-white/10 px-2"
        style={{
          height: `calc(${BAR}px + env(safe-area-inset-top, 0px))`,
          paddingTop: "env(safe-area-inset-top, 0px)",
          paddingLeft: "max(8px, env(safe-area-inset-left, 0px))",
          paddingRight: "max(8px, env(safe-area-inset-right, 0px))",
        }}
      >
        <Link
          to={backTo}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1.5 rounded-lg px-2 text-[15px] font-semibold text-white no-underline hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-teal-500"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="hidden mm:inline">Games</span>
          <span className="sr-only mm:hidden">Back to games</span>
        </Link>
        <div className="min-w-0 flex-1 text-center">
          <h1 className="m-0 truncate text-[17px] font-bold leading-tight text-white">{game ? game.name : ""}</h1>
          {domain && <p className="m-0 hidden truncate text-[12px] text-white/70 t:block">{domain.name}</p>}
        </div>
        {canFull ? (
          <button
            type="button"
            onClick={toggleFull}
            aria-label={isFull ? "Exit full screen" : "Full screen"}
            title={isFull ? "Exit full screen" : "Full screen"}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-teal-500"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              {isFull ? (
                <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              )}
            </svg>
          </button>
        ) : (
          // Keeps the title centred where full screen isn't available (iPhone).
          <span className="inline-block w-[44px] shrink-0" aria-hidden="true" />
        )}
      </header>

      <main
        className="flex min-h-0 flex-1 justify-center"
        style={{
          paddingLeft: "env(safe-area-inset-left, 0px)",
          paddingRight: "env(safe-area-inset-right, 0px)",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {!ready ? (
          <p className="m-auto text-white/80">Loading…</p>
        ) : !game.unlocked ? (
          <div className="m-auto max-w-md px-6 text-center">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="mx-auto">
              <rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.4" />
            </svg>
            <h2 className="mb-2 mt-4 text-[25px] font-bold text-white">Locked</h2>
            <p className="m-0 mb-6 text-[16px] text-white/80">
              {game.comingSoon
                ? "This game is coming soon. Check back shortly!"
                : "This game isn't unlocked on your account yet."}
            </p>
            <Link to={backTo} className="btn-on-dark">
              Back to games
            </Link>
          </div>
        ) : (
          <iframe
            key={game.slug}
            src={gameFileUrl(game.slug)}
            title={`${game.name} game`}
            allow="fullscreen; autoplay"
            // Scripts run (speech works); no access to this site's pages or cookies.
            sandbox="allow-scripts allow-top-navigation-by-user-activation"
            referrerPolicy="no-referrer"
            className="block h-full w-full max-w-[1000px] border-0 bg-white"
          />
        )}
      </main>
    </div>
  );
}
