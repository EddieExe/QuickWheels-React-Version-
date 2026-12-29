// src/components/assistance/BookingRoadsideChip.jsx
// On a booking card in Profile > Booking History: a "Roadside (n)" chip when this trip had roadside help (the twin of the SOS chip).
// Tap it and a full-screen panel opens ON TOP of the page (a portal to <body>, so the card's own box can never trap it) with every
// roadside request of this booking, filters, totals and all the details. One live listener per customer is shared by all cards.
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../firebase";
import RoadsideRequestDetails, { when } from "./RoadsideRequestDetails";

const stores = new Map(); // uid -> { data, listeners, unsub }

function subscribeMine(uid, cb) {
  let s = stores.get(uid);
  if (!s) {
    s = { data: [], listeners: new Set(), unsub: null };
    s.unsub = onSnapshot(
      query(collection(db, "assistance_requests"), where("userId", "==", uid)),
      (snap) => {
        s.data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        s.listeners.forEach((f) => f(s.data));
      },
      () => {}
    );
    stores.set(uid, s);
  }
  s.listeners.add(cb);
  cb(s.data);
  return () => {
    s.listeners.delete(cb);
    if (s.listeners.size === 0) {
      if (s.unsub) s.unsub();
      stores.delete(uid);
    }
  };
}

// A price offer only needs an answer while the request is still pending (a cancelled or finished request keeps its old offer).
// A charge waiting for the customer always counts, because it is real money.
const waitsForCustomer = (r) =>
  !!((r.status === "pending" && r.offer && r.offer.status === "waiting_customer" && !r.offerResponse) || (r.charges && r.charges.status === "waiting_customer" && !r.chargesResponse));

const group = (r) => (r.status === "completed" ? "resolved" : r.status === "cancelled" ? "cancelled" : "active");

// Pure: the roadside requests of one booking (newest first), and how many of them wait for the customer's answer.
export function forBooking(all, bookingDocId) {
  const toMs = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : v ? new Date(v).getTime() || 0 : 0);
  const list = (all || [])
    .filter((r) => !r.isSos && r.bookingInfo && r.bookingInfo.bookingDocId === bookingDocId)
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  return { list, needsAnswer: list.filter(waitsForCustomer).length };
}

// Pure: the numbers on top of the panel.
export function totalsOf(list) {
  const charged = list.reduce((s, r) => s + (r.charges && r.charges.status === "accepted" ? Number(r.charges.total) || 0 : 0), 0);
  return {
    all: list.length,
    active: list.filter((r) => group(r) === "active").length,
    resolved: list.filter((r) => group(r) === "resolved").length,
    cancelled: list.filter((r) => group(r) === "cancelled").length,
    charged,
  };
}

const STATUS = {
  pending: ["Waiting", "#f59e0b"], confirmed: ["Confirmed", "#22c55e"], dispatched: ["Dispatched", "#3b82f6"], en_route: ["On the way", "#4ce3f7"],
  arrived: ["Arrived", "#a855f7"], in_progress: ["Fixing", "#f97316"], completed: ["Resolved", "#22c55e"], cancelled: ["Cancelled", "#ef4444"],
};
const FONT = "Quicksand, sans-serif";

