// src/components/sos/SosAttentionTray.jsx
// "Needs attention" cards that stay on screen on EVERY tab of the dealer and admin dashboards until something is done:
//  - an SOS stays until it is resolved or cancelled (red and pulsing while nobody has responded, amber while in progress)
//  - a pending extension request stays until it is approved or rejected (it also confirms itself when its time runs out)
//  - a ROADSIDE request nobody has answered (dealer: from the first minute; admin: after 10 minutes), and (admin) roadside charges the customer disputed
// Fixed on the screen, so it never changes the dashboard layout.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot, query, where, limit } from "firebase/firestore";
import { db } from "../../firebase";
import { subscribeAllSos, subscribeDealerSos, isSosActive, elapsedSeconds, formatElapsed, problemLabel, toDate } from "../../utils/sosUtils";
import SosDetailModal from "./SosDetailModal";
import AssistanceDetailModal from "../dealer/assistance/AssistanceDetailModal";
import { FONT, useTick } from "./SosCard";

const MAX_SOS = 3;
const MAX_EXT = 2;
const MAX_RS = 3;
const ADMIN_WAIT_MIN = 0; // minutes the dealer gets before the admin is told (0 = the admin sees every unanswered request at once)

// Pure: which roadside requests need a card. rows = pending roadside requests; disputedRows = (admin) requests whose charges were disputed.
export function roadsideCards(role, rows, disputedRows, now) {
  const age = (r) => (toDate(r.createdAt) ? (now - toDate(r.createdAt).getTime()) / 60000 : 0);
  const waiting = (rows || [])
    .filter((r) => !r.isSos && r.status === "pending" && !(r.offer && r.offer.status === "waiting_customer"))
    .filter((r) => role !== "admin" || age(r) >= ADMIN_WAIT_MIN)
    .sort((a, b) => (toDate(a.createdAt) ? toDate(a.createdAt).getTime() : 0) - (toDate(b.createdAt) ? toDate(b.createdAt).getTime() : 0));
  const disputed = role === "admin"
    ? (disputedRows || []).filter((r) => !r.isSos && r.charges && r.charges.status === "disputed")
    : [];
  return { waiting, disputed };
}

