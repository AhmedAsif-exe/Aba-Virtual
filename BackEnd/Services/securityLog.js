// One-line security events for pm2's log: refused logins, refused files,
// bad webhook signatures and the like. Grep for "[SECURITY]".
//
// Never pass passwords, tokens, keys, cookies, signatures or request bodies
// in `details`. Only the path is logged, never the query string.

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
}

function securityLog(event, req, details = {}) {
  const parts = [
    `[SECURITY] ${event}`,
    `ip=${clientIp(req)}`,
    `method=${req.method}`,
    `path=${String(req.baseUrl || "") + String(req.path || "")}`,
  ];
  if (req.user?._id) parts.push(`user=${req.user._id}`);
  for (const [key, value] of Object.entries(details)) {
    if (value === undefined || value === null) continue;
    // One line per event: newlines in a value would forge extra log lines.
    parts.push(`${key}=${String(value).replace(/[\r\n]+/g, " ").slice(0, 200)}`);
  }
  console.warn(parts.join(" "));
}

module.exports = { securityLog, clientIp };