const CSS = `
  @keyframes rbcFade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes rbcPop { from { opacity: 0; transform: translateY(24px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
  @keyframes rbcRise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes rbcPulse { 0%,100% { box-shadow: 0 0 0 0 rgba(245,158,11,0.5); } 50% { box-shadow: 0 0 0 8px rgba(245,158,11,0); } }
  .rbc-overlay { position: fixed; inset: 0; z-index: 99999; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(4,2,14,0.78); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); animation: rbcFade .22s ease-out; font-family: ${FONT}; }
  .rbc-panel { width: 100%; max-width: 700px; max-height: min(88vh, 820px); display: flex; flex-direction: column; background: linear-gradient(180deg,#14101f 0%,#0b0913 100%); border: 1px solid rgba(245,158,11,0.28); border-radius: 22px; box-shadow: 0 30px 80px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,255,255,0.03) inset; color: #fff; overflow: hidden; animation: rbcPop .32s cubic-bezier(.2,.9,.3,1.2); }
  .rbc-head { padding: 20px 22px 14px; border-bottom: 1px solid rgba(255,255,255,0.07); background: linear-gradient(135deg, rgba(245,158,11,0.10), rgba(168,85,247,0.06)); }
  .rbc-close { width: 36px; height: 36px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.05); color: #fff; font-size: 20px; line-height: 1; cursor: pointer; transition: transform .25s, background .2s, border-color .2s; }
  .rbc-close:hover { transform: rotate(90deg); background: rgba(239,68,68,0.22); border-color: rgba(239,68,68,0.55); }
  .rbc-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 14px; }
  .rbc-stat { background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 10px 12px; transition: transform .2s, border-color .2s; }
  .rbc-stat:hover { transform: translateY(-2px); border-color: rgba(245,158,11,0.4); }
  .rbc-stat b { display: block; font-size: 18px; }
  .rbc-stat span { font-size: 10px; letter-spacing: .8px; color: rgba(255,255,255,0.5); text-transform: uppercase; font-weight: 700; }
  .rbc-filters { display: flex; gap: 8px; flex-wrap: wrap; padding: 12px 22px 0; }
  .rbc-filter { border: 1px solid rgba(255,255,255,0.12); background: transparent; color: rgba(255,255,255,0.6); border-radius: 999px; padding: 6px 14px; font-size: 12px; font-weight: 700; cursor: pointer; font-family: inherit; transition: all .2s; }
  .rbc-filter:hover { border-color: rgba(245,158,11,0.5); color: #fff; transform: translateY(-1px); }
  .rbc-filter.on { background: rgba(245,158,11,0.16); border-color: rgba(245,158,11,0.7); color: #f59e0b; }
  .rbc-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 22px 22px; scrollbar-width: thin; scrollbar-color: rgba(245,158,11,0.5) transparent; overscroll-behavior: contain; }
  .rbc-body::-webkit-scrollbar { width: 8px; }
  .rbc-body::-webkit-scrollbar-thumb { background: rgba(245,158,11,0.45); border-radius: 8px; }
  .rbc-item { position: relative; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.09); border-radius: 16px; overflow: hidden; background: rgba(255,255,255,0.025); animation: rbcRise .35s ease-out both; transition: transform .2s, border-color .2s, box-shadow .2s; }
  .rbc-item:hover { transform: translateY(-2px); border-color: rgba(245,158,11,0.45); box-shadow: 0 10px 28px rgba(0,0,0,0.4); }
  .rbc-item::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--accent); }
  .rbc-row { width: 100%; text-align: left; background: none; border: none; color: #fff; padding: 14px 16px 14px 20px; cursor: pointer; font-family: inherit; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .rbc-chev { display: inline-block; transition: transform .3s; color: rgba(255,255,255,0.5); }
  .rbc-item.open .rbc-chev { transform: rotate(180deg); }
  .rbc-collapse { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .35s ease; }
  .rbc-item.open .rbc-collapse { grid-template-rows: 1fr; }
  .rbc-collapse > div { overflow: hidden; min-height: 0; }
  .rbc-answer { width: 100%; padding: 12px; border-radius: 12px; border: none; cursor: pointer; font-weight: 700; font-family: inherit; color: #fff; background: linear-gradient(135deg,#b45309,#f59e0b); animation: rbcPulse 1.8s infinite; transition: transform .2s; }
  .rbc-answer:hover { transform: translateY(-2px) scale(1.01); }
  .rbc-empty { text-align: center; padding: 36px 10px; color: rgba(255,255,255,0.5); font-size: 14px; }
  @media (max-width: 640px) {
    .rbc-overlay { padding: 0; align-items: flex-end; }
    .rbc-panel { max-width: none; max-height: 94vh; border-radius: 22px 22px 0 0; }
    .rbc-stats { grid-template-columns: repeat(2, 1fr); }
    .rbc-head { padding: 16px 16px 12px; } .rbc-filters { padding: 10px 16px 0; } .rbc-body { padding: 12px 16px 20px; }
  }
  @media (prefers-reduced-motion: reduce) { .rbc-overlay, .rbc-panel, .rbc-item, .rbc-answer { animation: none !important; } .rbc-collapse, .rbc-item, .rbc-close { transition: none !important; } }
`;

