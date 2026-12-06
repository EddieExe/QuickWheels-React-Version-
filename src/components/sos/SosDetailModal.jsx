// src/components/sos/SosDetailModal.jsx
// The full SOS screen for the dealer and the admin: who, how to reach them, where they are (live), what to do next,
// and the history. It listens to the record live, so every change by the customer, the dealer or the admin shows at once.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import {
  SOS_STATUS, NEXT_ACTION, isSosActive, subscribeSosRequest, updateSosStatus, addSosNote, sendSosMessage, QUICK_REPLIES, messagesOf, problemLabel, PROBLEM_TYPES, elapsedSeconds, formatElapsed, formatAgo, toDate,
  telHref, smsHref, whatsappHref, mapsHref, directionsHref, embedSrc, hasLocation, locationFreshness,
} from "../../utils/sosUtils";
import SosCard, { ActionLink, FONT, useTick } from "./SosCard";
import SosThread from "./SosThread";

const box = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "14px 16px", marginBottom: "12px" };
const h = { margin: "0 0 10px", fontSize: "11px", fontWeight: 800, letterSpacing: "0.1em", color: "rgba(255,255,255,0.45)", textTransform: "uppercase" };
const btn = (bg, color = "#fff", disabled = false) => ({
  padding: "12px 18px", borderRadius: "12px", border: "none", fontFamily: FONT, fontWeight: 800, fontSize: "13px", cursor: disabled ? "not-allowed" : "pointer",
  background: disabled ? "rgba(255,255,255,0.08)" : bg, color: disabled ? "rgba(255,255,255,0.35)" : color, opacity: disabled ? 0.7 : 1,
});

function Phone({ label, name, phone, extraNote }) {
  return (
    <div style={{ marginBottom: "6px" }}>
      <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.45)", fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: "15px", fontWeight: 800, color: "#fff" }}>{name || "Not provided"}</div>
      {phone ? (
        <>
          <div style={{ fontSize: "13px", color: "rgba(255,255,255,0.75)", margin: "2px 0 8px" }}>{phone}</div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <ActionLink href={telHref(phone)} tone="green">{"\u{1F4DE}"} Call</ActionLink>
            <ActionLink href={whatsappHref(phone, "QuickWheels: we received your SOS and are trying to help. Please reply.")} tone="cyan">WhatsApp</ActionLink>
            <ActionLink href={smsHref(phone)} tone="purple">SMS</ActionLink>
          </div>
        </>
      ) : (
        <div style={{ fontSize: "12px", color: "#fbbf24", marginTop: "2px" }}>{extraNote || "No phone number available."}</div>
      )}
    </div>
  );
}

