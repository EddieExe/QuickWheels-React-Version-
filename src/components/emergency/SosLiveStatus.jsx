// src/components/emergency/SosLiveStatus.jsx
// What the CUSTOMER sees after pressing SOS: live steps, who is responding, a way to say what the problem is and to
// chat with the dealer / QuickWheels, and the numbers to call. It replaces the SOS button while the SOS is active.
// The customer can cancel a false alarm.
import { useState } from "react";
import {
  SOS_STEPS, SOS_STATUS, PROBLEM_TYPES, elapsedSeconds, formatElapsed, telHref, cancelSosByCustomer, locationFreshness,
  setSosProblem, sendSosMessage, saveCustomerPhone, messagesOf,
} from "../../utils/sosUtils";
import { ActionLink, FONT, useTick } from "../sos/SosCard";
import SosThread from "../sos/SosThread";

const STEP_INDEX = { pending: 0, confirmed: 1, dispatched: 2, en_route: 3, arrived: 4, in_progress: 4, completed: 5 };
const MESSAGE = {
  pending: "Your alert has reached QuickWheels and your dealer. We are contacting you.",
  confirmed: "Your dealer has seen your SOS and is responding.",
  dispatched: "Help has been dispatched to your location.",
  en_route: "Help is on the way to you now.",
  arrived: "Help has arrived at your location.",
  in_progress: "Help is assisting you now.",
};
const field = { padding: "10px", borderRadius: "10px", background: "rgba(255,255,255,0.06)", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT, fontSize: "13px" };
const label = { fontSize: "11px", fontWeight: 800, letterSpacing: "0.08em", color: "rgba(255,255,255,0.45)", textTransform: "uppercase", margin: "0 0 8px" };