export default function SosAttentionTray({ role = "dealer", dealerId = null }) {
  const [sos, setSos] = useState([]);
  const [ext, setExt] = useState([]);
  const [rsPending, setRsPending] = useState([]);
  const [rsDisputed, setRsDisputed] = useState([]);
  const [open, setOpen] = useState(null);
  const [openRs, setOpenRs] = useState(null);
  const now = useTick(1000); // every second, so the timers on the cards count 1, 2, 3 ... like a clock
  const navigate = useNavigate();

  useEffect(() => {
    if (role === "dealer" && !dealerId) return undefined;
    const handle = (rows) => setSos(rows.filter(isSosActive));
    return role === "admin" ? subscribeAllSos(handle, () => {}) : subscribeDealerSos(dealerId, handle, () => {});
  }, [role, dealerId]);

  useEffect(() => {
    if (role === "dealer" && !dealerId) return undefined;
    const base = collection(db, "extensionRequests");
    const q = role === "admin" ? query(base, where("status", "==", "pending"), limit(50)) : query(base, where("dealerId", "==", dealerId), where("status", "==", "pending"), limit(50));
    return onSnapshot(q, (snap) => setExt(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setExt([]));
  }, [role, dealerId]);

  // Roadside requests nobody answered (dealer: own requests; admin: all), and for the admin the disputed charges.
  useEffect(() => {
    if (role === "dealer" && !dealerId) return undefined;
    const base = collection(db, "assistance_requests");
    const q = role === "admin" ? query(base, where("status", "==", "pending"), limit(100)) : query(base, where("dealerId", "==", dealerId), where("status", "==", "pending"), limit(100));
    return onSnapshot(q, (snap) => setRsPending(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => { console.error("Roadside tray (waiting requests):", err); setRsPending([]); });
  }, [role, dealerId]);

  useEffect(() => {
    if (role !== "admin") return undefined;
    const q = query(collection(db, "assistance_requests"), where("charges.status", "==", "disputed"), limit(50));
    return onSnapshot(q, (snap) => setRsDisputed(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => { console.error("Roadside tray (disputed charges):", err); setRsDisputed([]); });
  }, [role]);

  const rs = roadsideCards(role, rsPending, rsDisputed, now);
  const rsShown = rs.waiting.slice(0, MAX_RS);
  const dispShown = rs.disputed.slice(0, 2);

  const sosShown = sos.slice(0, MAX_SOS);
  const extShown = ext.slice(0, MAX_EXT);
  const more = sos.length - sosShown.length + (ext.length - extShown.length) + (rs.waiting.length - rsShown.length) + (rs.disputed.length - dispShown.length);
  if (!sos.length && !ext.length && !rs.waiting.length && !rs.disputed.length && !open && !openRs) return null;

  const goRoadside = () => navigate("/admin?nav=emergency&etab=roadside");
  const goExtensions = () => navigate(role === "admin" ? "/admin?nav=emergency" : "/dealer?tab=extensionRequests");

  return (
    <>
      <style>{"@keyframes sosTrayPulse{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,0.55)}50%{box-shadow:0 0 0 9px rgba(239,68,68,0)}}"}</style>
      <div style={{ position: "fixed", top: "78px", left: "50%", transform: "translateX(-50%)", width: "min(720px, 94vw)", zIndex: 9000, display: "flex", flexDirection: "column", gap: "8px", fontFamily: FONT, pointerEvents: "none" }}>
        {sosShown.map((r) => {
          const pending = r.status === "pending";
          const secs = elapsedSeconds(r.createdAt, now);
          const car = r.bookingInfo && r.bookingInfo.carModel ? ` · ${r.bookingInfo.carModel}` : "";
          return (
            <div key={r.id} style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "11px 14px", borderRadius: "14px", color: "#fff",
              background: pending ? "linear-gradient(135deg, #b91c1c, #7f1d1d)" : "linear-gradient(135deg, rgba(120,53,15,0.96), rgba(69,26,3,0.96))",
              border: `1px solid ${pending ? "#fca5a5" : "rgba(251,191,36,0.6)"}`, boxShadow: "0 10px 30px rgba(0,0,0,0.5)", animation: pending ? "sosTrayPulse 1.6s infinite" : "none" }}>
              <span style={{ fontSize: "24px" }}>{"\u{1F6A8}"}</span>
              <div style={{ flex: 1, minWidth: "180px" }}>
                <div style={{ fontWeight: 800, fontSize: "13px" }}>{pending ? "SOS EMERGENCY: needs a response now" : "SOS in progress: not resolved yet"}</div>
                <div style={{ fontSize: "12px", opacity: 0.9 }}>
                  {(r.customer && r.customer.name) || "Customer"}{car}{r.problemType ? ` · ${problemLabel(r.problemType)}` : ""} · {"\u23F1"} {formatElapsed(secs)}
                  {role === "admin" && r.dealerName ? ` · ${r.dealerName}` : ""}
                </div>
              </div>
              <button onClick={() => setOpen(r)} style={{ padding: "9px 16px", borderRadius: "10px", border: "none", cursor: "pointer", fontFamily: FONT, fontWeight: 800, fontSize: "12px", background: "#fff", color: pending ? "#991b1b" : "#78350f" }}>{pending ? "Respond now" : "Open"}</button>
            </div>
          );
        })}
        {extShown.map((x) => {
          const left = x.expiresAt && toDate(x.expiresAt) ? Math.max(0, Math.round((toDate(x.expiresAt).getTime() - now) / 60000)) : null;
          return (
            <div key={x.id} style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "10px 14px", borderRadius: "14px", color: "#fff", background: "linear-gradient(135deg, rgba(76,29,149,0.97), rgba(49,46,129,0.97))", border: "1px solid rgba(167,139,250,0.6)", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }}>
              <span style={{ fontSize: "22px" }}>{"\u{1F4C5}"}</span>
              <div style={{ flex: 1, minWidth: "180px" }}>
                <div style={{ fontWeight: 800, fontSize: "13px" }}>Extension request waiting</div>
                <div style={{ fontSize: "12px", opacity: 0.9 }}>
                  {x.customerName || "Customer"}{x.carModel ? ` · ${x.carModel}` : ""} · +{x.requestedDays} day{x.requestedDays === 1 ? "" : "s"}{x.requestedNewDropoffDate ? ` (to ${x.requestedNewDropoffDate})` : ""}
                  {left !== null ? ` · confirms itself in ${left} min` : ""}
                </div>
              </div>
              <button onClick={goExtensions} style={{ padding: "9px 16px", borderRadius: "10px", border: "none", cursor: "pointer", fontFamily: FONT, fontWeight: 800, fontSize: "12px", background: "#fff", color: "#4c1d95" }}>Review</button>
            </div>
          );
        })}
        {rsShown.map((r) => {
          const secs = elapsedSeconds(r.createdAt, now);
          const car = r.bookingInfo && r.bookingInfo.carModel ? ` · ${r.bookingInfo.carModel}` : "";
          const late = secs >= 30 * 60;
          return (
            <div key={r.id} style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "11px 14px", borderRadius: "14px", color: "#fff",
              background: late ? "linear-gradient(135deg, #b91c1c, #7f1d1d)" : "linear-gradient(135deg, rgba(146,64,14,0.97), rgba(120,53,15,0.97))",
              border: `1px solid ${late ? "#fca5a5" : "rgba(251,191,36,0.6)"}`, boxShadow: "0 10px 30px rgba(0,0,0,0.5)", animation: late ? "sosTrayPulse 1.6s infinite" : "none" }}>
              <span style={{ fontSize: "24px" }}>{"\u{1F6E0}\uFE0F"}</span>
              <div style={{ flex: 1, minWidth: "180px" }}>
                <div style={{ fontWeight: 800, fontSize: "13px" }}>{role === "admin" ? "Roadside request unanswered by the dealer" : "Roadside request waiting for you"}</div>
                <div style={{ fontSize: "12px", opacity: 0.9 }}>
                  {r.customerName || "Customer"} · {r.serviceName || r.serviceType || "Roadside help"}{car} · {"\u23F1"} {formatElapsed(secs)}
                  {role === "admin" && r.dealerName ? ` · ${r.dealerName}` : ""}
                </div>
              </div>
              <button onClick={() => (role === "admin" ? goRoadside() : setOpenRs(r))} style={{ padding: "9px 16px", borderRadius: "10px", border: "none", cursor: "pointer", fontFamily: FONT, fontWeight: 800, fontSize: "12px", background: "#fff", color: "#78350f" }}>{role === "admin" ? "Open" : "Answer now"}</button>
            </div>
          );
        })}
        {dispShown.map((r) => (
          <div key={r.id} style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", padding: "10px 14px", borderRadius: "14px", color: "#fff", background: "linear-gradient(135deg, rgba(127,29,29,0.97), rgba(76,5,25,0.97))", border: "1px solid rgba(252,165,165,0.6)", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }}>
            <span style={{ fontSize: "22px" }}>{"\u{1F9FE}"}</span>
            <div style={{ flex: 1, minWidth: "180px" }}>
              <div style={{ fontWeight: 800, fontSize: "13px" }}>Roadside charges disputed</div>
              <div style={{ fontSize: "12px", opacity: 0.9 }}>
                {r.customerName || "Customer"} · {r.serviceName || r.serviceType || "Roadside help"} · {"\u20B9"}{r.charges && r.charges.total}{r.dealerName ? ` · ${r.dealerName}` : ""}
              </div>
            </div>
            <button onClick={goRoadside} style={{ padding: "9px 16px", borderRadius: "10px", border: "none", cursor: "pointer", fontFamily: FONT, fontWeight: 800, fontSize: "12px", background: "#fff", color: "#7f1d1d" }}>Decide</button>
          </div>
        ))}
        {more > 0 && <div style={{ pointerEvents: "auto", textAlign: "center", fontSize: "12px", fontWeight: 800, color: "#fff", background: "rgba(0,0,0,0.6)", borderRadius: "10px", padding: "6px" }}>+ {more} more waiting</div>}
      </div>
      {openRs && <AssistanceDetailModal request={openRs} dealerId={role === "dealer" ? dealerId : undefined} onClose={() => setOpenRs(null)} />}
      {open && <SosDetailModal request={open} role={role} dealerId={role === "dealer" ? dealerId : undefined} onClose={() => setOpen(null)} />}
    </>
  );
}