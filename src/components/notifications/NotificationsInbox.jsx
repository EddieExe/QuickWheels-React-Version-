// src/components/notifications/NotificationsInbox.jsx
// Profile > Notifications. The main view is the person's OWN notifications (the ones about their own bookings, trips and payments:
// a customer, and also a dealer or admin when they book a car themselves), with filters and actions. The gear icon at the top opens
// the notification settings (alerts on this device, install the app, alert types and quiet hours).
// (The dealer and admin dashboards have their own bells and notification screens for dealer / admin work.)
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { subscribeToNotifications, markAsRead, markAllAsRead, deleteNotification } from "../../utils/notificationService";
import { customerLinkFor } from "../../utils/notificationLinks";
import { customerCategoryFor, CUSTOMER_FILTERS } from "../../utils/notificationCategories";
import NotificationCard from "./NotificationCard";
import EnablePushCard from "./EnablePushCard";
import InstallAppCard from "./InstallAppCard";
import NotificationPrefsCard from "./NotificationPrefsCard";

const MS_DAY = 86400000;
const font = "Quicksand, sans-serif";
const parseDate = (d) => (!d ? new Date(0) : d.toDate ? d.toDate() : new Date(d));

const pill = (active) => ({
  padding: "7px 13px", borderRadius: "999px", cursor: "pointer", fontFamily: font, fontSize: "12.5px", fontWeight: 700, whiteSpace: "nowrap",
  border: active ? "1px solid transparent" : "1px solid rgba(255,255,255,0.14)",
  background: active ? "linear-gradient(135deg,#6366f1,#a855f7)" : "rgba(255,255,255,0.04)", color: "#fff",
});
const actionBtn = {
  padding: "7px 12px", borderRadius: "10px", cursor: "pointer", fontFamily: font, fontSize: "12.5px", fontWeight: 700,
  border: "1px solid rgba(255,255,255,0.16)", background: "transparent", color: "rgba(255,255,255,0.85)",
};
const iconBtn = {
  width: "40px", height: "40px", borderRadius: "12px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid rgba(255,255,255,0.16)", background: "rgba(255,255,255,0.05)", color: "#fff", flexShrink: 0,
};
const label = { fontSize: "10.5px", fontWeight: 700, color: "rgba(255,255,255,0.35)", letterSpacing: "0.8px", textTransform: "uppercase", padding: "12px 2px 6px", fontFamily: font };

const GEAR_CSS = `
.qw-gear-btn svg { transition: transform .6s ease; }
.qw-gear-btn:hover svg, .qw-gear-btn:focus-visible svg { transform: rotate(120deg); }
@media (prefers-reduced-motion: reduce) { .qw-gear-btn svg { transition: none; } .qw-gear-btn:hover svg, .qw-gear-btn:focus-visible svg { transform: none; } }
`;