export default function SosDetailModal({ request, dealerId, role: roleProp, onClose, onUpdated }) {
  const { user } = useAuth();
  const role = roleProp || (dealerId ? "dealer" : "admin");
  const actor = useMemo(() => ({ role, name: (user && (user.displayName || user.email)) || (role === "admin" ? "QuickWheels admin" : "Dealer") }), [role, user]);
  const [live, setLive] = useState(request);
  const [gone, setGone] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [providers, setProviders] = useState([]);
  const [provName, setProvName] = useState("");
  const [provPhone, setProvPhone] = useState("");
  const [confirmFalse, setConfirmFalse] = useState(false);
  const [msg, setMsg] = useState("");
  const [sending, setSending] = useState(false);
  const now = useTick(5000);

  useEffect(() => {
    if (!request || !request.id) return undefined;
    return subscribeSosRequest(request.id, (r) => { if (r) setLive(r); else setGone(true); }, () => {});
  }, [request]);

  const r = live || request;
  const ownerDealer = r && r.dealerId;
  useEffect(() => {
    if (!ownerDealer) return undefined;
    let cancelled = false;
    getDocs(collection(db, "dealers", ownerDealer, "serviceProviders"))
      .then((s) => { if (!cancelled) setProviders(s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.isActive !== false && p.name)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ownerDealer]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose && onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!r) return null;
  const active = isSosActive(r);
  const meta = SOS_STATUS[r.status] || SOS_STATUS.pending;
  const c = r.customer || {};
  const ec = r.emergencyContact;
  const next = NEXT_ACTION[r.status];
  const fresh = locationFreshness(r, now);
  const since = elapsedSeconds(r.createdAt, now);
  const loc = r.location;
  const history = [...(Array.isArray(r.statusHistory) ? r.statusHistory : [])].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));

  const run = async (to, text, opts = {}) => {
    setBusy(true); setErr("");
    const res = await updateSosStatus(r.id, to, { note: text, actor, provider: opts.provider, from: r.status });
    setBusy(false);
    if (!res.success) { setErr(res.error || "Could not save. Check your connection and try again."); return false; }
    setNote(""); setConfirmFalse(false); onUpdated && onUpdated();
    return true;
  };
  const doNext = () => {
    const provider = next.needsProvider && (provName.trim() || provPhone.trim()) ? { name: provName.trim() || "Help", phone: provPhone.trim() } : null;
    return run(next.to, note.trim() || next.note, { provider });
  };
  const needNote = note.trim().length < 3;
  const send = async () => {
    setSending(true); setErr("");
    const res = await sendSosMessage(r.id, msg, actor);
    setSending(false);
    if (res.success) setMsg(""); else setErr(res.error || "Could not send the message.");
  };
  const pickProvider = (id) => { const p = providers.find((x) => x.id === id); setProvName(p ? p.name : ""); setProvPhone(p ? p.phone || "" : ""); };

  const ui = (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 99999, background: "rgba(3,3,12,0.82)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "20px", overflowY: "auto", fontFamily: FONT }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "720px", background: "#0d0d1c", border: `1px solid ${active ? "rgba(239,68,68,0.6)" : "rgba(255,255,255,0.12)"}`, borderRadius: "20px", padding: "20px", color: "#fff", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
        {/* header */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
          <span style={{ fontSize: "26px" }}>{"\u{1F6A8}"}</span>
          <div>
            <div style={{ fontWeight: 800, fontSize: "17px", color: active ? "#fca5a5" : "#e2e8f0" }}>SOS EMERGENCY</div>
            <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>{toDate(r.createdAt) ? `Pressed ${toDate(r.createdAt).toLocaleString()}` : ""}</div>
          </div>
          <span style={{ padding: "4px 12px", borderRadius: "20px", fontSize: "11px", fontWeight: 800, color: meta.color, border: `1px solid ${meta.color}66`, background: `${meta.color}1f` }}>{meta.label}</span>
          {active && <span style={{ fontWeight: 800, fontSize: "13px" }}>{"\u23F1"} {formatElapsed(since)}</span>}
          {r.problemType && <span style={{ padding: "4px 12px", borderRadius: "20px", fontSize: "11px", fontWeight: 800, color: "#fecaca", border: "1px solid rgba(239,68,68,0.5)", background: "rgba(239,68,68,0.15)" }}>{(PROBLEM_TYPES.find((x) => x.id === r.problemType) || {}).icon} {problemLabel(r.problemType)}</span>}
          {r.escalationLevel > 0 && active && <span style={{ padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 800, color: "#fbbf24", border: "1px solid rgba(251,191,36,0.5)" }}>ESCALATED</span>}
          <button onClick={onClose} aria-label="Close" style={{ marginLeft: "auto", background: "rgba(255,255,255,0.08)", border: "none", color: "#fff", width: "36px", height: "36px", borderRadius: "10px", fontSize: "18px", cursor: "pointer" }}>{"\u2715"}</button>
        </div>
        {gone && <div style={{ ...box, borderColor: "rgba(251,191,36,0.5)", color: "#fbbf24", fontSize: "13px" }}>This SOS record was removed.</div>}

        {/* customer + emergency contact */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "12px" }}>
          <div style={box}>
            <p style={h}>Customer</p>
            <Phone label="Name" name={c.name} phone={c.phone} extraNote="The customer has no phone number saved. Use the emergency contact or the email below." />
            {c.email && <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", marginTop: "4px" }}>{c.email}</div>}
            <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", marginTop: "8px" }}>
              {[r.bookingInfo && r.bookingInfo.carModel, r.bookingInfo && r.bookingInfo.carNumberPlate, r.bookingInfo && r.bookingInfo.bookingId].filter(Boolean).join(" · ") || "No booking linked"}
            </div>
          </div>
          <div style={box}>
            <p style={h}>Emergency contact</p>
            {ec ? (
              <Phone label={ec.relation || "Contact"} name={ec.name} phone={ec.phone} extraNote="The customer chose not to share this number. The contact was notified by SMS when SOS was pressed." />
            ) : (
              <div style={{ fontSize: "13px", color: "#fbbf24" }}>The customer has not added an emergency contact.</div>
            )}
          </div>
        </div>

        {/* live location */}
        <div style={box}>
          <p style={h}>Live location</p>
          <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px" }}>
            <span style={{ fontWeight: 800, fontSize: "13px", color: fresh.stale ? "#fbbf24" : "#4ade80" }}>{"\u{1F4CD}"} {fresh.label}</span>
            {hasLocation(loc) && <span style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>{Number(loc.lat).toFixed(5)}, {Number(loc.lng).toFixed(5)}{loc.accuracy ? ` (accuracy about ${Math.round(loc.accuracy)} m)` : ""}</span>}
          </div>
          {hasLocation(loc) ? (
            <>
              <iframe key={`${Math.round(loc.lat * 5000)},${Math.round(loc.lng * 5000)}`} title="Customer location" src={embedSrc(loc)} loading="lazy" style={{ width: "100%", height: "230px", border: "0", borderRadius: "12px", background: "#111" }} />
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "10px" }}>
                <ActionLink href={mapsHref(loc)} tone="purple">{"\u{1F5FA}"} Open in Google Maps</ActionLink>
                <ActionLink href={directionsHref(loc)} tone="green">{"\u{1F9ED}"} Get directions</ActionLink>
              </div>
            </>
          ) : (
            <div style={{ fontSize: "13px", color: "#fbbf24" }}>No location was received. Call the customer and ask where they are.</div>
          )}
        </div>

        {/* who is handling */}
        {(role === "admin" || r.assignedProvider) && (
          <div style={box}>
            <p style={h}>{role === "admin" ? "Dealer and help" : "Help"}</p>
            {role === "admin" && (
              <div style={{ marginBottom: "8px" }}>
                <div style={{ fontWeight: 800, fontSize: "14px" }}>{r.dealerName || "No dealer (SOS without a booking)"}</div>
                {r.dealerPhone && <div style={{ marginTop: "6px" }}><ActionLink href={telHref(r.dealerPhone)} tone="green">{"\u{1F4DE}"} Call dealer {r.dealerPhone}</ActionLink></div>}
              </div>
            )}
            {r.assignedProvider && (
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 800 }}>{"\u{1F6E0}"} {r.assignedProvider.name}</span>
                {r.assignedProvider.phone && <ActionLink href={telHref(r.assignedProvider.phone)} tone="cyan">{"\u{1F4DE}"} {r.assignedProvider.phone}</ActionLink>}
              </div>
            )}
          </div>
        )}

        {/* quick emergency numbers */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
          <ActionLink href="tel:112" tone="red">{"\u{1F691}"} Call 112 (police, ambulance, fire)</ActionLink>
          <ActionLink href="tel:1800-123-9999" tone="purple">QuickWheels support</ActionLink>
        </div>

        {/* messages: the customer SEES these (notes below are internal) */}
        <div style={box}>
          <p style={h}>Messages with the customer</p>
          <SosThread messages={messagesOf(r)} me={role} now={now} empty="The customer has not written anything yet. Send a message: they get it on their phone at once." />
          {active && (
            <>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
                {QUICK_REPLIES.map((q) => (
                  <button key={q} onClick={() => setMsg(q)} style={{ padding: "6px 10px", borderRadius: "16px", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.75)", fontFamily: FONT, fontSize: "11px", cursor: "pointer", textAlign: "left" }}>{q.length > 46 ? `${q.slice(0, 46)}...` : q}</button>
                ))}
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <textarea value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message to the customer (they will see it)" rows={2} style={{ flex: 1, boxSizing: "border-box", padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT, resize: "vertical" }} />
                <button disabled={sending || !msg.trim()} onClick={send} style={btn("linear-gradient(135deg, #7c3aed, #4f46e5)", "#fff", sending || !msg.trim())}>{sending ? "Sending..." : "Send"}</button>
              </div>
            </>
          )}
        </div>

        {/* actions */}
        <div style={{ ...box, borderColor: active ? "rgba(239,68,68,0.35)" : "rgba(255,255,255,0.08)" }}>
          <p style={h}>{active ? "Respond" : "Closed"}</p>
          {!active && (
            <div style={{ fontSize: "13px", color: "rgba(255,255,255,0.75)", marginBottom: "10px" }}>
              {meta.label}{r.respondedBy && r.respondedBy.name ? ` by ${r.respondedBy.name}` : ""}{r.completedAt && toDate(r.completedAt) ? ` at ${toDate(r.completedAt).toLocaleString()}` : ""}.
              {r.cancelledBy === "customer" && " The customer cancelled it (false alarm)."}
            </div>
          )}
          {active && next && next.needsProvider && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "8px", marginBottom: "10px" }}>
              {providers.length > 0 && (
                <select defaultValue="" onChange={(e) => pickProvider(e.target.value)} style={{ padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT }}>
                  <option value="">Choose a saved provider</option>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
              <input value={provName} onChange={(e) => setProvName(e.target.value)} placeholder="Who is going? (name)" style={{ padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT }} />
              <input value={provPhone} onChange={(e) => setProvPhone(e.target.value)} placeholder="Their phone" style={{ padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT }} />
            </div>
          )}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={active ? "Internal note (only staff see it; required to resolve early or close as false alarm)" : "Internal note (only staff see it)"} rows={2} style={{ width: "100%", boxSizing: "border-box", padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT, resize: "vertical", marginBottom: "10px" }} />
          {err && <div style={{ color: "#fca5a5", fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>{err}</div>}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {active && next && <button disabled={busy} onClick={doNext} style={btn("linear-gradient(135deg, #dc2626, #991b1b)", "#fff", busy)}>{busy ? "Saving..." : next.label}</button>}
            {active && next && next.to !== "completed" && <button disabled={busy || needNote} title={needNote ? "Write a short note first" : ""} onClick={() => run("completed", note.trim())} style={btn("linear-gradient(135deg, #16a34a, #166534)", "#fff", busy || needNote)}>Resolve now</button>}
            {active && !confirmFalse && <button disabled={busy} onClick={() => setConfirmFalse(true)} style={btn("rgba(148,163,184,0.2)", "#cbd5e1", busy)}>False alarm</button>}
            {active && confirmFalse && <button disabled={busy || needNote} title={needNote ? "Write a short note first" : ""} onClick={() => run("cancelled", `False alarm: ${note.trim()}`)} style={btn("#64748b", "#fff", busy || needNote)}>Confirm: close as false alarm</button>}
            {!active && <button disabled={busy} onClick={() => run("confirmed", note.trim() || "SOS reopened")} style={btn("rgba(245,158,11,0.25)", "#fcd34d", busy)}>Reopen SOS</button>}
            <button disabled={busy || needNote} title={needNote ? "Write a note first" : ""} onClick={async () => { if (await addSosNote(r.id, r.status, note.trim(), actor).then((x) => x.success)) { setNote(""); } else setErr("Could not save the note."); }} style={btn("rgba(139,92,246,0.25)", "#c4b5fd", busy || needNote)}>Add note only</button>
          </div>
        </div>

        {/* history */}
        <div style={box}>
          <p style={h}>History</p>
          {history.length === 0 && <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.45)" }}>No history yet.</div>}
          {history.map((e, i) => {
            const m = SOS_STATUS[e.status];
            return (
              <div key={`${e.timestamp}-${i}`} style={{ display: "flex", gap: "10px", padding: "7px 0", borderTop: i ? "1px solid rgba(255,255,255,0.05)" : "none" }}>
                <span style={{ width: "9px", height: "9px", borderRadius: "50%", background: e.type === "note" ? "#a78bfa" : (m && m.color) || "#64748b", marginTop: "5px", flexShrink: 0 }} />
                <div style={{ flex: 1, fontSize: "12px" }}>
                  <div style={{ fontWeight: 800 }}>{e.type === "note" ? "Note" : (m && m.label) || e.status}{e.by && e.by.name ? <span style={{ fontWeight: 600, color: "rgba(255,255,255,0.55)" }}> · {e.by.name} ({e.by.role})</span> : null}</div>
                  {e.note && <div style={{ color: "rgba(255,255,255,0.75)", marginTop: "1px" }}>{e.note}</div>}
                </div>
                <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", whiteSpace: "nowrap" }}>{formatAgo(e.timestamp, now)}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
  return createPortal(ui, document.body);
}

export { SosCard };