const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const User = require('../Schema/User');

// Constant-time compare for the admin key, so it can't be guessed byte by byte.
const crypto = require('crypto');
function sameSecret(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// Simple auth guard leveraging passport session
function ensureAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  return res.status(401).json({ message: 'Not authenticated' });
}

// Helper: determine if user owns Domain 1 bundle
function hasDomain1Bundle(user) {
  return Array.isArray(user.paidItems) && user.paidItems.some(item => item.id === 'domain1-bundle-levels-3-10');
}

// Helper: determine if user owns a specific game individually
function hasIndividualGame(user, gameId) {
  const gameItemId = `domain1-game-${gameId}`;
  return Array.isArray(user.paidItems) && user.paidItems.some(item => item.id === gameItemId);
}

// Helper: check if user has access to a specific game (either through bundle or individual purchase)
function hasGameAccess(user, gameId) {
  return hasDomain1Bundle(user) || hasIndividualGame(user, gameId);
}

// GET /games/access/:domainId/:gameId  -> { allowed: boolean }
router.get('/access/:domainId/:gameId', ensureAuth, async (req, res) => {
  const domainId = Number(req.params.domainId);
  const gameId = Number(req.params.gameId);
  if (domainId !== 1) {
    // Future domains: default deny until implemented
    return res.json({ allowed: false });
  }
  if (gameId <= 2) return res.json({ allowed: true });
  
  // Fetch fresh user data from database to avoid session cache issues
  try {
    const freshUser = await User.findById(req.user._id);
    const hasAccess = hasGameAccess(freshUser, gameId);
    return res.json({ allowed: hasAccess });
  } catch (error) {
    console.error('Error fetching fresh user data:', error);
    // Fail closed: a purchase that can't be checked isn't assumed.
    return res.status(503).json({ allowed: false });
  }
});

// Bulk access map for a domain
router.get('/access-map/:domainId', ensureAuth, async (req, res) => {
  const domainId = Number(req.params.domainId);
  if (domainId !== 1) return res.json({ domainId, allowed: [] });
  
  try {
    // Fetch fresh user data from database to avoid session cache issues
    const freshUser = await User.findById(req.user._id);
    const allowed = [];
    for (let i = 1; i <= 10; i++) {
      if (i <= 2 || hasGameAccess(freshUser, i)) allowed.push(i);
    }
    res.json({ domainId, allowed });
  } catch (error) {
    console.error('Error fetching fresh user data for access map:', error);
    // Fail closed: only the free levels until purchases can be checked.
    res.json({ domainId, allowed: [1, 2] });
  }
});

// Helper function to add domain1 bundle to a user by email
async function addDomain1BundleToUser(email) {
  try {
    const user = await User.findOne({ email });
    if (!user) {
      throw new Error(`User with email ${email} not found`);
    }
    
    const bundleItem = 'domain1-bundle-levels-3-10';
    
    // Check if already has the bundle
    if (user.paidItems.some(item => item.id === bundleItem)) {
      return {
        success: true,
        message: 'User already owns the Domain 1 bundle',
        paidItems: user.paidItems
      };
    }
    
    // Add the bundle
    user.paidItems.push({ id: bundleItem, purchasedAt: new Date() });
    await user.save();
    
    return {
      success: true,
      message: 'Domain 1 bundle added successfully!',
      paidItems: user.paidItems
    };
  } catch (error) {
    return {
      success: false,
      message: error.message
    };
  }
}

// Helper function to add individual game to a user by email
async function addIndividualGameToUser(email, gameId) {
  try {
    const user = await User.findOne({ email });
    if (!user) {
      throw new Error(`User with email ${email} not found`);
    }
    
    if (gameId < 3 || gameId > 10) {
      throw new Error('Game ID must be between 3 and 10');
    }
    
    const gameItem = `domain1-game-${gameId}`;
    
    // Check if already has this game
    if (user.paidItems.some(item => item.id === gameItem)) {
      return {
        success: true,
        message: `User already owns Game ${gameId}`,
        paidItems: user.paidItems
      };
    }
    
    // Add the game
    user.paidItems.push({ id: gameItem, purchasedAt: new Date() });
    await user.save();
    
    return {
      success: true,
      message: `Game ${gameId} added successfully!`,
      paidItems: user.paidItems
    };
  } catch (error) {
    return {
      success: false,
      message: error.message
    };
  }
}

