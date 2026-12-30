// Images only the paid FFC games use. They are not in public/: the backend
// serves them to players who bought the game (GET /games/ffc/assets/:file).
// The host page sets assetBase before loading a paid game (PremiumGame.jsx).
export function premiumAsset(name) {
  const base = (typeof window !== 'undefined' && window.__ffcHost && window.__ffcHost.assetBase) || '/';
  return `${base}${encodeURIComponent(name)}`;
}
