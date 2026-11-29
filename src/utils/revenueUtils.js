// src/utils/revenueUtils.js
//
// ONE definition of "revenue" for every dealer screen.
//
//   A booking counts as revenue once the customer has the car AND the base rental
//   payment is marked received (status ongoing_trip or any later stage, up to and
//   including completed). Cancelled, rejected, no-show, on-hold and not-yet-picked-up
//   bookings never count.
//
//   Amount (canonical USD):
//     booking.total                      from the moment it counts
//     - early-return credit              (money given back), only once completed
//     + extra charges at the return      only once the trip is completed
//       (extension days, late fee, damage, cleaning, fuel, extra km - they are saved
//        in the booking's own currency, so they are converted back with the rate
//        locked at booking time)
//
//   Date: when the car was picked up (falls back to the pickup date, then the
//   booking date), so revenue lands in the period the trip actually started.
import { normalizeBookingStatus } from "./statusTransitions";

export const REVENUE_STATUSES = [
  "ongoing_trip",
  "return_pending",
  "driver_arrived",
  "return_inspected",
  "extra_charges",
  "completed",
];

// A customer who cancels late is refunded only part of what they paid online (the refund tiers).
// The part that is kept belongs to the dealer, so it counts as revenue for that cancelled booking.
// Nothing is kept when the customer paid at pickup, when the refund was 100%, or when the dealer or
// QuickWheels cancelled (those are always refunded in full).
export function cancellationFeeUsd(booking) {
  if (!booking || (booking.status !== "cancelled" && booking.status !== "no_show")) return 0;
  const op = booking.onlinePayment;
  if (!op || op.status !== "paid") return 0;
  const rate = Number(op.refund && op.refund.rate);
  if (!Number.isFinite(rate) || rate >= 1) return 0;
  return Math.max(0, (Number(booking.total) || 0) * (1 - Math.max(0, rate)));
}

export function isRevenueBooking(booking) {
  return !!booking && (REVENUE_STATUSES.includes(normalizeBookingStatus(booking)) || cancellationFeeUsd(booking) > 0);
}

function extraChargesInBookingCurrency(booking) {
  const ec = booking?.extraCharges;
  const n = typeof ec === "number" ? ec : Number(ec?.total);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Revenue of one booking in USD (0 when it does not count yet). */
export function bookingRevenueUsd(booking) {
  if (!isRevenueBooking(booking)) return 0;
  if (booking.status === "cancelled" || booking.status === "no_show") return cancellationFeeUsd(booking);
  let usd = Number(booking.total) || 0;
  if (normalizeBookingStatus(booking) === "completed") {
    const extras = extraChargesInBookingCurrency(booking);
    if (extras > 0) {
      const rate = Number(booking.exchangeRateAtBooking) > 0 ? Number(booking.exchangeRateAtBooking) : 1;
      usd += extras / rate;
    }
    // Early-return credit is money given back, so it comes off the revenue.
    const credit = Number(booking.extraCharges?.earlyReturnCredit);
    if (Number.isFinite(credit) && credit > 0) {
      const rate = Number(booking.exchangeRateAtBooking) > 0 ? Number(booking.exchangeRateAtBooking) : 1;
      usd = Math.max(0, usd - credit / rate);
    }
  }
  return usd;
}

function toDateLoose(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
  if (typeof value === "object" && typeof value.seconds === "number") return new Date(value.seconds * 1000);
  if (typeof value === "string") {
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "number") return new Date(value);
  return null;
}

/** The date a booking's revenue belongs to (local time), or null. */
export function revenueDate(booking) {
  return (
    toDateLoose(booking?.pickedUpAt) ||
    toDateLoose(booking?.pickupConfirmedAt) ||
    toDateLoose(booking?.activeFrom) ||
    toDateLoose(booking?.pickupDate) ||
    toDateLoose(booking?.createdAt)
  );
}

/** Total revenue (USD) of the bookings that count. */
export function sumRevenueUsd(bookings) {
  return (bookings || []).reduce((s, b) => s + bookingRevenueUsd(b), 0);
}

/** Number of bookings that count. */
export function countRevenueBookings(bookings) {
  return (bookings || []).filter(isRevenueBooking).length;
}