// ADMIN ROUTE: Add domain1 bundle to user by email (requires admin secret key)
router.post('/admin/add-bundle', async (req, res) => {
  try {
    const { email, adminKey } = req.body;
    
    // Security checks
    if (!email || !adminKey) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email and adminKey are required' 
      });
    }
    
    // Verify admin key matches environment variable
    const correctAdminKey = process.env.ADMIN_SECRET_KEY;
    if (!correctAdminKey) {
      return res.status(500).json({ 
        success: false, 
        message: 'Admin functionality not configured' 
      });
    }
    
    if (!sameSecret(adminKey, correctAdminKey)) {
      // Log suspicious activity
      console.warn(`[SECURITY] Invalid admin key attempt from IP: ${req.ip}, User-Agent: ${req.get('User-Agent')}`);
      return res.status(403).json({ 
        success: false, 
        message: 'Invalid admin key' 
      });
    }
    
    // Rate limiting check (simple in-memory approach)
    const clientIp = req.ip;
    const now = Date.now();
    if (!router.adminAttempts) router.adminAttempts = new Map();
    
    const attempts = router.adminAttempts.get(clientIp) || [];
    const recentAttempts = attempts.filter(time => now - time < 3600000); // 1 hour
    
    if (recentAttempts.length >= 5) {
      console.warn(`[SECURITY] Rate limit exceeded for admin endpoint from IP: ${clientIp}`);
      return res.status(429).json({ 
        success: false, 
        message: 'Too many requests, try again later' 
      });
    }
    
    // Record this attempt
    recentAttempts.push(now);
    router.adminAttempts.set(clientIp, recentAttempts);
    
    // Execute the bundle addition
    const result = await addDomain1BundleToUser(email);
    
    // Log successful admin action
    if (result.success) {
      console.log(`[ADMIN] Domain 1 bundle added to user: ${email} from IP: ${clientIp}`);
    }
    
    res.json(result);
    
  } catch (error) {
    console.error('Error in admin add-bundle:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
});

// ADMIN ROUTE: Add individual game to user by email (requires admin secret key)
router.post('/admin/add-game', async (req, res) => {
  try {
    const { email, gameId, adminKey } = req.body;
    
    // Security checks
    if (!email || !gameId || !adminKey) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email, gameId, and adminKey are required' 
      });
    }
    
    // Verify admin key matches environment variable
    const correctAdminKey = process.env.ADMIN_SECRET_KEY;
    if (!correctAdminKey) {
      return res.status(500).json({ 
        success: false, 
        message: 'Admin functionality not configured' 
      });
    }
    
    if (!sameSecret(adminKey, correctAdminKey)) {
      // Log suspicious activity
      console.warn(`[SECURITY] Invalid admin key attempt from IP: ${req.ip}, User-Agent: ${req.get('User-Agent')}`);
      return res.status(403).json({ 
        success: false, 
        message: 'Invalid admin key' 
      });
    }
    
    // Rate limiting check (simple in-memory approach)
    const clientIp = req.ip;
    const now = Date.now();
    if (!router.adminAttempts) router.adminAttempts = new Map();
    
    const attempts = router.adminAttempts.get(clientIp) || [];
    const recentAttempts = attempts.filter(time => now - time < 3600000); // 1 hour
    
    if (recentAttempts.length >= 5) {
      console.warn(`[SECURITY] Rate limit exceeded for admin endpoint from IP: ${clientIp}`);
      return res.status(429).json({ 
        success: false, 
        message: 'Too many requests, try again later' 
      });
    }
    
    // Record this attempt
    recentAttempts.push(now);
    router.adminAttempts.set(clientIp, recentAttempts);
    
    // Execute the game addition
    const result = await addIndividualGameToUser(email, Number(gameId));
    
    // Log successful admin action
    if (result.success) {
      console.log(`[ADMIN] Game ${gameId} added to user: ${email} from IP: ${clientIp}`);
    }
    
    res.json(result);
    
  } catch (error) {
    console.error('Error in admin add-game:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Internal server error' 
    });
  }
});

