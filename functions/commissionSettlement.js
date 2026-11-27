/* global module */
// functions/commissionSettlement.js
// Pure rules for the commission on each booking (no Firebase here, so it can be tested alone).
// MONEY MODEL: the DEALER collects all customer money (online through the booking page, or cash at pickup) and
// handles every extra charge. QuickWheels never pays the dealer. When the booking is completed the dealer owes
// QuickWheels the commission (default 10%). `paidVia` ("online" | "pickup") is only information.
// settlementStatus: due -> awaiting_confirmation -> settled (or void). The old `status` field keeps working.

const COMMISSION_OVERDUE_DAYS = 7; // a commission counts as overdue after this many days (assumed; change here)
const SETTLE_METHODS = ["upi", "bank_transfer", "cash"];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function paidViaFor(booking) {
  const op = booking && booking.onlinePayment;
  return op && op.status === "paid" ? "online" : "pickup";
}

// The commission is paid through Razorpay in rupees. Money is stored in USD; the rupee amount uses the rate that was
// locked when the customer booked, so it never changes between screens. Only rupee bookings can be paid this way.
function inrAmountFor(booking, usd) {
  const rate = Number(booking && booking.exchangeRateAtBooking);
  if (!booking || booking.currency !== "INR" || !(rate > 20)) return null;
  const v = round2((Number(usd) || 0) * rate);
  return v > 0 ? v : null;
}

// amt = { commissionAmount } in USD (canonical)
function settlementFor(booking, amt) {
  return {
    collectedBy: "dealer",
    direction: "dealer_owes_platform",
    paidVia: paidViaFor(booking),
    settlementStatus: "due",
    settlementAmount: round2(amt.commissionAmount),
    settlementAmountInr: inrAmountFor(booking, amt.commissionAmount),
  };
}

// QW-COM-2026-00001 (one counter per year, inside a transaction so two entries never share a number)
async function nextCommissionNumber(db) {
  const year = new Date().getFullYear();
  const ref = db.collection("counters").doc(`commission_${year}`);
  const n = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = (snap.exists ? Number(snap.data().last) || 0 : 0) + 1;
    tx.set(ref, { last: next });
    return next;
  });
  return `QW-COM-${year}-${String(n).padStart(5, "0")}`;
}

function cleanReference(v) {
  const s = String(v == null ? "" : v).trim();
  return /^[A-Za-z0-9\-_/]{6,40}$/.test(s) ? s : null;
}

function text(v, max) {
  return String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,31}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACC_RE = /^\d{9,18}$/;

function cleanBankFields(d) {
  const o = d || {};
  const upiId = text(o.upiId, 80);
  const accountNumber = text(o.accountNumber, 30).replace(/\s+/g, "");
  const ifsc = text(o.ifsc, 20).toUpperCase();
  if (upiId && !UPI_RE.test(upiId)) return { ok: false, message: "The UPI ID looks wrong. Example: name@bank" };
  if (accountNumber && !ACC_RE.test(accountNumber)) return { ok: false, message: "The account number must be 9 to 18 digits." };
  if (ifsc && !IFSC_RE.test(ifsc)) return { ok: false, message: "The IFSC code looks wrong. Example: HDFC0001234" };
  if (!upiId && !(accountNumber && ifsc)) return { ok: false, message: "Give a UPI ID, or an account number with its IFSC code." };
  return { ok: true, value: { upiId, accountName: text(o.accountName, 80), bankName: text(o.bankName, 80), accountNumber, ifsc } };
}

// Where dealers pay their commission (admin only writes it)
function cleanPlatformDetails(d) {
  const r = cleanBankFields(d);
  if (!r.ok) return r;
  const qrUrl = text(d && d.qrUrl, 500);
  if (qrUrl && !/^https:\/\/\S{5,}$/.test(qrUrl)) return { ok: false, message: "The QR image link must start with https://" };
  return { ok: true, value: { ...r.value, qrUrl, note: text(d && d.note, 200) } };
}

// Where customers pay the dealer (the dealer writes it in their profile)
function cleanDealerPaymentDetails(d) {
  return cleanBankFields(d);
}

module.exports = {
  COMMISSION_OVERDUE_DAYS, SETTLE_METHODS, paidViaFor, inrAmountFor, settlementFor, nextCommissionNumber,
  cleanReference, cleanPlatformDetails, cleanDealerPaymentDetails,
};