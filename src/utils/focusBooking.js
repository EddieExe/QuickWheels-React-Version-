// src/utils/focusBooking.js
// Scrolls to one booking card and lights it up, after a click on an alert or a bell item. The list may still be loading or
// switching tabs, so it keeps looking for up to about 6 seconds. Every booking card has the id "bk-<booking id>".
//
// SCROLLING: only the lists that really scroll (overflow auto/scroll) are moved. The browser's own scrollIntoView() also moves
// parents with "overflow: hidden", which on the fixed-height Dealer/Admin screens pushed the header out of sight and left the page
// stuck. The page itself is only scrolled when it really scrolls (its overflow is not hidden).
//
// LIGHT-UP: a see-through gradient laid INSIDE the card (it copies the rounded corners), in the card's own accent colour (the
// colour of its left border: red for cancelled, green for confirmed ...), dark to light, sweeping once and fading out.

const FALLBACK = [168, 85, 247]; // the site's purple, when the card has no accent colour

function accentOf(card) {
  const m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,/\s]+([\d.]+))?\)/.exec(window.getComputedStyle(card).borderLeftColor || "");
  if (!m) return FALLBACK;
  const c = [Number(m[1]), Number(m[2]), Number(m[3])];
  const alpha = m[4] === undefined ? 1 : Number(m[4]);
  if (alpha < 0.35 || Math.max(...c) - Math.min(...c) < 40) return FALLBACK; // grey or see-through: no real accent
  return c;
}
const mix = (c, to, k) => c.map((v) => Math.round(v + (to - v) * k));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function scrollableParents(el) { // nearest first
  const out = [];
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const o = window.getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight + 1) out.push(p);
  }
  return out;
}

function centerInView(card) {
  const parents = scrollableParents(card);
  for (let i = parents.length - 1; i >= 0; i -= 1) { // outer lists first, so the inner one is measured after
    const box = parents[i];
    const b = box.getBoundingClientRect();
    const r = card.getBoundingClientRect();
    const top = box.scrollTop + (r.top - b.top) - (box.clientHeight - r.height) / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: i === 0 ? "smooth" : "auto" });
  }
  // the page itself, only if it really scrolls
  const pageHidden = [document.documentElement, document.body].some((n) => n && window.getComputedStyle(n).overflowY === "hidden");
  const scroller = document.scrollingElement || document.documentElement;
  if (!pageHidden && scroller && scroller.scrollHeight > window.innerHeight + 1) {
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) {
      window.scrollTo({ top: Math.max(0, window.scrollY + r.top - (window.innerHeight - r.height) / 2), behavior: "smooth" });
    }
  }
}

function lightUp(card) {
  const c = accentOf(card);
  const wasStatic = window.getComputedStyle(card).position === "static";
  if (wasStatic) card.style.position = "relative"; // the cover is placed inside the card
  const cover = document.createElement("div");
  cover.setAttribute("aria-hidden", "true");
  Object.assign(cover.style, {
    position: "absolute", inset: "0", borderRadius: "inherit", pointerEvents: "none", zIndex: "2", opacity: "0",
    background: `linear-gradient(100deg, ${rgba(mix(c, 0, 0.5), 0)} 0%, ${rgba(c, 0.3)} 30%, ${rgba(mix(c, 255, 0.45), 0.42)} 55%, rgba(255,255,255,0.16) 75%, rgba(255,255,255,0) 100%)`,
    backgroundSize: "220% 100%",
    boxShadow: `inset 0 0 0 1.5px ${rgba(mix(c, 255, 0.25), 0.75)}`,
  });
  card.appendChild(cover);
  const finish = () => { cover.remove(); if (wasStatic) card.style.position = ""; };
  const run = cover.animate(
    [
      { opacity: 0, backgroundPosition: "100% 0" },
      { opacity: 1, offset: 0.25 },
      { opacity: 1, offset: 0.6 },
      { opacity: 0, backgroundPosition: "0% 0" },
    ],
    { duration: 2400, easing: "ease-in-out" },
  );
  run.onfinish = finish;
  run.oncancel = finish;
}

export function focusBookingCard(bookingId) {
  if (typeof document === "undefined" || !bookingId) return false;
  const card = document.getElementById(`bk-${bookingId}`);
  if (!card) return false;
  try { centerInView(card); } catch { /* the card is still found: the light-up below shows where it is */ }
  try { lightUp(card); } catch { /* no animation support: the scroll is enough */ }
  return true;
}

export function focusBookingSoon(bookingId, { intervalMs = 250, maxTries = 24 } = {}) {
  if (!bookingId) return () => {};
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (focusBookingCard(bookingId) || tries >= maxTries) clearInterval(timer);
  }, intervalMs);
  return () => clearInterval(timer);
}