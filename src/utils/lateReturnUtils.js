// src/utils/lateReturnUtils.js
import { collection, query, where, getDocs } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { db } from "../firebase";
import { calculateLateReturnPenalty, resolveExpectedReturn } from "../config/paymentConfig";
import {
  deriveDailyRate,
  calculateExtensionCost,
  calculateNewDropoffDate,
  isExtensionValid,
  formatCurrency,
} from "./extensionCalculator";

// Re-export for convenience (other screens import these from here)
export { deriveDailyRate, calculateExtensionCost, calculateNewDropoffDate, isExtensionValid, formatCurrency };

/**
 * Statuses in which the customer still has the car and the return is not yet
 * confirmed. The server scheduler moves a trip past its drop-off time to
 * `return_pending`; `ongoing_trip` / legacy `active` are kept so a trip is not
 * missed during the (up to 15 minute) gap before the scheduler runs.
 */
export const LATE_WATCH_STATUSES = ["ongoing_trip", "active", "return_pending"];

// Same rule as the server: a date-only return date means the end of that day (India time).
const toDropoffDate = resolveExpectedReturn;

/**
 * Check whether a booking is past its return time.
 *
 * The fee is the ONE canonical late-fee formula (config/paymentConfig.js, also
 * used by the Cloud Function scheduler and the return inspection bill). It is
 * READ-ONLY information here: nothing in this file writes a penalty. The server
 * records it, and the return inspection settles the final amount.
 *
 * Money is canonical USD (daily rate = total / days, as the server computes it);
 * convert for display with useMoney().money().
 */
export const checkLateStatus = (booking, now = new Date()) => {
  const notLate = {
    isLate: false, delayHours: 0, inGrace: false, penaltyUsd: 0, dailyRateUsd: 0,
    fullDays: 0, extraHours: 0, tier: "none", recommendation: "", dropoffTime: null,
  };
  const dropoff = toDropoffDate(booking?.dropoffDate);
  if (!dropoff) return notLate;

  const elapsedMs = now.getTime() - dropoff.getTime();
  if (elapsedMs <= 0) return { ...notLate, dropoffTime: dropoff.toISOString() };

  const delayHours = elapsedMs / 3600000;
  const dailyRateUsd = (Number(booking.total) || 0) / (Number(booking.days) || 1);
  const fee = calculateLateReturnPenalty(dailyRateUsd, dropoff, now);

  let tier = "grace";
  let recommendation = "Within the grace period - no fee yet";
  if (fee.isLate) {
    if (delayHours <= 6) { tier = "moderate"; recommendation = "Contact the customer"; }
    else if (delayHours <= 24) { tier = "serious"; recommendation = "Contact the customer and confirm where the car is"; }
    else { tier = "critical"; recommendation = "Escalate to admin and hold the deposit"; }
  }

  return {
    isLate: true,
    delayHours: Math.round(delayHours * 10) / 10,
    inGrace: !fee.isLate,
    penaltyUsd: fee.penaltyAmount || 0,
    dailyRateUsd,
    fullDays: fee.fullDays || 0,
    extraHours: fee.extraHours || 0,
    tier,
    recommendation,
    dropoffTime: dropoff.toISOString(),
  };
};

/**
 * Kept so older screens that import it (PenaltyCalculator) still build. It now
 * uses the SAME formula as the server, so its numbers match real late fees.
 * Returns { penalty, percentage (of one day's rate), tier, recommendation, delayHours }.
 */
export const calculateLatePenalty = (delayHours, dailyRate) => {
  const fee = calculateLateReturnPenalty(dailyRate, new Date(0), new Date(delayHours * 3600000));
  const penalty = fee.penaltyAmount || 0;
  const info = checkLateStatus({ total: dailyRate, days: 1, dropoffDate: new Date(0).toISOString() }, new Date(delayHours * 3600000));
  return {
    penalty,
    percentage: dailyRate > 0 ? Math.round((penalty / dailyRate) * 100) : 0,
    tier: info.tier,
    recommendation: info.recommendation,
    delayHours: Math.round(delayHours * 10) / 10,
  };
};

