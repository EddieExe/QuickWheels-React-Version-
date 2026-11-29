// src/components/dealer/lateReturn/LateReturnMonitor.jsx
//
// Read-only banner. It used to rewrite booking statuses and auto-extend trips
// from the dealer's browser; late fees and status moves are now the server's job
// (statusScheduler), so this only DISPLAYS what is late.
import { useState, useEffect, useRef } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../../firebase";
import { checkLateStatus, formatDelay, LATE_WATCH_STATUSES } from "../../../utils/lateReturnUtils";

const T = { red: "#ef4444", textSec: "rgba(255,255,255,0.4)" };

export default function LateReturnMonitor({ dealerId, onLateDetected }) {
  const [bookings, setBookings] = useState([]);
  const [now, setNow] = useState(() => new Date());
  const notified = useRef(new Set());

  useEffect(() => {
    if (!dealerId) return;
    const q = query(
      collection(db, "bookings"),
      where("dealerId", "==", dealerId),
      where("status", "in", LATE_WATCH_STATUSES)
    );
    const unsub = onSnapshot(
      q,
      (snap) => setBookings(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((b) => !b.dropoffConfirmed)),
      (err) => console.error("LateReturnMonitor:", err)
    );
    return () => unsub();
  }, [dealerId]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const late = bookings
    .map((b) => ({ ...b, lateInfo: checkLateStatus(b, now) }))
    .filter((b) => b.lateInfo.isLate)
    .sort((a, b) => b.lateInfo.delayHours - a.lateInfo.delayHours);

  useEffect(() => {
    if (!onLateDetected) return;
    late.forEach((b) => {
      if (!notified.current.has(b.id)) {
        notified.current.add(b.id);
        onLateDetected({ booking: b, lateInfo: b.lateInfo });
      }
    });
  }, [late.map((b) => b.id).join(","), onLateDetected]); // eslint-disable-line react-hooks/exhaustive-deps

  if (late.length === 0) return null;

  return (
    <div style={{
      background: "linear-gradient(135deg, rgba(239,68,68,0.1), rgba(239,68,68,0.05))",
      border: "1px solid rgba(239,68,68,0.3)", borderRadius: "12px", padding: "12px 16px",
      marginBottom: "20px", display: "flex", alignItems: "center", justifyContent: "space-between",
      flexWrap: "wrap", gap: "10px",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <div>
          <p style={{ margin: 0, color: "#fff", fontWeight: "700", fontSize: "13px" }}>
            {late.length} Late Return{late.length !== 1 ? "s" : ""}
          </p>
          <p style={{ margin: 0, color: T.textSec, fontSize: "11px" }}>Updated {now.toLocaleTimeString()}</p>
        </div>
      </div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {late.slice(0, 3).map((b) => (
          <span key={b.id} style={{ padding: "4px 8px", background: "rgba(0,0,0,0.3)", borderRadius: "6px", fontSize: "11px", color: T.red }}>
            {b.carModel} ({formatDelay(b.lateInfo.delayHours)})
          </span>
        ))}
        {late.length > 3 && <span style={{ fontSize: "11px", color: T.textSec }}>+{late.length - 3} more</span>}
      </div>
    </div>
  );
}