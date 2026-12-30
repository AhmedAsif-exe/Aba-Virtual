// Paid files (training videos, books, transcripts) and who may open them.
//
// The browser names a resource by its id only. The file name comes from the
// resource's Sanity document (or STATIC_FILES), looked up here on the server,
// and the file must sit directly inside PROTECTED_FILES_DIR. Access needs an
// unexpired purchase of that resource, or of a bundle that contains it.
const fs = require("fs");
const path = require("path");
const { createClient } = require("@sanity/client");
const { BUNDLE_CONTENTS } = require("./pricing");

const PURCHASE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000; // matches the cleanup cron in Routes/gateway.js

function protectedDir() {
  return path.resolve(process.env.PROTECTED_FILES_DIR || "/var/www/protected");
}

// Items that aren't Sanity documents but have a file (mirrors
// FrontEnd/src/Utils/staticResources.js).
const STATIC_FILES = {
  "ffc-bundle": { url: "FFC-Bundle.zip", transcripturl: null },
};

// Sanity ids (uuids, or ids made in the Studio) and our static ids. Drafts
// ("drafts.<id>") are never served.
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const isResourceId = (id) => typeof id === "string" && RESOURCE_ID.test(id);

/* ------------------------------------------------------------------ *
 * Looking up a resource's file names
 * ------------------------------------------------------------------ */

let sanity = null;
function sanityClient() {
  if (!sanity) {
    sanity = createClient({
      projectId: process.env.SANITY_PROJECT_ID,
      dataset: process.env.SANITY_DATASET,
      apiVersion: "2025-09-04",
      useCdn: false,
      perspective: "published",
    });
  }
  return sanity;
}

async function fetchFromSanity(id) {
  return sanityClient().fetch(
    `*[_type == "resource" && _id == $id][0]{_id, url, transcripturl}`,
    { id },
  );
}

// A video plays as dozens of Range requests; cache the lookup briefly so each
// one isn't a round trip to Sanity.
const CACHE_MS = 60 * 1000;
const cache = new Map();
let lookup = fetchFromSanity;

/** @returns {Promise<{url: string|null, transcripturl: string|null} | null>} */
async function findResource(id) {
  if (!isResourceId(id)) return null;
  if (STATIC_FILES[id]) return STATIC_FILES[id];
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const doc = await lookup(id);
  const value = doc ? { url: doc.url || null, transcripturl: doc.transcripturl || null } : null;
  cache.set(id, { value, at: Date.now() });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

/** Tests only: replace the Sanity lookup. */
function setResourceLookup(fn) {
  lookup = fn || fetchFromSanity;
  cache.clear();
}

/* ------------------------------------------------------------------ *
 * Ownership
 * ------------------------------------------------------------------ */

function activePurchaseIds(user, now = Date.now()) {
  const ids = new Set();
  for (const item of Array.isArray(user?.paidItems) ? user.paidItems : []) {
    if (!item || typeof item.id !== "string") continue;
    const boughtAt = new Date(item.purchasedAt).getTime();
    if (!(now - boughtAt < PURCHASE_LIFETIME_MS)) continue; // expired, or no date
    ids.add(item.id);
  }
  return ids;
}

/** True when this user's own purchases cover `resourceId`. */
function ownsResource(user, resourceId, now = Date.now()) {
  if (!user || !isResourceId(resourceId)) return false;
  const owned = activePurchaseIds(user, now);
  if (owned.has(resourceId)) return true;
  return Object.entries(BUNDLE_CONTENTS).some(
    ([bundleId, contents]) => owned.has(bundleId) && contents.includes(resourceId),
  );
}

/* ------------------------------------------------------------------ *
 * Files
 * ------------------------------------------------------------------ */

/**
 * A bare file name: no directories, no "..", no hidden files, no control
 * characters. Spaces and "#" are fine (real names have them).
 */
function isSafeFileName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 255) return false;
  if (/[\u0000-\u001f\u007f/\\]/.test(name)) return false;
  if (name.startsWith(".")) return false;
  if (name.includes("..")) return false;
  return path.basename(name) === name;
}

/**
 * The real path of `name` inside the protected folder, after following
 * symlinks, or null when it's missing, not a plain file, or resolves
 * anywhere outside that folder.
 */
function resolveProtectedFile(name) {
  if (!isSafeFileName(name)) return null;
  let root;
  try {
    root = fs.realpathSync(protectedDir());
  } catch {
    return null;
  }
  const candidate = path.resolve(root, name);
  if (path.dirname(candidate) !== root) return null;
  let real;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  if (!real.startsWith(root + path.sep)) return null;
  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  return { path: real, size: stat.size };
}

module.exports = {
  PURCHASE_LIFETIME_MS,
  STATIC_FILES,
  isResourceId,
  findResource,
  setResourceLookup,
  ownsResource,
  isSafeFileName,
  resolveProtectedFile,
  protectedDir,
};
