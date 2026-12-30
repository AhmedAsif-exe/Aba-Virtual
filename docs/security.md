# Security notes

What protects what, what was found exposed, and how to deploy, verify and
roll back the December 2026 security update (branch
`security/hardening-2026-12`). Server commands are one per line, for
Hostinger's browser terminal.

## Read this first: what may already have leaked

Two exposures predate this update. Neither is fixed for real visitors until
the update is deployed and the credentials are rotated.

1. **Sanity API token, public since August 2025.** `REACT_APP_SANITY_TOKEN`
   was built into every version of the site's JavaScript (Create React App
   copies `REACT_APP_*` values into the bundle). Those bundles are in this
   **public** GitHub repository's history and served by abavirtual.net today.
   The token also sat in a committed file `env (1)` (2026-08-23, removed the
   same day, still in history). Its permission level is unknown: check it in
   sanity.io/manage → API → Tokens. Treat it as public.
2. **The backend `.env` was readable by any signed-in account, since
   2025-11-14.** The old route `GET /paypal/videos/stream/:id` joined the id
   onto `/var/www/protected/` without checks, so `..%2F` in the id walked out
   of that folder. Reproduced on Linux with the old code: a request straight
   to Node reads `BackEnd/.env`. Behind an nginx that decodes the path (as in
   `deploy/nginx/`) the same request is blocked, but the old server listened
   on **every interface on port 5000**, so unless a firewall blocked port 5000
   anyone with a free account could reach Node directly. That route didn't
   log anything, so the absence of log lines proves nothing. **Treat every
   value in `BackEnd/.env` as exposed.**

Also open until deployed: `POST /paypal/callback` granted any cart to any
user id without payment, and `GET /paypal/<file>` served every paid file
without sign-in.

## How the protections work

| Area | Where | What it does |
| --- | --- | --- |
| Paid files | `Routes/content.js`, `Services/protectedContent.js` | `/content/:resourceId/{video,download,transcript}`: file name from Sanity or `STATIC_FILES`, purchase checked in the database on every request (bundles and the one-year expiry included), only plain files directly inside `PROTECTED_FILES_DIR` (symlinks resolved and re-checked; tested on Linux). |
| Paid FFC games (Domain 1, levels 3–10) | `FrontEnd/scripts/build-premium-games.js`, `Routes/games.js` `/games/ffc/*`, `Pages/Games/Domain/1/PremiumGame.jsx` | Not in the public bundle. Built into `BackEnd/premium-games/ffc/game3.js … game10.js`; the backend sends a level's script and its images only to a signed-in buyer of that level or the bundle, checked in the database each time, and refuses if the check can't run. |
| Checkout | `Routes/payfast.js` | Prices from the server, buyer from the session, PayFast hash checked, each order applied once; a mismatched amount or currency goes to status `review` and grants nothing. |
| Forgot password | `Routes/auth.js` `/auth/forgot-password`, `/auth/reset-password` | Same answer whether or not the email has an account; email sent in the background. Random 256-bit token, only its SHA-256 stored, one use, 30 minutes, a new request replaces the old link. Token in the link's `#fragment` (never in server logs). A reset ends every session of the account. Rate limited per IP (10/h) and per address (3/h). |
| Sessions | `Config/passport.js`, `User.sessionVersion` | A password reset or change signs the account out everywhere else. |
| Linking an existing account to a supervisor | `Routes/supervision.js` `/supervision/invites/*`, `Schema/SupervisionInvite.js`, `Pages/Portal/AcceptInvite.jsx` | "Add supervisee" with an email that already has an account only sends an invitation; nothing changes until the owner, signed in, accepts. Token hashed, one use, 7 days, bound to that account. Same reply for every kind of account (no way to probe who is an admin or supervisor). Admins, supervisors and accounts already linked can't accept. The supervisor's plan and slot limit are checked again at acceptance. |
| Supervisor password reset | `Routes/supervision.js` | Only for logins that supervisor created (`User.createdBySupervisorId`), never a linked account or an admin. |
| Comments | `Routes/comments.js` | Sign-in required; author from the session; only the author or a site admin edits/deletes; HTML cleaned on save and on read. |
| Newsletter webhook | `Routes/mail.js` `/mail/announce` | Sanity signature over the raw body, at most 10 minutes old, one announcement per post. |
| Sign-in | `Routes/auth.js`, `Config/passport.js` | One message for unknown email and wrong password; passwords 8–128 characters; avatar images checked by content. |
| App-wide | `BackEnd/app.js`, `Middleware/security.js` | Helmet, CORS for `FRONTEND_URL` only, SameSite=Lax HttpOnly cookie, Origin check on state changes, `$`-keys refused, body limits, rate limits, generic errors. Listens on 127.0.0.1. Refuses to start on Node older than 20.19. |
| Build | `FrontEnd/scripts/check-build-secrets.js`, `remove-sourcemaps.js` | The build stops if a secret-looking `REACT_APP_*` variable is set, and fails if any secret value from either `.env` appears in the output. Source maps are deleted. |
| Web server | `deploy/nginx/` | HTTPS only, HSTS, no framing by other sites, CSP (part enforced, full policy report-only), dotfiles/maps/archives/server folders never served, client `X-Forwarded-For` replaced, per-IP request ceilings. Syntax- and behaviour-tested (23 checks) on nginx 1.24. |
| Logs | `Services/securityLog.js` | `grep "\[SECURITY\]"` in pm2 logs. No passwords, tokens or emails. |

