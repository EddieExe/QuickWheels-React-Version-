// src/components/sos/SosThread.jsx
// The conversation of one SOS (customer <-> dealer / admin), shown as chat bubbles. `me` = "customer" | "dealer" | "admin".
import { useEffect, useRef } from "react";
import { formatAgo } from "../../utils/sosUtils";
import { FONT } from "./SosCard";

const ROLE = { customer: "Customer", dealer: "Dealer", admin: "QuickWheels" };

export default function SosThread({ messages, me, now, empty = "No messages yet." }) {
  const end = useRef(null);
  const count = messages.length;
  useEffect(() => {
    if (end.current && end.current.scrollIntoView && count) { /* keep the newest message in view inside this box only */ const box = end.current.parentElement; if (box) box.scrollTop = box.scrollHeight; }
  }, [count]);
  return (
    <div style={{ fontFamily: FONT, maxHeight: "220px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px", padding: "2px", marginBottom: "10px" }}>
      {count === 0 && <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.45)" }}>{empty}</div>}
      {messages.map((m, i) => {
        const mine = m.from === me || (me !== "customer" && m.from !== "customer" && m.from === me);
        return (
          <div key={`${m.timestamp}-${i}`} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "85%" }}>
            <div style={{ fontSize: "10px", fontWeight: 700, color: "rgba(255,255,255,0.45)", marginBottom: "2px", textAlign: mine ? "right" : "left" }}>
              {m.from === "customer" ? m.name || "Customer" : `${m.name || ROLE[m.from]} (${ROLE[m.from] || m.from})`} · {formatAgo(m.timestamp, now)}
            </div>
            <div style={{ padding: "9px 12px", borderRadius: mine ? "14px 14px 4px 14px" : "14px 14px 14px 4px", fontSize: "13px", lineHeight: 1.45, color: "#fff", whiteSpace: "pre-wrap", wordBreak: "break-word",
              background: mine ? "linear-gradient(135deg, #7c3aed, #4f46e5)" : m.from === "customer" ? "rgba(239,68,68,0.2)" : "rgba(255,255,255,0.1)", border: m.from === "customer" && !mine ? "1px solid rgba(239,68,68,0.4)" : "none" }}>{m.text}</div>
          </div>
        );
      })}
      <span ref={end} />
    </div>
  );
}