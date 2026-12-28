// src/components/assistance/RoadsideStatusBanner.jsx
// A small card that stays on the customer's Trip Dashboard while a roadside request needs attention or is in progress,
// so the customer never has to remember to open On-Road Assistance. Tap it to open that panel.
// It shows the most urgent request of THIS booking:
//   1. the dealer sent a price and the customer has not answered      (amber, pulsing)
//   2. the help is finished and the customer has not answered the charges (amber, pulsing)
//   3. waiting for the dealer to answer
//   4. help confirmed / on the way / arrived / fixing
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import { etaLeft } from "../../utils/roadsideFlow";

const ACTIVE = ["pending", "confirmed", "dispatched", "en_route", "arrived", "in_progress", "completed"];

const toMs = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : 0;
};

// Pure: decides what to show. Returns null when nothing needs the customer's eye.
export function pickBanner(requests, bookingDocId, now = Date.now()) {
  const mine = (requests || []).filter((r) => !r.isSos && (!bookingDocId || (r.bookingInfo && r.bookingInfo.bookingDocId === bookingDocId)));
  const name = (r) => r.serviceName || "roadside help";
  let best = null;
  const take = (rank, card) => { if (!best || rank < best.rank) best = { rank, ...card }; };

  for (const r of mine) {
    if (r.status === "pending" && r.offer && r.offer.status === "waiting_customer" && !r.offerResponse) {
      const provider = (r.offer.provider && r.offer.provider.name) || "Your dealer";
      take(1, { tone: "urgent", icon: "💰", title: `Price from your dealer: ₹${r.offer.total}`, text: `${provider}${r.offer.etaMinutes ? ` can arrive in about ${r.offer.etaMinutes} min` : ""}. Tap to accept or decline.`, button: "Answer now", id: r.id, bookingDocId: r.bookingInfo && r.bookingInfo.bookingDocId });
    } else if (r.status === "completed" && r.charges && r.charges.status === "waiting_customer" && !r.chargesResponse) {
      take(2, { tone: "urgent", icon: "🧾", title: `Help finished: ${r.charges.total > 0 ? `₹${r.charges.total} to review` : "please check"}`, text: "Tap to accept or dispute the charges.", button: "Review", id: r.id, bookingDocId: r.bookingInfo && r.bookingInfo.bookingDocId });
    } else if (r.status === "pending" && !r.offer) {
      const mins = Math.max(0, Math.floor((now - toMs(r.createdAt)) / 60000));
      take(3, { tone: "wait", icon: "⏳", title: `Waiting for your dealer (${name(r)})`, text: mins >= 1 ? `${mins} min so far. We will remind your dealer.` : "Your dealer has been told.", button: "Open", id: r.id, bookingDocId: r.bookingInfo && r.bookingInfo.bookingDocId });
    } else if (["confirmed", "dispatched", "en_route", "arrived", "in_progress"].includes(r.status)) {
      const who = (r.assignedProvider && r.assignedProvider.name) || "Your helper";
      const left = etaLeft(r.eta, now);
      const say = { confirmed: "is coming", dispatched: "has set off", en_route: "is on the way", arrived: "has arrived", in_progress: "is fixing the problem" }[r.status];
      take(4, { tone: "ok", icon: "🛠️", title: `${who} ${say}`, text: left && r.status !== "arrived" && r.status !== "in_progress" ? (left.minutes > 0 ? `Arriving in about ${left.minutes} min.` : "Arriving any moment.") : name(r), button: "Open", id: r.id, bookingDocId: r.bookingInfo && r.bookingInfo.bookingDocId });
    }
  }
  return best;
}

const TONE = {
  urgent: { bg: "linear-gradient(135deg,#78350f,#b45309)", border: "#f59e0b", pulse: true },
  wait: { bg: "linear-gradient(135deg,#312e81,#4338ca)", border: "#818cf8", pulse: false },
  ok: { bg: "linear-gradient(135deg,#14532d,#15803d)", border: "#22c55e", pulse: false },
};

export function BannerCard({ card, onOpen }) {
  const t = TONE[card.tone] || TONE.wait;
  return (
    <div className="rsb-wrap" style={{ position: "fixed", left: "16px", bottom: "16px", zIndex: 950, maxWidth: "360px", width: "calc(100% - 32px)", fontFamily: "Quicksand, sans-serif" }}>
      <style>{`
        @keyframes rsbPulse { 0% { box-shadow: 0 0 0 0 rgba(245,158,11,0.55); } 70% { box-shadow: 0 0 0 12px rgba(245,158,11,0); } 100% { box-shadow: 0 0 0 0 rgba(245,158,11,0); } }
        @media (max-width: 640px) { .rsb-wrap { left: 12px !important; bottom: 12px !important; max-width: none !important; width: calc(100% - 24px) !important; } }
      `}</style>
      <button
        type="button"
        onClick={onOpen}
        style={{
          width: "100%", textAlign: "left", cursor: "pointer", color: "#fff", fontFamily: "inherit",
          background: t.bg, border: `1px solid ${t.border}`, borderRadius: "16px", padding: "12px 14px",
          display: "flex", alignItems: "center", gap: "12px",
          animation: t.pulse ? "rsbPulse 1.8s infinite" : "none",
        }}
      >
        <span style={{ fontSize: "24px", lineHeight: 1 }}>{card.icon}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 700, fontSize: "14px" }}>{card.title}</span>
          <span style={{ display: "block", fontSize: "12px", opacity: 0.85, marginTop: "2px" }}>{card.text}</span>
        </span>
        <span style={{ flex: "none", padding: "6px 12px", borderRadius: "999px", background: "rgba(255,255,255,0.18)", fontSize: "12px", fontWeight: 700 }}>{card.button}</span>
      </button>
    </div>
  );
}

// Mounted once in App.jsx, so it follows the customer on EVERY page. Tapping it opens the right trip with the assistance panel open.
// (booking / onOpen are optional: without them it looks at all of the customer's bookings.)
export default function RoadsideStatusBanner({ booking, onOpen }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!user || !user.uid) return undefined;
    const q = query(collection(db, "assistance_requests"), where("userId", "==", user.uid), where("status", "in", ACTIVE));
    const unsub = onSnapshot(q, (snap) => setRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setRequests([]));
    return () => unsub();
  }, [user && user.uid]);

  // minutes and the arrival countdown move with time
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const card = pickBanner(requests, booking && booking.id, now);
  if (!card) return null;
  const open = onOpen || (() => navigate(`/trip-dashboard/${card.bookingDocId || ""}?panel=assistance&t=${Date.now()}`));
  return <BannerCard card={card} onOpen={open} />;
}