// ---------------------------------------------------------------------------
// Paid FFC games (Domain 1, levels 3-10). Their code is not in the website's
// public bundle: FrontEnd/scripts/build-premium-games.js builds one script
// per level into premium-games/ffc/, and only these routes send them, after
// checking the session and, from the database, that the player bought the
// level (the bundle or that level). Nothing is assumed if that check fails.
const { securityLog } = require('../Services/securityLog');

function premiumDir() {
  return path.resolve(process.env.PREMIUM_GAMES_DIR || path.join(__dirname, '..', 'premium-games', 'ffc'));
}
const PREMIUM_SCRIPT = /^game([3-9]|10)\.js$/;
// Images only the paid levels use, and the level each belongs to.
const PREMIUM_ASSETS = {
  'junglebg.jpg': 4,
  'checkers.jpg': 5,
  'hospital.jpg': 6,
  'school.jpg': 8,
  'forest.jpg': 9,
};

async function sendPremium(req, res, gameId, fileName, headers) {
  let user;
  try {
    user = await User.findById(req.user._id).select('paidItems').lean();
  } catch (err) {
    console.error('[GAMES] purchase check failed:', err.message);
    return res.status(503).json({ message: 'Please try again shortly' });
  }
  if (!user) return res.status(401).json({ message: 'Not authenticated' });
  if (!hasGameAccess(user, gameId)) {
    securityLog('premium_game_denied', req, { gameId });
    return res.status(403).json({ message: 'This level needs to be purchased' });
  }
  const filePath = path.join(premiumDir(), fileName);
  res.set({ 'X-Content-Type-Options': 'nosniff', ...headers });
  return res.sendFile(filePath, { dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ message: 'Not found' });
  });
}

// GET /games/ffc/game3.js ... game10.js
router.get('/ffc/:file', ensureAuth, (req, res) => {
  const match = PREMIUM_SCRIPT.exec(req.params.file);
  if (!match) return res.status(404).json({ message: 'Not found' });
  return sendPremium(req, res, Number(match[1]), req.params.file, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'private, no-store',
  });
});

// GET /games/ffc/assets/<image>
router.get('/ffc/assets/:file', ensureAuth, (req, res) => {
  const name = req.params.file;
  if (!Object.prototype.hasOwnProperty.call(PREMIUM_ASSETS, name)) return res.status(404).json({ message: 'Not found' });
  return sendPremium(req, res, PREMIUM_ASSETS[name], path.join('assets', name), {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, max-age=3600',
  });
});

// ---------------------------------------------------------------------------
// The HTML games library (games/manifest.json, Services/gameCatalog.js):
// Sentence Formation, CVC Words, Fun & Play, and whatever is added next.
//
// Anyone may browse the catalog. Playing needs a signed-in session, free
// games included, and a paid game also needs its product in User.paidItems.
// The files live outside any public folder and are only ever sent by
// GET /games/file/:slug below, after those checks, so typing a game's URL
// while logged out gets a "please log in" page, never the game.
const { catalog, canPlay, publicGame } = require('../Services/gameCatalog');

const FIT_DIR = path.join(__dirname, '..', 'games', 'fit');
const FIT_JS = fs.readFileSync(path.join(FIT_DIR, 'fit.js'), 'utf8');
const FIT_CSS = fs.readFileSync(path.join(FIT_DIR, 'fit.css'), 'utf8');

// Origin of the website, the only page allowed to show a game in a frame.
function siteOrigin() {
  try {
    return new URL(process.env.FRONTEND_URL).origin;
  } catch {
    return null;
  }
}