export function RoadsideList({ list, bookingDocId, onClose, onAnswer }) {
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(null);
  const [seen, setSeen] = useState({}); // details are built on first open and kept, so the fold-away animation is smooth
  const totals = totalsOf(list);
  const shown = list.filter((r) => filter === "all" || group(r) === filter);

  // Esc closes it, and the page behind does not scroll while the panel is open.
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = before; };
  }, [onClose]);

  const toggle = (id) => {
    setOpen((o) => (o === id ? null : id));
    setSeen((s) => ({ ...s, [id]: true }));
  };

  const filters = [["all", `All (${totals.all})`], ["active", `Active (${totals.active})`], ["resolved", `Resolved (${totals.resolved})`], ["cancelled", `Cancelled (${totals.cancelled})`]];

  return (
    <div className="rbc-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="Roadside help on this trip">
      <style>{CSS}</style>
      <div className="rbc-panel" onClick={(e) => e.stopPropagation()}>
        <div className="rbc-head">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
            <div>
              <div style={{ fontSize: "19px", fontWeight: 800 }}>🛠️ Roadside help on this trip</div>
              <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)", marginTop: "2px" }}>Every request, with its price, photos and history</div>
            </div>
            <button className="rbc-close" onClick={onClose} aria-label="Close">×</button>
          </div>
          <div className="rbc-stats">
            <div className="rbc-stat"><b>{totals.all}</b><span>Requests</span></div>
            <div className="rbc-stat"><b style={{ color: "#22c55e" }}>{totals.resolved}</b><span>Resolved</span></div>
            <div className="rbc-stat"><b style={{ color: "#f59e0b" }}>{totals.active}</b><span>Active</span></div>
            <div className="rbc-stat"><b>₹{totals.charged.toLocaleString("en-IN")}</b><span>Charged</span></div>
          </div>
        </div>

        <div className="rbc-filters">
          {filters.map(([id, label]) => (
            <button key={id} className={`rbc-filter ${filter === id ? "on" : ""}`} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>

        <div className="rbc-body">
          {shown.length === 0 && <div className="rbc-empty">No requests in this group.</div>}
          {shown.map((r, i) => {
            const [label, color] = STATUS[r.status] || [r.status, "#9ca3af"];
            const isOpen = open === r.id;
            const waiting = waitsForCustomer(r);
            return (
              <div key={r.id} className={`rbc-item ${isOpen ? "open" : ""}`} style={{ "--accent": color, animationDelay: `${Math.min(i, 8) * 45}ms` }}>
                <button className="rbc-row" onClick={() => toggle(r.id)} aria-expanded={isOpen}>
                  <span>
                    <span style={{ fontWeight: 800, fontSize: "15px" }}>{r.serviceName || r.serviceType}</span>
                    <span style={{ display: "block", color: "rgba(255,255,255,0.5)", fontSize: "12px", marginTop: "3px" }}>{when(r.createdAt)}</span>
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px" }}>
                    {waiting && <span style={{ color: "#f59e0b", fontWeight: 800 }}>● answer needed</span>}
                    {r.charges ? <strong style={{ fontSize: "14px" }}>{r.charges.total > 0 ? `₹${Number(r.charges.total).toLocaleString("en-IN")}` : "Free"}</strong> : null}
                    <span style={{ padding: "4px 12px", borderRadius: "999px", background: `${color}22`, color, border: `1px solid ${color}55`, fontWeight: 800 }}>{label}</span>
                    <span className="rbc-chev">▼</span>
                  </span>
                </button>
                <div className="rbc-collapse">
                  <div>
                    {seen[r.id] && (
                      <div style={{ padding: "0 16px 16px 20px" }}>
                        {waiting && <button className="rbc-answer" onClick={() => onAnswer(bookingDocId)} style={{ marginBottom: "12px" }}>This request needs your answer: open it</button>}
                        <RoadsideRequestDetails request={r} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function BookingRoadsideChip({ uid, bookingDocId }) {
  const [all, setAll] = useState([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!uid) return undefined;
    return subscribeMine(uid, setAll);
  }, [uid]);

  const { list, needsAnswer } = forBooking(all, bookingDocId);
  if (list.length === 0) return null;

  const panel = (
    <RoadsideList
      list={list}
      bookingDocId={bookingDocId}
      onClose={() => setOpen(false)}
      onAnswer={(id) => { setOpen(false); navigate(`/trip-dashboard/${id}?panel=assistance&t=${Date.now()}`); }}
    />
  );

  return (
    <>
      <style>{`.rbc-chip{transition:transform .2s,box-shadow .2s,background .2s}.rbc-chip:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(245,158,11,0.35);background:rgba(245,158,11,0.24)!important}.rbc-chip:active{transform:translateY(0) scale(.97)}`}</style>
      <button
        className="rbc-chip"
        onClick={() => setOpen(true)}
        style={{ padding: "6px 12px", borderRadius: "8px", cursor: "pointer", background: needsAnswer ? "rgba(245,158,11,0.18)" : "rgba(245,158,11,0.08)", border: `1px solid ${needsAnswer ? "rgba(245,158,11,0.7)" : "rgba(245,158,11,0.3)"}`, color: "#f59e0b", fontSize: "12px", fontWeight: 700, fontFamily: FONT }}
      >
        🛠️ Roadside ({list.length}){needsAnswer ? " · answer needed" : ""}
      </button>
      {open && (typeof document !== "undefined" ? createPortal(panel, document.body) : panel)}
    </>
  );
}