export default function SosLiveStatus({ request, customerName, customerEmail }) {
  const now = useTick(5000);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [sending, setSending] = useState(false);
  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [changeProblem, setChangeProblem] = useState(false);
  const r = request;
  const meta = SOS_STATUS[r.status] || SOS_STATUS.pending;
  const idx = STEP_INDEX[r.status] ?? 0;
  const waited = elapsedSeconds(r.createdAt, now);
  const slow = r.status === "pending" && waited !== null && waited >= 120;
  const fresh = locationFreshness(r, now);
  const actor = { role: "customer", name: customerName || "Customer" };
  const hasPhone = !!(r.customer && r.customer.phone);

  const cancel = async () => {
    setBusy(true); setErr("");
    const res = await cancelSosByCustomer(r.id, customerName);
    setBusy(false);
    if (!res.success) setErr("Could not cancel. Please try again.");
  };
  const pick = async (id) => { setChangeProblem(false); const res = await setSosProblem(r.id, id); if (!res.success) setErr("Could not save. Please try again."); };
  const send = async () => {
    setSending(true); setErr("");
    const res = await sendSosMessage(r.id, msg, actor);
    setSending(false);
    if (res.success) setMsg(""); else setErr(res.error || "Could not send. Please try again.");
  };
  const savePhone = async () => {
    setPhoneBusy(true); setErr("");
    const res = await saveCustomerPhone(r.id, customerEmail, phone);
    setPhoneBusy(false);
    if (!res.success) setErr(res.error); else setPhone("");
  };

  return (
    <div style={{ fontFamily: FONT, textAlign: "left" }}>
      <div style={{ textAlign: "center", padding: "16px", borderRadius: "16px", background: `${meta.color}12`, border: `1px solid ${meta.color}55`, marginBottom: "12px" }}>
        <div style={{ fontSize: "34px" }}>{"\u{1F6A8}"}</div>
        <div style={{ fontWeight: 800, fontSize: "16px", color: "#fff", marginTop: "4px" }}>{meta.label}</div>
        <div style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)", marginTop: "6px", lineHeight: 1.5 }}>{MESSAGE[r.status] || MESSAGE.pending}</div>
        {r.respondedBy && r.respondedBy.name && r.status !== "pending" && <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", marginTop: "6px" }}>Handled by {r.respondedBy.name}</div>}
        {r.assignedProvider && r.assignedProvider.name && <div style={{ fontSize: "12px", color: "#93c5fd", marginTop: "4px" }}>{"\u{1F6E0}"} {r.assignedProvider.name}{r.assignedProvider.phone ? ` · ${r.assignedProvider.phone}` : ""}</div>}
        {waited !== null && <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", marginTop: "6px" }}>Alert sent {formatElapsed(waited)} ago</div>}
      </div>

      {slow && (
        <div style={{ padding: "10px 12px", marginBottom: "12px", borderRadius: "12px", background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.45)", fontSize: "12px", color: "#fcd34d", lineHeight: 1.5 }}>
          No response yet. QuickWheels is escalating your alert. If you are in danger, call 112 now.
        </div>
      )}

      <div style={{ marginBottom: "12px" }}>
        {SOS_STEPS.map((s, i) => {
          const done = i < idx || (r.status === "completed" && i === idx);
          const cur = i === idx && r.status !== "completed";
          return (
            <div key={s.status} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "4px 0" }}>
              <span style={{ width: "20px", height: "20px", borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "10px", fontWeight: 800, color: "#fff", background: done ? "#22c55e" : cur ? meta.color : "rgba(255,255,255,0.08)", border: `2px solid ${done ? "#22c55e" : cur ? meta.color : "rgba(255,255,255,0.12)"}` }}>{done ? "\u2713" : cur ? "\u25CF" : ""}</span>
              <span style={{ fontSize: "12px", fontWeight: cur ? 800 : 500, color: done ? "#4ade80" : cur ? "#fff" : "rgba(255,255,255,0.3)" }}>{s.label}</span>
            </div>
          );
        })}
      </div>

      {!hasPhone && (
        <div style={{ padding: "12px", marginBottom: "12px", borderRadius: "12px", background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.4)" }}>
          <div style={{ fontSize: "12px", fontWeight: 800, color: "#fcd34d", marginBottom: "6px" }}>Add your phone number so help can call you</div>
          <div style={{ display: "flex", gap: "8px" }}>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Your mobile number" inputMode="tel" style={{ ...field, flex: 1, minWidth: 0 }} />
            <button disabled={phoneBusy} onClick={savePhone} style={{ ...field, border: "none", background: "#f59e0b", color: "#111", fontWeight: 800, cursor: "pointer" }}>{phoneBusy ? "..." : "Save"}</button>
          </div>
        </div>
      )}

      <div style={{ marginBottom: "12px" }}>
        <p style={label}>What is the problem?</p>
        {r.problemType && !changeProblem ? (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span style={{ padding: "6px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: 800, color: "#fecaca", border: "1px solid rgba(239,68,68,0.5)", background: "rgba(239,68,68,0.15)" }}>{(PROBLEM_TYPES.find((x) => x.id === r.problemType) || {}).icon} {(PROBLEM_TYPES.find((x) => x.id === r.problemType) || {}).label}</span>
            <button onClick={() => setChangeProblem(true)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", fontFamily: FONT, fontSize: "11px", cursor: "pointer", textDecoration: "underline" }}>Change</button>
          </div>
        ) : (
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            {PROBLEM_TYPES.map((p) => <button key={p.id} onClick={() => pick(p.id)} style={{ padding: "7px 11px", borderRadius: "18px", border: "1px solid rgba(255,255,255,0.18)", background: "rgba(255,255,255,0.05)", color: "#fff", fontFamily: FONT, fontSize: "12px", fontWeight: 700, cursor: "pointer" }}>{p.icon} {p.label}</button>)}
          </div>
        )}
      </div>

      <div style={{ marginBottom: "12px" }}>
        <p style={label}>Messages</p>
        <SosThread messages={messagesOf(r)} me="customer" now={now} empty="Tell your dealer and QuickWheels exactly what happened. They see it at once." />
        <div style={{ display: "flex", gap: "8px" }}>
          <textarea value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Describe what happened..." rows={2} style={{ ...field, flex: 1, minWidth: 0, resize: "vertical" }} />
          <button disabled={sending || !msg.trim()} onClick={send} style={{ ...field, border: "none", background: sending || !msg.trim() ? "rgba(255,255,255,0.1)" : "linear-gradient(135deg, #7c3aed, #4f46e5)", fontWeight: 800, cursor: sending || !msg.trim() ? "not-allowed" : "pointer" }}>{sending ? "..." : "Send"}</button>
        </div>
      </div>

      <div style={{ fontSize: "11px", marginBottom: "12px", color: fresh.stale ? "#fbbf24" : "#4ade80", fontWeight: 700 }}>
        {"\u{1F4CD}"} {fresh.stale ? "Your location is not updating. Keep this page open." : "Sharing your live location with your dealer and QuickWheels."}
      </div>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
        <ActionLink href="tel:112" tone="red">{"\u{1F691}"} Call 112</ActionLink>
        {r.dealerPhone && <ActionLink href={telHref(r.dealerPhone)} tone="green">{"\u{1F4DE}"} Call dealer</ActionLink>}
        <ActionLink href="tel:1800-123-9999" tone="purple">QuickWheels support</ActionLink>
      </div>

      {err && <div style={{ color: "#fca5a5", fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>{err}</div>}
      {!confirm ? (
        <button onClick={() => setConfirm(true)} style={{ width: "100%", padding: "10px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.15)", background: "transparent", color: "rgba(255,255,255,0.55)", fontFamily: FONT, fontWeight: 700, fontSize: "12px", cursor: "pointer" }}>
          I pressed it by mistake: cancel SOS
        </button>
      ) : (
        <div style={{ padding: "12px", borderRadius: "12px", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.04)" }}>
          <div style={{ fontSize: "12px", color: "#fff", fontWeight: 700, marginBottom: "8px" }}>Cancel the SOS? Your dealer and QuickWheels will be told it was a false alarm.</div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button disabled={busy} onClick={cancel} style={{ flex: 1, padding: "10px", borderRadius: "10px", border: "none", background: "#64748b", color: "#fff", fontFamily: FONT, fontWeight: 800, fontSize: "12px", cursor: "pointer" }}>{busy ? "Cancelling..." : "Yes, cancel it"}</button>
            <button disabled={busy} onClick={() => setConfirm(false)} style={{ flex: 1, padding: "10px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "#fff", fontFamily: FONT, fontWeight: 700, fontSize: "12px", cursor: "pointer" }}>Keep SOS active</button>
          </div>
        </div>
      )}
    </div>
  );
}