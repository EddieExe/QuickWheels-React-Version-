/**
 * src/utils/bookingStatus.js
 * bookingStatus.js — Production Grade
 *
 * Fixes:
 * - transitionBookingStatus uses Firestore runTransaction for atomicity
 *   (prevents race conditions between scheduler + dealer app)
 * - confirmPickup no longer double-sets pickupConfirmed (switch-case handles it)
 * - applyLateReturnFee is a dedicated function (no longer a phantom status change)
 * - applyExtension updates dropoffDate so status lifecycle stays accurate
 * - All exported functions return consistent { success, error?, ...data } shape
 * - NO_SHOW and applyLateReturnFee now use the canonical percentage/
 *   multiplier-based formulas from paymentConfig.js (calculateNoShowPenalty /
 *   calculateLateReturnPenalty) instead of separate inline flat-rate math —
 *   this was previously a third, independent penalty calculation living
 *   alongside two others (index.js's backend copy, and paymentConfig.js's
 *   own unused formulas), all giving different numbers for the same event.
 */

import { db } from '../firebase';
import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  BOOKING_STATUS,
  STATUS_META,
  VALID_TRANSITIONS,
  isTerminalStatus,
  normalizeBookingStatus,
  parseBookingDate,
} from './statusTransitions';
import {
  calculateNoShowPenalty,
  calculateLateReturnPenalty,
} from '../config/paymentConfig';

// ── Core Transition (atomic) ────────────────────────────────
/**
 * Atomically read-validate-write a status transition.
 *
 * @param {string} bookingId
 * @param {string} newStatus
 * @param {{
 *   reason?: string,
 *   confirmedBy?: 'user'|'dealer'|'admin'|'system',
 *   additionalData?: object,
 * }} options
 */
