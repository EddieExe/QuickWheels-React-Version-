// src/components/notifications/CustomerNotificationRing.jsx
//
// While a customer is signed in, on ANY page, it listens to their notifications
// and plays the ding-ding when a new unread one arrives (booking approved, trip started, ...).
// If the browser is still blocking sound (nobody has clicked in this page yet), it shows a small
// "click anywhere" note instead of staying silently quiet; any click removes it.
// Mounted once in App.jsx with key={user.uid}, so a different user always starts fresh.
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { subscribeToNotifications } from "../../utils/notificationService";
import { useNotificationRing } from "../../utils/notificationRing";

export default function CustomerNotificationRing() {
  const { user } = useAuth();
  const [list, setList] = useState(null); // null until the first list arrives (no ring for old notices)

  useEffect(() => {
    if (!user) return undefined;
    const unsub = subscribeToNotifications(user.uid, (n) => setList(n));
    return () => unsub?.();
  }, [user]);

  const { blocked } = useNotificationRing(list);

  if (!blocked) return null;
  return (
    <div
      role="status"
      style={{
        position: "fixed",
        left: "16px",
        bottom: "16px",
        zIndex: 9999,
        padding: "10px 14px",
        borderRadius: "12px",
        background: "rgba(20,20,35,.95)",
        border: "1px solid rgba(168,85,247,.5)",
        color: "#fff",
        fontSize: "13px",
        boxShadow: "0 8px 30px rgba(0,0,0,.4)",
      }}
    >
      {"\uD83D\uDD14"} You have a new update. Click anywhere to turn on notification sound.
    </div>
  );
}