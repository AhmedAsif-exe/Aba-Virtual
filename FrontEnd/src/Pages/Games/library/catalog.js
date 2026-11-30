// The games library on the Games page: domains, games and the filters.
//
// Domains and the HTML games (Sentence Formation, CVC Words, Fun & Play, …)
// come from the backend's games/manifest.json via GET /games/catalog, so
// there is one list to edit (docs/adding-games.md). FFC's own 10 games are
// part of this app and are passed in by GamesHome.
import { useEffect, useState } from "react";
import api from "axiosInstance";
import { useProjectContext } from "Utils/Context";

export const FFC_SLUG = "ffc";

// Used if the catalog can't be loaded, so FFC still shows.
const FALLBACK_DOMAINS = [{ slug: FFC_SLUG, name: "Function, Feature & Class", shortName: "FFC", order: 1, builtIn: true }];

export const playPath = (slug) => `/games/play/${slug}`;
// The game file, from the backend (the login cookie decides whether it's sent).
export const gameFileUrl = (slug) => `${process.env.REACT_APP_BACKEND_URI}games/file/${slug}`;

/**
 * The catalog, refetched when the visitor logs in or out (what they may play
 * changes). `error` is set if it couldn't be loaded.
 */
export function useGameCatalog() {
  const { loggedIn, loading: authLoading } = useProjectContext();
  const [state, setState] = useState({ loading: true, domains: FALLBACK_DOMAINS, games: [], error: null });

  useEffect(() => {
    if (authLoading) return undefined;
    let active = true;
    api
      .get("/games/catalog")
      .then((res) => {
        if (!active) return;
        setState({ loading: false, domains: res.data.domains, games: res.data.games, error: null });
      })
      .catch((error) => {
        if (active) setState((s) => ({ ...s, loading: false, error }));
      });
    return () => {
      active = false;
    };
  }, [loggedIn, authLoading]);

  return state;
}

/**
 * Every game as one list, in domain order then game order. Each item:
 * { key, kind: "ffc" | "html", slug, name, domain, description, image,
 *   free, locked, comingSoon, ffcId? }
 */
export function allGames({ domains, games, ffcGames }) {
  const order = new Map(domains.map((d, i) => [d.slug, i]));
  const items = [
    ...ffcGames.map((g) => ({
      key: `ffc-${g.id}`,
      kind: "ffc",
      ffcId: g.id,
      slug: `ffc-${g.id}`,
      name: g.title,
      domain: FFC_SLUG,
      order: g.id,
      description: g.description,
      image: g.img,
      imageIsIcon: true,
      free: g.free,
      locked: g.locked,
      comingSoon: false,
    })),
    ...games.map((g) => ({
      key: g.slug,
      kind: "html",
      slug: g.slug,
      name: g.name,
      domain: g.domain,
      order: g.order,
      description: g.description,
      image: g.thumb,
      imageIsIcon: false,
      free: g.access === "free",
      locked: !g.unlocked,
      comingSoon: Boolean(g.comingSoon),
    })),
  ];
  return items
    .filter((g) => order.has(g.domain))
    .sort((a, b) => order.get(a.domain) - order.get(b.domain) || a.order - b.order);
}

/**
 * The filter in the address bar:
 *   (nothing)                  all domains
 *   ?filter=free               free games from every domain
 *   ?domain=<slug>             one domain, free and paid
 *   ?domain=<slug>&free=1      one domain, free only
 */
export function readFilter(searchParams, domains) {
  if (searchParams.get("filter") === "free") return { mode: "free", domain: null, freeOnly: true };
  const domain = searchParams.get("domain");
  if (domain && domains.some((d) => d.slug === domain)) {
    return { mode: "domain", domain, freeOnly: searchParams.get("free") === "1" };
  }
  return { mode: "all", domain: null, freeOnly: false };
}

export function filterSearch({ mode, domain, freeOnly }) {
  if (mode === "free") return "?filter=free";
  if (mode === "domain") return `?domain=${encodeURIComponent(domain)}${freeOnly ? "&free=1" : ""}`;
  return "";
}

export function applyFilter(items, filter) {
  return items.filter((g) => (filter.domain ? g.domain === filter.domain : true) && (filter.freeOnly ? g.free : true));
}