/** Extension price helper (thin wrapper, kept for PenaltyCalculator). */
export const calculateExtensionCharge = (dailyRate, extraDays, isLateReturn = false) =>
  calculateExtensionCost(dailyRate, extraDays, isLateReturn);

/** Human-readable delay, e.g. "45 min", "5.5 h", "2 d 3 h". */
export const formatDelay = (hours) => {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `${Math.round(hours * 10) / 10} h`;
  const d = Math.floor(hours / 24);
  const h = Math.round(hours - d * 24);
  return h ? `${d} d ${h} h` : `${d} d`;
};

/**
 * Send a late-return reminder to the customer (email + bell notice). It runs on the server (sendLateReturnReminder),
 * which checks that the caller is this booking's dealer or an admin and that the trip is really late.
 * Returns { success: true, to } or { success: false, error } with a message that can be shown to the dealer.
 */
export const sendLateReturnNotification = async (booking) => {
  try {
    const res = await httpsCallable(getFunctions(), "sendLateReturnReminder")({ bookingId: booking.id });
    return { success: true, to: res.data && res.data.to };
  } catch (error) {
    console.error("Failed to send late return reminder:", error);
    const known = ["failed-precondition", "resource-exhausted", "permission-denied"].some((c) => String(error.code || "").endsWith(c));
    return { success: false, error: known ? error.message : "Could not send the reminder. Try again." };
  }
};

/**
 * RETIRED. This used to extend a late booking straight from the dealer's browser —
 * rewriting `days` and `total` and setting the legacy status "active", which the
 * status workflow no longer knows. Extensions are now requested by the customer and
 * decided by the dealer (auto-confirmed after 60 minutes) on the server.
 */
export const processAutoExtension = async () => ({
  success: false,
  error: "Automatic extensions are now handled by the server (customer request, dealer approval, 60-minute auto-confirm).",
});

/**
 * Ask for an extension. The server validates the trip, prices it, stores a pending
 * request (the dealer has 60 minutes to decide, then it is confirmed automatically)
 * and notifies the dealer. Returns the server's answer, or null on failure.
 */
export const createExtensionRequest = async (booking, requestedDays) => {
  try {
    const res = await httpsCallable(getFunctions(), "requestExtension")({ bookingId: booking.id, days: requestedDays });
    return res.data;
  } catch (error) {
    console.error("Error creating extension request:", error);
    return null;
  }
};

/**
 * Approve or reject a request. Runs on the server (decideExtension): it checks the
 * caller is this booking's dealer or an admin, re-checks the trip and that the car
 * is still free, applies the extension, and notifies the customer. Same signature
 * as before, so the dealer manager and the admin screen are unchanged.
 */
export const processExtensionRequest = async (requestId, action, _dealerId, notes = "") => {
  try {
    const res = await httpsCallable(getFunctions(), "decideExtension")({ requestId, action, notes });
    return { success: true, action, requestId, ...res.data };
  } catch (error) {
    console.error("Error processing extension request:", error);
    return { success: false, error: error.message };
  }
};

/**
 * Get all pending extension requests for a dealer
 */
export const getPendingExtensionRequests = async (dealerId) => {
  try {
    // Straight by dealerId (the only filter the security rules accept for a dealer).
    const snap = await getDocs(
      query(
        collection(db, "extensionRequests"),
        where("dealerId", "==", dealerId),
        where("status", "==", "pending")
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    console.error("Error fetching pending extension requests:", error);
    return [];
  }
};

/**
 * Get all late bookings for a dealer (current statuses, one-off read).
 */
export const getLateBookings = async (dealerId) => {
  try {
    const snapshot = await getDocs(
      query(
        collection(db, "bookings"),
        where("dealerId", "==", dealerId),
        where("status", "in", LATE_WATCH_STATUSES)
      )
    );
    const now = new Date();
    return snapshot.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((b) => !b.dropoffConfirmed)
      .map((b) => {
        const lateInfo = checkLateStatus(b, now);
        return { ...b, lateInfo: lateInfo.isLate ? lateInfo : null, delayHours: lateInfo.delayHours };
      })
      .filter((b) => b.lateInfo !== null)
      .sort((a, b) => b.delayHours - a.delayHours);
  } catch (error) {
    console.error("Error fetching late bookings:", error);
    return [];
  }
};