// src/components/notifications/PushPrompt.jsx
// Mounted once in App.jsx. It does three small jobs:
//   1) when a push alert is clicked and QuickWheels is already open, it moves to the page inside the alert (no reload);
//   2) after sign-in it keeps this device's alert token fresh (only if the person turned alerts on before);
//   3) a few seconds after sign-in it asks ONCE, politely, if the person wants alerts (and not again for 14 days if they say "Not now").
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { pushEnvironment, enablePush, refreshPushToken, shouldRingForAlert, alertsNeedAttention } from "../../utils/pushClient";
import { playNotificationRing } from "../../utils/notificationRing";

const ASK_AGAIN_MS = 14 * 24 * 3600 * 1000; // customers: ask again after 14 days if they said "Not now"
const ASK_AGAIN_STAFF_MS = 24 * 3600 * 1000; // dealer and admin depend on alerts: ask again after 1 day
const askKey = (uid) => `qw_push_asked_${uid}`;

export default function PushPrompt() {
  const { user, isAdmin, isDealer } = useAuth();
  const isStaff = !!(isAdmin || isDealer);
  const navigate = useNavigate();
  const [health, setHealth] = useState(null); // what the last registration attempt said
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [soundBlocked, setSoundBlocked] = useState(false);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return undefined;
    const onMessage = (e) => {
      const d = e.data;
      if (!d) return;
      if (d.type === "qw-open" && typeof d.url === "string" && d.url.startsWith("/") && !d.url.startsWith("//")) navigate(d.url);
      // A dealer/admin alert arrived while this page is somewhere else on the site: ring here too.
      if (d.type === "qw-ring" && shouldRingForAlert(d.area, window.location.pathname)) {
        if (!playNotificationRing()) setSoundBlocked(true); // the browser keeps sound locked until the page gets one click
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [navigate]);

  const uid = user && user.uid;

  useEffect(() => {
    if (!uid) return undefined;
    const run = (force) => refreshPushToken(uid, { force })
      .then((status) => setHealth(status))
      .catch((e) => { setHealth("error"); console.warn("[push] could not register this device:", e); }); // Profile > Notifications > "Check this device" shows why
    run(false);
    // A tab can stay open for hours. If the server ever lost this device, it is registered again within about 5 minutes,
    // and also as soon as the person comes back to the tab or window after a short while.
    let last = Date.now();
    const again = () => { last = Date.now(); run(true); };
    const timer = setInterval(again, 5 * 60 * 1000);
    const onBack = () => { if (!document.hidden && Date.now() - last > 2 * 60 * 1000) again(); };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onBack); window.removeEventListener("focus", onBack); };
  }, [uid]);

  useEffect(() => {
    if (!uid) return undefined;
    const env = pushEnvironment();
    if (!env.supported || env.iosNeedsInstall || env.permission !== "default") return undefined;
    let last = 0;
    try { last = Number(localStorage.getItem(askKey(uid))) || 0; } catch { last = 0; }
    if (Date.now() - last < (isStaff ? ASK_AGAIN_STAFF_MS : ASK_AGAIN_MS)) return undefined;
    const t = setTimeout(() => setShow(true), 8000);
    return () => clearTimeout(t);
  }, [uid, isStaff]);

  const remember = () => {
    try { localStorage.setItem(askKey(uid), String(Date.now())); } catch { /* storage blocked: it may ask again */ }
  };
  const later = () => { remember(); setShow(false); };
  const accept = async () => {
    setBusy(true);
    setError("");
    remember();
    try {
      const result = await enablePush(uid);
      if (result === "granted") setShow(false);
      else setError("Alerts were not allowed in the browser. You can allow them later in Profile, then Notifications.");
    } catch (e) {
      setError(`Could not turn on alerts: ${e && e.message ? e.message : "unknown error"}`); // shown, never hidden
    }
    setBusy(false);
  };

  // sound is locked until the page gets one click: any click unlocks it (notificationRing.js listens for it)
  useEffect(() => {
    if (!soundBlocked) return undefined;
    const off = () => setSoundBlocked(false);
    window.addEventListener("pointerdown", off, { once: true, capture: true });
    return () => window.removeEventListener("pointerdown", off, { capture: true });
  }, [soundBlocked]);

  if (uid && soundBlocked && !show) {
    return (
      <div role="status" style={{ position: "fixed", left: "16px", bottom: "16px", zIndex: 9999, padding: "10px 14px", borderRadius: "12px", background: "rgba(20,20,35,.95)", border: "1px solid rgba(168,85,247,.5)", color: "#fff", fontSize: "13px", fontFamily: "Quicksand, sans-serif" }}>
        {"\uD83D\uDD14"} New alert. Click anywhere on this page to turn on the notification sound.
      </div>
    );
  }
  // The dealer and the admin must never be silent without knowing it: a red note stays until alerts are working again.
  if (uid && isStaff && !show && alertsNeedAttention(health)) {
    return (
      <button
        onClick={() => navigate("/profile?tab=notifications&view=settings")}
        style={{ position: "fixed", left: "16px", bottom: "16px", zIndex: 9999, padding: "10px 14px", borderRadius: "12px", cursor: "pointer", background: "rgba(60,15,20,.96)", border: "1px solid rgba(239,68,68,.7)", color: "#fff", fontSize: "13px", fontFamily: "Quicksand, sans-serif", textAlign: "left" }}
      >
        {"\u26A0\uFE0F"} Alerts are OFF on this device, so you will miss new bookings. Click here to turn them on.
      </button>
    );
  }
  if (!uid || !show) return null;
  return (
    <div
      role="dialog"
      aria-label="Turn on alerts"
      style={{
        position: "fixed", right: "16px", bottom: "16px", zIndex: 9999, maxWidth: "320px", padding: "14px 16px", borderRadius: "14px",
        background: "rgba(20,20,35,.97)", border: "1px solid rgba(99,102,241,.5)", color: "#fff", fontSize: "13px",
        fontFamily: "Quicksand, sans-serif", boxShadow: "0 8px 30px rgba(0,0,0,.45)",
      }}
    >
      <div style={{ fontWeight: 800, marginBottom: "4px" }}>{"\uD83D\uDD14"} Get alerts on this device?</div>
      <div style={{ color: "rgba(255,255,255,.7)", lineHeight: 1.45, marginBottom: "10px" }}>
        We will tell you about bookings, approvals and payments, even when QuickWheels is closed.
      </div>
      {error && <div role="alert" style={{ color: "#fbbf24", marginBottom: "10px", lineHeight: 1.45 }}>{error}</div>}
      <div style={{ display: "flex", gap: "8px" }}>
        <button onClick={accept} disabled={busy} style={{ padding: "8px 14px", borderRadius: "9px", border: "none", cursor: "pointer", fontWeight: 700, color: "#fff", background: "linear-gradient(135deg,#6366f1,#a855f7)" }}>
          {busy ? "..." : "Turn on"}
        </button>
        <button onClick={later} disabled={busy} style={{ padding: "8px 14px", borderRadius: "9px", cursor: "pointer", fontWeight: 600, color: "rgba(255,255,255,.8)", background: "transparent", border: "1px solid rgba(255,255,255,.2)" }}>
          Not now
        </button>
      </div>
    </div>
  );
}