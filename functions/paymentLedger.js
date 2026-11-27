// functions/paymentLedger.js
//
// Admin-SDK port of createPaymentRecord() from src/utils/paymentLedger.js.
// The original uses the client Firestore SDK (firebase/firestore) and
// can't run inside Cloud Functions, which use firebase-admin — hence this
// separate copy. Keep the math in sync with src/config/paymentConfig.js by
// hand; functions/paymentConfig.js is a deliberate CommonJS twin of it for
// the same cross-runtime reason emailCore.js exists.
//
// Only createPaymentRecord (+ its read helper) is ported — that's the only
// piece the automated backend flow needs right now. markPaymentReceived /
// processRefund / payouts etc. stay admin-UI-only, client-SDK operations.

const { Timestamp } = require("firebase-admin/firestore");
const {
  calculatePaymentBreakdown,
  calculateNoShowPenalty,
  calculateLateReturnPenalty,
  PAYMENT_CONFIG,
} = require("./paymentConfig");
const { settlementFor, paidViaFor, nextCommissionNumber } = require("./commissionSettlement");

function generateInvoiceNumber() {
  const year = new Date().getFullYear();
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `${PAYMENT_CONFIG.INVOICE_PREFIX}-${year}-${rand}`;
}

async function getPaymentByBookingId(db, bookingDocId) {
  const snap = await db
    .collection("payments")
    .where("bookingDocId", "==", bookingDocId)
    .get();
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

// Mirrors src/utils/paymentLedger.js's createPaymentRecord() exactly,
// including its idempotency guard (checks for an existing payment doc by
// bookingDocId first) — that guard is what makes it safe to call this from
// BOTH the client scheduler and this backend without double-counting
// revenue if they race.
//
// This closes the gap where a booking auto-confirmed by the backend
// Cloud Function (i.e. no browser tab was open) never got a payment/
// commission ledger entry, because only the client-side scheduler was
// calling this before.
async function createPaymentRecord(db, booking, commissionRate) {
  const existing = await getPaymentByBookingId(db, booking.id);
  if (existing) return existing;

  if (commissionRate === undefined) {
    try {
      // The rate is a private dealer detail (dealers/{id}/private/profile); older records still have it in the public record.
      const dealerRef = db.collection("dealers").doc(booking.dealerId);
      const [pub, priv] = await Promise.all([dealerRef.get(), dealerRef.collection("private").doc("profile").get()]);
      const privRate = priv.exists ? priv.data().commissionRate : undefined;
      const pubRate = pub.exists ? pub.data().commissionRate : undefined;
      commissionRate = typeof privRate === "number" ? privRate : typeof pubRate === "number" ? pubRate : PAYMENT_CONFIG.DEFAULT_COMMISSION_RATE;
    } catch {
      commissionRate = PAYMENT_CONFIG.DEFAULT_COMMISSION_RATE;
    }
  }

  const breakdown = calculatePaymentBreakdown(booking.total, commissionRate);

  const paymentData = {
    bookingId: booking.bookingId || booking.id,
    bookingDocId: booking.id,
    userId: booking.userId,
    userEmail: booking.userEmail,
    dealerId: booking.dealerId,
    type: "booking",

    ...breakdown,
    currency: booking.currency || PAYMENT_CONFIG.CURRENCY_DEFAULT,
    currencySymbol: booking.currencySymbol || PAYMENT_CONFIG.CURRENCY_SYMBOL,
    // What the customer actually saw/agreed to at booking time, in their
    // currency, locked in on the booking itself (Payment.jsx sets these) so
    // it never drifts if exchange rates move before someone views this
    // later.
    displayAmount: booking.totalDisplayed ?? null,
    exchangeRateUsed: booking.exchangeRateAtBooking ?? null,

    status: "pending",
    paidAmount: 0,
    remainingAmount: breakdown.grossAmount,

    paymentMethod: null,
    transactionReference: "",

    gatewayProvider: null,
    gatewayPaymentId: null,
    gatewayOrderId: null,
    gatewaySignature: null,

    invoiceNumber: generateInvoiceNumber(),
    receiptGenerated: false,
    receiptUrl: null,

    dueDate: Timestamp.fromDate(new Date(booking.pickupDate || Date.now())),
    paidAt: null,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };

  const paymentRef = await db.collection("payments").add(paymentData);

  await db.collection("commissions").add({
    paymentId: paymentRef.id,
    bookingId: booking.bookingId || booking.id,
    bookingDocId: booking.id,
    dealerId: booking.dealerId,
    grossAmount: breakdown.grossAmount,
    commissionRate,
    commissionAmount: breakdown.platformFee,
    dealerEarning: breakdown.dealerEarning,
    status: "pending",
    settledAt: null,
    createdAt: Timestamp.now(),
  });

  return { paymentId: paymentRef.id, ...paymentData };
}

// <ledger-sync>
// ── Keeping the dealer ledger equal to the real revenue ──────────────────
// createPaymentRecord() writes the payments + commissions entries when a booking is confirmed,
// using booking.total at that moment. But the real money is only known at the END of the booking:
//   completed  -> total + extra charges - early-return credit (same number as src/utils/revenueUtils.js)
//   cancelled -> only the part of the online payment that was NOT refunded (the dealer keeps it);
//                nothing when the customer paid at pickup or was refunded 100%
//   no_show -> the penalty (20%) that is kept from the online payment; nothing if nothing was paid online
//   rejected -> no rental revenue, so nothing is owed to the dealer
// Without this, the "Pending Payouts" list paid dealers for bookings that were later cancelled and
// ignored extra charges. Only entries still "pending" are touched; anything already settled or paid
// is left exactly as it is. Safe to run twice (a finalized entry is skipped).
function cancellationFeeUsd(b) {
  if (!b || !["cancelled", "no_show"].includes(b.status)) return 0;
  const op = b.onlinePayment;
  if (!op || op.status !== "paid") return 0;
  const rate = Number(op.refund && op.refund.rate);
  if (!Number.isFinite(rate) || rate >= 1) return 0;
  return Math.max(0, (Number(b.total) || 0) * (1 - Math.max(0, rate)));
}

function finalRevenueUsd(b) {
  // A late cancel keeps part of the online payment (the refund tiers); that part is the dealer's.
  if (b.status === "cancelled" || b.status === "no_show") return cancellationFeeUsd(b);
  let usd = Number(b.total) || 0;
  const rate = Number(b.exchangeRateAtBooking) > 0 ? Number(b.exchangeRateAtBooking) : 1;
  const ec = b.extraCharges;
  const extras = typeof ec === "number" ? ec : Number(ec && ec.total);
  if (Number.isFinite(extras) && extras > 0) usd += extras / rate;
  const credit = Number(ec && ec.earlyReturnCredit);
  if (Number.isFinite(credit) && credit > 0) usd = Math.max(0, usd - credit / rate);
  return usd;
}

async function syncLedgerOnEnd(db, bookingDocId, booking, { dryRun = false } = {}) {
  const status = booking.status;
  const isEnd = status === "completed" || ["cancelled", "rejected", "no_show"].includes(status);
  if (!isEnd) return { changed: 0 };

  // Paid online and cancelled, but the refund has not been recorded yet: do not guess, leave the entries as they are.
  const op = booking.onlinePayment;
  if ((status === "cancelled" || status === "no_show") && op && op.status === "paid" && !Number.isFinite(Number(op.refund && op.refund.rate))) {
    return { changed: 0, skipped: "refund not recorded yet" };
  }

  const loadEntries = () => Promise.all([
    db.collection("commissions").where("bookingDocId", "==", bookingDocId).get(),
    db.collection("payments").where("bookingDocId", "==", bookingDocId).get(),
  ]);
  let [coms, pays] = await loadEntries();
  const now = Timestamp.now();
  const batch = db.batch();
  let changed = 0;
  const finalAmounts = new Map(); // final money of each commission entry, used for the settlement fields below

  const finalUsd = finalRevenueUsd(booking);

  // NEW: a booking that earned the dealer money but has NO ledger entries yet (the entries used to be created
  // only at auto-confirm, so bookings approved by hand never got any) gets its entries created here, and they
  // are then set to the final amount just below. Nothing is created for bookings that earned nothing
  // (rejected, cancelled with a full refund or paid at pickup, no-show with nothing paid online).
  const owesDealer = finalUsd > 0 && (status === "completed" || status === "cancelled" || status === "no_show");
  if (owesDealer && coms.empty && pays.empty) {
    if (dryRun) return { changed: 2, created: 2 };
    await createPaymentRecord(db, { ...booking, id: bookingDocId });
    [coms, pays] = await loadEntries();
  }
  if (status === "completed" || ((status === "cancelled" || status === "no_show") && finalUsd > 0)) {
    coms.docs.forEach((d) => {
      const x = d.data();
      if (x.status !== "pending" || x.finalizedAt) return;
      const b = calculatePaymentBreakdown(finalUsd, x.commissionRate ?? PAYMENT_CONFIG.DEFAULT_COMMISSION_RATE);
      batch.update(d.ref, {
        grossAmount: b.grossAmount,
        commissionAmount: b.platformFee,
        dealerEarning: b.dealerEarning,
        finalizedAt: now,
      });
      finalAmounts.set(d.id, { commissionAmount: b.platformFee, dealerEarning: b.dealerEarning });
      changed++;
    });
    pays.docs.forEach((d) => {
      const x = d.data();
      if (x.status !== "pending" || x.finalizedAt) return;
      const b = calculatePaymentBreakdown(finalUsd, x.commissionRate ?? PAYMENT_CONFIG.DEFAULT_COMMISSION_RATE);
      batch.update(d.ref, { ...b, remainingAmount: b.grossAmount, finalizedAt: now, updatedAt: now });
      changed++;
    });
  } else {
    coms.docs.forEach((d) => {
      if (d.data().status !== "pending") return;
      batch.update(d.ref, { status: "void", settlementStatus: "void", voidReason: status, voidedAt: now });
      changed++;
    });
    pays.docs.forEach((d) => {
      if (d.data().status !== "pending") return;
      batch.update(d.ref, { status: "void", voidReason: status, updatedAt: now });
      changed++;
    });
  }

  // Who owes whom: every live entry of a booking that earned money gets collectedBy / direction /
  // settlementStatus ("due") and a commission number. Entries that already have them are skipped.
  if (status === "completed" || ((status === "cancelled" || status === "no_show") && finalUsd > 0)) {
    for (const d of coms.docs) {
      const x = d.data();
      if (x.status !== "pending") continue;
      // new entries, and entries made under the earlier wrong model ("QuickWheels pays the dealer") that nobody has settled
      const needs = !x.settlementStatus
        || (x.direction === "platform_owes_dealer" && x.settlementStatus === "due")
        || (x.direction === "dealer_owes_platform" && x.settlementStatus === "due" && x.settlementAmountInr === undefined) // rupee amount added later
        || (x.direction === "dealer_owes_platform" && x.settlementStatus === "awaiting_confirmation"); // from the removed manual form: back to due
      if (!needs) continue;
      const amt = finalAmounts.get(d.id) || { commissionAmount: x.commissionAmount };
      const upd = { ...settlementFor(booking, amt), updatedAt: now };
      if (x.settlementStatus === "awaiting_confirmation") upd.settlement = null;
      if (!dryRun) upd.commissionNumber = x.commissionNumber || (await nextCommissionNumber(db));
      batch.update(d.ref, upd);
      changed++;
    }
    pays.docs.forEach((d) => {
      const x = d.data();
      if (x.status !== "pending" || (x.collectedBy === "dealer" && x.paidVia)) return;
      batch.update(d.ref, { collectedBy: "dealer", paidVia: paidViaFor(booking), updatedAt: now });
      changed++;
    });
  }
  if (changed > 0 && !dryRun) await batch.commit();
  return { changed };
}
// </ledger-sync>

module.exports = {
  syncLedgerOnEnd,
  finalRevenueUsd,
  createPaymentRecord,
  getPaymentByBookingId,
  createNoShowPenalty,
  createLateReturnPenalty,
};

// ─────────────────────────────────────────────────────────────────────────
// PENALTIES — admin-SDK port of createNoShowPenalty/createLateReturnPenalty
// from src/utils/paymentLedger.js. These write to /penalties, which was
// previously never populated by the automated flow — the scheduler set
// penaltyAmount/lateReturnFee directly on the booking doc but never created
// a matching /penalties record, so admin views backed by that collection
// (getPendingPenalties(), LateReturnMonitor.jsx, PenaltyCalculator.jsx)
// never saw anything. Now uses the SAME canonical formulas from
// paymentConfig.js that bookingStatus.js/index.js use to set the amount on
// the booking itself, so the two can't drift apart again.
// ─────────────────────────────────────────────────────────────────────────

async function createNoShowPenalty(db, booking) {
  const { penaltyAmount } = calculateNoShowPenalty(booking.total || 0);

  const penaltyRef = await db.collection("penalties").add({
    bookingId: booking.bookingId || booking.id,
    bookingDocId: booking.id,
    userId: booking.userId,
    userEmail: booking.userEmail,
    dealerId: booking.dealerId,
    type: "no_show",
    penaltyAmount,
    status: "pending",
    waiveReason: null,
    waivedBy: null,
    paymentId: null,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });

  return { penaltyId: penaltyRef.id, penaltyAmount };
}

async function createLateReturnPenalty(db, booking, actualReturnTime = new Date()) {
  const dailyRate = (booking.total || 0) / (booking.days || 1);
  const result = calculateLateReturnPenalty(dailyRate, booking.dropoffDate, actualReturnTime);

  if (!result.isLate) return null;

  const penaltyRef = await db.collection("penalties").add({
    bookingId: booking.bookingId || booking.id,
    bookingDocId: booking.id,
    userId: booking.userId,
    userEmail: booking.userEmail,
    dealerId: booking.dealerId,
    type: "late_return",
    penaltyAmount: result.penaltyAmount,
    extraDays: result.extraDays,
    dailyPenalty: result.dailyPenalty,
    status: "pending",
    waiveReason: null,
    waivedBy: null,
    paymentId: null,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });

  return { penaltyId: penaltyRef.id, ...result };
}