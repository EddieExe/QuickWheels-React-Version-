// functions/paymentConfig.js  (CommonJS twin of src/config/paymentConfig.js)
//
// Generated from the ES module version — imported by frontend code (Payment.jsx, bookingStatus.js,
// etc.) via `import { ... } from '../config/paymentConfig'`.
//
// A CommonJS twin of this file lives at functions/config/paymentConfig.js
// for Cloud Functions (require/module.exports) since Cloud Functions can't
// import an ES module written for the Vite/React frontend. Keep the two
// files' numbers in sync by hand if you ever change commission/GST/penalty
// rates — there's no automatic sync between them.

const PAYMENT_CONFIG = {
  DEFAULT_COMMISSION_RATE: 0.10,
  MIN_COMMISSION_RATE: 0.05,
  MAX_COMMISSION_RATE: 0.25,

  // GST: QuickWheels is not registered for GST yet (the company does not exist yet), so it charges NO GST on its commission and the
  // commission is shown exactly as it is. When it registers, set this to true. Then the breakdown shows the tax part of the commission,
  // and the GST wording on invoices and statements must be checked with an accountant first (see the GST question sheet).
  // Keep this value equal in functions/paymentConfig.js and src/config/paymentConfig.js.
  GST_REGISTERED: false,

  GST_RATE: 0.18,
  GST_COMPONENTS: {
    CGST: 0.09,
    SGST: 0.09,
    IGST: 0.18,
  },
  DEFAULT_GST_TYPE: "CGST_SGST",

  // Late return: after the grace period, each overdue hour costs this fraction
  // of the daily rate; a full overdue day costs LATE_RETURN_MULTIPLIER x the
  // daily rate. Partial-day lateness is capped at one such day, and the whole
  // penalty at MAX_PENALTY_DAYS of them. (Was: ANY lateness past grace billed
  // a whole 1.5x day — 2.5h late on a Rs 5,000/day car cost Rs 7,500.)
  LATE_RETURN_HOURLY_FRACTION: 0.10,
  LATE_RETURN_MULTIPLIER: 1.5,
  LATE_RETURN_GRACE_HOURS: 2,
  MAX_PENALTY_DAYS: 7,

  // Early return: share of a full unused day's price that is credited back.
  EARLY_RETURN_CREDIT_RATE: 0.5,

  NO_SHOW_PENALTY_RATE: 0.20,
  // FIX: was 200, written assuming grossAmount is INR (matches the old,
  // now-fixed CURRENCY_DEFAULT: "INR" below). grossAmount is always USD, so
  // a $200 minimum would swallow the 20% rate on most bookings. $20 sits at
  // a comparable order of magnitude for USD — keep in sync with
  // functions/config/paymentConfig.js if this changes.
  NO_SHOW_PENALTY_MIN: 20,

  EXTENSION_MULTIPLIER: 1.0,

  REFUND_RULES: {
    MORE_THAN_48H: 1.00,
    BETWEEN_24_48H: 0.75,
    BETWEEN_12_24H: 0.50,
    LESS_THAN_12H: 0.00,
  },

  INVOICE_PREFIX: "QW-INV",
  // FIX: was "INR"/"₹" in the original. Every figure calculatePaymentBreakdown
  // produces (grossAmount, platformFee, dealerEarning, etc.) is derived from
  // booking.total, which is always a USD number internally — CurrencyContext
  // treats USD as the rate=1 base and car prices are stored in USD. Defaulting
  // the ledger's currency LABEL to INR while the actual number is USD meant
  // any payment record missing an explicit booking.currency got mislabeled by
  // ~83x. This only changes the fallback used when booking.currency is unset —
  // Payment.jsx already sets it correctly on every booking created through the
  // normal flow, so this mainly guards against malformed/legacy data.
  CURRENCY_DEFAULT: "USD",
  CURRENCY_SYMBOL: "$",

  GATEWAY: {
    PROVIDER: null,
    LIVE_MODE: false,
  },
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function calculatePaymentBreakdown(
  grossAmount,
  commissionRate = PAYMENT_CONFIG.DEFAULT_COMMISSION_RATE,
  gstType = PAYMENT_CONFIG.DEFAULT_GST_TYPE,
) {
  const platformFee = grossAmount * commissionRate;
  const dealerEarning = grossAmount - platformFee;

  let taxBreakdown = {};
  let taxAmount = 0;

  if (PAYMENT_CONFIG.GST_REGISTERED !== true) {
    // not registered: no tax part (taxAmount stays 0, and the net revenue is the whole commission)
  } else if (gstType === "IGST") {
    taxAmount = platformFee * PAYMENT_CONFIG.GST_COMPONENTS.IGST;
    taxBreakdown = { IGST: taxAmount };
  } else {
    const cgst = platformFee * PAYMENT_CONFIG.GST_COMPONENTS.CGST;
    const sgst = platformFee * PAYMENT_CONFIG.GST_COMPONENTS.SGST;
    taxAmount = cgst + sgst;
    taxBreakdown = { CGST: cgst, SGST: sgst };
  }

  const netPlatformRevenue = platformFee - taxAmount;

  return {
    grossAmount: round2(grossAmount),
    commissionRate,
    platformFee: round2(platformFee),
    dealerEarning: round2(dealerEarning),
    taxAmount: round2(taxAmount),
    taxBreakdown: Object.fromEntries(
      Object.entries(taxBreakdown).map(([k, v]) => [k, round2(v)]),
    ),
    gstType,
    netPlatformRevenue: round2(netPlatformRevenue),
  };
}

function calculateRefundAmount(grossAmount, pickupDate, cancelledAt = new Date()) {
  const hoursUntilPickup = (new Date(pickupDate) - cancelledAt) / (1000 * 60 * 60);
  const rules = PAYMENT_CONFIG.REFUND_RULES;

  let refundRate;
  if (hoursUntilPickup >= 48) refundRate = rules.MORE_THAN_48H;
  else if (hoursUntilPickup >= 24) refundRate = rules.BETWEEN_24_48H;
  else if (hoursUntilPickup >= 12) refundRate = rules.BETWEEN_12_24H;
  else refundRate = rules.LESS_THAN_12H;

  return {
    refundRate,
    refundAmount: round2(grossAmount * refundRate),
    penaltyAmount: round2(grossAmount * (1 - refundRate)),
    hoursUntilPickup: Math.round(hoursUntilPickup),
  };
}

// A date-only return date (e.g. "2026-10-12") means "by the END of that day, India
// time (11:59:59 pm IST)". Anything with a time of day is used exactly as given.
// ONE rule for the server scheduler, the Late Returns screen and the return bill.
function resolveExpectedReturn(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
  if (typeof value === "object" && typeof value.seconds === "number") return new Date(value.seconds * 1000);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T23:59:59.999+05:30`);
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// This is the canonical late-return penalty formula, used by the backend
// statusScheduler (functions/index.js), applyLateReturnFee() in
// src/utils/bookingStatus.js AND the return inspection's bill
// (ReturnInspection.jsx), so the fee the customer is told about, the ledger
// entry and the final bill can never disagree.
//
//   overdue = actual - expected - grace
//   fee     = fullDays x (dailyRate x 1.5)
//           + min(remainingHours x dailyRate x 10%, dailyRate x 1.5)
//   capped at MAX_PENALTY_DAYS x (dailyRate x 1.5)
//
//   e.g. Rs 5,000/day:  2.5h late -> Rs 500 | 5h -> Rs 1,500 | 15h+ -> Rs 7,500
//                       (a day's cap) | 26h -> Rs 7,500 | 80h -> Rs 25,500
//
// extraDays keeps its old meaning (started days) for anything that reads it.
function calculateLateReturnPenalty(dailyRate, expectedReturn, actualReturn = new Date()) {
  const graceMs = PAYMENT_CONFIG.LATE_RETURN_GRACE_HOURS * 60 * 60 * 1000;
  const expected = resolveExpectedReturn(expectedReturn);
  if (!expected) return { isLate: false, extraDays: 0, fullDays: 0, extraHours: 0, penaltyAmount: 0 };
  const overdueMs = actualReturn - expected - graceMs;

  if (overdueMs <= 0) return { isLate: false, extraDays: 0, fullDays: 0, extraHours: 0, penaltyAmount: 0 };

  const maxDays = PAYMENT_CONFIG.MAX_PENALTY_DAYS;
  const dailyPenalty = dailyRate * PAYMENT_CONFIG.LATE_RETURN_MULTIPLIER;
  const overdueHours = overdueMs / (1000 * 60 * 60);

  const fullDays = Math.min(Math.floor(overdueHours / 24), maxDays);
  const extraHours = fullDays >= maxDays ? 0 : Math.ceil(overdueHours - fullDays * 24);
  const partial = Math.min(extraHours * dailyRate * PAYMENT_CONFIG.LATE_RETURN_HOURLY_FRACTION, dailyPenalty);
  const penaltyAmount = Math.min(fullDays * dailyPenalty + partial, maxDays * dailyPenalty);

  return {
    isLate: true,
    extraDays: fullDays + (extraHours > 0 ? 1 : 0),
    fullDays,
    extraHours,
    penaltyAmount: round2(penaltyAmount),
    dailyPenalty: round2(dailyPenalty),
  };
}

// Early return: the customer brings the car back BEFORE the original return date.
// Each FULL unused day is credited at EARLY_RETURN_CREDIT_RATE of that day's price.
// Only whole 24h blocks count, at least one day is always treated as used, and a
// trip extension never earns a credit (the original return date is what counts).
function calculateEarlyReturnCredit(dailyRate, bookedDays, originalReturn, actualReturn = new Date()) {
  const none = { unusedDays: 0, creditAmount: 0 };
  const expected = resolveExpectedReturn(originalReturn);
  const days = Number(bookedDays) || 0;
  if (!expected || !(dailyRate > 0) || days < 2) return none;
  const unusedDays = Math.min(Math.max(Math.floor((expected - actualReturn) / 86400000), 0), days - 1);
  if (unusedDays < 1) return none;
  return {
    unusedDays,
    creditAmount: round2(unusedDays * dailyRate * PAYMENT_CONFIG.EARLY_RETURN_CREDIT_RATE),
  };
}

// This is the canonical no-show penalty formula, called by
// transitionBookingStatus() in src/utils/bookingStatus.js when a booking
// moves to BOOKING_STATUS.NO_SHOW. It replaced two other competing inline
// flat-rate calculations (index.js's backend copy and an earlier version of
// bookingStatus.js) that gave different numbers for the same event.
function calculateNoShowPenalty(grossAmount) {
  const penalty = Math.max(
    grossAmount * PAYMENT_CONFIG.NO_SHOW_PENALTY_RATE,
    PAYMENT_CONFIG.NO_SHOW_PENALTY_MIN,
  );
  return { penaltyAmount: round2(penalty) };
}

module.exports = { PAYMENT_CONFIG, calculatePaymentBreakdown, calculateRefundAmount, calculateLateReturnPenalty, calculateNoShowPenalty, calculateEarlyReturnCredit, resolveExpectedReturn };