// src/pages/admin/AdminSosCenter.jsx
// The admin's SOS screen: every SOS from every dealer, live. Open one to call the customer / emergency contact / dealer,
// see the live location, and respond or resolve.
import { useEffect, useMemo, useRef, useState } from "react";
import { subscribeAllSos, isSosActive, elapsedSeconds } from "../../utils/sosUtils";
import SosCard, { FONT, useTick } from "../../components/sos/SosCard";
import SosDetailModal from "../../components/sos/SosDetailModal";

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square"; o.frequency.value = 880; g.gain.value = 0.06;
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.22);
    });
    setTimeout(() => ctx.close && ctx.close(), 1500);
  } catch (e) { /* sound is optional */ }
}

const tabBtn = (on) => ({
  padding: "9px 16px", borderRadius: "10px", fontFamily: FONT, fontWeight: 800, fontSize: "12px", cursor: "pointer",
  border: `1px solid ${on ? "rgba(239,68,68,0.6)" : "rgba(255,255,255,0.12)"}`, background: on ? "rgba(239,68,68,0.18)" : "transparent", color: on ? "#fca5a5" : "rgba(255,255,255,0.6)",
});

export default function AdminSosCenter() {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("active");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const [sound, setSound] = useState(false);
  const seen = useRef(null);
  const soundRef = useRef(false);
  soundRef.current = sound;
  const now = useTick(10000);

  useEffect(() => {
    const unsub = subscribeAllSos(
      (rows) => {
        setList(rows); setLoading(false); setError("");
        const ids = new Set(rows.filter(isSosActive).map((r) => r.id));
        if (seen.current && soundRef.current && [...ids].some((id) => !seen.current.has(id))) beep();
        seen.current = ids; // the first load only sets the baseline, so opening the screen is silent
      },
      (e) => { setLoading(false); setError(e && e.message ? e.message : "Could not load SOS alerts."); },
    );
    return () => unsub();
  }, []);

  const active = useMemo(() => list.filter(isSosActive), [list]);
  const unanswered = active.filter((r) => r.status === "pending");
  const late = unanswered.filter((r) => (elapsedSeconds(r.createdAt, now) || 0) >= 180);
  const shown = useMemo(() => {
    const base = tab === "active" ? active : tab === "resolved" ? list.filter((r) => !isSosActive(r)) : list;
    const s = q.trim().toLowerCase();
    if (!s) return base;
    return base.filter((r) => [r.customer && r.customer.name, r.customer && r.customer.phone, r.dealerName, r.bookingInfo && r.bookingInfo.bookingId, r.bookingInfo && r.bookingInfo.carModel, r.bookingInfo && r.bookingInfo.carNumberPlate].filter(Boolean).join(" ").toLowerCase().includes(s));
  }, [list, active, tab, q]);

  return (
    <div style={{ fontFamily: FONT, color: "#fff" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
        <span style={{ fontSize: "26px" }}>{"\u{1F6A8}"}</span>
        <div>
          <div style={{ fontSize: "20px", fontWeight: 800 }}>SOS Emergency Center</div>
          <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>
            {active.length} active · {unanswered.length} waiting for a response · {list.length - active.length} closed
          </div>
        </div>
        <button onClick={() => { setSound((v) => !v); if (!sound) beep(); }} style={{ ...tabBtn(sound), marginLeft: "auto" }}>{sound ? "Sound on" : "Sound off"}</button>
      </div>

      {late.length > 0 && (
        <div style={{ background: "rgba(220,38,38,0.2)", border: "1px solid rgba(239,68,68,0.7)", borderRadius: "12px", padding: "12px 16px", marginBottom: "14px", fontWeight: 800, fontSize: "13px", color: "#fecaca" }}>
          {late.length} SOS {late.length === 1 ? "has" : "have"} had no response for 3+ minutes. Open {late.length === 1 ? "it" : "them"} and respond or call the customer now.
        </div>
      )}

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" }}>
        <button style={tabBtn(tab === "active")} onClick={() => setTab("active")}>Active ({active.length})</button>
        <button style={tabBtn(tab === "resolved")} onClick={() => setTab("resolved")}>Closed ({list.length - active.length})</button>
        <button style={tabBtn(tab === "all")} onClick={() => setTab("all")}>All ({list.length})</button>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, dealer, car, booking..." style={{ flex: 1, minWidth: "200px", padding: "10px 14px", borderRadius: "10px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", color: "#fff", fontFamily: FONT }} />
      </div>

      {error && <div style={{ background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.5)", borderRadius: "12px", padding: "12px 16px", marginBottom: "14px", fontSize: "13px", color: "#fca5a5" }}>Could not load SOS alerts: {error}</div>}
      {loading && <div style={{ padding: "30px", textAlign: "center", color: "rgba(255,255,255,0.5)" }}>Loading SOS alerts...</div>}
      {!loading && !error && shown.length === 0 && (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "rgba(255,255,255,0.55)", border: "1px dashed rgba(255,255,255,0.12)", borderRadius: "16px" }}>
          <div style={{ fontSize: "34px", marginBottom: "6px" }}>{"\u2705"}</div>
          <div style={{ fontWeight: 800, color: "#fff" }}>{tab === "active" ? "No active SOS" : "Nothing here"}</div>
          <div style={{ fontSize: "12px", marginTop: "4px" }}>{tab === "active" ? "New SOS alerts appear here instantly, and you also get a push alert." : "Try another tab or clear the search."}</div>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {shown.map((r) => <SosCard key={r.id} request={r} role="admin" onOpen={setOpen} />)}
      </div>
      {open && <SosDetailModal request={open} role="admin" onClose={() => setOpen(null)} />}
    </div>
  );
}