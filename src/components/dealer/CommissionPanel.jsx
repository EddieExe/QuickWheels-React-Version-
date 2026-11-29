// src/components/dealer/CommissionPanel.jsx   (version 2: pays through Razorpay)
// Dealer side of the commission:
//   useCommissionFeed(dealerId)  called ONCE in DealerDashboard; keeps this dealer's entries live
//   CommissionBadge              tag + "Pay commission" button on each booking card
//   CommissionPanel (default)    the "Commission" tab
// The dealer clicks "Pay commission", Razorpay opens, the dealer pays with any method, and the SERVER
// verifies the payment with Razorpay and marks the commission settled. The browser never decides that.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../firebase";
import useMoney from "../../hooks/useMoney";
import { callFunction, errorText } from "../../utils/callFunction";
import CommissionStatementTool from "../shared/CommissionStatementTool";
import { isLiveEntry, canPay, cannotPayOnline, tagFor, summarize, payBatch, amountText, rupees, toDateLoose } from "../../utils/commissionStatus";

// ── live list shared by every booking card (no extra props, one listener) ──
let store = { list: [], byBooking: new Map() };
const subs = new Set();
function setStore(list) {
  store = { list, byBooking: new Map(list.map((c) => [c.bookingDocId, c])) };
  subs.forEach((f) => f());
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
const getSnap = () => store;
const useStore = () => useSyncExternalStore(subscribe, getSnap);

export function useCommissionFeed(dealerId) {
  useEffect(() => {
    if (!dealerId) { setStore([]); return undefined; }
    const q = query(collection(db, "commissions"), where("dealerId", "==", dealerId));
    const unsub = onSnapshot(q, (s) => setStore(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.error("[commission feed]", e.code));
    return () => { unsub(); setStore([]); };
  }, [dealerId]);
}

function loadRazorpay() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve(true);
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(true);
    s.onerror = () => reject(new Error("Could not load the payment window. Check your connection."));
    document.body.appendChild(s);
  });
}

