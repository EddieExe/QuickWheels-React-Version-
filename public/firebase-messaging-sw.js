// public/firebase-messaging-sw.js
// Shows QuickWheels alerts when the site is closed or in the background, and opens the right page when one is clicked.
// It reads the push message directly (no outside scripts). The message carries: title, body, link, tag.
// If the right QuickWheels screen is already open AND in front, it stays silent: the bell and the ding-ding handle that case.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Only a path on our own site is ever opened.
function safePath(link) {
  try {
    const u = new URL(typeof link === "string" ? link : "/", self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : "/";
  } catch (e) {
    return "/";
  }
}

// Which part of the site an alert belongs to. The Dealer and Admin screens ring only for THEIR own alerts, so an alert is
// hidden only when the page in front is that same screen. Customer alerts ring on every page (App.jsx), so any page in front hides them.
function areaOf(path) {
  if (path === "/admin" || path.startsWith("/admin/")) return "admin";
  if (path === "/dealer" || path.startsWith("/dealer/")) return "dealer";
  return "site";
}

// A tiny record of the last 5 alerts this device received (read by Profile > Notifications > "Check this device").
async function savePushLog(entry) {
  try {
    const cache = await caches.open("qw-push-log");
    const old = await cache.match("/qw-last-push");
    const list = old ? await old.json() : [];
    list.unshift(entry);
    await cache.put("/qw-last-push", new Response(JSON.stringify(list.slice(0, 5)), { headers: { "Content-Type": "application/json" } }));
  } catch (e) { /* only a help for diagnosing: never break an alert because of it */ }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) { payload = {}; }
  const d = payload.data || payload.notification || payload || {};
  const title = d.title || "QuickWheels";
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const area = areaOf(new URL(safePath(d.link), self.location.origin).pathname);
    const inFront = wins.filter((c) => c.visibilityState === "visible" && c.focused);
    if (inFront.some((c) => area === "site" || areaOf(new URL(c.url).pathname) === area)) {
      await savePushLog({ at: Date.now(), title, decision: `hidden: the ${area} screen was in front` });
      return;
    }
    // Chrome's own pop-ups are silent, so every open QuickWheels page is also told to play the ding-ding
    // (the page decides whether it already rings for this alert by itself; see PushPrompt.jsx).
    wins.forEach((c) => c.postMessage({ type: "qw-ring", area }));
    try {
      await self.registration.showNotification(title, {
        body: d.body || "",
        tag: d.tag || undefined,
        renotify: !!d.tag,
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-72.png",
        data: { link: safePath(d.link) },
      });
      await savePushLog({ at: Date.now(), title, decision: "shown as a banner" });
    } catch (e) {
      await savePushLog({ at: Date.now(), title, decision: `could not show: ${e && e.message ? e.message : "error"}` });
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.link);
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mine = wins.find((c) => new URL(c.url).origin === self.location.origin);
    if (mine) {
      await mine.focus();
      mine.postMessage({ type: "qw-open", url: path }); // the open page moves to it without a reload
    } else {
      await self.clients.openWindow(path);
    }
  })());
});