export async function transitionBookingStatus(bookingId, newStatus, options = {}) {
  const { reason = '', confirmedBy = 'system', additionalData = {} } = options;

  try {
    const bookingRef = doc(db, 'bookings', bookingId);

    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(bookingRef);

      if (!snap.exists()) throw new Error('Booking not found');

      const booking = snap.data();
      // Legacy documents may still say "active" (the old dealer flow wrote it
      // for several different stages). Validate against the stage that
      // string actually represents, but keep the raw value for the audit trail.
      const currentStatus = normalizeBookingStatus(booking);
      const rawPreviousStatus = booking.status;

      // Guard: already terminal
      if (isTerminalStatus(currentStatus)) {
        throw new Error(`Booking is in terminal state: ${currentStatus}`);
      }

      // Guard: valid transition
      const allowed = VALID_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes(newStatus)) {
        throw new Error(
          `Invalid transition: "${currentStatus}" → "${newStatus}"`
        );
      }

      // Build update payload
      const now = new Date();
      const update = {
        status: newStatus,
        previousStatus: rawPreviousStatus,
        statusUpdatedAt: serverTimestamp(),
        statusUpdatedBy: confirmedBy,
        statusTransitionReason: reason,
        // Same per-status timestamp map the old updateBookingStatus() wrote,
        // so anything already reading booking.timeline.<status> keeps working.
        [`timeline.${newStatus}`]: now.toISOString(),
        ...additionalData,
      };

      // Status-specific fields
      switch (newStatus) {
        case BOOKING_STATUS.CONFIRMED:
          update.confirmedAt = now;
          break;

        case BOOKING_STATUS.UPCOMING_TRIP:
          update.upcomingNotifiedAt = now;
          break;

        case BOOKING_STATUS.PICKUP_AWAITED:
          update.pickupAwaitedAt = now;
          break;

        case BOOKING_STATUS.PICKED_UP:
          update.pickedUpAt = now;
          break;

        case BOOKING_STATUS.PICKUP_INSPECTED:
          update.pickupInspectedAt = now;
          break;

        case BOOKING_STATUS.PICKUP_VERIFIED:
          update.pickupVerifiedAt = now;
          break;

        case BOOKING_STATUS.ONGOING_TRIP:
          // Reached only after the base rental payment is confirmed
          // (PickupPaymentModal) — this is the moment the trip truly starts.
          update.pickupConfirmed = true;
          update.pickupConfirmedAt = now;
          update.activeFrom = now.toISOString();
          break;

        case BOOKING_STATUS.DRIVER_ARRIVED:
          update.driverArrivedAt = now;
          break;

        case BOOKING_STATUS.RETURN_INSPECTED:
          update.returnInspectedAt = now;
          break;

        case BOOKING_STATUS.EXTRA_CHARGES:
          update.extraChargesAt = now;
          break;

        case BOOKING_STATUS.RETURN_PENDING:
          update.returnPendingAt = now;
          break;

        case BOOKING_STATUS.JOURNEY_COMPLETED:
          update.dropoffConfirmed = true;
          update.dropoffConfirmedAt = now;
          update.completedAt = now;
          break;

        case BOOKING_STATUS.NO_SHOW: {
          // FIX: was a flat 50% of total, inline here and duplicated
          // (differently) in index.js and paymentConfig.js. Now the single
          // canonical formula — 20% of total, $20 minimum.
          const { penaltyAmount } = calculateNoShowPenalty(booking.total || 0);
          update.noShowAt = now;
          update.penaltyApplied = true;
          update.penaltyAmount = penaltyAmount;
          update.penaltyPercent = 20;
          break;
        }

        case BOOKING_STATUS.CANCELLED:
          update.cancelledAt = now;
          update.cancelledBy = confirmedBy;
          if (reason) update.cancelReason = reason;
          break;

        case BOOKING_STATUS.ON_HOLD:
          update.onHoldAt = now;
          update.onHoldReason = reason;
          break;
      }

      tx.update(bookingRef, update);

      // Audit trail: one statusHistory doc per transition (previously only
      // updateBookingStatus() wrote these, so scheduler/canonical transitions
      // left no history at all).
      tx.set(doc(db, 'bookings', bookingId, 'statusHistory', `${Date.now()}_${newStatus}`), {
        status: newStatus,
        previousStatus: rawPreviousStatus,
        timestamp: now.toISOString(),
        confirmedBy,
        reason,
      });

      // FIX: releases this booking's slot in /bookingAvailability (the
      // PII-free index bookingCreationService.js's conflict check and
      // Fleet.jsx's display badges read from — see bookingCreationService.js
      // for how the doc gets created) whenever a transition means the car
      // is no longer actually held: cancelled, rejected, journey completed,
      // or a no-show.
      //
      // FIX: REJECTED was previously missing from this set even though
      // isTerminalStatus() already treats it as terminal and
      // VALID_TRANSITIONS allows PENDING_APPROVAL/ON_HOLD → REJECTED — a
      // rejected booking never had a real reservation past the initial
      // request and should release its slot exactly like a cancellation
      // does. Added for correctness in case any caller routes a rejection
      // through this canonical function directly.
      //
      // KNOWN GAP: this only covers status changes that go through this
      // canonical transition function (the automation scheduler's path).
      // Admin.jsx and DealerDashboard.jsx's own direct updateDoc() actions
      // now separately release the slot too (see the FIX comments in
      // DealerDashboard.jsx's handleBookingAction and Admin.jsx's
      // handleAdminAction / bulk cancel) — Profile.jsx has not yet been
      // checked/patched for the same gap.
      const RELEASES_AVAILABILITY = new Set([
        BOOKING_STATUS.CANCELLED,
        BOOKING_STATUS.REJECTED,
        BOOKING_STATUS.JOURNEY_COMPLETED,
        BOOKING_STATUS.NO_SHOW,
      ]);
      if (RELEASES_AVAILABILITY.has(newStatus)) {
        tx.delete(doc(db, 'bookingAvailability', bookingId));
      }

      return {
        previousStatus: currentStatus,
        newStatus,
        bookingId,
        update,
      };
    });

    return { success: true, ...result };
  } catch (error) {
    console.error('[bookingStatus] transitionBookingStatus failed:', error.message);
    return { success: false, error: error.message };
  }
}

// ── Confirm Pickup ──────────────────────────────────────────
/**
 * Dealer confirms the customer has picked up the car.
 */
export async function confirmPickup(bookingId, dealerId) {
  return transitionBookingStatus(bookingId, BOOKING_STATUS.ONGOING_TRIP, {
    reason: 'Pickup confirmed by dealer',
    confirmedBy: 'dealer',
    additionalData: {
      pickupConfirmedByDealer: dealerId,
    },
  });
}

// ── Confirm Dropoff ─────────────────────────────────────────
/**
 * Dealer confirms the car has been returned.
 * Pass extraCharges > 0 if late return fees apply.
 */
export async function confirmDropoff(bookingId, dealerId, extraCharges = 0) {
  const additionalData = {
    dropoffConfirmedByDealer: dealerId,
  };

  if (extraCharges > 0) {
    additionalData.lateReturnFee = extraCharges;
    additionalData.lateReturnApplied = true;
  }

  return transitionBookingStatus(bookingId, BOOKING_STATUS.JOURNEY_COMPLETED, {
    reason: `Dropoff confirmed by dealer${extraCharges > 0 ? ' — late return fee applied' : ''}`,
    confirmedBy: 'dealer',
    additionalData,
  });
}

// ── Mark No-Show ────────────────────────────────────────────
export async function markAsNoShow(bookingId, confirmedBy = 'system') {
  return transitionBookingStatus(bookingId, BOOKING_STATUS.NO_SHOW, {
    reason: 'Customer did not appear within the pickup window',
    confirmedBy,
  });
}

// ── Cancel Booking ──────────────────────────────────────────
export async function cancelBooking(bookingId, cancelledBy, reason) {
  return transitionBookingStatus(bookingId, BOOKING_STATUS.CANCELLED, {
    reason: reason || 'Booking cancelled',
    confirmedBy: cancelledBy,
  });
}

