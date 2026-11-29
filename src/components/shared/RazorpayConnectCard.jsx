// src/components/shared/RazorpayConnectCard.jsx
// Profile -> Payment Details (dealers): connect the dealer's OWN Razorpay account, so customers' rental and
// deposit payments go straight to the dealer. The Key Secret is sent to the server once and stored encrypted
// there. It is never shown again and never comes back to the browser.
import { useEffect, useState } from "react";
import { callFunction, errorText } from "../../utils/callFunction";

export default function RazorpayConnectCard() {
  const [st, setSt] = useState({ loading: true, data: null, err: "" });
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [replace, setReplace] = useState(false);

  async function load() {
    try {
      const data = await callFunction("getDealerRazorpayStatus");
      setSt({ loading: false, data, err: "" });
    } catch (e) {
      setSt({ loading: false, data: null, err: errorText(e) });
    }
  }
  useEffect(() => { load(); }, []);

  async function connect(e) {
    e.preventDefault();
    setBusy(true); setMsg(""); setErr("");
    try {
      const r = await callFunction("connectDealerRazorpay", { keyId, keySecret });
      setKeySecret(""); setKeyId(""); setReplace(false);
      setMsg(`Connected (${r.mode} mode). Customers can now pay you online, straight into your Razorpay account.`);
      await load();
    } catch (er) {
      setErr(errorText(er));
    } finally {
      setBusy(false);
    }
  }

  const d = st.data;
  const connected = d && d.connected;
  const inp = { width: "100%", boxSizing: "border-box", padding: "11px 13px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.05)", color: "#fff", fontSize: 13, marginTop: 4 };
  const lbl = { fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.6)", display: "block", marginTop: 10 };

  return (
    <div className="prf-tab-card" style={{ marginBottom: 16 }}>
      <h3 style={{ margin: "0 0 4px", color: "#fff", fontSize: 16 }}>Online payments (Razorpay)</h3>
      <p style={{ margin: "0 0 12px", color: "rgba(255,255,255,0.55)", fontSize: 12, lineHeight: 1.5 }}>
        Connect your own Razorpay account. When a customer clicks "Pay online", the money goes straight into YOUR Razorpay account and your bank. QuickWheels never holds it. Refunds also come from your account.
      </p>

      {st.loading && <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>Loading…</p>}
      {st.err && <div style={{ color: "#fca5a5", fontSize: 12 }}>{st.err}</div>}

      {!st.loading && connected && (
        <div style={{ padding: "10px 12px", borderRadius: 10, border: `1px solid ${d.usable ? "rgba(34,197,94,0.4)" : "rgba(245,158,11,0.4)"}`, background: d.usable ? "rgba(34,197,94,0.08)" : "rgba(245,158,11,0.08)", color: d.usable ? "#86efac" : "#fcd34d", fontSize: 12, marginBottom: 10 }}>
          {d.usable ? "Connected" : "Connected, but not usable right now"}: {d.keyId} ({d.mode} mode)
          {!d.usable && <div style={{ marginTop: 4 }}>QuickWheels is in {d.platformMode} mode, so please connect your {d.platformMode.toUpperCase()} keys.</div>}
        </div>
      )}
      {!st.loading && !connected && !st.err && (
        <div style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(245,158,11,0.4)", background: "rgba(245,158,11,0.08)", color: "#fcd34d", fontSize: 12, marginBottom: 10 }}>
          Not connected yet. {d && d.platformMode === "test" ? "While QuickWheels is in test mode, online payments use QuickWheels' test account." : "Customers cannot pay you online until you connect."}
        </div>
      )}

      {!st.loading && !st.err && (!connected || replace) && (
        <form onSubmit={connect}>
          <ol style={{ margin: "0 0 4px 18px", padding: 0, color: "rgba(255,255,255,0.6)", fontSize: 11.5, lineHeight: 1.6 }}>
            <li>Open your Razorpay Dashboard and go to Account &amp; Settings, then API Keys.</li>
            <li>Click Generate Key (use {d ? d.platformMode.toUpperCase() : "TEST"} mode for now). Copy the Key ID and the Key Secret.</li>
            <li>Paste them below and click Connect. The secret is saved encrypted and is never shown again.</li>
          </ol>
          <label style={lbl}>Key ID (starts with rzp_test_ or rzp_live_)</label>
          <input style={inp} value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" spellCheck={false} maxLength={60} />
          <label style={lbl}>Key Secret</label>
          <input style={inp} type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} autoComplete="new-password" spellCheck={false} maxLength={80} />
          {err && <div style={{ color: "#fca5a5", fontSize: 12, marginTop: 8 }}>{err}</div>}
          <button type="submit" disabled={busy || !keyId || !keySecret} style={{ marginTop: 12, padding: "11px 22px", borderRadius: 12, border: "none", background: busy || !keyId || !keySecret ? "rgba(255,255,255,0.12)" : "linear-gradient(135deg,#0891b2,#4f46e5)", color: "#fff", fontWeight: 800, fontSize: 13, cursor: busy ? "default" : "pointer" }}>
            {busy ? "Checking with Razorpay…" : "Connect Razorpay account"}
          </button>
        </form>
      )}
      {!st.loading && connected && !replace && (
        <button type="button" onClick={() => { setReplace(true); setMsg(""); }} style={{ padding: "8px 16px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "rgba(255,255,255,0.7)", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          Use different keys
        </button>
      )}
      {msg && <div style={{ color: "#86efac", fontSize: 12, marginTop: 10 }}>{msg}</div>}
      {connected && <p style={{ margin: "10px 0 0", color: "rgba(255,255,255,0.35)", fontSize: 10.5 }}>Bookings already paid into your account are refunded from it, so keep your Razorpay account active and funded.</p>}
    </div>
  );
}