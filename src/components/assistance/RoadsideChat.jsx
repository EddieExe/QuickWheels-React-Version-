// src/components/assistance/RoadsideChat.jsx
// The chat of one roadside request. Live: it listens to the request itself. Sending goes through the server.
import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db, auth } from "../../firebase";
import { callFunction } from "../../utils/callFunction";
import SosThread from "../sos/SosThread";

const CLOSED = ["completed", "resolved", "cancelled"];
const FONT_FAMILY = "Quicksand, sans-serif";

// Ready-made messages, the same idea as the SOS chat: tap one, change it if needed, send.
const STAFF_REPLIES = [
  "We received your request. Help is being arranged. Please stay where you are.",
  "Are you safe? Please reply or call us.",
  "Please share a nearby landmark or your exact situation.",
  "Help is on the way. Please stay in a safe place away from traffic.",
  "Our team will call you in a minute. Please keep your phone with you.",
];
const CUSTOMER_REPLIES = [
  "I am safe and waiting with the car.",
  "Please hurry, I am stuck on the road.",
  "How long will it take to reach me?",
  "Please call me on my phone.",
  "The problem is solved, thank you.",
];

export default function RoadsideChat({ requestId }) {
  const [request, setRequest] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!requestId) return undefined;
    return onSnapshot(
      doc(db, "assistance_requests", requestId),
      (s) => setRequest(s.exists() ? s.data() : null),
      (e) => console.warn("[roadside chat]", e.message),
    );
  }, [requestId]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  if (!request || request.isSos) return null;
  const messages = Array.isArray(request.messages) ? request.messages : [];
  const closed = CLOSED.includes(request.status);
  if (closed && messages.length === 0) return null;
  const me = auth.currentUser?.uid === request.userId ? "customer" : window.location.pathname.startsWith("/admin") ? "admin" : "dealer";

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setError("");
    try {
      await callFunction("sendRoadsideMessage", { requestId, text: t });
      setText("");
    } catch (e) {
      setError(e.message || "The message could not be sent.");
    }
    setBusy(false);
  };

  const staff = me !== "customer";
  const off = busy || !text.trim();
  return (
    <div style={{ fontFamily: FONT_FAMILY, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px", padding: "14px 16px", marginBottom: "12px", textAlign: "left" }}>
      <p style={{ margin: "0 0 10px", fontSize: "11px", fontWeight: 800, letterSpacing: "0.1em", color: "rgba(255,255,255,0.45)", textTransform: "uppercase" }}>
        {staff ? "Messages with the customer" : "Messages"}
      </p>
      <SosThread messages={messages} me={me} now={now}
        empty={staff ? "The customer has not written anything yet. Send a message: they get it on their phone at once." : "Tell your dealer and QuickWheels exactly what happened. They see it at once."} />
      {closed ? (
        <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.45)" }}>This request is closed.</div>
      ) : (
        <>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
            {(staff ? STAFF_REPLIES : CUSTOMER_REPLIES).map((q) => (
              <button type="button" key={q} onClick={() => setText(q)}
                style={{ padding: "6px 10px", borderRadius: "16px", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.75)", fontFamily: FONT_FAMILY, fontSize: "11px", cursor: "pointer", textAlign: "left" }}>
                {q.length > 46 ? `${q.slice(0, 46)}...` : q}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <textarea value={text} maxLength={500} rows={2} onChange={(e) => setText(e.target.value)}
              placeholder={staff ? "Message to the customer (they will see it)" : "Describe what happened..."}
              style={{ flex: 1, minWidth: 0, boxSizing: "border-box", padding: "10px", borderRadius: "10px", background: "#15152a", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", fontFamily: FONT_FAMILY, fontSize: "13px", resize: "vertical" }} />
            <button type="button" onClick={send} disabled={off}
              style={{ padding: "12px 18px", borderRadius: "12px", border: "none", background: off ? "rgba(255,255,255,0.1)" : "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", fontFamily: FONT_FAMILY, fontWeight: 800, fontSize: "13px", cursor: off ? "not-allowed" : "pointer" }}>
              {busy ? "Sending..." : "Send"}
            </button>
          </div>
        </>
      )}
      {error && <div style={{ color: "#fca5a5", fontSize: "12px", fontWeight: 700, marginTop: "6px" }}>{error}</div>}
    </div>
  );
}