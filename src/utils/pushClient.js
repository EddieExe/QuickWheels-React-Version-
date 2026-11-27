// src/utils/pushClient.js
// Browser push notifications: ask permission, get this device's token from Firebase, and tell the server (callable
// functions registerPushToken / unregisterPushToken / sendTestPush). The firebase/messaging code is loaded only when needed.
import { httpsCallable } from "firebase/functions";
import { app, functions } from "../firebase";

// The public "web push" key from Firebase Console > Project settings > Cloud Messaging. It is meant to be public.
const VAPID_KEY =
  import.meta.env.VITE_FIREBASE_VAPID_KEY ||
  "BA3iBfHQyQCioRYTN2CkoHnxfLw5ODh9c7HS_Bq5RnzxPkytqugn9xcg2GBHjvx5NgPO2jV4P1jt0n6ee6NvSEg";

const DEVICE_KEY = "qw_push_device"; // on this device: the uid that turned alerts on
const REFRESH_KEY = "qw_push_refreshed_at";
const SESSION_KEY = "qw_push_registered_in_tab";
const SW_URL = "/firebase-messaging-sw.js";
const offKey = (uid) => `qw_push_off_${uid}`; // this person turned alerts off on this device on purpose

const ss = { // lasts only while this tab is open
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* blocked: it simply registers again next time */ } },
};

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: alerts still work this session */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* nothing to clear */ } },
};

/** What this browser can do: { supported, iosNeedsInstall, permission } */
export function pushEnvironment() {
  if (typeof window === "undefined") return { supported: false, iosNeedsInstall: false, permission: "default" };
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const hasApis = "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  return {
    supported: hasApis || (isIOS && !standalone), // on iPhone the APIs only appear after "Add to Home Screen"
    iosNeedsInstall: isIOS && !standalone,
    permission: "Notification" in window ? Notification.permission : "denied",
  };
}

export const isPushOnForThisDevice = (uid) => !!uid && ls.get(DEVICE_KEY) === uid;

async function currentToken() {
  const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) throw new Error("This browser cannot show alerts.");
  const reg = await navigator.serviceWorker.register(SW_URL);
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new Error("Could not get a device token. Try again.");
  return token;
}

const platformName = () => (/Android/i.test(navigator.userAgent) ? "android-web" : /iPhone|iPad/i.test(navigator.userAgent) ? "ios-web" : "desktop-web");

