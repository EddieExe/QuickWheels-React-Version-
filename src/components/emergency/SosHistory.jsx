// src/components/emergency/SosHistory.jsx
// The customer's own SOS history ("My SOS"): every emergency they raised, open or resolved, with what happened.
// Used in the Emergency Hub (tab "My SOS") and, for one booking, in the booking list (prop bookingDocId).
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { subscribeUserSos, subscribeSosRequest, SOS_STATUS, isSosActive, toDate, formatElapsed, formatAgo, messagesOf, problemLabel, PROBLEM_TYPES, mapsHref } from "../../utils/sosUtils";
import { ActionLink, FONT, useTick } from "../sos/SosCard";
import SosThread from "../sos/SosThread";

const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "12px 14px" };

export function SosHistoryDetail({ id, initial, onClose }) {
  const [r, setR] = useState(initial);
  const now = useTick(15000);
  useEffect(() => subscribeSosRequest(id, (x) => x && setR(x), () => {}), [id]);
  if (!r) return null;
  const meta = SOS_STATUS[r.status] || SOS_STATUS.pending;
  const created = toDate(r.createdAt);
  const ended = toDate(r.completedAt || r.updatedAt);
  const history = [...(Array.isArray(r.statusHistory) ? r.statusHistory : [])].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 99999, background: "rgba(3,3,12,0.85)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "16px", overflowY: "auto", fontFamily: FONT }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "560px", background: "#0d0d1c", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "18px", padding: "18px", color: "#fff" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
          <span style={{ fontSize: "24px" }}>{"\u{1F6A8}"}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: "16px" }}>SOS {created ? created.toLocaleDateString() : ""}</div>
            <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>{created ? created.toLocaleString() : ""}{!isSosActive(r) && created && ended ? ` · lasted ${formatElapsed(Math.max(0, Math.floor((ended - created) / 1000)))}` : ""}</div>
          </div>
          <span style={{ padding: "4px 12px", borderRadius: "20px", fontSize: "11px", fontWeight: 800, color: meta.color, border: `1px solid ${meta.color}66`, background: `${meta.color}1f` }}>{meta.label}</span>
          <button onClick={onClose} aria-label="Close" style={{ background: "rgba(255,255,255,0.08)", border: "none", color: "#fff", width: "34px", height: "34px", borderRadius: "10px", cursor: "pointer" }}>{"\u2715"}</button>
        </div>
        <div style={{ ...card, marginBottom: "10px", fontSize: "13px", lineHeight: 1.7 }}>
          {r.problemType && <div><b>Problem:</b> {(PROBLEM_TYPES.find((x) => x.id === r.problemType) || {}).icon} {problemLabel(r.problemType)}</div>}
          {r.bookingInfo && (r.bookingInfo.carModel || r.bookingInfo.bookingId) && <div><b>Trip:</b> {[r.bookingInfo.carModel, r.bookingInfo.bookingId].filter(Boolean).join(" · ")}</div>}
          {r.dealerName && <div><b>Dealer:</b> {r.dealerName}</div>}
          {r.respondedBy && r.respondedBy.name && <div><b>Handled by:</b> {r.respondedBy.name}</div>}
          {r.assignedProvider && r.assignedProvider.name && <div><b>Help sent:</b> {r.assignedProvider.name}</div>}
          {r.location && <div style={{ marginTop: "6px" }}><ActionLink href={mapsHref(r.location)} tone="purple">{"\u{1F5FA}"} Where it happened</ActionLink></div>}
        </div>
        <div style={{ ...card, marginBottom: "10px" }}>
          <div style={{ fontSize: "11px", fontWeight: 800, letterSpacing: "0.08em", color: "rgba(255,255,255,0.45)", marginBottom: "8px" }}>MESSAGES</div>
          <SosThread messages={messagesOf(r)} me="customer" now={now} empty="No messages were exchanged." />
        </div>
        <div style={card}>
          <div style={{ fontSize: "11px", fontWeight: 800, letterSpacing: "0.08em", color: "rgba(255,255,255,0.45)", marginBottom: "8px" }}>WHAT HAPPENED</div>
          {history.filter((e) => e.type !== "note").map((e, i) => (
            <div key={`${e.timestamp}-${i}`} style={{ display: "flex", gap: "10px", padding: "5px 0", fontSize: "12px" }}>
              <span style={{ width: "9px", height: "9px", borderRadius: "50%", marginTop: "4px", flexShrink: 0, background: (SOS_STATUS[e.status] || {}).color || "#64748b" }} />
              <div style={{ flex: 1 }}><b>{(SOS_STATUS[e.status] || {}).label || e.status}</b>{e.by && e.by.name ? <span style={{ color: "rgba(255,255,255,0.55)" }}> · {e.by.name}</span> : null}</div>
              <span style={{ color: "rgba(255,255,255,0.4)", whiteSpace: "nowrap" }}>{formatAgo(e.timestamp, now)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function SosHistory({ uid, bookingDocId = null, compact = false }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!uid) return undefined;
    return subscribeUserSos(uid, (rows) => setList(bookingDocId ? rows.filter((r) => r.bookingInfo && r.bookingInfo.bookingDocId === bookingDocId) : rows), (e) => setError(e.message || "Could not load."));
  }, [uid, bookingDocId]);
  if (error) return <div style={{ fontSize: "12px", color: "#fca5a5" }}>Could not load your SOS history.</div>;
  if (list === null) return compact ? null : <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.5)", padding: "10px" }}>Loading...</div>;
  if (!list.length) return compact ? null : (
    <div style={{ textAlign: "center", padding: "26px 12px", color: "rgba(255,255,255,0.5)", fontFamily: FONT }}>
      <div style={{ fontSize: "30px", marginBottom: "6px" }}>{"\u2705"}</div>
      <div style={{ fontWeight: 800, color: "#fff", fontSize: "14px" }}>No SOS so far</div>
      <div style={{ fontSize: "12px", marginTop: "4px" }}>Any emergency you raise will be kept here, with what happened.</div>
    </div>
  );
  return (
    <div style={{ fontFamily: FONT, display: "flex", flexDirection: "column", gap: "8px" }}>
      {list.map((r) => {
        const meta = SOS_STATUS[r.status] || SOS_STATUS.pending;
        const created = toDate(r.createdAt);
        return (
          <button key={r.id} onClick={() => setOpen(r)} style={{ ...card, textAlign: "left", cursor: "pointer", color: "#fff", fontFamily: FONT, display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "20px" }}>{"\u{1F6A8}"}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: "13px" }}>{created ? created.toLocaleString() : "SOS"}</div>
              <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.55)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {[r.problemType && problemLabel(r.problemType), r.bookingInfo && r.bookingInfo.carModel, r.respondedBy && r.respondedBy.name && `handled by ${r.respondedBy.name}`].filter(Boolean).join(" · ") || "Tap to view"}
              </div>
            </div>
            <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: meta.color, border: `1px solid ${meta.color}66`, background: `${meta.color}1f`, whiteSpace: "nowrap" }}>{meta.short}</span>
          </button>
        );
      })}
      {open && <SosHistoryDetail id={open.id} initial={open} onClose={() => setOpen(null)} />}
    </div>
  );
}