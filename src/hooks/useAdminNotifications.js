// src/hooks/useAdminNotifications.js
// SAVED admin notifications (Firestore "admin_notifications"), written by the server: a dealer uploads a document,
// a dealer pays a commission, ... They stay until read, so they are in the admin bell even when the admin page was
// closed when they happened. This feeds the bell's list (setNotifications) and its number (setUnreadCount).
import { useEffect, useRef } from "react";
import { collection, query, orderBy, limit, onSnapshot, doc, updateDoc, deleteDoc } from "firebase/firestore";
import { db } from "../firebase";

const RING_KEY = "qw_admin_notif_ring_at";
const ms = (v) => (v && typeof v.toDate === "function" ? v.toDate().getTime() : v && v.seconds ? v.seconds * 1000 : 0);

// How a saved notification looks in the bell's list.
export function toBellItem(d) {
  return {
    id: `srv_${d.id}`, serverId: d.id, type: "event", kind: d.type || "", metadata: d.metadata || {}, title: d.title, accent: d.accent || "#f59e0b", icon: d.icon || "\u{1F514}",
    text: d.message, bookingId: d.bookingId || null, timestamp: d.createdAt && typeof d.createdAt.toDate === "function" ? d.createdAt.toDate() : new Date(), read: !!d.read,
  };
}

// Booking events (origin "booking_event") are saved by the server for every booking change. While the Admin page is open it already builds the
// same events itself from live data, so only the saved ones from BEFORE the page was opened are shown (the ones the admin missed, and the
// history after a reload). Everything else saved by the server (documents, commission, daily summary) is always shown.
const coveredLive = (d, openedAt) => d.origin === "booking_event" && ms(d.createdAt) > openedAt;

export default function useAdminNotifications({ setNotifications, setUnreadCount, ring }) {
  const docsRef = useRef([]); // the saved notifications currently loaded
  const unreadRef = useRef(0); // how many of them are unread (they are part of the bell's number)
  const firstLoadRef = useRef(true);
  const openedAtRef = useRef(Date.now()); // when this page was opened
  const ringRef = useRef(ring);
  ringRef.current = ring;

  useEffect(() => {
    return onSnapshot(
      query(collection(db, "admin_notifications"), orderBy("createdAt", "desc"), limit(50)),
      (snap) => {
        const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        docsRef.current = all; // markRead / clear act on every loaded notice
        const docs = all.filter((d) => !coveredLive(d, openedAtRef.current)); // the ones shown in the bell
        const items = docs.map(toBellItem);
        const unread = items.filter((i) => !i.read).length;
        setNotifications((p) => [...items, ...p.filter((n) => !n.serverId)]);
        // Take the previous number NOW: the updater below runs later, after unreadRef has changed.
        const prevUnread = unreadRef.current;
        setUnreadCount((c) => Math.max(0, c - prevUnread + unread));
        unreadRef.current = unread;
        // Ring for unread ones that arrive while the page is open and, when the page opens, for unread ones that
        // arrived since the last time it rang.
        let arrived;
        if (firstLoadRef.current) {
          let since = 0;
          try { since = Number(localStorage.getItem(RING_KEY)) || 0; } catch { since = 0; }
          arrived = docs.filter((d) => !d.read && ms(d.createdAt) > since).length;
          firstLoadRef.current = false;
        } else {
          arrived = snap.docChanges().filter((ch) => ch.type === "added" && !ch.doc.data().read && !coveredLive(ch.doc.data(), openedAtRef.current)).length;
        }
        if (arrived > 0 && ringRef.current) ringRef.current();
        try { localStorage.setItem(RING_KEY, String(Date.now())); } catch { /* storage may be blocked */ }
      },
      (err) => console.error("admin notifications listener:", err),
    );
  }, [setNotifications, setUnreadCount]);

  const markRead = () => {
    const prevUnread = unreadRef.current;
    unreadRef.current = 0;
    if (prevUnread) setUnreadCount((c) => Math.max(0, c - prevUnread)); // they no longer count in the bell's number
    docsRef.current.filter((d) => !d.read).forEach((d) => updateDoc(doc(db, "admin_notifications", d.id), { read: true }).catch(console.error));
  };
  const clear = () => {
    const prevUnread = unreadRef.current;
    unreadRef.current = 0;
    if (prevUnread) setUnreadCount((c) => Math.max(0, c - prevUnread));
    docsRef.current.forEach((d) => deleteDoc(doc(db, "admin_notifications", d.id)).catch(console.error));
  };
  return { markServerNotifsRead: markRead, clearServerNotifs: clear };
}