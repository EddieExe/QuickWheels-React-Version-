// src/components/shared/PayOnlineButton.jsx
//
// "Pay online" (Razorpay: UPI / card / net banking). Paying at pickup always stays possible.
//   <PayOnlineButton booking={booking} />                 the base rental, after the dealer approved
//   <PayOnlineButton booking={booking} kind="deposit" />  the refundable security deposit, during pickup
//
// The browser never decides that a payment happened: it asks the server for an order (the
// SERVER decides the amount), opens Razorpay's window, then hands the result back to the
// server, which verifies it with Razorpay before the booking is marked paid.
import { useState, useEffect } from "react";
import { doc, getDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { db } from "../../firebase";
import { getDepositPolicy } from "../../config/extraChargePolicy";

const RENTAL_STATUSES = ["confirmed", "dealer_confirmed", "upcoming_trip", "pickup_awaited"];
const DEPOSIT_STATUSES = ["picked_up", "pickup_inspected", "pickup_verified"];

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

export default function PayOnlineButton({ booking, kind = "rental", onPaid, compact = false }) {
  const isDeposit = kind === "deposit";
  const field = isDeposit ? "onlineDeposit" : "onlinePayment";
  const [busy, setBusy] = useState(false);
  const [paidNow, setPaidNow] = useState(false);
  const [msg, setMsg] = useState("");
  const [depositQuote, setDepositQuote] = useState(null);

  // The deposit amount is shown before paying (the server recalculates it with the same rules).
  useEffect(() => {
    if (!isDeposit || !booking?.id || !booking?.dealerId) return undefined;
    let cancelled = false;
    (async () => {
      let dealerDeposit;
      try {
        const snap = await getDoc(doc(db, "dealers", booking.dealerId));
        dealerDeposit = snap.exists() ? snap.data().securityDeposit : undefined;
      } catch {
        dealerDeposit = undefined;
      }
      if (!cancelled) setDepositQuote(getDepositPolicy(booking, { dealerDeposit }).amount);
    })();
    return () => {
      cancelled = true;
    };
  }, [isDeposit, booking?.id, booking?.dealerId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!booking?.id) return null;

  const symbol = booking.currencySymbol || "₹";
  const amount = isDeposit ? depositQuote : Number(booking.totalDisplayed ?? booking.total) || 0;
  const alreadyPaid = paidNow || booking[field]?.status === "paid";

  if (alreadyPaid) {
    const rf = booking[field] && booking[field].refund;
    const early = !isDeposit && booking.onlinePayment ? booking.onlinePayment.earlyRefund : null;
    const fmt = (n) => `${symbol}${Number(n || 0).toLocaleString("en-IN")}`;
    let label = isDeposit ? "✓ Deposit paid online" : "✓ Rental paid online";
    let rgb = "34,197,94";
    let color = "#22c55e";
    if (rf && rf.status === "initiated") {
      label = isDeposit
        ? `↺ Deposit refunded · ${fmt(rf.amount)}`
        : `↺ Refunded · ${fmt(rf.amount)}${rf.rate != null ? ` (${Math.round(rf.rate * 100)}%)` : ""}`;
      rgb = "59,130,246";
      color = "#3b82f6";
    } else if (rf && rf.status === "processing") {
      label = "↺ Refund in progress";
      rgb = "59,130,246";
      color = "#3b82f6";
    } else if (rf && rf.status === "failed") {
      label = "⚠ Refund delayed - we are looking into it";
      rgb = "239,68,68";
      color = "#ef4444";
    } else if (rf && rf.status === "none") {
      label = isDeposit ? "✓ Deposit used for charges" : "✓ Paid online · no refund (cancelled too late)";
    }
    const badge = (text, c2, r2, key) => (
      <div key={key} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "6px 12px", borderRadius: "8px", background: `rgba(${r2},.1)`, border: `1px solid rgba(${r2},.3)`, color: c2, fontSize: "12px", fontWeight: "700" }}>
        {text}
      </div>
    );
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "6px", alignItems: "flex-start" }}>
        {badge(label, color, rgb, "main")}
        {early && early.status === "initiated" && badge(`↺ Early-return credit refunded · ${fmt(early.amount)}`, "#3b82f6", "59,130,246", "early")}
      </div>
    );
  }

  // Only INR bookings, only in the right stage, and not once payment was confirmed at pickup.
  const statuses = isDeposit ? DEPOSIT_STATUSES : RENTAL_STATUSES;
  if (booking.currency !== "INR" || !statuses.includes(booking.status) || booking.pickupPaymentReceived) return null;
  if (isDeposit && amount === null) return null;

  const pay = async () => {
    setBusy(true);
    setMsg("");
    try {
      await loadRazorpay();
      const fns = getFunctions();
      const { data: order } = await httpsCallable(fns, "createRazorpayOrder")({ bookingId: booking.id, kind });
      if (order.alreadyPaid) {
        setPaidNow(true);
        if (onPaid) onPaid();
        setBusy(false);
        return;
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: "QuickWheels",
        description: order.description,
        prefill: { name: order.name, email: order.email },
        theme: { color: "#7c3aed" },
        handler: async (resp) => {
          try {
            await httpsCallable(fns, "verifyRazorpayPayment")({
              bookingId: booking.id,
              kind,
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature,
            });
            setPaidNow(true);
            if (onPaid) onPaid();
          } catch (e) {
            setMsg("We could not confirm your payment yet. If money was taken, press the button again in a minute and we will check it. You can also pay at pickup.");
          } finally {
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rzp.on("payment.failed", (r) => {
        setMsg(r?.error?.description || "The payment did not go through. You can try again or pay at pickup.");
        setBusy(false);
      });
      rzp.open();
    } catch (e) {
      setMsg(e?.message || "Something went wrong. Please try again or pay at pickup.");
      setBusy(false);
    }
  };

  return (
    <div>
      <button
        onClick={pay}
        disabled={busy}
        style={{
          padding: compact ? "7px 14px" : "10px 18px",
          borderRadius: "10px",
          border: "none",
          background: busy ? "rgba(255,255,255,.12)" : isDeposit ? "linear-gradient(135deg,#0891b2,#4f46e5)" : "linear-gradient(135deg,#7c3aed,#4f46e5)",
          color: "#fff",
          fontWeight: "700",
          fontSize: compact ? "12px" : "13px",
          cursor: busy ? "default" : "pointer",
        }}
      >
        {busy ? "Please wait..." : isDeposit ? `Pay refundable deposit ${symbol}${Number(amount).toLocaleString("en-IN")} online` : `Pay ${symbol}${Number(amount).toLocaleString("en-IN")} online`}
      </button>
      <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", marginTop: "6px", maxWidth: "340px" }}>
        {isDeposit
          ? "Optional. Returned after the trip, minus any charges. You can also pay it at pickup."
          : "Optional. You can also pay at pickup. The refundable deposit is paid during pickup."}
      </div>
      {msg && <div style={{ fontSize: "12px", color: "#f59e0b", marginTop: "6px", maxWidth: "340px" }}>{msg}</div>}
    </div>
  );
}