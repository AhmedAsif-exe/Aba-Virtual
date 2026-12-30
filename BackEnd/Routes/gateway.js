const express = require("express");
const User = require("../Schema/User");
const router = express.Router();
const cron = require("node-cron");
// Every day at midnight: drop purchases older than a year. Routes/content.js
// also checks the date on every request, so nothing hinges on this running.
cron.schedule("0 0 * * *", async () => {
  try {
    const oneYear = 365 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const users = await User.find({ "paidItems.0": { $exists: true } });
    for (const user of users) {
      const kept = user.paidItems.filter(
        (item) => now - new Date(item.purchasedAt).getTime() < oneYear,
      );
      if (kept.length === user.paidItems.length) continue;
      user.paidItems = kept;
      await user.save();
    }
  } catch (err) {
    console.error("[CRON] purchase expiry failed:", err.message);
  }
});

const {
  getEurRates,
  FIXED_PKR_PRICES,
  FIXED_EUR_PRICES,
} = require("../Services/pricing");

function classifyCurrency(countryCode) {
  if (!countryCode) return "EUR";
  const cc = countryCode.toUpperCase();
  // Most clients are in Europe or the Middle East, so everyone outside
  // Pakistan sees euros.
  return cc === "PK" ? "PKR" : "EUR";
}

function isLoopback(ip) {
  if (!ip) return true;
  const s = String(ip).replace(/^::ffff:/, "");
  return s === "127.0.0.1" || s === "::1" || s.startsWith("127.");
}

function clientIp(req) {
  const candidates = [
    req.headers["cf-connecting-ip"],
    req.headers["x-real-ip"],
    req.headers["x-forwarded-for"] &&
      String(req.headers["x-forwarded-for"]).split(",")[0].trim(),
    req.ip,
    req.socket?.remoteAddress,
  ];
  for (const c of candidates) {
    if (c && !isLoopback(c)) return String(c).replace(/^::ffff:/, "");
  }
  return "";
}

router.get("/currency", async (req, res) => {
  try {
    // Cloudflare already geolocates every request; XX/T1 mean unknown/Tor.
    const cfCountry = String(req.headers["cf-ipcountry"] || "").toUpperCase();
    let country = /^[A-Z]{2}$/.test(cfCountry) && cfCountry !== "XX" && cfCountry !== "T1"
      ? cfCountry
      : null;

    // Otherwise geolocate the real visitor IP — never an empty lookup (that
    // resolves the server/VPS itself, e.g. NL).
    const ip = !country && clientIp(req);
    if (ip) {
      try {
        const geoRes = await fetch(
          `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,countryCode`,
          { signal: AbortSignal.timeout(3000) },
        );
        if (geoRes.ok) {
          const geo = await geoRes.json();
          if (geo.status === "success") country = geo.countryCode || null;
        }
      } catch (err) {
        console.warn("Geo lookup failed, using browser hint:", err.message);
      }
    }

    // Fallback: browser-supplied country (from client-side geo) when IP is missing
    if (!country && req.query.country) {
      country = String(req.query.country).slice(0, 2).toUpperCase();
    }

    // Local-only override: CURRENCY_DEV_COUNTRY=PK in .env
    if (!country && process.env.CURRENCY_DEV_COUNTRY) {
      country = process.env.CURRENCY_DEV_COUNTRY.slice(0, 2).toUpperCase();
    }

    const currency = classifyCurrency(country);
    const rates = await getEurRates();
    const rate = currency === "EUR" ? 1 : Number(rates[currency]);
    const pkrRate = Number(rates.PKR);
    if (!(rate > 0) || !(pkrRate > 0)) throw new Error(`No rate for ${currency}`);

    // The browser shows Pakistan fixedPkr and everyone else fixedEur.
    res.json({
      currency,
      rate,
      pkrRate,
      fixedPkr: FIXED_PKR_PRICES,
      fixedEur: FIXED_EUR_PRICES,
      country,
    });
  } catch (err) {
    console.error("Currency resolve error:", err);
    res.json({ currency: "EUR", rate: 1, country: null });
  }
});

// Removed 2026-12: the old PayPal/Stripe checkout and its /callback (which
// granted items to any account named in the request, with no payment), and
// GET /:file and /videos/stream/:id (no purchase check, path traversal).
// Checkout is PayFast (Routes/payfast.js); paid files are Routes/content.js.

module.exports = router;
