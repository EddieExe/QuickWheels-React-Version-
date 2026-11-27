// src/utils/commissionStatus.js
// Pure helpers for the dealer's commission screens (no React, no Firebase).
// MONEY MODEL: the dealer collects all customer money and, after a booking is completed, pays QuickWheels the
// commission through Razorpay. QuickWheels never pays the dealer.
export const COMMISSION_OVERDUE_DAYS = 7; // keep equal to functions/commissionSettlement.js
export const MAX_PAY_BATCH = 10; // the server accepts at most 10 bookings per payment

export function toDateLoose(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "object" && typeof v.seconds === "number") return new Date(v.seconds * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

// Shown: entries of the new model. Hidden: old entries without the new fields, void ones, and leftovers of an
// earlier wrong model (direction "platform_owes_dealer"; "Fix old payouts" on the admin screen repairs those).
export function isLiveEntry(c) {
  return !!c && !!c.settlementStatus && c.settlementStatus !== "void" && c.direction === "dealer_owes_platform";
}

// "awaiting_confirmation" is left over from a removed manual form: it counts as still due.
export function isSettled(c) {
  return isLiveEntry(c) && c.settlementStatus === "settled";
}
export function isDue(c) {
  return isLiveEntry(c) && !isSettled(c);
}

export function daysOpen(c, nowMs = Date.now()) {
  const d = toDateLoose(c.finalizedAt) || toDateLoose(c.createdAt);
  return d ? Math.floor((nowMs - d.getTime()) / 86400000) : 0;
}
export function isOverdue(c, nowMs = Date.now()) {
  return isDue(c) && daysOpen(c, nowMs) >= COMMISSION_OVERDUE_DAYS;
}

// Rupee amount that will be charged. null = this booking was not in rupees (cannot be paid online).
// undefined = not stored yet; the server works it out when the dealer pays.
export function inrOf(c) {
  return c.settlementAmountInr === undefined ? undefined : c.settlementAmountInr === null ? null : Number(c.settlementAmountInr);
}
// Payable online only when the rupee amount is known. Entries without one (old or non-rupee bookings) are
// shown, but not offered for payment: the admin records those with "Record payment received".
export function canPay(c) {
  const r = inrOf(c);
  return isDue(c) && typeof r === "number" && r > 0;
}
export function cannotPayOnline(c) {
  return isDue(c) && !canPay(c);
}

// Same test as the server's repair (functions/paymentLedger.js): which entries "Fix old payouts" would change.
export function needsRepair(c) {
  if (!c || c.status !== "pending" || c.settlementStatus === "void") return false;
  if (!c.settlementStatus) return true;
  if (c.direction === "platform_owes_dealer") return c.settlementStatus === "due";
  return c.direction === "dealer_owes_platform" && (c.settlementStatus === "awaiting_confirmation" || (c.settlementStatus === "due" && c.settlementAmountInr === undefined));
}

export const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// usdText = the USD amount already formatted in the dealer's currency (used only when there is no rupee amount)
export function amountText(c, usdText) {
  const r = inrOf(c);
  return typeof r === "number" && r > 0 ? rupees(r) : `≈ ${usdText}`; // no locked rupee amount: only an estimate
}

export function tagFor(c, usdText, nowMs = Date.now()) {
  if (!isLiveEntry(c)) return null;
  const amt = amountText(c, usdText);
  if (isSettled(c)) {
    const ref = c.settlement && c.settlement.reference ? ` (payment ${c.settlement.reference})` : "";
    return { key: "settled", color: "#22c55e", label: `Commission paid${ref}` };
  }
  if (isOverdue(c, nowMs)) return { key: "overdue", color: "#ef4444", label: `Commission overdue ${amt} · ${daysOpen(c, nowMs)} days` };
  return { key: "due", color: "#f59e0b", label: `Commission due ${amt}` };
}

// The entries to pay together: oldest first, only those that can be paid online, at most MAX_PAY_BATCH.
export function payBatch(list) {
  return (list || [])
    .filter(canPay)
    .sort((a, b) => (toDateLoose(a.finalizedAt || a.createdAt)?.getTime() || 0) - (toDateLoose(b.finalizedAt || b.createdAt)?.getTime() || 0))
    .slice(0, MAX_PAY_BATCH);
}

export function summarize(list, nowMs = Date.now()) {
  const s = { dueCount: 0, overdueCount: 0, dueInr: 0, dueUsd: 0, dueWithoutInr: 0, paidCount: 0, paidInr: 0 };
  (list || []).filter(isLiveEntry).forEach((c) => {
    const r = inrOf(c);
    if (isSettled(c)) { s.paidCount++; if (typeof r === "number") s.paidInr += r; return; }
    s.dueCount++;
    s.dueUsd += Number(c.settlementAmount) || 0;
    if (isOverdue(c, nowMs)) s.overdueCount++;
    if (typeof r === "number") s.dueInr += r; else s.dueWithoutInr++;
  });
  return s;
}