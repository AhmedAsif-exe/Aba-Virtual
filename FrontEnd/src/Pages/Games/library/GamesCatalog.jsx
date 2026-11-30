import { useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useProjectContext } from "Utils/Context";
import { allGames, applyFilter, filterSearch, playPath, readFilter, useGameCatalog } from "./catalog";

/**
 * The games library on /games: filter chips (All domains, Free games, then
 * one per domain), an optional "Free only" switch inside a domain, and the
 * game cards. The filter lives in the address (?filter=free,
 * ?domain=cvc-words&free=1) so a filtered view can be shared as a link.
 *
 * Browsing is open to everyone; playing any game needs a login, after which
 * the visitor comes straight back to the game they picked.
 *
 * ffcGames: FFC's games with `free` and `locked` worked out by GamesHome.
 * onFfcUnlock(ffcId): opens GamesHome's existing purchase window.
 */
export default function GamesCatalog({ ffcGames, onFfcUnlock }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { loggedIn } = useProjectContext();
  const { domains, games, loading, error } = useGameCatalog();

  const filter = readFilter(searchParams, domains);
  const items = useMemo(() => allGames({ domains, games, ffcGames }), [domains, games, ffcGames]);
  const shown = applyFilter(items, filter);
  const groups = domains
    .map((d) => ({ domain: d, games: shown.filter((g) => g.domain === d.slug) }))
    .filter((g) => g.games.length > 0);

  const setFilter = (next) => setSearchParams(new URLSearchParams(filterSearch(next)), { replace: false });
  const here = `${location.pathname}${location.search}`;

  const open = (game) => {
    if (game.kind === "ffc") {
      const path = `/games/domain/1/${game.ffcId}`;
      if (game.locked) return onFfcUnlock(game.ffcId);
      if (!loggedIn) return navigate("/login", { state: { from: path } });
      return navigate(path, { state: { backTo: here } });
    }
    const path = playPath(game.slug);
    if (!loggedIn) return navigate("/login", { state: { from: path } });
    return navigate(path, { state: { backTo: here } });
  };

  const chips = [
    { label: "All domains", active: filter.mode === "all", to: { mode: "all" } },
    { label: "Free games", active: filter.mode === "free", to: { mode: "free" } },
    ...domains.map((d) => ({
      label: d.shortName || d.name,
      title: d.name,
      active: filter.mode === "domain" && filter.domain === d.slug,
      to: { mode: "domain", domain: d.slug, freeOnly: false },
    })),
  ];
  const currentDomain = filter.mode === "domain" ? domains.find((d) => d.slug === filter.domain) : null;

  return (
    <section className="w-full pb-12 text-left" aria-labelledby="games-library-heading">
      <div className="section">
        <h2 id="games-library-heading" className="sr-only">
          Games library
        </h2>

        <nav aria-label="Filter games" className="-mx-5 t:mx-0">
          <ul
            className="m-0 flex list-none gap-2 overflow-x-auto px-5 pb-2 pt-1 t:flex-wrap t:justify-center t:px-0"
            style={{ scrollbarWidth: "thin", WebkitOverflowScrolling: "touch" }}
          >
            {chips.map((chip) => (
              <li key={chip.label} className="shrink-0">
                <button
                  type="button"
                  title={chip.title}
                  aria-pressed={chip.active}
                  onClick={() => setFilter(chip.to)}
                  className={`inline-flex min-h-[44px] items-center whitespace-nowrap rounded-full border px-4 text-[15px] font-semibold transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-teal-500 ${
                    chip.active
                      ? "border-ds-navy-900 bg-ds-navy-900 text-white"
                      : "border-ds-mist-200 bg-white text-ds-ink hover:border-ds-teal-500"
                  }`}
                >
                  {chip.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[15px] text-ds-slate-500" aria-live="polite">
            {currentDomain ? <span className="font-semibold text-ds-ink">{currentDomain.name}: </span> : null}
            {shown.length} {shown.length === 1 ? "game" : "games"}
            {filter.mode === "free" ? " free with an account" : ""}
          </p>
          {filter.mode === "domain" && (
            <button
              type="button"
              role="switch"
              aria-checked={filter.freeOnly}
              onClick={() => setFilter({ ...filter, freeOnly: !filter.freeOnly })}
              className="inline-flex min-h-[44px] items-center gap-3 rounded-lg px-2 text-[15px] font-semibold text-ds-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-teal-500"
            >
              <span
                aria-hidden="true"
                className={`relative inline-block h-6 w-11 rounded-full transition-colors duration-200 ${
                  filter.freeOnly ? "bg-ds-teal-600" : "bg-ds-mist-200"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] duration-200 ${
                    filter.freeOnly ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </span>
              Free only
            </button>
          )}
        </div>

        {error && (
          <p role="status" className="mt-3 rounded-lg bg-ds-cream-50 px-4 py-3 text-[15px] text-ds-ink">
            Some games couldn't be loaded. Please refresh the page to try again.
          </p>
        )}

        {groups.length === 0 && !loading ? (
          <div className="mt-8 rounded-xl border border-dashed border-ds-mist-200 bg-ds-cloud-50 px-6 py-12 text-center">
            <p className="m-0 text-lg font-bold text-ds-ink">No games here yet</p>
            <p className="mx-auto mb-5 mt-2 max-w-md text-[15px] text-ds-slate-500">
              {filter.freeOnly && filter.mode === "domain"
                ? "There are no free games in this domain yet. Turn off “Free only” to see them all."
                : "New games are on the way. Have a look at the others in the meantime."}
            </p>
            <button type="button" className="btn-dark" onClick={() => setFilter({ mode: "all" })}>
              Show all games
            </button>
          </div>
        ) : (
          groups.map(({ domain, games: list }) => (
            <div key={domain.slug} className="mt-8">
              {filter.mode !== "domain" && (
                <h3 className="mb-4 mt-0 text-[22px] font-bold text-ds-ink t:text-[25px]">{domain.name}</h3>
              )}
              <ul className="m-0 grid list-none grid-cols-1 gap-5 p-0 ml:grid-cols-2 l:grid-cols-3 ll:grid-cols-4">
                {list.map((game) => (
                  <li key={game.key}>
                    <GameCard game={game} loggedIn={loggedIn} onOpen={() => open(game)} />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
        {loading && <p className="mt-6 text-center text-[15px] text-ds-slate-500">Loading games…</p>}
      </div>
    </section>
  );
}

function Badge({ tone, children }) {
  const tones = {
    free: "bg-[#e3f4f4] text-ds-ink border-ds-teal-500/50",
    locked: "bg-white/95 text-ds-ink border-ds-mist-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[13px] font-bold leading-none ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

const LockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.4" />
  </svg>
);

function GameCard({ game, loggedIn, onOpen }) {
  let action = "Play";
  if (game.comingSoon) action = "Coming soon";
  else if (game.locked) action = game.kind === "ffc" ? "Unlock" : "Locked";
  else if (!loggedIn) action = "Log in to play";

  return (
    <article
      onClick={onOpen}
      className="card card-hover group flex h-full cursor-pointer flex-col overflow-hidden !rounded-xl"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-ds-cloud-50">
        {game.image ? (
          <img
            src={game.image}
            alt=""
            loading="lazy"
            className={
              game.imageIsIcon
                ? "absolute inset-0 m-auto max-h-[45%] max-w-[45%] object-contain"
                : "h-full w-full object-cover object-top"
            }
          />
        ) : null}
        <div className="absolute left-3 top-3 flex gap-2">
          {game.free && <Badge tone="free">Free</Badge>}
          {game.locked && (
            <Badge tone="locked">
              <LockIcon />
              {game.comingSoon ? "Coming soon" : "Locked"}
            </Badge>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-5">
        {/* Names are shown exactly as given, e.g. "-at Word Family Game". */}
        <h4 className="m-0 text-[19px] font-bold leading-snug text-ds-ink">{game.name}</h4>
        <p className="mb-4 mt-2 flex-1 text-[15px] leading-relaxed text-ds-slate-500">{game.description}</p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          className={`${game.locked ? "btn-ghost" : "btn-dark"} w-full`}
        >
          {action}
          <span className="sr-only"> – {game.name}</span>
        </button>
      </div>
    </article>
  );
}
