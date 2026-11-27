// src/utils/notificationRing.js
//
// A short two-note "ding-ding" when a NEW notification arrives while the page is open.
// Used by the customer, dealer and admin screens. No audio file needed (Web Audio).
//
//   const { blocked } = useNotificationRing(items)
//     items = the live notification list, or null while it has not loaded yet.
//     The first list that arrives is only the baseline (no ring for old notices);
//     after that, any unread notice with a new id rings once.
//     blocked = true when a notice arrived but the browser would not play sound yet.
//
// WHY SOUND SOMETIMES DID NOT PLAY: browsers keep sound blocked in a page until the person
// has clicked or typed IN THAT PAGE once (every reload starts blocked again). The dealer
// screen rang because the dealer keeps clicking; a customer window that was only being
// watched never got a click. Now:
//   - the first click / key press / touch anywhere unlocks the sound;
//   - if a notice arrives while it is still locked, `blocked` is true so the screen can say
//     "click anywhere to turn on sound" instead of staying silently quiet;
//   - if the tab is in the background, the tab title shows "(1) New update" as well.
// The sound can be switched off with setNotificationSoundOn(false) (saved on this device).
import { useEffect, useRef, useState } from "react";

const KEY = "qw_notification_sound";

export const isNotificationSoundOn = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

export const setNotificationSoundOn = (on) => {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable: keep the default */
  }
};

const AudioCtor = () =>
  typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;

let audioCtx = null;
function getCtx() {
  const AC = AudioCtor();
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  return audioCtx;
}

// Screens that want to know when the sound became unlocked.
const lockListeners = new Set();
const notifyLock = () => lockListeners.forEach((f) => f());

if (typeof window !== "undefined") {
  // A real click / key / touch: create the sound engine NOW (allowed inside a gesture) and wake it.
  const unlock = () => {
    const c = getCtx();
    if (!c) return;
    if (c.state === "suspended") c.resume().then(notifyLock).catch(() => {});
    else notifyLock();
  };
  ["pointerdown", "mousedown", "click", "keydown", "touchstart"].forEach((ev) =>
    window.addEventListener(ev, unlock, { passive: true, capture: true })
  );
  // Coming back to the tab: wake the engine if it went to sleep (only if it already exists).
  const rewake = () => {
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().then(notifyLock).catch(() => {});
  };
  window.addEventListener("focus", rewake);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) rewake();
    });
  }
}

// ── tab title: "(2) New update" while the tab is in the background ──
let baseTitle = null;
let unseenCount = 0;
function flashTitle(count) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (baseTitle === null) baseTitle = document.title;
  unseenCount += count;
  document.title = `(${unseenCount}) New update - QuickWheels`;
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && baseTitle !== null) {
      document.title = baseTitle;
      baseTitle = null;
      unseenCount = 0;
    }
  });
}

/** Plays the ding-ding. Returns false when the browser still blocks sound (needs a click first). */
export function playNotificationRing() {
  if (!isNotificationSoundOn()) return true; // switched off on purpose: nothing to unlock
  try {
    const c = getCtx();
    if (!c) return true; // no sound support at all: nothing the person can do
    if (c.state === "suspended") c.resume().then(notifyLock).catch(() => {});
    const t0 = c.currentTime;
    [[880, 0], [1320, 0.18]].forEach(([freq, offset]) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.35);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.4);
    });
    return c.state === "running";
  } catch {
    return true; /* a sound problem must never break the page */
  }
}

export function useNotificationRing(items) {
  const seen = useRef(null);
  const [blocked, setBlocked] = useState(false);

  // The moment the sound gets unlocked, drop the "click to enable" state.
  useEffect(() => {
    const check = () => {
      if (audioCtx && audioCtx.state === "running") setBlocked(false);
    };
    lockListeners.add(check);
    return () => {
      lockListeners.delete(check);
    };
  }, []);

  useEffect(() => {
    if (!Array.isArray(items)) return; // not loaded yet
    if (seen.current === null) {
      seen.current = new Set(items.map((n) => n.id)); // first list = baseline, stay silent
      return;
    }
    const fresh = items.filter((n) => !seen.current.has(n.id) && !n.read);
    items.forEach((n) => seen.current.add(n.id)); // remember everything ever seen
    if (fresh.length === 0) return;
    const played = playNotificationRing();
    if (!played) setBlocked(true);
    flashTitle(fresh.length);
  }, [items]);

  return { blocked };
}