const GearIcon = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export default function NotificationsInbox() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const uid = user && user.uid;
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [view, setView] = useState(() => (new URLSearchParams(location.search).get("view") === "settings" ? "settings" : "inbox"));
  const [confirmClear, setConfirmClear] = useState(false);

  // a link such as /profile?tab=notifications&view=settings (the red "Alerts are OFF" note) opens the settings, also when this tab is already open
  useEffect(() => {
    if (new URLSearchParams(location.search).get("view") === "settings") setView("settings");
  }, [location.search]);

  useEffect(() => {
    if (!uid) { setLoading(false); return undefined; }
    setLoading(true);
    const unsub = subscribeToNotifications(uid, (list) => { setNotifications(list); setLoading(false); });
    return () => { if (typeof unsub === "function") unsub(); };
  }, [uid]);

  const markRead = useCallback(async (id) => {
    setNotifications((p) => p.map((n) => (n.id === id ? { ...n, read: true } : n)));
    try { await markAsRead(id); } catch (e) { console.error("mark read failed:", e); }
  }, []);
  const markAllRead = useCallback(async () => {
    setNotifications((p) => p.map((n) => ({ ...n, read: true })));
    try { await markAllAsRead(uid); } catch (e) { console.error("mark all read failed:", e); }
  }, [uid]);
  const remove = useCallback(async (id) => {
    setNotifications((p) => p.filter((n) => n.id !== id));
    try { await deleteNotification(id); } catch (e) { console.error("delete failed:", e); }
  }, []);
  const clearAll = useCallback(async () => {
    const ids = notifications.map((n) => n.id);
    setNotifications([]);
    setConfirmClear(false);
    await Promise.all(ids.map((id) => deleteNotification(id).catch((e) => console.error("delete failed:", e))));
  }, [notifications]);
  const open = useCallback((n) => {
    if (!n.read) markRead(n.id);
    navigate(customerLinkFor(n));
  }, [markRead, navigate]);

  // ── settings view ──
  if (view === "settings") {
    return (
      <div>
        <div className="prf-section-header" style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
          <button type="button" aria-label="Back to notifications" title="Back to notifications" onClick={() => setView("inbox")} style={iconBtn}>{"\u2190"}</button>
          <div>
            <h2 className="prf-section-title qw_shine_heading">Notification settings</h2>
            <p className="prf-section-sub">Alerts on this device, install the app, alert types and quiet hours.</p>
          </div>
        </div>
        <EnablePushCard />
        <div style={{ marginTop: "16px" }}><InstallAppCard /></div>
        <div style={{ marginTop: "16px" }}><NotificationPrefsCard /></div>
      </div>
    );
  }

  // ── inbox view ──
  const matches = (n, f) => (f === "all" ? true : f === "unread" ? !n.read : customerCategoryFor(n.type) === f);
  const count = (f) => notifications.filter((n) => matches(n, f)).length;
  const visible = notifications.filter((n) => matches(n, filter));
  const now = Date.now(); // read on every render on purpose: a notice moves from "Earlier today" to "Older" as time passes
  const groups = [
    ["New", visible.filter((n) => !n.read)],
    ["Earlier today", visible.filter((n) => n.read && now - parseDate(n.createdAt).getTime() < MS_DAY)],
    ["Older", visible.filter((n) => n.read && now - parseDate(n.createdAt).getTime() >= MS_DAY)],
  ];
  const unreadCount = count("unread");

  return (
    <div>
      <style>{GEAR_CSS}</style>
      <div className="prf-section-header" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" }}>
        <div>
          <h2 className="prf-section-title qw_shine_heading">Notifications</h2>
          <p className="prf-section-sub">Updates about your own bookings, trips and payments.</p>
        </div>
        <button type="button" aria-label="Notification settings" title="Notification settings" onClick={() => setView("settings")} className="qw-gear-btn" style={iconBtn}><GearIcon /></button>
      </div>

      <div style={{ position: "sticky", top: 0, zIndex: 5, padding: "8px 0 6px", background: "rgba(7,7,13,0.94)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }}>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
        {CUSTOMER_FILTERS.map(([key, text]) => (
          <button key={key} type="button" style={pill(filter === key)} onClick={() => setFilter(key)}>
            {text}{key !== "all" && count(key) > 0 ? ` (${count(key)})` : ""}
          </button>
        ))}
      </div>

      {notifications.length > 0 && (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "6px" }}>
          {unreadCount > 0 && <button type="button" style={actionBtn} onClick={markAllRead}>{"\u2713"} Mark all as read</button>}
          {!confirmClear ? (
            <button type="button" style={actionBtn} onClick={() => setConfirmClear(true)}>Clear all</button>
          ) : (
            <span style={{ display: "inline-flex", gap: "8px", alignItems: "center", fontFamily: font, fontSize: "12.5px", color: "#fca5a5" }}>
              Delete all notifications?
              <button type="button" style={{ ...actionBtn, borderColor: "rgba(239,68,68,0.6)", color: "#fca5a5" }} onClick={clearAll}>Yes, delete</button>
              <button type="button" style={actionBtn} onClick={() => setConfirmClear(false)}>Cancel</button>
            </span>
          )}
        </div>
      )}
      </div>

      {loading ? (
        <p style={{ fontFamily: font, fontSize: "13px", color: "rgba(255,255,255,0.55)" }}>Loading your notifications...</p>
      ) : visible.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 12px", fontFamily: font, color: "rgba(255,255,255,0.55)" }}>
          <div style={{ fontSize: "34px", marginBottom: "8px" }}>{"\uD83D\uDD14"}</div>
          <div style={{ fontWeight: 700, color: "#fff", marginBottom: "4px" }}>{filter === "unread" ? "You are all caught up" : filter === "all" ? "No notifications yet" : "Nothing here"}</div>
          <div style={{ fontSize: "13px", lineHeight: 1.5 }}>
            {filter === "all" ? "Updates about your own bookings, trips and payments will appear here." : "Try another filter."}
          </div>
        </div>
      ) : (
        groups.map(([title, list]) => list.length > 0 && (
          <div key={title}>
            <div style={label}>{title}</div>
            {list.map((n) => (
              <NotificationCard key={n.id} notification={n} onMarkRead={markRead} onDelete={remove} onOpen={open} />
            ))}
          </div>
        ))
      )}
    </div>
  );
}