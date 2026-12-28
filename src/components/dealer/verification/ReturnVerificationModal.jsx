// src/components/dealer/verification/ReturnVerificationModal.jsx
import { useState } from "react";
import { calculateDepositRelease, sendInvoiceEmail } from "../../../utils/verificationUtils";
import { getDepositPolicy } from "../../../config/extraChargePolicy";
import { transitionBookingStatus } from "../../../utils/bookingStatus";
import { finalizeLateReturnPenalty } from "../../../utils/paymentLedger";
import { BOOKING_STATUS, normalizeBookingStatus } from "../../../utils/statusTransitions";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  textSec: "rgba(255,255,255,0.4)",
};

export default function ReturnVerificationModal({ booking, returnInspection, onComplete, onCancel }) {
  // Re-opening after the invoice went out (status extra_charges) resumes at
  // the settlement step instead of re-sending the invoice.
  const [step, setStep] = useState(
    normalizeBookingStatus(booking) === BOOKING_STATUS.EXTRA_CHARGES ? 3 : 1,
  );
  const [invoiceSent, setInvoiceSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [depositReleased, setDepositReleased] = useState(false);
  const [balancePaymentConfirmed, setBalancePaymentConfirmed] = useState(false);

  // FIX: previously sourced from returnInspection?.extraCharges — the raw
  // USD /inspections/return subcollection doc, which is deliberately kept
  // in raw USD as the canonical dealer-facing record (see the FIX comment
  // in ReturnInspection.jsx). booking.extraCharges is the CONVERTED
  // version (same exchangeRateAtBooking the original total uses) written
  // by that same fix — prefer it so the invoice, deposit release, and
  // on-screen totals below are all in the customer's real currency instead
  // of raw USD regardless of what currency they actually booked in.
  const extraCharges = booking?.extraCharges || returnInspection?.extraCharges || {
    mileage: 0,
    fuel: 0,
    damages: 0,
    cleaning: 0,
    lateReturn: 0,
    total: 0,
  };
  const currencySymbol = booking.currencySymbol || "$";

  // The deposit locked in at pickup (booking.securityDeposit); for older
  // bookings the same deterministic policy figure is recomputed.
  const depositAmount = getDepositPolicy(booking).amount;
  // Early-return credit (booking currency): comes off the extra charges first; whatever
  // is left over is returned to the customer together with the deposit.
  const earlyCredit = Math.max(0, Number(extraCharges.earlyReturnCredit) || 0);
  const netCharges = Math.max(0, (extraCharges.total || 0) - earlyCredit);
  const earlyRefund = Math.max(0, earlyCredit - (extraCharges.total || 0));
  const baseRelease = calculateDepositRelease(depositAmount, netCharges);
  const depositRelease = {
    ...baseRelease,
    releaseAmount: baseRelease.releaseAmount + earlyRefund,
    earlyReturnRefund: earlyRefund,
  };

  // Extra charges are settled from the deposit first. Only the amount that
  // exceeds the deposit is actually still owed by the customer — this is
  // what should be billed on top of booking.total, not extraCharges.total
  // again in full (that would double-count what the deposit already covers).
  const remainingBalanceDue = Math.max(0, netCharges - depositAmount);

  const handleCustomerApproval = async () => {
    // Nothing to invoice or settle when there are no extra charges: go straight
    // to closing (deposit is released in full at the last step).
    setStep(extraCharges.total > 0 ? 2 : 3);
  };

  const handleSendInvoice = async () => {
    setLoading(true);
    try {
      // FIX: generateInvoiceHTML()'s output was previously passed into
      // sendInvoiceEmail() as a template variable — EmailJS can't render a
      // full raw HTML document that way. sendInvoiceEmail() now builds its
      // own HTML-safe summary internally and sends via the real, working
      // template directly — see the FIX comment in verificationUtils.js.
      const sent = await sendInvoiceEmail(booking, extraCharges, depositRelease, remainingBalanceDue);

      if (sent) {
        setInvoiceSent(true);
        // return_inspected → extra_charges: charges approved and invoiced,
        // now awaiting settlement. Only advance from return_inspected so a
        // resend on an already-invoiced booking doesn't fail validation.
        if (normalizeBookingStatus(booking) === BOOKING_STATUS.RETURN_INSPECTED) {
          const adv = await transitionBookingStatus(booking.id, BOOKING_STATUS.EXTRA_CHARGES, {
            confirmedBy: "dealer",
            reason: "Extra charges approved and invoiced",
            additionalData: { invoiceSent: true, invoiceSentAt: new Date().toISOString() },
          });
          if (!adv.success) console.error("Could not advance to extra_charges:", adv.error);
        }
        alert("Invoice sent to customer email");
        setStep(3);
      } else {
        alert("Failed to send invoice. Please try again.");
      }
    } catch (error) {
      console.error("Error sending invoice:", error);
      alert("Failed to send invoice");
    } finally {
      setLoading(false);
    }
  };

  const handleReleaseDeposit = async () => {
    setLoading(true);
    try {
      // FIX: BOOKING_STATUS.COMPLETED does not exist in statusTransitions.js —
      // the correct terminal status constant is BOOKING_STATUS.JOURNEY_COMPLETED
      // (value "completed"). Using the nonexistent constant would have written
      // status: undefined to Firestore.
      //
      // This is also now the ONLY place that sets the booking to its terminal
      // "completed" status — ReturnInspection.jsx no longer does this
      // prematurely, so the dealer can actually reach this deposit-release
      // step before the booking looks "done".
      // Goes through transitionBookingStatus (not the raw updateBookingStatus)
      // so the booking's slot in /bookingAvailability is released on close —
      // the old direct write never did that.
      const closeRes = await transitionBookingStatus(booking.id, BOOKING_STATUS.JOURNEY_COMPLETED, {
        confirmedBy: "dealer",
        reason: "Return verified and booking closed",
        additionalData: {
        completedAt: new Date().toISOString(),
        // Mirrors pickupVerified from PickupVerificationModal. The return
        // buttons currently disappear because status leaves "active", but
        // that's indirect — this flag makes "has this booking's return been
        // verified" checkable directly, the same way pickupVerified is,
        // rather than relying on inferring it from the status value.
        returnVerified: true,
        extraCharges,
        depositReleased: depositRelease.releaseAmount,
        depositDeducted: depositRelease.deductedAmount,
        earlyReturnRefund: earlyRefund,
        remainingBalanceDue,
        // The close button is locked until the dealer ticks "balance received
        // in full", so reaching this write means the balance beyond the
        // deposit has been collected. remainingBalanceDue stays as the
        // historical amount (reports/receipts); these flags tell live UI the
        // warning is no longer active.
        ...(remainingBalanceDue > 0 && {
          balanceSettled: true,
          balanceSettledAt: new Date().toISOString(),
          balanceCollected: remainingBalanceDue,
        }),
        returnInspectionRef: `bookings/${booking.id}/inspections/return`,
        // Only add what wasn't already recovered from the deposit — see
        // remainingBalanceDue above. extraCharges.total is already reflected
        // in the deposit deduction, so adding it again here would double-count.
        // booking.total is the canonical USD figure while remainingBalanceDue is
        // in the booking's display currency — adding them mixed two currencies.
        // totalDisplayed is the same booking amount in display currency.
        finalAmount: (booking.totalDisplayed ?? booking.total ?? 0) + remainingBalanceDue,
        },
      });
      if (!closeRes.success) throw new Error(closeRes.error || "Could not close the booking");

      setDepositReleased(true);

      // Make the penalties ledger match what the customer was actually billed
      // for lateness (extraCharges is in the booking's currency; the ledger is
      // canonical USD). Non-blocking: the booking is already closed.
      finalizeLateReturnPenalty(
        booking,
        (extraCharges.lateReturn || 0) / (booking.exchangeRateAtBooking || 1),
      ).catch((err) => console.error("Late-return penalty finalize failed:", err));

      onComplete({
        success: true,
        status: "completed",
        extraCharges,
        depositRelease,
        remainingBalanceDue,
      });
    } catch (error) {
      console.error("Error completing return:", error);
      alert("Failed to complete return process");
    } finally {
      setLoading(false);
    }
  };

  const steps = [
    { id: 1, title: "Customer Approval", icon: "👍" },
    { id: 2, title: "Invoice Generation", icon: "📄" },
    { id: 3, title: "Deposit Release", icon: "💰" },
  ];

  return (
    <div style={{
      position: "fixed",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: "rgba(0,0,0,.95)",
      zIndex: 1000,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "20px",
      overflowY: "auto"
    }}>
      <div style={{
        maxWidth: "700px",
        width: "100%",
        background: "#0c0c16",
        borderRadius: "24px",
        border: `1px solid ${T.cyan}33`,
        maxHeight: "90vh",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden"
      }}>
        {/* Header */}
        <div style={{
          padding: "20px 24px",
          borderBottom: "1px solid rgba(255,255,255,.1)",
          background: "rgba(0,0,0,.3)"
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <h2 style={{ color: T.cyan, margin: 0 }}>
              🔄 Return Verification
            </h2>
            <button
              onClick={onCancel}
              style={{
                background: "none",
                border: "none",
                color: T.textSec,
                fontSize: "24px",
                cursor: "pointer"
              }}
            >
              ×
            </button>
          </div>

          {/* Progress steps */}
          <div style={{ display: "flex", gap: "10px", marginTop: "15px" }}>
            {steps.map(s => (
              <div
                key={s.id}
                style={{
                  flex: 1,
                  padding: "8px",
                  textAlign: "center",
                  background: step >= s.id ? `${T.cyan}20` : "rgba(255,255,255,.05)",
                  borderRadius: "8px",
                  border: step === s.id ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.05)",
                  color: step >= s.id ? T.cyan : T.textSec,
                  fontSize: "12px",
                  fontWeight: "600"
                }}
              >
                {s.icon} {s.title}
              </div>
            ))}
          </div>
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: "auto", padding: "24px" }}>
          {step === 1 && (
            <div>
              <h3 style={{ color: T.cyan, marginBottom: "20px" }}>💰 Extra Charges Summary</h3>

              <div style={{
                background: "rgba(255,255,255,.05)",
                borderRadius: "12px",
                padding: "20px",
                marginBottom: "20px"
              }}>
                <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                    <span>Base Rental</span>
                    <span>{currencySymbol}{(booking.totalDisplayed ?? booking.total ?? 0).toLocaleString()}</span>
                  </div>
                </div>

                {extraCharges.mileage > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Extra Mileage</span>
                      <span style={{ color: T.orange }}>{currencySymbol}{extraCharges.mileage.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.fuel > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Fuel Refill</span>
                      <span style={{ color: T.orange }}>{currencySymbol}{extraCharges.fuel.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.damages > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Damage Penalty</span>
                      <span style={{ color: T.red }}>{currencySymbol}{extraCharges.damages.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.cleaning > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Cleaning Fee</span>
                      <span style={{ color: T.orange }}>{currencySymbol}{extraCharges.cleaning.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.roadside > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Roadside help</span>
                      <span style={{ color: T.orange }}>{currencySymbol}{extraCharges.roadside.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.lateReturn > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Late Return</span>
                      <span style={{ color: T.red }}>{currencySymbol}{extraCharges.lateReturn.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {extraCharges.extension > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Trip Extension ({extraCharges.breakdown?.extensionDaysUsed ?? "?"} of {extraCharges.breakdown?.extensionDaysApproved ?? "?"} day(s) used)</span>
                      <span style={{ color: T.orange }}>{currencySymbol}{extraCharges.extension.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {earlyCredit > 0 && (
                  <div style={{ marginBottom: "12px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span>Early Return Credit ({extraCharges.earlyReturnUnusedDays ?? extraCharges.breakdown?.earlyReturnUnusedDays ?? "?"} unused day(s), 50%)</span>
                      <span style={{ color: T.green }}>-{currencySymbol}{earlyCredit.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: "15px", paddingTop: "15px", borderTop: "2px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "18px", fontWeight: "800" }}>
                    <span style={{ color: T.cyan }}>Total Trip Cost</span>
                    <span style={{ color: T.green }}>{currencySymbol}{Math.max(0, (booking.totalDisplayed ?? booking.total ?? 0) + extraCharges.total - earlyCredit).toLocaleString()}</span>
                  </div>
                </div>
              </div>

              <div style={{
                background: "rgba(255,255,255,.03)",
                borderRadius: "10px",
                padding: "16px",
                marginBottom: "20px"
              }}>
                <h4 style={{ color: "#fff", marginBottom: "10px", fontSize: "14px" }}>Security Deposit</h4>
                <div style={{ fontSize: "13px", color: T.textSec }}>
                  <div>Deposit Collected: {currencySymbol}{depositAmount.toLocaleString()}</div>
                  <div>Deductions: {currencySymbol}{depositRelease.deductedAmount.toLocaleString()}</div>
                  <div style={{ marginTop: "8px", color: T.green, fontWeight: "600" }}>
                    To be Released: {currencySymbol}{depositRelease.releaseAmount.toLocaleString()}
                  </div>
                  {remainingBalanceDue > 0 && (
                    <div style={{ marginTop: "8px", color: T.red, fontWeight: "600" }}>
                      ⚠️ Extra charges exceed deposit — {currencySymbol}{remainingBalanceDue.toLocaleString()} still owed by customer
                    </div>
                  )}
                </div>
              </div>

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
                    cursor: "pointer"
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleCustomerApproval}
                  style={{
                    flex: 2,
                    padding: "12px",
                    background: `linear-gradient(135deg, ${T.green}, #16a34a)`,
                    border: "none",
                    borderRadius: "8px",
                    color: "#fff",
                    cursor: "pointer",
                    fontWeight: "600"
                  }}
                >
                  Get Customer Approval →
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: "64px", marginBottom: "20px" }}>📄</div>
              <h3 style={{ color: "#fff", marginBottom: "10px" }}>Generate Final Invoice</h3>
              <p style={{ color: T.textSec, marginBottom: "30px" }}>
                An invoice with all charges will be sent to {booking.userEmail}
              </p>

              <button
                onClick={handleSendInvoice}
                disabled={loading || invoiceSent}
                style={{
                  width: "100%",
                  padding: "14px",
                  background: loading || invoiceSent ? "rgba(255,255,255,.1)" : `linear-gradient(135deg, ${T.cyan}, #0400ff)`,
                  border: "none",
                  borderRadius: "10px",
                  color: "#fff",
                  cursor: loading || invoiceSent ? "not-allowed" : "pointer",
                  fontWeight: "600",
                  fontSize: "14px"
                }}
              >
                {loading ? "Sending..." : invoiceSent ? "✓ Invoice Sent" : "Send Invoice to Customer"}
              </button>

              {invoiceSent && (
                <button
                  onClick={() => setStep(3)}
                  style={{
                    marginTop: "15px",
                    padding: "10px",
                    background: "none",
                    border: "none",
                    color: T.cyan,
                    cursor: "pointer",
                    textDecoration: "underline"
                  }}
                >
                  Next →
                </button>
              )}
            </div>
          )}

          {step === 3 && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: "64px", marginBottom: "20px" }}>💰</div>
              <h3 style={{ color: "#fff", marginBottom: "10px" }}>Release Security Deposit</h3>
              <p style={{ color: T.textSec, marginBottom: "20px" }}>
                Amount to release: <strong style={{ color: T.green, fontSize: "24px" }}>{currencySymbol}{depositRelease.releaseAmount.toLocaleString()}</strong>
              </p>

              <div style={{
                background: "rgba(255,255,255,.03)",
                borderRadius: "10px",
                padding: "15px",
                marginBottom: "20px",
                textAlign: "left"
              }}>
                <p style={{ margin: "0 0 10px", color: T.textSec, fontSize: "13px" }}>
                  <strong>Deductions:</strong>
                </p>
                <ul style={{ margin: 0, color: T.textSec, fontSize: "12px" }}>
                  <li>Extra Charges{earlyCredit > 0 ? " (after early-return credit)" : ""}: {currencySymbol}{Math.min(netCharges, depositAmount).toLocaleString()}</li>
                  {earlyRefund > 0 && <li>Early-return refund added to the release: {currencySymbol}{earlyRefund.toLocaleString()}</li>}
                </ul>
              </div>

              {remainingBalanceDue > 0 && (
                <div style={{
                  background: `${T.red}15`,
                  border: `1px solid ${T.red}44`,
                  borderRadius: "10px",
                  padding: "15px",
                  marginBottom: "20px",
                  textAlign: "left"
                }}>
                  <p style={{ margin: "0 0 12px", color: T.red, fontSize: "13px", fontWeight: "600" }}>
                    ⚠️ Extra charges ({currencySymbol}{netCharges.toLocaleString()}) exceed the security deposit
                    ({currencySymbol}{depositAmount.toLocaleString()}). The customer owes
                    <strong> {currencySymbol}{remainingBalanceDue.toLocaleString()}</strong> beyond the deposit.
                  </p>
                  {/* FIX: this used to be plain warning text with no action
                      tied to it — the dealer could just click "Confirm
                      Deposit Release" below and the booking would close
                      with remainingBalanceDue silently recorded, whether or
                      not that money was actually ever collected. Now
                      requires an explicit confirmation that the balance was
                      physically received before the close button unlocks —
                      same pattern as the "payment received" gate in
                      HandoverConfirmation.jsx at pickup. */}
                  <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={balancePaymentConfirmed}
                      onChange={(e) => setBalancePaymentConfirmed(e.target.checked)}
                      style={{ width: "18px", height: "18px", cursor: "pointer" }}
                    />
                    <span style={{ fontSize: "12px", color: T.textSec }}>
                      I confirm the remaining {currencySymbol}{remainingBalanceDue.toLocaleString()} has been
                      received in full from the customer.
                    </span>
                  </label>
                </div>
              )}

              <button
                onClick={handleReleaseDeposit}
                disabled={loading || depositReleased || (remainingBalanceDue > 0 && !balancePaymentConfirmed)}
                style={{
                  width: "100%",
                  padding: "14px",
                  background: (loading || depositReleased || (remainingBalanceDue > 0 && !balancePaymentConfirmed)) ? "rgba(255,255,255,.1)" : `linear-gradient(135deg, ${T.green}, #16a34a)`,
                  border: "none",
                  borderRadius: "10px",
                  color: "#fff",
                  cursor: (loading || depositReleased || (remainingBalanceDue > 0 && !balancePaymentConfirmed)) ? "not-allowed" : "pointer",
                  fontWeight: "600",
                  fontSize: "14px"
                }}
              >
                {loading
                  ? "Processing..."
                  : depositReleased
                  ? "✓ Completed"
                  : remainingBalanceDue > 0
                  ? "Confirm Full Payment Received & Close Booking"
                  : "Confirm Deposit Release"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}