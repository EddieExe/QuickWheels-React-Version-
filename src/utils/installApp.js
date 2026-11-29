// src/utils/installApp.js
// "Install QuickWheels" (PWA). Chrome, Edge and Android browsers send a "beforeinstallprompt" event once the site can be installed;
// we keep it and show our own button (InstallAppCard). iPhone and Safari have no such event: there the card shows the manual steps.
// This file is imported in App.jsx so the event is caught early, before any screen opens.

let deferred = null; // the saved browser install prompt
let justInstalled = false;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => { try { fn(); } catch { /* a screen that is gone */ } });

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own button instead of the browser's small bar
    deferred = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    justInstalled = true;
    notify();
  });
}

/** What this device can do: { installed, canPrompt, isIOS, browser } (browser: "chrome" | "edge" | "firefox" | "safari" | "other") */
export function installInfo() {
  if (typeof window === "undefined") return { installed: false, canPrompt: false, isIOS: false, browser: "other" };
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const browser = /Edg\//.test(ua) ? "edge" : /Firefox|FxiOS/.test(ua) ? "firefox" : /Chrome|CriOS/.test(ua) ? "chrome" : /Safari/.test(ua) ? "safari" : "other";
  return { installed: standalone || justInstalled, canPrompt: !!deferred, isIOS, browser };
}

/** Calls fn whenever the install state may have changed. Returns a function that stops listening. */
export function subscribeInstall(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Opens the browser's install window. Returns "accepted" | "dismissed" | "unavailable". */
export async function promptInstall() {
  if (!deferred) return "unavailable";
  const ev = deferred;
  deferred = null; // a prompt can be used only once
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    return choice && choice.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "unavailable";
  } finally {
    notify();
  }
}