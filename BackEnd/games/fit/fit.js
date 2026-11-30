/* ABA Virtual screen fit. Added to a game's page when the server sends it
 * (BackEnd/Routes/games.js); the game's own file is never edited.
 *
 * Sets two CSS variables on <html>, which the game's fit CSS sizes things with:
 *   --fit    how much to scale the game: the screen compared with the size the
 *            game was designed at (refW x refH), kept between 0.75 and 1.6 so
 *            it is never tiny on a phone or huge on a big monitor.
 *   --pic-h  the picture's height. It starts at picMax x --fit and shrinks by
 *            however much the page would otherwise need scrolling, never below
 *            picMin. So when space is short the picture gives way first and
 *            the tiles and slots keep their size.
 * Adds the class "aba-short" on short landscape screens (phones turned
 * sideways), where the fit CSS puts the picture beside the tiles.
 *
 * Runs again on resize, rotation, and whenever the game redraws (a new
 * question, tiles moving), all without reloading, so progress is kept.
 */
(function () {
  var cfg = window.__abaFit;
  if (!cfg) return;
  var root = document.documentElement;
  var MIN_SCALE = 0.75;
  var MAX_SCALE = 1.6;
  var queued = false;

  function picture() {
    return document.querySelector(cfg.pic);
  }

  function fit() {
    queued = false;
    var w = window.innerWidth;
    var h = window.innerHeight;
    var scale = Math.min(w / cfg.refW, h / cfg.refH);
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
    root.style.setProperty("--fit", scale.toFixed(3));
    root.classList.toggle("aba-short", w > h && h < 520);

    var max = Math.round(cfg.picMax * scale);
    root.style.setProperty("--pic-h", max + "px");
    var pic = picture();
    if (!pic || !pic.getClientRects().length) return; // not on screen yet (start menu)
    // A few passes: a smaller picture can let rows sit differently.
    for (var pass = 0; pass < 3; pass++) {
      var over = document.scrollingElement.scrollHeight - h;
      if (over <= 0) break;
      var now = pic.getBoundingClientRect().height;
      var next = Math.max(cfg.picMin, Math.floor(now - over));
      if (next >= now) break; // already as small as it may go: the page scrolls
      root.style.setProperty("--pic-h", next + "px");
    }
  }

  function queue() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(fit);
  }

  fit();
  window.addEventListener("resize", queue);
  window.addEventListener("orientationchange", queue);
  window.addEventListener("load", queue);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
  function watch() {
    // Only added or removed elements and text: the variables set above are
    // attribute changes, so fitting never sets itself off again.
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, characterData: true });
    queue();
  }
  if (document.body) watch();
  else document.addEventListener("DOMContentLoaded", watch);
})();