## Before deploying: do these today

These need no deploy and close the worst exposure now.

1. Check whether port 5000 is open to the internet. On the server:
   `ss -ltnp | grep 5000` (today it shows `0.0.0.0:5000` or `*:5000`) and
   `ufw status verbose`. Also check hPanel → VPS → Firewall.
2. If it is reachable, block it. nginx reaches Node on 127.0.0.1, which a
   rule for outside traffic doesn't affect. If `ufw status` says active:
   `ufw deny 5000/tcp`. If ufw is inactive, add a "drop TCP 5000" rule in
   hPanel's VPS firewall instead (don't turn ufw on without allowing 22, 80
   and 443 first).
3. In sanity.io/manage → API → Tokens, note the token's permission. If it can
   write (Editor, Deploy Studio, Administrator), revoke it now: the blog and
   resources pages of the current site may stop loading until the update is
   deployed. If it is Viewer only, revoke it right after deploying.
4. Make the GitHub repository private (Settings → General → Danger zone),
   unless it must stay public. It holds the old bundles with the token and
   the paid games' source.
5. Check that MongoDB Atlas has a recent backup snapshot (Atlas → cluster →
   Backup).

## Deploying the update

Nothing below has been run on the server. Merge to `master` and deploy only
after you approve.

On your PC:

1. Remove `REACT_APP_SANITY_TOKEN` (and `REACT_APP_STRIPE_PUBLISHABLE_KEY`)
   from `FrontEnd/.env`. The build refuses to run while a secret-looking
   `REACT_APP_*` value is set.
2. `cd BackEnd && npm test` — expect 0 failures.
3. `cd ../FrontEnd`, `set "REACT_APP_BACKEND_URI=https://abavirtual.net/api/"`,
   `npm run build` — builds the paid games, checks for secrets, compiles,
   removes source maps, prerenders. It must print
   `check-build-secrets: … none in the build output`.
4. Merge and push as usual (README "Deployment").

On the server, one command at a time:

1. `cd /var/www/autism-therapist-website && git rev-parse HEAD` — note it.
2. `git tag -f pre-security-2026-12 HEAD` (a marker only; see Rollback for
   why not to go back to it).
3. `node -v` — must be **v20.19 or newer** (Mongoose 9 needs it; Node 24 LTS
   recommended). If older, upgrade first:
   1. `curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh`
   2. `bash /tmp/nodesource_setup.sh`
   3. `apt-get install -y nodejs`
   4. `node -v` — expect v24.x
   5. `pm2 update`
4. `grep -rn "proxy_pass" /etc/nginx/sites-enabled/ /etc/nginx/conf.d/` — note
   the form (it must reach `127.0.0.1:5000` or `localhost:5000`).
5. `ls /var/www/protected | head` and
   `grep -rn "protected\|premium-games" /etc/nginx/` (the second prints nothing).
6. Add `SANITY_WEBHOOK_SECRET` to `BackEnd/.env` (and set the same value on
   the Sanity webhook). Rotated values go in after deploying (below).
7. `git pull origin master`
8. `cd BackEnd && npm ci --omit=dev`
9. `ls premium-games/ffc` — expect `assets game10.js game3.js … game9.js`.
10. `node scripts/backfillCreatedBySupervisor.js` (dry run; read the counts)
    then `node scripts/backfillCreatedBySupervisor.js --apply`.
11. `pm2 restart project-backend --update-env`
12. `pm2 logs project-backend --lines 30 --nostream` — expect
    `Server running on 127.0.0.1:5000` and `Mongo DB connected successfully`.