function gameHeaders(res) {
  const site = siteOrigin();
  res.set({
    // The game may only run its own inline code, load Google's fonts and
    // nothing else: no requests out, so no player data can leave the page.
    // `sandbox` keeps it away from the website's cookies and pages even when
    // opened directly. Speech (speechSynthesis) needs no network or flag.
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'unsafe-inline'",
      "style-src 'unsafe-inline' https://fonts.googleapis.com",
      'font-src https://fonts.gstatic.com',
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors 'self'${site ? ` ${site}` : ''}`,
      'sandbox allow-scripts allow-top-navigation-by-user-activation',
    ].join('; '),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The small page sent instead of a game: logged out, or locked.
function noticePage(res, status, game, heading, text, linkText) {
  const link = `${siteOrigin() || ''}/games/play/${game.slug}`;
  return res
    .status(status)
    .type('html')
    .send(
      '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        `<title>${escapeHtml(heading)} | ABA Virtual</title>` +
        '<body style="font-family:Raleway,system-ui,sans-serif;color:#14293a;text-align:center;padding:40px 16px">' +
        `<h1 style="font-size:1.4rem">${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p>` +
        `<p><a href="${escapeHtml(link)}" target="_top" style="color:#265c7e;font-weight:600">${escapeHtml(linkText)}</a></p></body></html>`,
    );
}

// The game's page with the screen-fit layer (games/fit/) added to its <head>.
// The game's own file is sent otherwise untouched.
function gameHtml(game) {
  const html = fs.readFileSync(game.filePath, 'utf8');
  if (!game.fit) return html;
  const css = fs.readFileSync(game.fit.cssPath, 'utf8');
  // The config is checked at load (no "<" anywhere); escaping anyway keeps a
  // "</script>" from ever closing the tag early.
  const config = JSON.stringify(game.fit.config).replace(/</g, '\\u003c');
  const layer =
    `<style id="aba-fit">\n${FIT_CSS}\n${css}\n</style>\n` +
    `<script id="aba-fit-js">window.__abaFit=${config};\n${FIT_JS}</script>\n`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${layer}</head>`) : layer + html;
}

// GET /games/catalog -> the domains and games for the Games page. Public:
// browsing needs no account. `unlocked` says whether this visitor may play.
router.get('/catalog', (req, res) => {
  const user = req.isAuthenticated && req.isAuthenticated() ? req.user : null;
  res.set('Cache-Control', 'no-store');
  res.json({
    domains: catalog.domains,
    games: catalog.games.map((g) => publicGame(g, user)),
  });
});

// GET /games/file/:slug -> the game's page, for signed-in users who may play it.
router.get('/file/:slug', (req, res) => {
  const game = catalog.bySlug.get(req.params.slug);
  if (!game) return res.status(404).type('text/plain').send('Game not found');
  gameHeaders(res);
  const user = req.isAuthenticated && req.isAuthenticated() ? req.user : null;
  if (!user) {
    return noticePage(
      res,
      401,
      game,
      'Please log in to play',
      game.access === 'free' ? 'This game is free with an ABA Virtual account.' : 'Log in to your ABA Virtual account to play.',
      'Log in and play',
    );
  }
  if (!canPlay(game, user)) {
    return noticePage(res, 403, game, 'This game is locked', 'It will be available soon.', 'Back to the game page');
  }
  return res.type('html').send(gameHtml(game));
});

// The Free Games category's old addresses, before the games got domains.
router.get('/free/:slug', (req, res) => {
  const game = catalog.bySlug.get(req.params.slug);
  if (!game) return res.status(404).type('text/plain').send('Game not found');
  // Relative, so it works behind the /api/ prefix in production too.
  return res.redirect(301, `../file/${game.slug}`);
});


module.exports = router;
module.exports.addDomain1BundleToUser = addDomain1BundleToUser;
module.exports.addIndividualGameToUser = addIndividualGameToUser;