// ── Apply Late Return Fee (side-effect, no status change) ───
/**
 * Called by the scheduler when a RETURN_PENDING booking goes past
 * 2 hours over its dropoff time WITHOUT the status changing.
 * Writes lateReturnNotified = true so the scheduler fires this once only.
 *
 * FIX: was a flat feePerHour x hoursLate (default $200/hour, no cap),
 * inline here and duplicated (differently) in index.js and
 * paymentConfig.js. Now uses the single canonical formula —
 * dailyRate x extraDays x 1.5, 2h grace, 7-day cap — based on the
 * booking's own daily rate rather than an arbitrary flat number.
 */
export async function applyLateReturnFee(bookingId) {
  try {
    const bookingRef = doc(db, 'bookings', bookingId);

    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(bookingRef);
      if (!snap.exists()) throw new Error('Booking not found');

      const booking = snap.data();
      if (booking.lateReturnNotified) {
        // Already applied — idempotency guard
        return { alreadyApplied: true };
      }

      const dropoff = parseBookingDate(booking.dropoffDate);
      if (!dropoff) throw new Error('No dropoff date on booking');

      const hoursLate = Math.max(
        1,
        Math.round((Date.now() - dropoff.getTime()) / 3600000)
      );

      const dailyRate = (booking.total || 0) / (booking.days || 1);
      const penaltyResult = calculateLateReturnPenalty(dailyRate, booking.dropoffDate, new Date());
      const fee = penaltyResult.isLate ? penaltyResult.penaltyAmount : 0;

      tx.update(bookingRef, {
        lateReturnNotified: true,
        lateReturnAt: serverTimestamp(),
        lateReturnHours: hoursLate,
        lateReturnFee: fee,
      });

      return { hoursLate, fee };
    });

    return { success: true, ...result };
  } catch (error) {
    console.error('[bookingStatus] applyLateReturnFee failed:', error.message);
    return { success: false, error: error.message };
  }
}

// Shift a stored drop-off value by whole days WITHOUT losing its time of day or
// its format. applyExtension() used to write toISOString().split('T')[0]
// (date only), which moved the return deadline to 00:00 of the new date — so
// every extended trip looked hours late on its own return day.
function shiftDropoff(original, shifted) {
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`;
  if (typeof original === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(original)) return ymd;
    const m = original.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/);
    if (m) {
      const hm = `${pad(shifted.getHours())}:${pad(shifted.getMinutes())}`;
      return `${ymd}T${hm}${m[1] ? `:${pad(shifted.getSeconds())}` : ''}`;
    }
  }
  return shifted.toISOString();
}

// ── Apply Trip Extension ────────────────────────────────────
/**
 * Extends the dropoff date so the status lifecycle (return reminder,
 * late fee timer) stays accurate after an extension is approved.
 *
 * @param {string} bookingId
 * @param {number} additionalDays
 * @param {number} additionalCost
 */
export async function applyExtension(bookingId, additionalDays, additionalCost = 0) {
  try {
    const bookingRef = doc(db, 'bookings', bookingId);

    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(bookingRef);
      if (!snap.exists()) throw new Error('Booking not found');

      const booking = snap.data();
      const currentDropoff = parseBookingDate(booking.dropoffDate);
      if (!currentDropoff) throw new Error('No dropoff date on booking');

      const newDropoff = new Date(
        currentDropoff.getTime() + additionalDays * 24 * 60 * 60 * 1000
      );

      tx.update(bookingRef, {
        dropoffDate: shiftDropoff(booking.dropoffDate, newDropoff),
        originalDropoffDate: booking.originalDropoffDate || booking.dropoffDate,
        extensionDays: (booking.extensionDays || 0) + additionalDays,
        extensionCost: (booking.extensionCost || 0) + additionalCost,
        extensionApprovedAt: serverTimestamp(),
        // Reset late-return flag so timer restarts from new date
        lateReturnNotified: false,
        lateReturnFee: null,
      });

      return {
        previousDropoff: currentDropoff.toISOString().split('T')[0],
        newDropoff: newDropoff.toISOString().split('T')[0],
        additionalDays,
        additionalCost,
      };
    });

    return { success: true, ...result };
  } catch (error) {
    console.error('[bookingStatus] applyExtension failed:', error.message);
    return { success: false, error: error.message };
  }
}

// ── Get Status Display ──────────────────────────────────────
export function getStatusDisplay(status) {
  return (
    STATUS_META[status] || {
      label: status?.replace(/_/g, ' ') || 'Unknown',
      icon: '❓',
      color: '#94a3b8',
      bg: 'rgba(148,163,184,0.1)',
      border: 'rgba(148,163,184,0.25)',
      description: '',
      phase: 'unknown',
      canAccessDashboard: false,
    }
  );
}