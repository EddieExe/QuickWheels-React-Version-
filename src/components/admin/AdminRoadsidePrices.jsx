// src/components/admin/AdminRoadsidePrices.jsx
// Admin approves or rejects the roadside price lists that dealers send. Firestore: roadside_prices/{dealerId}
import { useState, useEffect } from "react";
import { db } from "../../firebase";
import { collection, onSnapshot, getDocs, doc, updateDoc, serverTimestamp, deleteField } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { ROADSIDE_SERVICE_ORDER, ROADSIDE_LABELS } from "../../utils/roadsidePrices";

const T = {
  green: "#22c55e", red: "#ef4444", orange: "#f59e0b", cyan: "#4ce3f7",
  text: "#f8fafc", textSec: "rgba(255,255,255,0.5)", textDim: "rgba(255,255,255,0.35)",
  glass: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.09)",
};

// A price above double of this is marked "high" so the admin looks twice.
const USUAL = { flat_tire: 800, battery_jumpstart: 700, fuel_delivery: 500, lockout: 900, mechanical: 1200, towing: 1500 };

const STATUS = {
  pending: { label: "Waiting for you", color: T.orange },
  approved: { label: "Approved", color: T.green },
  rejected: { label: "Rejected", color: T.red },
};

function show(item, id) {
  if (!item) return "—";
  let s = `₹${item.price}`;
  if (id === "towing" && item.perKm != null) s += ` + ₹${item.perKm}/km after ${item.freeKm || 0} km`;
  return s;
}

function same(a, b) {
  return JSON.stringify(a || null) === JSON.stringify(b || null);
}

const CSS = `
  .arp-wrap { font-family: Quicksand, sans-serif; color: ${T.text}; }
  .arp-btn { border: none; border-radius: 10px; padding: 10px 18px; font-weight: 700; font-size: 13px; cursor: pointer; font-family: inherit; color: #fff; }
  .arp-btn:disabled { opacity: .5; cursor: default; }
  .arp-row { display: grid; grid-template-columns: 1.1fr 1fr 1.2fr; gap: 8px; padding: 8px 0; border-top: 1px solid ${T.border}; font-size: 13px; align-items: center; }
  @media (max-width: 640px) { .arp-row { grid-template-columns: 1fr 1fr; } .arp-row > :first-child { grid-column: 1 / -1; font-weight: 700; } }
`;