/** Asks permission (a browser pop-up), then registers this device. Returns "granted" | "denied" | "default". */
export async function enablePush(uid) {
  const env = pushEnvironment();
  if (!env.supported || env.iosNeedsInstall) throw new Error("This browser cannot show alerts yet.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const token = await currentToken();
  await httpsCallable(functions, "registerPushToken")({ token, platform: platformName() });
  ls.del(offKey(uid));
  ls.set(DEVICE_KEY, uid);
  ls.set(REFRESH_KEY, String(Date.now()));
  return "granted";
}

/** Turns alerts off on this device (server forgets the token, the browser drops it). */
export async function disablePush(uid) {
  if (uid) ls.set(offKey(uid), "1"); // so they are not switched on again automatically at the next sign-in
  try {
    if (pushEnvironment().permission === "granted") {
      const { getMessaging, deleteToken } = await import("firebase/messaging");
      const token = await currentToken();
      await httpsCallable(functions, "unregisterPushToken")({ token }).catch(() => {});
      await deleteToken(getMessaging(app)).catch(() => {});
    }
  } finally {
    ls.del(DEVICE_KEY);
    ls.del(REFRESH_KEY);
  }
}

/**
 * Called after every sign-in. When this browser already allowed alerts, the alerts follow whoever signs in (unless that person
 * turned them off here): the device token is registered for the CURRENT account. If it is already registered for this account,
 * it is registered again every time a page is opened (once per tab), so a device the server lost comes back by itself. NOTE: one browser profile has ONE device token, so two accounts in the same browser
 * profile cannot both get alerts at the same time (the account that signed in last has them).
 */
export async function refreshPushToken(uid, { force = false } = {}) {
  if (!uid) return "none";
  const env = pushEnvironment();
  if (!env.supported || env.iosNeedsInstall) return "unsupported";
  if (env.permission !== "granted") return "no-permission"; // not allowed (yet) in this browser
  if (ls.get(offKey(uid)) === "1") return "off"; // this person turned alerts off here on purpose
  // already done in this tab AND this device is still marked as registered (sign-out clears the mark, so a new sign-in registers again)
  if (!force && ss.get(SESSION_KEY) === uid && isPushOnForThisDevice(uid)) return "already";
  const token = await currentToken();
  await httpsCallable(functions, "registerPushToken")({ token, platform: platformName() });
  ls.set(DEVICE_KEY, uid);
  ls.set(REFRESH_KEY, String(Date.now()));
  ss.set(SESSION_KEY, uid);
  return "registered";
}

/** For the dealer and the admin: should the screen show "Alerts are OFF on this device"? (status = what refreshPushToken returned, or "error") */
export const alertsNeedAttention = (status) => status === "no-permission" || status === "off" || status === "error";

/** Called just before sign-out, so the next person on a shared device never gets the previous person's alerts. */
export async function unregisterThisDevice() {
  if (!ls.get(DEVICE_KEY)) return;
  try {
    if (pushEnvironment().permission === "granted") {
      const token = await currentToken();
      await httpsCallable(functions, "unregisterPushToken")({ token });
    }
  } catch { /* signing out must never be blocked by this */ }
  ls.del(DEVICE_KEY);
  ls.del(REFRESH_KEY);
  ss.set(SESSION_KEY, ""); // the next sign-in in this same tab must register the device again
}

export async function sendTestPush() {
  const res = await httpsCallable(functions, "sendTestPush")();
  return res.data;
}

/** Which part of the site a page or an alert belongs to: "admin", "dealer" or "site". */
export function areaOfPath(path) {
  const p = String(path || "/");
  if (p === "/admin" || p.startsWith("/admin/")) return "admin";
  if (p === "/dealer" || p.startsWith("/dealer/")) return "dealer";
  return "site";
}

/**
 * A push alert arrived and this page is open. Should THIS page play the ding-ding?
 * The Dealer and Admin screens already ring by themselves for their own alerts, and customer alerts ring on every page
 * (CustomerNotificationRing), so only a dealer/admin alert reaching a page OUTSIDE that screen needs the ring from here.
 */
export function shouldRingForAlert(alertArea, currentPath) {
  return (alertArea === "admin" || alertArea === "dealer") && areaOfPath(currentPath) !== alertArea;
}

const errText = (e) => `${(e && (e.code || e.name)) || "error"}: ${(e && e.message) || String(e)}`;

/**
 * "Check this device": runs every step of turning alerts on, one by one, and says which one fails.
 * It also repairs things: when every step works, this device is registered for the signed-in account.
 * Returns [{ label, ok, detail }]; it stops at the first step that fails.
 */
export async function runPushCheck(uid) {
  const steps = [];
  const add = (label, ok, detail = "") => { steps.push({ label, ok, detail }); return ok; };
  const env = pushEnvironment();
  if (!add("This browser can show alerts", env.supported && !env.iosNeedsInstall,
    env.iosNeedsInstall ? "On iPhone, add QuickWheels to the Home Screen first." : env.supported ? "" : "This browser does not support alerts.")) return steps;
  if (!add("Browser permission", env.permission === "granted",
    env.permission === "granted" ? "Allowed" : env.permission === "default" ? "Not asked yet. Press Turn on alerts." : "Blocked. Allow Notifications for this site in the browser's site settings.")) return steps;
  try {
    const reg = await navigator.serviceWorker.register(SW_URL);
    await navigator.serviceWorker.ready;
    add("Alert helper (service worker)", true, `scope ${reg.scope}`);
  } catch (e) { add("Alert helper (service worker)", false, errText(e)); return steps; }
  let token;
  try {
    token = await currentToken();
    add("Device token from Google", true, `${token.slice(0, 10)}...`);
  } catch (e) { add("Device token from Google", false, errText(e)); return steps; }
  try {
    await httpsCallable(functions, "registerPushToken")({ token, platform: platformName() });
    ls.del(offKey(uid));
    ls.set(DEVICE_KEY, uid);
    ls.set(REFRESH_KEY, String(Date.now()));
    add("Saved on the QuickWheels server", true, "This device is registered for your account.");
  } catch (e) { add("Saved on the QuickWheels server", false, errText(e)); }
  const log = await readPushLog();
  add("Alerts received by this device", true, log.length
    ? log.map((e) => `${new Date(e.at).toLocaleTimeString("en-IN")} - ${e.title} (${e.decision})`).join("\n")
    : "None yet. When an alert reaches this device it is listed here, with what happened to it.");
  return steps;
}

/** The last 5 alerts this device's alert helper received (written by public/firebase-messaging-sw.js). */
export async function readPushLog() {
  try {
    if (typeof caches === "undefined") return [];
    const cache = await caches.open("qw-push-log");
    const res = await cache.match("/qw-last-push");
    return res ? await res.json() : [];
  } catch { return []; }
}