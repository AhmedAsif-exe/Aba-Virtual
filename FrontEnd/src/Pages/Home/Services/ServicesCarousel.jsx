import { useCallback, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { useLenis } from "Utils/LenisProvider";
import { SERVICES } from "./servicesData";

// The site's contact form (Pages/Contact/Contact.jsx). It sits at the bottom
// of the homepage and is also the /contact page.
const CONTACT_FORM_ID = "contact";
const CONTACT_PAGE = "/contact";
// Clears the fixed header; the same offset the site's #anchor links use.
const HEADER_OFFSET = -110;
// How much of the way to the form is animated, as a share of the window
// height. The rest is an instant jump, because the homepage's "Process"
// section stops the page and snaps to itself whenever it comes half into
// view (Process/StepperScrollSection.jsx), which would catch a long smooth
// scroll halfway. At most about a third of a screen is animated, so the
// glide starts below that section: the blog section always sits between
// it and the form.
const GLIDE_SHARE = 0.35;
// Room left above the first form field (its label) when landing on it.
const FIELD_LABEL_SPACE = 56;

// Distance from the top of the page, ignoring CSS transforms: the contact
// form scales in from zero (Contact.jsx), which would skew a measured box.
const pageTop = (el) => {
  let y = 0;
  for (let n = el; n; n = n.offsetParent) y += n.offsetTop;
  return y;
};

// A finger has to travel this far sideways, and clearly more sideways than
// up or down, before it counts as a swipe rather than a scroll.
const SWIPE_MIN_PX = 40;

const pad = (n) => String(n).padStart(2, "0");

const arrowClass =
  "inline-flex h-11 w-11 items-center justify-center rounded-full border border-sea-300 bg-white text-brand shadow-soft transition duration-200 hover:border-coral hover:bg-ds-cream-50 hover:text-ember motion-reduce:transition-none";

/**
 * One compact card that steps through the services one at a time.
 *
 * Every slide sits in the same grid cell, so the card is always as tall as
 * its longest slide at the current width: the page never jumps when the
 * slide changes, nothing is clipped, and there is no inner scrollbar.
 * Hidden slides are `invisible`, which also takes them out of the tab order
 * and the accessibility tree.
 *
 * Arrows and dots are native buttons; Left/Right arrow keys work while focus
 * is inside the card; touch swipes work and vertical page scrolling is left
 * to the browser (`touch-action: pan-y`). No autoplay.
 */
export default function ServicesCarousel({ services = SERVICES, label = "Our services", className = "" }) {
  const [active, setActive] = useState(0);
  const swipeStart = useRef(null);
  const id = useId();
  const lenis = useLenis();
  const count = services.length;

  const next = useCallback(() => setActive((i) => (i + 1) % count), [count]);
  const prev = useCallback(() => setActive((i) => (i - 1 + count) % count), [count]);

  if (count === 0) return null;
  // If the list ever gets shorter than the slide being shown.
  const shown = Math.min(active, count - 1);
  const labelId = `${id}-label`;
  const slidesId = `${id}-slides`;

  const onKeyDown = (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      next();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      prev();
    }
  };

  // Touch and pen only: with a mouse, dragging should still select text.
  const onPointerDown = (e) => {
    if (e.pointerType === "mouse") return;
    swipeStart.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) next();
    else prev();
  };
  const onPointerCancel = () => {
    swipeStart.current = null;
  };

  // "I'm Interested": when the contact form is on this page (the homepage),
  // scroll smoothly to it; otherwise the link opens the /contact page.
  const onInterested = (e) => {
    const form = document.getElementById(CONTACT_FORM_ID);
    if (!form) return;
    e.preventDefault();
    // Land on the "Contact Us" heading when the form's fields are then on
    // screen too (wide screens, form beside the contact details). Where the
    // layout stacks (phones), the fields come after a tall contact-details
    // panel, so land just above the first field instead: it's where the
    // visitor wants to be, and the form's reveal animation starts at once.
    const heading = form.parentElement || form;
    const firstField = form.querySelector("input, textarea");
    const headingY = pageTop(heading) + HEADER_OFFSET;
    const fieldY = firstField ? pageTop(firstField) + HEADER_OFFSET - FIELD_LABEL_SPACE : headingY;
    const fieldsShowUnderHeading = fieldY - headingY <= window.innerHeight * 0.6;
    // Keyboard users (a click with no pointer, detail 0) go straight into the
    // first field; on touch that would pop the keyboard up unasked.
    const fromKeyboard = e.detail === 0;
    const focusFirstField = () => {
      if (fromKeyboard) firstField?.focus({ preventScroll: true });
    };
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const targetY = Math.max(0, fieldsShowUnderHeading ? headingY : fieldY);
    const distance = targetY - window.scrollY;
    const glide = Math.sign(distance) * Math.min(Math.abs(distance), window.innerHeight * GLIDE_SHARE);
    // Jump to the start of the glide, then glide in. Reduced motion: one jump.
    const glideFrom = reduceMotion ? targetY : targetY - glide;

    if (lenis) {
      lenis.scrollTo(glideFrom, { immediate: true, force: true });
      lenis.scrollTo(targetY, { immediate: reduceMotion, force: true, onComplete: focusFirstField });
    } else {
      window.scrollTo({ top: glideFrom, behavior: "auto" });
      window.scrollTo({ top: targetY, behavior: reduceMotion ? "auto" : "smooth" });
      focusFirstField();
    }
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-labelledby={labelId}
      onKeyDown={onKeyDown}
      className={`relative overflow-hidden rounded-2xl border border-sea-200 bg-gradient-to-br from-sea-100 via-white to-ds-peach-100 p-5 text-left shadow-soft t:p-8 ${className}`}
    >
      {/* Soft orange and blue light in two corners; purely visual. */}
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-coral/20 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-16 h-60 w-60 rounded-full bg-sea-200/60 blur-3xl" />

      <div className="relative flex items-center justify-between gap-3">
        <p id={labelId} className="eyebrow m-0 min-w-0 text-brand">
          <span aria-hidden="true" className="h-1.5 w-6 shrink-0 rounded-full bg-coral" />
          {label}
        </p>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={prev} aria-controls={slidesId} aria-label="Previous service" className={arrowClass}>
            <ChevronLeftIcon aria-hidden="true" />
          </button>
          <button type="button" onClick={next} aria-controls={slidesId} aria-label="Next service" className={arrowClass}>
            <ChevronRightIcon aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        id={slidesId}
        aria-live="polite"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        className="relative mt-5 grid touch-pan-y t:mt-6"
      >
        {services.map((service, i) => {
          const isActive = i === shown;
          const offset = i < shown ? "-translate-x-3" : "translate-x-3";
          return (
            <div
              key={service.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              aria-hidden={!isActive}
              className={`col-start-1 row-start-1 grid content-start items-start gap-4 transition-[opacity,transform,visibility] duration-300 ease-out motion-reduce:transition-none t:content-stretch t:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] t:gap-8 ${
                isActive ? "visible translate-x-0 opacity-100" : `invisible opacity-0 ${offset}`
              }`}
            >
              {/* Light-blue title panel; on wide screens it runs the full
                  height of the slide (the same on every slide). */}
              <div className="rounded-xl border border-sea-300/50 bg-gradient-to-br from-sea-200/80 to-sea-100 p-4 t:self-stretch t:p-6">
                <p aria-hidden="true" className="m-0 text-[14px] font-semibold tabular-nums text-brand">
                  {pad(i + 1)} / {pad(count)}
                </p>
                <h3 className="mt-2 mb-0 text-[20px] font-bold leading-snug text-navy t:text-[24px]">
                  {service.title}
                </h3>
                <span aria-hidden="true" className="mt-3 block h-1 w-10 rounded-full bg-gradient-to-r from-coral to-ember t:mt-4" />
              </div>
              {/* role="list" keeps the list announced in Safari, which drops
                  it once the default numbers are hidden. */}
              {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
              <ol role="list" className="m-0 grid list-none content-start gap-3 p-0">
                {service.points.map((point, n) => (
                  <li key={n} className="flex items-start gap-3 text-[16px] leading-relaxed text-ds-ink">
                    <span
                      aria-hidden="true"
                      className="mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ds-peach-100 text-[13px] font-bold text-navy ring-1 ring-inset ring-coral/50"
                    >
                      {n + 1}
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>

      {/* Bottom row, outside the slides so it never moves: dots, then the
          call to action (side by side on wide screens, stacked on phones). */}
      <div className="relative mt-6 flex flex-col items-center gap-4 t:flex-row t:justify-between">
        <div className="flex justify-center gap-1">
          {services.map((service, i) => {
            const isActive = i === shown;
            return (
              <button
                key={service.id}
                type="button"
                onClick={() => setActive(i)}
                aria-controls={slidesId}
                aria-label={`Show ${service.title}`}
                aria-current={isActive ? "true" : undefined}
                className="group inline-flex h-6 min-w-[24px] items-center justify-center px-1"
              >
                <span
                  aria-hidden="true"
                  className={`block h-2 rounded-full transition-all duration-300 motion-reduce:transition-none ${
                    isActive ? "w-6 bg-ember" : "w-2 bg-sea-500/70 group-hover:bg-sea-600"
                  }`}
                />
              </button>
            );
          })}
        </div>
        <Link
          to={CONTACT_PAGE}
          onClick={onInterested}
          className="btn-primary group w-full px-7 text-[16px] font-bold t:w-auto"
        >
          {"I'm Interested"}
          <span className="sr-only"> – contact us</span>
          <ArrowForwardIcon
            aria-hidden="true"
            sx={{ fontSize: 20 }}
            className="transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none"
          />
        </Link>
      </div>
    </section>
  );
}
