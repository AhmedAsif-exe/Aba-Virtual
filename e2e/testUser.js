// The account e2e/server.js seeds into its in-memory database.
module.exports = { TEST_USER: { name: "Test Player", email: "e2e-player@abavirtual.test", password: "PlayTest-2026" } };

// Accounts e2e/server.js seeds for tests/security.spec.js.
module.exports.SECURITY_USERS = {
  password: "SecTest-2026-pass",
  buyer: "e2e-buyer@abavirtual.test",
  supervisor: "e2e-supervisor@abavirtual.test",
  reset: (browser) => `e2e-reset-${browser}@abavirtual.test`,
  invitee: (browser) => `e2e-invitee-${browser}@abavirtual.test`,
};
// Invitation link tokens (43 characters, like real ones), per browser.
module.exports.INVITE_TOKENS = {
  chromium: "e2eInviteTokenChromium0123456789abcdefABCDE",
  webkit: "e2eInviteTokenWebkit0123456789abcdefABCDEFG",
};
