// src/components/dealer/lateReturn/LateReturnList.jsx
//
// Live list of trips that are past their return time. READ-ONLY on money:
// the late fee shown is the canonical formula (same as the server scheduler and
// the return inspection bill). The server records it and the return inspection
// settles it; this screen never writes a penalty or changes a booking.
import { useState, useEffect, useMemo } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../../firebase";
import useMoney from "../../../hooks/useMoney";
import {
  checkLateStatus,
  formatDelay,
  sendLateReturnNotification,
  LATE_WATCH_STATUSES,
} from "../../../utils/lateReturnUtils";
import { PAYMENT_CONFIG } from "../../../config/paymentConfig";

const T = {
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  purple: "#a855f7",
  textSec: "rgba(255,255,255,0.4)",
};

const SEVERITY = {
  grace: { color: T.orange, label: "In Grace Period" },
  moderate: { color: "#f97316", label: "Late" },
  serious: { color: T.red, label: "Seriously Late" },
  critical: { color: "#b91c1c", label: "Critical" },
};

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : "-");

export default function LateReturnList({ dealerId }) {
  const { money, moneyFrom } = useMoney();
  // Late fees use the exchange rate saved on the booking (the same as the return bill), not today's rate.
  const atBookingRate = (usd, booking) => {
    const rate = Number(booking.exchangeRateAtBooking);
    return rate > 0 ? moneyFrom(usd * rate, booking) : money(usd); // very old bookings have no saved rate
  };
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState({});
  const [msg, setMsg] = useState({});

  useEffect(() => {
    if (!dealerId) {
      setLoading(false);
      return;
    }
    const q = query(
      collection(db, "bookings"),
      where("dealerId", "==", dealerId),
      where("status", "in", LATE_WATCH_STATUSES)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setBookings(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((b) => !b.dropoffConfirmed));
        setError("");
        setLoading(false);
      },
      (err) => {
        console.error("Late returns listener:", err);
        setError("Could not load late returns. Check your connection and permissions.");
        setLoading(false);
      }
    );
    return () => unsub();
  }, [dealerId]);

  // Delay and fee grow with time, so refresh the numbers every minute.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const late = useMemo(
    () =>
      bookings
        .map((b) => ({ ...b, lateInfo: checkLateStatus(b, now) }))
        .filter((b) => b.lateInfo.isLate)
        .sort((a, b) => b.lateInfo.delayHours - a.lateInfo.delayHours),
    [bookings, now]
  );

  const handleSendReminder = async (booking) => {
    setBusy((p) => ({ ...p, [booking.id]: true }));
    const res = await sendLateReturnNotification(booking);
    setBusy((p) => ({ ...p, [booking.id]: false }));
    setMsg((p) => ({
      ...p,
      [booking.id]: res.success ? `Reminder sent to ${res.to || booking.userEmail}` : res.error,
    }));
  };

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "40px", color: T.textSec }}>
        <div style={{ width: "30px", height: "30px", margin: "0 auto", border: "2px solid rgba(239,68,68,.2)", borderTopColor: T.red, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
        <p style={{ marginTop: "10px" }}>Loading late returns...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ background: "rgba(239,68,68,.06)", border: "1px solid rgba(239,68,68,.25)", borderRadius: "16px", padding: "30px", textAlign: "center", color: T.red, fontSize: "13px" }}>
        {error}
      </div>
    );
  }

  if (late.length === 0) {
    return (
      <div style={{ background: "rgba(255,255,255,.02)", borderRadius: "16px", padding: "40px", textAlign: "center", border: "1px solid rgba(255,255,255,.06)" }}>
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", marginBottom: "14px" }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
        </div>
        <h3 style={{ color: "#fff", marginBottom: "5px" }}>No Late Returns</h3>
        <p style={{ color: T.textSec, fontSize: "13px" }}>All trips in progress are on schedule</p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: "0 0 5px", fontSize: "22px", fontWeight: "800", color: "#fff" }}>Late Returns</h2>
        <p style={{ margin: 0, color: T.textSec, fontSize: "13px" }}>
          {late.length} booking{late.length !== 1 ? "s" : ""} past the return time. Fees are settled at the return inspection.
        </p>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {late.map((booking) => {
          const info = booking.lateInfo;
          const sev = SEVERITY[info.tier] || SEVERITY.moderate;
          const extended = Number(booking.extensionDays) > 0;
          return (
            <div key={booking.id} style={{ background: "linear-gradient(145deg,rgba(255,255,255,.03),rgba(255,255,255,.01))", border: `1px solid ${sev.color}66`, borderRadius: "14px", padding: "18px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "12px", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px", flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, color: "#fff", fontSize: "15px", fontWeight: "700" }}>{booking.carModel}</h3>
                    <span style={{ padding: "3px 10px", borderRadius: "20px", background: `${sev.color}20`, border: `1px solid ${sev.color}40`, color: sev.color, fontSize: "10px", fontWeight: "700" }}>
                      {sev.label}
                    </span>
                    {extended && (
                      <span style={{ padding: "3px 10px", borderRadius: "20px", background: "rgba(168,85,247,.12)", border: "1px solid rgba(168,85,247,.3)", color: T.purple, fontSize: "10px", fontWeight: "700" }}>
                        Extended +{booking.extensionDays}d
                      </span>
                    )}
                  </div>
                  <p style={{ margin: 0, color: T.textSec, fontSize: "11px" }}>
                    {booking.userName || booking.userEmail} • #{String(booking.bookingId || booking.id).slice(-8)}
                  </p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <p style={{ margin: 0, fontSize: "22px", fontWeight: "800", color: sev.color }}>{formatDelay(info.delayHours)}</p>
                  <p style={{ margin: 0, fontSize: "10px", color: T.textSec }}>Overdue</p>
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "15px", padding: "12px 0", borderTop: "1px solid rgba(255,255,255,.05)", borderBottom: "1px solid rgba(255,255,255,.05)", marginBottom: "12px" }}>
                <div>
                  <p style={{ fontSize: "9px", color: T.textSec, marginBottom: "3px" }}>Expected Return</p>
                  <p style={{ margin: 0, color: "#fff", fontSize: "12px", fontWeight: "500" }}>{fmtDate(info.dropoffTime)}</p>
                </div>
                <div>
                  <p style={{ fontSize: "9px", color: T.textSec, marginBottom: "3px" }}>Daily Rate</p>
                  <p style={{ margin: 0, color: T.purple, fontSize: "12px", fontWeight: "600" }}>{atBookingRate(info.dailyRateUsd, booking)}/day</p>
                </div>
                <div>
                  <p style={{ fontSize: "9px", color: T.textSec, marginBottom: "3px" }}>Late Fee So Far</p>
                  <p style={{ margin: 0, color: T.orange, fontSize: "14px", fontWeight: "700" }}>
                    {info.inGrace ? `None (${PAYMENT_CONFIG.LATE_RETURN_GRACE_HOURS}h grace)` : atBookingRate(info.penaltyUsd, booking)}
                  </p>
                </div>
              </div>

              <p style={{ margin: "0 0 12px", color: T.textSec, fontSize: "11px" }}>{info.recommendation}</p>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <button
                  onClick={() => handleSendReminder(booking)}
                  disabled={!!busy[booking.id]}
                  style={{ padding: "7px 14px", background: "rgba(168,85,247,.1)", border: "1px solid rgba(168,85,247,.3)", borderRadius: "8px", color: T.purple, cursor: busy[booking.id] ? "default" : "pointer", opacity: busy[booking.id] ? 0.6 : 1, fontSize: "11px", fontWeight: "600" }}
                >
                  {busy[booking.id] ? "Sending..." : "Send Reminder"}
                </button>
                {msg[booking.id] && <span style={{ fontSize: "11px", color: T.textSec }}>{msg[booking.id]}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}