13. `ss -ltnp | grep 5000` — now `127.0.0.1:5000` only.
14. `git tag -f security-2026-12-r1 HEAD` (the known-good point for rollback).

nginx (after the app works):

1. `cp /etc/nginx/sites-available/abavirtual.net.conf /root/abavirtual.net.conf.bak-2026-12`
2. `cp /var/www/autism-therapist-website/deploy/nginx/snippets/*.conf /etc/nginx/snippets/`
3. `diff /etc/nginx/sites-available/abavirtual.net.conf /var/www/autism-therapist-website/deploy/nginx/abavirtual.net.conf`
   — keep the live certificate paths and `proxy_pass` target if they differ.
4. `cp /var/www/autism-therapist-website/deploy/nginx/abavirtual.net.conf /etc/nginx/sites-available/abavirtual.net.conf`
5. `nginx -t` — must say "syntax is ok" and "test is successful". If not:
   `cp /root/abavirtual.net.conf.bak-2026-12 /etc/nginx/sites-available/abavirtual.net.conf`
6. `systemctl reload nginx`

Check in the browser (Ctrl+F5): home, a blog, resources; sign in; play a
purchased training video and download a purchased book; FFC level 3 with an
account that owns it, and with one that doesn't (sent back); forgot password
to your own address; post and delete a comment; checkout up to the PayFast
page (no payment). Logged out, `https://abavirtual.net/api/content/<id>/video`
and `https://abavirtual.net/api/games/ffc/game3.js` must give 401. Watch the
browser console for `Content-Security-Policy-Report-Only` reports for a week,
then make the full CSP enforcing (see `snippets/abavirtual-security-headers.conf`).

## Rotate credentials (after the deploy)

Everything in `BackEnd/.env` is treated as exposed (see the top). For each:
create the new value at the provider, put it in `BackEnd/.env`, then one
`pm2 restart project-backend --update-env` at the end, then revoke the old
value.

| Credential | Where to rotate | Notes |
| --- | --- | --- |
| Sanity token (`REACT_APP_SANITY_TOKEN`) | sanity.io/manage → API → Tokens → delete | The site no longer uses one. Also review Members and other tokens there. |
| `MONGODB_URI` password | Atlas → Database Access → edit user → new password | Brief outage between saving and restart. Also check Network Access isn't `0.0.0.0/0`. |
| `MONGODB_SESSION_SECRET` | `openssl rand -hex 32` | Signs everyone out once. |
| `EMAIL_PASS` (contact@abavirtual.net) | hPanel → Emails | Also check forwarding rules and filters for anything not yours. |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → Credentials → OAuth client → reset secret | |
| `PAYFAST_LIVE_SECURED_KEY` (and sandbox) | PayFast merchant portal / PayFast support | Merchant id isn't secret; the secured key signs payment results. |
| `ADMIN_SECRET_KEY` | `openssl rand -hex 32` | |
| `SANITY_WEBHOOK_SECRET` | new random value, set in the Sanity webhook too | New in this update. |
| `STRIPE_SECRET_KEY`, `PAYPAL_CLIENT_*`, `JAZZCASH_*` | Revoke at Stripe / PayPal / JazzCash, then delete from `.env` | No longer used. |

## Incident investigation checklist

Answer these and keep the notes, whatever they show.

1. **Was port 5000 reachable?** Server: `ss -ltnp | grep 5000`, `ufw status`,
   hPanel firewall. From your PC (outside the server):
   `curl -m 5 http://179.61.219.87:5000/paypal/currency` — a JSON answer
   means it was open to the world.
