// src/components/shared/PaymentDetailsForm.jsx
// "Payment Details" tab of the Profile page.
//   mode="dealer": where CUSTOMERS pay this dealer (saved privately by the server, shown only to the
//                  dealer, the admin and, later, the customer of a booking with this dealer).
//   mode="admin" : where DEALERS pay QuickWheels their commission (dealers read it through a server function).
// The browser never touches these records directly; only the server functions can.
import { useEffect, useState } from "react";
import { callFunction, errorText } from "../../utils/callFunction";

const EMPTY = { upiId: "", accountName: "", bankName: "", accountNumber: "", ifsc: "", qrUrl: "", note: "" };

export default function PaymentDetailsForm({ mode }) {
  const isAdminMode = mode === "admin";
  const [f, setF] = useState(EMPTY);
  const [state, setState] = useState({ loading: true, busy: false, msg: "", err: "" });

  useEffect(() => {
    let alive = true;
    callFunction(isAdminMode ? "getPlatformPaymentDetails" : "getDealerPaymentDetails")
      .then((r) => { if (alive) { if (r.details) setF({ ...EMPTY, ...r.details }); setState((s) => ({ ...s, loading: false })); } })
      .catch((e) => alive && setState((s) => ({ ...s, loading: false, err: errorText(e) })));
    return () => { alive = false; };
  }, [isAdminMode]);

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setState((s) => ({ ...s, busy: true, msg: "", err: "" }));
    try {
      const payload = { upiId: f.upiId, accountName: f.accountName, bankName: f.bankName, accountNumber: f.accountNumber, ifsc: f.ifsc };
      if (isAdminMode) { payload.qrUrl = f.qrUrl; payload.note = f.note; }
      await callFunction(isAdminMode ? "savePlatformPaymentDetails" : "saveDealerPaymentDetails", payload);
      setState((s) => ({ ...s, busy: false, msg: "Saved." }));
    } catch (er) {
      setState((s) => ({ ...s, busy: false, err: errorText(er) }));
    }
  }

  const field = (id, label, extra = {}) => (
    <div className="prf_field">
      <input id={`pd-${mode}-${id}`} type="text" placeholder=" " autoComplete="off" value={f[id]} onChange={set(id)} {...extra} />
      <label htmlFor={`pd-${mode}-${id}`}>{label}</label>
    </div>
  );

  return (
    <div className="prf-tab-card" style={{ marginBottom: 16 }}>
      <h3 style={{ margin: "0 0 4px", color: "#fff", fontSize: 16 }}>
        {isAdminMode ? "Where dealers pay your commission" : "Where customers pay you"}
      </h3>
      <p style={{ margin: "0 0 14px", color: "rgba(255,255,255,0.55)", fontSize: 12, lineHeight: 1.5 }}>
        {isAdminMode
          ? "Dealers see this when they pay QuickWheels the commission after a completed booking. Give a UPI ID, or an account number with its IFSC code."
          : "Customers who book with you will pay this account directly. It is never shown on a public page. Give a UPI ID, or an account number with its IFSC code."}
      </p>
      {state.loading ? (
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>Loading…</p>
      ) : (
        <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {field("upiId", "UPI ID (example: name@bank)", { maxLength: 80 })}
          {field("accountName", "Account holder name", { maxLength: 80 })}
          {field("bankName", "Bank name", { maxLength: 80 })}
          {field("accountNumber", "Account number", { maxLength: 30, inputMode: "numeric" })}
          {field("ifsc", "IFSC code (example: HDFC0001234)", { maxLength: 20 })}
          {isAdminMode && field("qrUrl", "QR image link (optional, must start with https://)", { maxLength: 500 })}
          {isAdminMode && field("note", "Note for dealers (optional)", { maxLength: 200 })}
          {state.err && <div style={{ color: "#fca5a5", fontSize: 12 }}>{state.err}</div>}
          {state.msg && <div style={{ color: "#86efac", fontSize: 12 }}>{state.msg}</div>}
          <div>
            <button type="submit" disabled={state.busy} style={{ padding: "11px 22px", borderRadius: 12, border: "none", background: "linear-gradient(135deg,#7c3aed,#a855f7)", color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer" }}>
              {state.busy ? "Saving…" : "Save payment details"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}