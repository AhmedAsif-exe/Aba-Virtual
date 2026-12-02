# Adding a game to the games library

The games library is everything on the Games page except FFC's own 10 games:
Sentence Formation, CVC Words, Fun & Play, and any domain added later. Each
game is one self-contained HTML file plus one entry in
`BackEnd/games/manifest.json`. Nothing else has to change: the catalog, the
filters, the player page and the login and payment checks all read the
manifest.

## The two steps

1. **Put the HTML file in its domain's folder**, named after its slug:
   `BackEnd/games/<domain-slug>/<game-slug>.html`, for example
   `BackEnd/games/sentence-formation/sentence-making-level-2a.html`.
   Commit it exactly as the client sent it.

2. **Add one entry to `games` in `BackEnd/games/manifest.json`:**

   ```json
   {
     "slug": "sentence-making-level-2a",
     "name": "Sentence making level 2a",
     "domain": "sentence-formation",
     "order": 4,
     "file": "sentence-formation/sentence-making-level-2a.html",
     "fit": {
       "css": "fit/sentence-making.css",
       "pic": "#pic",
       "picMin": 96,
       "picMax": 300,
       "refW": 420,
       "refH": 700
     },
     "thumb": "/Games/thumbs/sentence-making-level-2a.png",
     "description": "One sentence about what the game asks the child to do."
   }
   ```

Then restart the backend (`pm2 restart project-backend` on the server). The
manifest is checked at start-up, so a mistake stops the server with a clear
message instead of showing a broken card.

## The fields

| Field | Required | What it is |
|---|---|---|
| `slug` | yes | The game's address: `/games/play/<slug>`. Lower-case letters, digits and single hyphens only, and it can't start with a hyphen. **Always write it by hand. Never derive it from the name**: "-at Word Family Game" has the slug `at-word-family-game`. |
| `name` | yes | Shown exactly as written, with no re-casing. Copy it from the client. |
| `domain` | yes | The slug of an entry in `domains`. |
| `order` | yes | Position within the domain, starting at 1. |
| `access` | no | `"free"` makes the game free. **If you leave it out, the game is paid.** That way a forgotten flag can never give a paid game away. |
| `productId` | paid only | The purchase that unlocks it: an id in the user's `paidItems`, e.g. `"sf-level-2a"`. Without one, a paid game shows as **Locked · Coming soon** and can't be opened. |
| `price` | paid only | `{ "eur": 4, "pkr": 1100 }`. Stored for the cart/PayFast hook-up (see below). |
| `file` | yes | The HTML file, relative to `BackEnd/games/`. |
| `fit` | recommended | The screen-fit layer (see below). Without it, the game is shown as-is. |
| `thumb` | recommended | The card picture, from `FrontEnd/public`. |
| `description` | recommended | One line on the card. |

A new **domain** is one more entry in `domains` (`slug`, `name`, optional
`shortName` for the filter chip, and `order`), plus a folder with that slug.

## Free, paid and logins

- Browsing the catalog needs no account.
- **Playing any game needs a login**, free games included. Logged-out
  visitors who tap Play go to the login page and come straight back to the
  game afterwards.
- The game files are not public. They're sent only by
  `GET /games/file/:slug` (`BackEnd/Routes/games.js`), and only to a
  signed-in user who may play that game. Logged out: 401. Paid and not
  bought: 403. Typing the file's address directly gets the same answer.
- **Hooking a paid game up to the cart (not done yet):** add its
  `productId` and price to `FIXED_EUR_PRICES` / `FIXED_PKR_PRICES` in
  `BackEnd/Services/pricing.js` and to the purchasable items there, then make
  the card's "Locked" button add `{ id: productId }` to the cart the way FFC's
  "Unlock" does in `GamesHome.jsx`. A completed payment already writes the id
  into `paidItems`, which is what `/games/file/:slug` checks.

## The screen-fit layer

The client's files are never edited. When a game is sent, the server adds
`games/fit/fit.css`, `games/fit/fit.js` and the game's own fit CSS to its
`<head>`. Here's what they do:

- `fit.js` sets `--fit`, a scale from 0.75 to 1.6 worked out from the screen
  against the size the game was designed for (`refW` × `refH`), and
  `--pic-h`, the picture's height. The picture starts at `picMax` × `--fit`
  and shrinks, never below `picMin`, until the game fits without scrolling.
  So the tiles stay big and the picture gives way first.
- It adds the class `aba-short` on short landscape screens (phones turned
  sideways), where the fit CSS can put the picture beside the tiles.
- The per-game CSS (`games/fit/*.css`) sizes the game with those variables.

A new game built like an existing one can reuse its CSS:
`sentence-making.css` for the "Sentence making" games, `word-family.css` for
the word-family games, `build-the-sentence.css`, and `fun-and-play.css` for
Memory, Tic-Tac-Toe and Connect 4 (there the "picture" is the board, `.grid`,
so the board is what grows and shrinks). A different layout needs a
new CSS file. Copy the nearest one and change the selectors.

To check that what's sent is the original plus the fit layer and nothing
else, run `npm test` in `BackEnd/`. It strips the layer out and compares the
rest with the file byte for byte.

## Card pictures

With the backend and website running (see "Testing" below), run this in
`e2e/`:

```sh
npm run thumbs -- sentence-making-level-2a
```

It screenshots the game's first screen into
`FrontEnd/public/Games/thumbs/<slug>.png`. If the game has a start menu, add
it to `GAMES` in `e2e/tests/helpers.js` first so the screenshot gets past it.

## Testing

- Backend: `npm test` in `BackEnd/`. `test/gamesLibrary.test.js` covers the
  login gate, paid games, names, slugs and the manifest rules.
- Browsers: `npm test` in `e2e/`, after `npm install` and
  `npx playwright install chromium webkit` the first time. It starts the
  backend on a throwaway in-memory database, with the test login
  `e2e-player@abavirtual.test` / `PlayTest-2026`, plus the website's dev
  server. It then plays every game at ten screen sizes in Chromium and WebKit
  and saves screenshots to `e2e/artifacts/screenshots/`. To include a new
  game, add it to `GAMES` in `e2e/tests/helpers.js`.