2. **Traces of path walking** (nginx keeps about 2 weeks; hits straight to
   Node aren't logged at all):
   `zgrep -hiE "videos/stream/[^ ]*(%2e|%2f|%5c|\.\.)" /var/log/nginx/access.log*`
   and `grep -iE "\.\.|%2f|\.env" ~/.pm2/logs/project-backend-out.log | head -50`
   (the old `/paypal/<file>` route printed each requested name).
3. **Purchases nobody paid for** (old `/paypal/callback`): in `BackEnd`,
   `node scripts/auditPaidItems.js --since 2026-08-07` (read only; lists
   user ids and items with no paid order). Before 2026-08-07 purchases had no
   orders at all, and admin grants have none either, so check each line.
4. **Accounts with power:** in Atlas, count `siteAdmin: true` and
   `portalRole: "supervisor"` users and confirm each is known.
5. **Sanity:** document history for edits nobody made since August 2025;
   unknown tokens or members.
6. **Atlas:** Activity Feed / access logs for connections from unknown IPs;
   database users you don't recognise.
7. **Mailbox:** login history, forwarding rules, sent folder.
8. **PayFast:** transactions against `orders` with status `paid`.
9. Write down what was found and when each credential was rotated.

## Environment

New or changed in `BackEnd/.env` (template: `BackEnd/.env.example`):

| Variable | Needed | Notes |
| --- | --- | --- |
| `SANITY_WEBHOOK_SECRET` | Yes, for newsletter emails | Same value on the Sanity webhook. |
| `PROTECTED_FILES_DIR` | Only if not `/var/www/protected` | |
| `PREMIUM_GAMES_DIR` | No | Default `BackEnd/premium-games/ffc`. |
| `HOST` | No | Default `127.0.0.1`. |
| `TRUST_PROXY_HOPS` | No | Default `1` (nginx). `2` only if Cloudflare is in front. |
| `CORS_EXTRA_ORIGINS` | No | Extra browser origins, comma separated. |
| `MONGODB_SESSION_SECRET` | At least 16 characters | The server refuses to start otherwise. |

Delete: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `STRIPE_SECRET_KEY`,
`JAZZCASH_*`, `PRICING_TEST_PKR_OVERRIDES`; and `REACT_APP_SANITY_TOKEN`,
`REACT_APP_STRIPE_PUBLISHABLE_KEY` in `FrontEnd/.env`.

Node: 20.19 or newer, 24 LTS recommended (`engines` in `BackEnd/package.json`).

## Rollback

Going back to the commit before this update would reopen the holes at the
top of this page, so a rollback never means "the old code as it was".

1. **Fix forward first.** Most problems are one of: Node older than 20.19
   (upgrade it), `npm ci --omit=dev` not run, a `.env` value missing (the pm2
   log says which), or nginx (restore `/root/abavirtual.net.conf.bak-2026-12`,
   `nginx -t`, `systemctl reload nginx`).
2. **Roll back to an earlier version of this update**, not to before it:
   `git checkout security-2026-12-r1` (or a later tag), `cd BackEnd && npm ci --omit=dev`,
   `pm2 restart project-backend --update-env`.
3. **Only if the site must go back to the pre-update code** (last resort),
   keep the worst holes closed while it runs:
   1. port 5000 blocked from outside (above);
   2. in the nginx site, before `location ^~ /api/`, add
      `location ^~ /api/paypal/ { return 403; }` and
      `location = /api/paypal/currency { include /etc/nginx/snippets/abavirtual-proxy.conf; proxy_pass http://127.0.0.1:5000/paypal/currency; }`
      — this blocks the old callback, file and stream routes (paid downloads
      stop working on the old site; that is the price of not leaking them);
   3. change `MONGODB_SESSION_SECRET`, because the old code can't read the
      new session format; everyone signs in again;
   4. `git checkout pre-security-2026-12`, `cd BackEnd && npm ci --omit=dev`,
      `pm2 restart project-backend --update-env`.

Database: the update only adds things (`createdBySupervisorId`,
`sessionVersion`, `SupervisionInvite`, `PasswordReset`, `AnnouncedPost`,
order status `review`); the old code ignores them, nothing needs undoing.

## Remaining risks

- **Paid FFC games' source is in the GitHub repository.** Only the website
  bundle is fixed; while the repository is public, anyone can still read and
  build levels 3–10 from `FrontEnd/src`. Making the repository private closes
  that.
- **Comment editor** (`react-comments-section` → `react-draft-wysiwyg`,
  `linkify-it`): an XSS advisory in its embed button and DoS advisories, with
  no fixed version. Comment HTML is cleaned on the server, which removes the
  embed's iframe.
- **Build tooling advisories** (`react-scripts`, its webpack chain and the
  prerender's puppeteer): they run on the build PC only, not on the website.
  Replacing Create React App (e.g. with Vite) would clear them; that is a
  larger change.
- **Full CSP is report-only** until the console is clean (GTM and PayFast's
  redirect chain can't be verified from here).
- **Rate limits are in memory**: fine for one pm2 process, not a cluster.
- **Reset and invitation emails depend on the mailbox**: while `EMAIL_PASS`
  is wrong, they fail (logged as `[MAIL] failed`), though the page still
  says the email was sent.
- Rotation and the incident checks above can only be done by the account
  owners; until then, assume the exposed values are known to others.
