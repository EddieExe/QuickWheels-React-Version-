// src/components/emergency/BookingSosChip.jsx
// On a booking card (Profile > Booking History): "Emergency (n)" appears ONLY for trips that had an SOS; tap it to see
// what happened (messages, who helped, timeline). All cards share ONE live listener per customer, so a customer with
// many bookings does not open many listeners.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { subscribeUserSos, isSosActive } from "../../utils/sosUtils";
import SosHistory from "./SosHistory";
import { FONT } from "../sos/SosCard";

const shared = new Map(); // uid -> { list, subs:Set, unsub }
function useUserSos(uid) {
  const [list, setList] = useState(() => (uid && shared.get(uid) ? shared.get(uid).list : []));
  useEffect(() => {
    if (!uid) return undefined;
    let s = shared.get(uid);
    if (!s) {
      s = { list: [], subs: new Set(), unsub: null };
      s.unsub = subscribeUserSos(uid, (rows) => { s.list = rows; s.subs.forEach((f) => f(rows)); }, () => {});
      shared.set(uid, s);
    }
    s.subs.add(setList);
    setList(s.list);
    return () => {
      s.subs.delete(setList);
      if (!s.subs.size) { if (s.unsub) s.unsub(); shared.delete(uid); }
    };
  }, [uid]);
  return list;
}

export default function BookingSosChip({ uid, bookingDocId }) {
  const all = useUserSos(uid);
  const [open, setOpen] = useState(false);
  const mine = all.filter((r) => r.bookingInfo && r.bookingInfo.bookingDocId === bookingDocId);
  if (!mine.length) return null;
  const active = mine.some(isSosActive);
  return (
    <>
      <button onClick={() => setOpen(true)} style={{ padding: "6px 12px", borderRadius: "8px", cursor: "pointer", fontFamily: FONT, fontSize: "11px", fontWeight: 800,
        background: active ? "rgba(239,68,68,0.18)" : "rgba(255,255,255,0.05)", border: `1px solid ${active ? "rgba(239,68,68,0.6)" : "rgba(255,255,255,0.18)"}`, color: active ? "#fca5a5" : "rgba(255,255,255,0.75)" }}>
        {"\u{1F6A8}"} Emergency ({mine.length})
      </button>
      {open && createPortal(
        <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 99998, background: "rgba(3,3,12,0.85)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "16px", overflowY: "auto" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "520px", background: "#0d0d1c", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "18px", padding: "18px", color: "#fff", fontFamily: FONT }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: "12px" }}>
              <div style={{ fontWeight: 800, fontSize: "16px", flex: 1 }}>{"\u{1F6A8}"} Emergencies on this trip</div>
              <button onClick={() => setOpen(false)} aria-label="Close" style={{ background: "rgba(255,255,255,0.08)", border: "none", color: "#fff", width: "34px", height: "34px", borderRadius: "10px", cursor: "pointer" }}>{"\u2715"}</button>
            </div>
            <SosHistory uid={uid} bookingDocId={bookingDocId} />
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}