// One hook for every "Pay commission" button. pay(ids) opens Razorpay for those bookings.
function useCommissionPayment() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function pay(ids) {
    setBusy(true); setMsg(""); setErr("");
    try {
      await loadRazorpay();
      const order = await callFunction("createCommissionOrder", { commissionIds: ids });
      const rzp = new window.Razorpay({
        key: order.keyId, amount: order.amount, currency: order.currency, order_id: order.orderId,
        name: "QuickWheels", description: order.description, prefill: { email: order.email },
        theme: { color: "#7c3aed" },
        handler: async (resp) => {
          try {
            await callFunction("verifyCommissionPayment", { orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
            setMsg("Payment received. Thank you! Your commission is settled.");
          } catch (e) {
            setErr("We could not confirm your payment yet. If money was taken, press the button again in a minute and we will check it.");
          } finally { setBusy(false); }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rzp.on("payment.failed", (r) => { setErr((r && r.error && r.error.description) || "The payment did not go through. You can try again."); setBusy(false); });
      rzp.open();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  }
  return { pay, busy, msg, err };
}

const box = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, marginBottom: 14 };
const btn = (bg, off) => ({ padding: "9px 16px", borderRadius: 10, border: "none", background: off ? "rgba(255,255,255,.12)" : bg, color: "#fff", fontWeight: 800, fontSize: 12, cursor: off ? "default" : "pointer" });
const RGB = { "#f59e0b": "245,158,11", "#ef4444": "239,68,68", "#22c55e": "34,197,94" };

function Tag({ tag }) {
  const rgb = RGB[tag.color] || "148,163,184";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", padding: "6px 12px", borderRadius: 10, fontSize: 11, fontWeight: 700, color: tag.color, background: `rgba(${rgb},0.1)`, border: `1px solid rgba(${rgb},0.3)` }}>
      {tag.label}
    </span>
  );
}

// ── tag on a booking card ──
export function CommissionBadge({ bookingId }) {
  const { money } = useMoney();
  const { byBooking } = useStore();
  const { pay, busy, err } = useCommissionPayment();
  const c = byBooking.get(bookingId);
  const usd = c ? money(c.settlementAmount, { decimals: 2, fixed: true }) : "";
  const tag = c ? tagFor(c, usd) : null;
  if (!tag) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Tag tag={tag} />
        {c.commissionNumber && <span style={{ fontSize: 10, color: "rgba(255,255,255,0.35)", fontWeight: 600 }}>{c.commissionNumber}</span>}
        {canPay(c) && <button type="button" disabled={busy} onClick={() => pay([c.id])} style={btn("#d97706", busy)}>{busy ? "Please wait…" : "Pay commission"}</button>}
        {cannotPayOnline(c) && <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>Not payable online: contact QuickWheels</span>}
      </div>
      {err && <div style={{ color: "#fca5a5", fontSize: 11, marginTop: 6 }}>{err}</div>}
    </div>
  );
}

// ── the "Commission" tab ──
export default function CommissionPanel() {
  const { money } = useMoney();
  const { list } = useStore();
  const { pay, busy, msg, err } = useCommissionPayment();
  const live = useMemo(() => list.filter(isLiveEntry).sort((a, b) => (toDateLoose(b.createdAt)?.getTime() || 0) - (toDateLoose(a.createdAt)?.getTime() || 0)), [list]);
  const s = summarize(list);
  const batch = payBatch(list);
  const blocked = list.filter(cannotPayOnline).length;
  const batchInr = batch.reduce((t, c) => t + (typeof c.settlementAmountInr === "number" ? c.settlementAmountInr : 0), 0);
  const usd = (c) => money(c.settlementAmount, { decimals: 2, fixed: true });
  const card = (title, value, color, sub) => (
    <div style={{ ...box, flex: "1 1 170px", marginBottom: 0 }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: "rgba(255,255,255,0.5)" }}>{title}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color }}>{value}</div>
      {sub && <div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>{sub}</div>}
    </div>
  );
  return (
    <div style={{ color: "#fff", padding: "4px 2px" }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 20 }}>Commission</h2>
      <p style={{ margin: "0 0 14px", fontSize: 12, color: "rgba(255,255,255,0.55)" }}>
        Customers pay you directly and you handle all extra charges. When a trip is completed you pay QuickWheels the commission: click Pay commission, then pay with any method in the Razorpay window. QuickWheels never pays you.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        {card("COMMISSION DUE", s.dueInr > 0 ? rupees(s.dueInr) : money(s.dueUsd, { decimals: 2, fixed: true }), "#f59e0b", s.overdueCount ? `${s.overdueCount} overdue` : `${s.dueCount} booking(s)`)}
        {card("COMMISSION PAID", rupees(s.paidInr), "#22c55e", `${s.paidCount} booking(s)`)}
      </div>
      <CommissionStatementTool mode="dealer" entries={list} />
      {batch.length > 0 && (
        <div style={{ ...box, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <div style={{ flex: "1 1 220px", fontSize: 12, color: "rgba(255,255,255,0.7)" }}>
            Pay {batch.length} booking(s) in one go{s.dueCount > batch.length ? ` (the oldest ${batch.length}; ${s.dueCount - batch.length} more after)` : ""}.
          </div>
          <button type="button" disabled={busy} onClick={() => pay(batch.map((c) => c.id))} style={btn("#16a34a", busy)}>
            {busy ? "Please wait…" : `Pay ${rupees(batchInr)}`}
          </button>
        </div>
      )}
      {blocked > 0 && (
        <div style={{ ...box, fontSize: 12, color: "rgba(255,255,255,0.7)" }}>
          {blocked} booking(s) cannot be paid online (they were not booked in rupees, or are still being prepared). Please contact QuickWheels: the admin can record your payment for those.
        </div>
      )}
      {msg && <div style={{ ...box, borderColor: "rgba(34,197,94,0.4)", color: "#86efac", fontSize: 12 }}>{msg}</div>}
      {err && <div style={{ ...box, borderColor: "rgba(239,68,68,0.4)", color: "#fca5a5", fontSize: 12 }}>{err}</div>}
      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 8 }}>Bookings ({live.length})</div>
        {live.length === 0 && <div style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}>Nothing yet. A booking shows here once the trip is completed.</div>}
        {live.map((c) => {
          const tag = tagFor(c, usd(c));
          return (
            <div key={c.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "10px 0", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
              <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>{c.bookingId}</div>
                <div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>{c.commissionNumber || ""}</div>
              </div>
              {tag && <Tag tag={tag} />}
              {canPay(c) && <button type="button" disabled={busy} onClick={() => pay([c.id])} style={btn("#d97706", busy)}>Pay {amountText(c, usd(c))}</button>}
              {cannotPayOnline(c) && <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>Not payable online: contact QuickWheels</span>}
            </div>
          );
        })}
      </div>
      <div style={{ fontSize: 10, color: "rgba(255,255,255,0.25)", textAlign: "right" }}>Commission screen v2</div>
    </div>
  );
}