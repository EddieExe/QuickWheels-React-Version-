// src/components/sos/SosCard.jsx
// One SOS in a list (dealer: inside "All Requests"; admin: SOS center). Click it to open the full details.
import { useEffect, useState } from "react";
import { SOS_STATUS, elapsedSeconds, formatElapsed, telHref, mapsHref, locationFreshness, isSosActive, toDate, problemLabel, messagesOf, PROBLEM_TYPES } from "../../utils/sosUtils";

// Re-renders every few seconds so timers and "updated 20s ago" stay true.
export function useTick(ms = 5000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const FONT = "'Quicksand', sans-serif";

export function ActionLink({ href, children, tone = "purple", title }) {
  const colors = { purple: ["rgba(139,92,246,0.4)", "rgba(139,92,246,0.12)", "#c4b5fd"], green: ["rgba(34,197,94,0.45)", "rgba(34,197,94,0.12)", "#4ade80"], red: ["rgba(239,68,68,0.5)", "rgba(239,68,68,0.14)", "#fca5a5"], cyan: ["rgba(76,227,247,0.4)", "rgba(76,227,247,0.1)", "#67e8f9"] }[tone];
  const base = { display: "inline-flex", alignItems: "center", gap: "6px", padding: "9px 13px", borderRadius: "10px", fontSize: "12px", fontWeight: 700, fontFamily: FONT, textDecoration: "none", border: `1px solid ${colors[0]}`, background: colors[1], color: colors[2], whiteSpace: "nowrap" };
  if (!href) return <span title="Not available" style={{ ...base, opacity: 0.35, cursor: "not-allowed" }}>{children}</span>;
  const external = /^https?:/.test(href);
  return (
    <a href={href} title={title} onClick={(e) => e.stopPropagation()} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} style={base}>
      {children}
    </a>
  );
}

export default function SosCard({ request, role = "dealer", onOpen }) {
  const now = useTick(5000);
  const r = request;
  const meta = SOS_STATUS[r.status] || SOS_STATUS.pending;
  const active = isSosActive(r);
  const since = active ? elapsedSeconds(r.createdAt, now) : null;
  const doneIn = !active && toDate(r.createdAt) && toDate(r.completedAt || r.updatedAt) ? Math.max(0, Math.floor((toDate(r.completedAt || r.updatedAt) - toDate(r.createdAt)) / 1000)) : null;
  const fresh = locationFreshness(r, now);
  const unanswered = r.status === "pending";
  const urgent = unanswered && since !== null && since >= 180;
  const c = r.customer || {};
  const ec = r.emergencyContact || null;
  const car = r.bookingInfo && (r.bookingInfo.carModel || r.bookingInfo.carNumberPlate) ? [r.bookingInfo.carModel, r.bookingInfo.carNumberPlate].filter(Boolean).join(" · ") : "";

  return (
    <div
      onClick={() => onOpen && onOpen(r)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" && onOpen) onOpen(r); }}
      style={{
        cursor: "pointer", fontFamily: FONT, borderRadius: "16px", padding: "16px 18px", position: "relative", overflow: "hidden",
        background: active ? "linear-gradient(145deg, rgba(239,68,68,0.13), rgba(239,68,68,0.04))" : "rgba(255,255,255,0.025)",
        border: `1px solid ${active ? "rgba(239,68,68,0.55)" : "rgba(255,255,255,0.08)"}`,
        boxShadow: urgent ? "0 0 0 1px rgba(239,68,68,0.6), 0 0 26px rgba(239,68,68,0.25)" : "none",
        opacity: active ? 1 : 0.8,
      }}
    >
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "4px", background: meta.color }} />
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "10px" }}>
        <span style={{ fontSize: "22px" }}>{"\u{1F6A8}"}</span>
        <span style={{ fontWeight: 800, fontSize: "14px", color: active ? "#fca5a5" : "#e2e8f0", letterSpacing: "0.3px" }}>SOS EMERGENCY</span>
        <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: meta.color, border: `1px solid ${meta.color}66`, background: `${meta.color}1f` }}>{meta.short}</span>
        {urgent && <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: "#fff", background: "#dc2626" }}>NO RESPONSE YET</span>}
        {r.escalationLevel > 0 && active && <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: "#fbbf24", border: "1px solid rgba(251,191,36,0.5)" }}>ESCALATED</span>}
        {r.problemType && <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: "#fecaca", border: "1px solid rgba(239,68,68,0.5)", background: "rgba(239,68,68,0.15)" }}>{((PROBLEM_TYPES.find((x) => x.id === r.problemType) || {}).icon || "")} {problemLabel(r.problemType).toUpperCase()}</span>}
        <span style={{ marginLeft: "auto", fontSize: "12px", fontWeight: 800, color: active ? "#fff" : "rgba(255,255,255,0.5)" }}>
          {active ? `\u23F1 ${formatElapsed(since)}` : doneIn !== null ? `closed after ${formatElapsed(doneIn)}` : ""}
        </span>
      </div>

      <div style={{ fontSize: "15px", fontWeight: 800, color: "#fff" }}>{c.name || "Customer"}</div>
      <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", marginTop: "2px" }}>
        {[car, r.bookingInfo && r.bookingInfo.bookingId].filter(Boolean).join(" · ")}
        {role === "admin" && <span style={{ marginLeft: "8px", color: "#a5b4fc" }}>{r.dealerName ? `· ${r.dealerName}` : "· no dealer (no booking)"}</span>}
      </div>

      <div style={{ fontSize: "12px", marginTop: "8px", display: "flex", gap: "14px", flexWrap: "wrap" }}>
        <span style={{ color: fresh.stale ? "#fbbf24" : "#4ade80", fontWeight: 700 }}>{"\u{1F4CD}"} {fresh.label}</span>
        {r.assignedProvider && <span style={{ color: "#93c5fd" }}>{"\u{1F6E0}"} Help: {r.assignedProvider.name}</span>}
        {r.respondedBy && r.respondedBy.name && <span style={{ color: "rgba(255,255,255,0.55)" }}>Handled by {r.respondedBy.name}</span>}
      </div>

      {(() => {
        const msgs = messagesOf(r); const lastC = [...msgs].reverse().find((m) => m.from === "customer");
        return lastC ? <div style={{ marginTop: "8px", fontSize: "12px", color: "#fecaca", background: "rgba(239,68,68,0.1)", borderRadius: "10px", padding: "7px 10px" }}>{"\u{1F4AC}"} {c.name || "Customer"}: {lastC.text.length > 110 ? `${lastC.text.slice(0, 110)}...` : lastC.text}</div> : null;
      })()}

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "12px" }}>
        <ActionLink href={telHref(c.phone)} tone="green" title="Call the customer">{"\u{1F4DE}"} Call customer</ActionLink>
        {ec && <ActionLink href={telHref(ec.phone)} tone="cyan" title={ec.name || "Emergency contact"}>{"\u{1F4DE}"} Call contact</ActionLink>}
        <ActionLink href={mapsHref(r.location)} tone="purple">{"\u{1F5FA}"} Open map</ActionLink>
        <span style={{ marginLeft: "auto", alignSelf: "center", fontSize: "12px", fontWeight: 700, color: "#fca5a5" }}>{active ? "Open to respond \u2192" : "View details \u2192"}</span>
      </div>
    </div>
  );
}