export function PriceCard({ item, name, busy, onApprove, onReject }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const st = STATUS[item.pendingStatus] || { label: "Not sent", color: T.textSec };
  const isPending = item.pendingStatus === "pending";

  return (
    <div style={{ background: T.glass, border: `1px solid ${isPending ? `${T.orange}55` : T.border}`, borderRadius: "16px", padding: "16px", marginBottom: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <div style={{ fontWeight: 700, fontSize: "16px" }}>{name}</div>
        <span style={{ color: st.color, background: `${st.color}22`, border: `1px solid ${st.color}44`, borderRadius: "999px", padding: "4px 12px", fontSize: "11px", fontWeight: 700 }}>● {st.label}</span>
      </div>

      <div className="arp-row" style={{ border: "none", color: T.textDim, fontSize: "11px", fontWeight: 700, letterSpacing: "1px", marginTop: "6px" }}>
        <span>SERVICE</span><span>LIVE NOW</span><span>{isPending ? "NEW REQUEST" : "LAST SENT"}</span>
      </div>
      {ROADSIDE_SERVICE_ORDER.map((id) => {
        const live = item.approved && item.approved[id];
        const req = item.pending && item.pending[id];
        if (!live && !req) return null;
        const changed = !same(live, req);
        const high = req && USUAL[id] && req.price > USUAL[id] * 2;
        return (
          <div className="arp-row" key={id}>
            <span>{ROADSIDE_LABELS[id]}</span>
            <span style={{ color: live ? T.green : T.textDim }}>{show(live, id)}</span>
            <span style={{ color: changed && isPending ? T.orange : T.textSec, fontWeight: changed && isPending ? 700 : 400 }}>
              {req ? show(req, id) : "not offered"}
              {high ? <span style={{ marginLeft: "8px", color: T.red, fontSize: "11px", fontWeight: 700 }}>⚠ high</span> : null}
            </span>
          </div>
        );
      })}

      {item.pendingStatus === "rejected" && item.rejectReason && (
        <p style={{ margin: "10px 0 0", color: T.textSec, fontSize: "12px" }}>Reason you gave: {item.rejectReason}</p>
      )}

      {isPending && !rejecting && (
        <div style={{ display: "flex", gap: "10px", marginTop: "14px", flexWrap: "wrap" }}>
          <button type="button" className="arp-btn" disabled={busy} style={{ background: "linear-gradient(135deg,#16a34a,#15803d)" }} onClick={onApprove}>
            {busy ? "Working..." : "Approve prices"}
          </button>
          <button type="button" className="arp-btn" disabled={busy} style={{ background: "rgba(239,68,68,0.18)", color: T.red }} onClick={() => setRejecting(true)}>
            Reject
          </button>
        </div>
      )}

      {isPending && rejecting && (
        <div style={{ marginTop: "14px" }}>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 200))}
            placeholder="Tell the dealer why (for example: towing price is too high)"
            rows={2}
            style={{ width: "100%", boxSizing: "border-box", background: "rgba(0,0,0,0.3)", border: `1px solid ${T.border}`, borderRadius: "10px", color: "#fff", padding: "10px", fontFamily: "inherit", fontSize: "13px" }}
          />
          <div style={{ display: "flex", gap: "10px", marginTop: "8px" }}>
            <button type="button" className="arp-btn" disabled={busy || reason.trim().length < 3} style={{ background: "linear-gradient(135deg,#dc2626,#b91c1c)" }} onClick={() => onReject(reason.trim())}>
              Send rejection
            </button>
            <button type="button" className="arp-btn" style={{ background: "rgba(255,255,255,0.08)" }} onClick={() => setRejecting(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminRoadsidePrices() {
  const [items, setItems] = useState([]);
  const [names, setNames] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [msg, setMsg] = useState("");
  const [onlyWaiting, setOnlyWaiting] = useState(true);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "roadside_prices"),
      (snap) => { setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); setLoaded(true); },
      (e) => { setError(e && e.message ? e.message : "Could not load price lists."); setLoaded(true); }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    getDocs(collection(db, "dealers"))
      .then((snap) => {
        const m = {};
        snap.forEach((d) => { m[d.id] = d.data().businessName || d.data().name || d.id; });
        setNames(m);
      })
      .catch(() => {});
  }, []);

  const approve = async (item) => {
    setBusyId(item.id); setMsg("");
    try {
      const me = getAuth().currentUser;
      await updateDoc(doc(db, "roadside_prices", item.id), {
        approved: item.pending,
        pendingStatus: "approved",
        approvedAt: serverTimestamp(),
        approvedBy: (me && me.email) || "admin",
        updatedAt: serverTimestamp(),
        rejectReason: deleteField(),
      });
      setMsg(`Approved the prices of ${names[item.id] || item.id}. Customers can see them now.`);
    } catch (e) {
      setMsg(`Could not approve: ${e.message}`);
    }
    setBusyId("");
  };

  const reject = async (item, reason) => {
    setBusyId(item.id); setMsg("");
    try {
      await updateDoc(doc(db, "roadside_prices", item.id), {
        pendingStatus: "rejected",
        rejectReason: reason,
        updatedAt: serverTimestamp(),
      });
      setMsg(`Rejected. ${names[item.id] || item.id} can change the prices and send them again.`);
    } catch (e) {
      setMsg(`Could not reject: ${e.message}`);
    }
    setBusyId("");
  };

  const waiting = items.filter((i) => i.pendingStatus === "pending");
  const shown = (onlyWaiting ? waiting : items).slice().sort((a, b) => (a.pendingStatus === "pending" ? 0 : 1) - (b.pendingStatus === "pending" ? 0 : 1));

  if (!loaded) return <p style={{ color: T.textSec, textAlign: "center", padding: "30px 0" }}>Loading price lists...</p>;
  if (error) return <p style={{ color: T.red, textAlign: "center", padding: "30px 0" }}>{error}</p>;

  return (
    <div className="arp-wrap">
      <style>{CSS}</style>
      <h2 style={{ margin: 0, fontSize: "22px", fontWeight: 700 }}>Roadside Prices</h2>
      <p style={{ margin: "4px 0 14px", color: T.textSec, fontSize: "13px" }}>
        Dealers set their own roadside prices. Nothing goes live for customers until you approve it. Prices more than double the usual are marked ⚠.
      </p>

      <div style={{ display: "flex", gap: "8px", marginBottom: "14px", flexWrap: "wrap" }}>
        {[[true, `Waiting (${waiting.length})`], [false, `All dealers (${items.length})`]].map(([val, label]) => (
          <button key={String(val)} type="button" onClick={() => setOnlyWaiting(val)}
            style={{ border: `1px solid ${onlyWaiting === val ? T.orange : T.border}`, background: onlyWaiting === val ? "rgba(245,158,11,0.12)" : "transparent", color: onlyWaiting === val ? T.orange : T.textSec, borderRadius: "999px", padding: "7px 16px", fontSize: "12px", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
            {label}
          </button>
        ))}
      </div>

      {msg && <p style={{ margin: "0 0 12px", fontSize: "13px", color: msg.startsWith("Could not") ? T.red : T.green }}>{msg}</p>}

      {shown.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 10px", color: T.textSec, fontSize: "14px" }}>
          {onlyWaiting ? "No price lists are waiting for you." : "No dealer has sent roadside prices yet."}
        </div>
      ) : (
        shown.map((it) => (
          <PriceCard key={it.id} item={it} name={names[it.id] || it.id} busy={busyId === it.id} onApprove={() => approve(it)} onReject={(r) => reject(it, r)} />
        ))
      )}
    </div>
  );
}