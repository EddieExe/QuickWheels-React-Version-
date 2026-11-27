// src/components/dealer/verification/PickupPaymentModal.jsx
//
// Workflow step: pickup_verified → ongoing_trip.
//
// "Confirm Payment Received" is its own step (it used to be a checkbox buried
// inside the handover screen) so the base rental payment gets its own audit
// point, and the trip cannot start until this is done. This is also where the
// things that must only happen at real trip start now live:
//   • the duplicate-active-trip check
//   • the payments-ledger entry
//   • the customer trip-confirmation email
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { doc, getDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { db } from "../../../firebase";
import { transitionBookingStatus } from "../../../utils/bookingStatus";
import { BOOKING_STATUS } from "../../../utils/statusTransitions";
import { sendVerificationCode } from "../../../utils/verificationUtils";
import { createPaymentRecord } from "../../../utils/paymentLedger";
import { getDepositPolicy } from "../../../config/extraChargePolicy";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  textSec: "rgba(255,255,255,0.4)",
};

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "upi", label: "UPI" },
  { value: "other", label: "Other" },
];

export default function PickupPaymentModal({ booking, onComplete, onCancel }) {
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);

  const symbol = booking.currencySymbol || "$";
  const amount = booking.totalDisplayed ?? booking.total ?? 0;
  // Rental already paid online (verified by the server)? Then only the deposit is collected now.
  const paidOnline = booking.onlinePayment?.status === "paid";
  // Deposit already paid online: it is locked at the amount the customer paid.
  const depositPaidOnline = booking.onlineDeposit?.status === "paid";
  // Refundable security deposit, collected now and returned at the end minus
  // any extra charges. Locked onto the booking below so it never changes later.
  // Uses the dealer's own deposit setting when there is one (clamped to the
  // platform floor/cap); falls back to the policy figure if it can't be read.
  const [dealerDeposit, setDealerDeposit] = useState(undefined); // undefined = still loading
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(db, "dealers", booking.dealerId));
        if (!cancelled) setDealerDeposit(snap.exists() ? snap.data().securityDeposit ?? null : null);
      } catch {
        if (!cancelled) setDealerDeposit(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [booking.dealerId]);
  const depositReady = dealerDeposit !== undefined || depositPaidOnline;
  const deposit = depositPaidOnline
    ? Number(booking.onlineDeposit.depositAmount ?? booking.onlineDeposit.paidAmount) || 0
    : getDepositPolicy(booking, { dealerDeposit }).amount;
  const totalToCollect = Math.round(((paidOnline ? 0 : Number(amount)) + (depositPaidOnline ? 0 : deposit)) * 100) / 100;

  const handleConfirm = async () => {
    if (!confirmed) return;
    setLoading(true);
    try {
      // A customer can't physically be driving two cars at once — with ANY
      // dealer. Checked at the moment a trip actually starts (not at booking
      // time: two future, non-overlapping reservations are fine). Runs in the
      // assertNoOtherActiveTrip Cloud Function, which can see every dealer's
      // bookings. Fails closed: if the check can't run, the trip doesn't start.
      let guard;
      try {
        const res = await httpsCallable(getFunctions(), "assertNoOtherActiveTrip")({ bookingId: booking.id });
        guard = res.data;
      } catch (err) {
        console.error("Trip-start check failed:", err);
        alert("Couldn't verify that this customer has no other trip in progress. Check your connection and try again.");
        setLoading(false);
        return;
      }
      if (!guard?.ok) {
        alert(
          `This customer already has another trip currently in progress${guard?.conflictingBookingId ? ` (booking ${guard.conflictingBookingId})` : ""}. A customer cannot have two vehicles picked up at the same time — resolve or complete that trip first.`,
        );
        setLoading(false);
        return;
      }

      const receivedAt = new Date().toISOString();
      const res = await transitionBookingStatus(booking.id, BOOKING_STATUS.ONGOING_TRIP, {
        confirmedBy: "dealer",
        reason: "Base rental payment received — trip started",
        additionalData: {
          pickupPaymentReceived: true,
          securityDeposit: deposit,
          securityDepositCollected: true,
          pickupPayment: {
            received: true,
            amount,
            deposit,
            totalCollected: Math.round((Number(amount) + deposit) * 100) / 100,
            collectedAtPickup: totalToCollect,
            rentalPaidOnline: paidOnline,
            depositPaidOnline,
            onlineDepositId: depositPaidOnline ? booking.onlineDeposit?.paymentId || null : null,
            onlinePaymentId: paidOnline ? booking.onlinePayment?.paymentId || null : null,
            currency: booking.currency || "USD",
            currencySymbol: symbol,
            method,
            reference: reference.trim() || null,
            receivedAt,
            receivedBy: "dealer",
          },
        },
      });
      if (!res.success) throw new Error(res.error || "Could not start the trip");

      // Ledger entry at the moment payment is actually collected (idempotent).
      createPaymentRecord({ ...booking, status: "confirmed" }).catch((err) =>
        console.error("Payment record creation failed:", err),
      );

      // Trip confirmation email — non-blocking: the trip has already started,
      // so a mail failure must not surface as a failed payment confirmation.
      try {
        await sendVerificationCode(
          booking.userEmail,
          `TRIP-${booking.bookingId?.slice(-6)}`,
          booking.userName,
        );
      } catch (err) {
        console.warn("Trip confirmation email failed:", err);
      }

      onComplete({ success: true, status: BOOKING_STATUS.ONGOING_TRIP });
    } catch (error) {
      console.error("Error confirming pickup payment:", error);
      alert("Failed to confirm payment. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const canSubmit = confirmed && !loading && depositReady;

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.95)",
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        overflowY: "auto",
      }}
    >
      <div
        style={{
          maxWidth: "520px",
          width: "100%",
          background: "#0c0c16",
          borderRadius: "24px",
          border: `1px solid ${T.cyan}33`,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "20px 24px",
            borderBottom: "1px solid rgba(255,255,255,.1)",
            background: "rgba(0,0,0,.3)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <h2 style={{ color: T.cyan, margin: 0, fontSize: "18px" }}>💵 Confirm Payment Received</h2>
          <button
            onClick={onCancel}
            style={{ background: "none", border: "none", color: T.textSec, fontSize: "24px", cursor: "pointer" }}
          >
            ×
          </button>
        </div>

        <div style={{ padding: "24px" }}>
          <div
            style={{
              background: "rgba(34,197,94,0.06)",
              border: "1px solid rgba(34,197,94,0.25)",
              borderRadius: "12px",
              padding: "16px",
              marginBottom: "20px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", color: T.textSec, marginBottom: "6px" }}>
              <span>Base rental{paidOnline ? " - paid online ✓" : ""}</span>
              <span>
                {symbol}
                {Number(amount).toLocaleString()}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", color: T.textSec, marginBottom: "10px" }}>
              <span>Refundable security deposit{depositPaidOnline ? " - paid online ✓" : ""}</span>
              <span>
                {symbol}
                {deposit.toLocaleString()}
              </span>
            </div>
            <div style={{ fontSize: "12px", color: T.textSec, marginBottom: "4px" }}>Total to collect now</div>
            <div style={{ fontSize: "26px", fontWeight: "800", color: "#fff" }}>
              {symbol}
              {totalToCollect.toLocaleString()}
            </div>
            <div style={{ fontSize: "11px", color: T.textSec, marginTop: "6px" }}>
              The deposit is returned when the car comes back, minus any extra charges found at the return inspection.
            </div>
          </div>

          <label style={{ fontSize: "12px", color: T.textSec, display: "block", marginBottom: "6px" }}>
            {paidOnline ? "How was the deposit collected?" : "Payment method"}
          </label>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
            {METHODS.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => setMethod(m.value)}
                style={{
                  padding: "8px 14px",
                  borderRadius: "8px",
                  background: method === m.value ? `${T.cyan}20` : "rgba(255,255,255,.05)",
                  border: method === m.value ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.1)",
                  color: method === m.value ? T.cyan : T.textSec,
                  cursor: "pointer",
                  fontSize: "12px",
                  fontWeight: "600",
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          <label style={{ fontSize: "12px", color: T.textSec, display: "block", marginBottom: "6px" }}>
            Reference / receipt no. (optional)
          </label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. UPI txn id or receipt number"
            style={{
              width: "100%",
              padding: "10px",
              marginBottom: "20px",
              background: "rgba(255,255,255,.05)",
              border: "1px solid rgba(255,255,255,.1)",
              borderRadius: "8px",
              color: "#fff",
              boxSizing: "border-box",
            }}
          />

          <label style={{ display: "flex", alignItems: "flex-start", gap: "12px", cursor: "pointer", marginBottom: "20px" }}>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              style={{ width: "20px", height: "20px", cursor: "pointer", flexShrink: 0 }}
            />
            <span style={{ fontSize: "13px", color: T.textSec }}>
              {totalToCollect === 0 ? (
                <>The rental and the refundable deposit were both paid online. Nothing is left to collect. Confirming starts the trip.</>
              ) : paidOnline || depositPaidOnline ? (
                <>
                  {paidOnline ? `The rental (${symbol}${Number(amount).toLocaleString()}) was paid online.` : `The refundable deposit (${symbol}${deposit.toLocaleString()}) was paid online.`} I confirm the remaining {symbol}
                  {totalToCollect.toLocaleString()} ({paidOnline ? "refundable deposit" : "rental"}) has been received from the customer. Confirming starts the trip.
                </>
              ) : (
                <>
                  I confirm {symbol}
                  {totalToCollect.toLocaleString()} ({symbol}
                  {Number(amount).toLocaleString()} rental + {symbol}
                  {deposit.toLocaleString()} refundable deposit) has been received in full from the customer. Confirming
                  starts the trip.
                </>
              )}
            </span>
          </label>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              onClick={onCancel}
              style={{
                flex: 1,
                padding: "12px",
                background: "rgba(255,255,255,.05)",
                border: "1px solid rgba(255,255,255,.1)",
                borderRadius: "8px",
                color: "#fff",
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={!canSubmit}
              style={{
                flex: 2,
                padding: "12px",
                background: canSubmit ? `linear-gradient(135deg, ${T.green}, #16a34a)` : "rgba(255,255,255,.1)",
                border: "none",
                borderRadius: "8px",
                color: "#fff",
                cursor: canSubmit ? "pointer" : "not-allowed",
                fontWeight: "600",
              }}
            >
              {loading ? "Starting trip…" : "Confirm Payment & Start Trip →"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}