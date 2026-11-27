// src/utils/bookingFlow.js
//
// SINGLE SOURCE OF TRUTH for the sequential dealer workflow.
//
// Everything that answers "what stage is this booking at?" or "what can the
// dealer do next?" comes from here, so DealerDashboard / Admin / Profile /
// modals never hard-code status strings or button rules of their own again
// (that duplication is what produced the two drifting status vocabularies).
//
// ── HOW TO CHANGE THE FLOW ───────────────────────────────────────────────
// • Rename a stage           → edit its `label` in STATUS_META (statusTransitions.js).
// • Add a stage              → add the status in statusTransitions.js (constant,
//                              STATUS_META, VALID_TRANSITIONS), then add it to
//                              PICKUP_STEPS / RETURN_STEPS and NEXT_ACTIONS below.
// • Change which button      → edit that stage's entry in NEXT_ACTIONS.
//   appears at a stage
// • Add a new button action  → add an entry in NEXT_ACTIONS, then handle its
//                              `key` in DealerDashboard's BookingCard (one switch).
// The UI never needs to change for renames or reordering.
// ─────────────────────────────────────────────────────────────────────────

import {
  BOOKING_STATUS as S,
  STATUS_META,
  normalizeBookingStatus,
} from "./statusTransitions";

export { normalizeBookingStatus };

// Ordered stages shown as progress on the booking card.
export const PICKUP_STEPS = [
  S.PICKUP_AWAITED,
  S.PICKED_UP,
  S.PICKUP_INSPECTED,
  S.PICKUP_VERIFIED,
  S.ONGOING_TRIP,
];

export const RETURN_STEPS = [
  S.DRIVER_ARRIVED,
  S.RETURN_INSPECTED,
  S.EXTRA_CHARGES,
  S.JOURNEY_COMPLETED,
];

export const FLOW_STEPS = [...PICKUP_STEPS, ...RETURN_STEPS];

/**
 * Action(s) the DEALER can take at each stage. `key` is what the UI switches
 * on; `label`/`icon`/`tone` are presentation only. Each stage exposes only
 * the NEXT step, which is what makes the flow sequential: nothing later is
 * reachable until the current step is done.
 *
 * tone: "primary" (advance the flow) | "danger" (exit the flow)
 */
export const NEXT_ACTIONS = {
  [S.CONFIRMED]: [{ key: "mark_picked_up", label: "Car Picked Up", icon: "🔑", tone: "primary" }],
  [S.UPCOMING_TRIP]: [{ key: "mark_picked_up", label: "Car Picked Up", icon: "🔑", tone: "primary" }],
  [S.PICKUP_AWAITED]: [
    { key: "mark_picked_up", label: "Car Picked Up", icon: "🔑", tone: "primary" },
    { key: "mark_no_show", label: "Mark No Show", icon: "👻", tone: "danger" },
  ],
  [S.PICKED_UP]: [{ key: "start_pickup_inspection", label: "Start Pickup Inspection", icon: "📸", tone: "primary" }],
  [S.PICKUP_INSPECTED]: [{ key: "verify_pickup", label: "Verify Customer & Handover", icon: "✍️", tone: "primary" }],
  [S.PICKUP_VERIFIED]: [{ key: "confirm_payment", label: "Confirm Payment Received", icon: "💵", tone: "primary" }],
  [S.ONGOING_TRIP]: [{ key: "mark_driver_arrived", label: "Driver Arrived Back", icon: "🏁", tone: "primary" }],
  [S.RETURN_PENDING]: [{ key: "mark_driver_arrived", label: "Driver Arrived Back", icon: "🏁", tone: "primary" }],
  [S.DRIVER_ARRIVED]: [{ key: "start_return_inspection", label: "Start Return Inspection", icon: "🔍", tone: "primary" }],
  [S.RETURN_INSPECTED]: [{ key: "review_charges", label: "Review Extra Charges", icon: "💰", tone: "primary" }],
  [S.EXTRA_CHARGES]: [{ key: "settle_and_close", label: "Collect Payment & Close", icon: "✅", tone: "primary" }],
};

/** Dealer actions available for a booking right now (legacy "active" aware). */
export function getNextActions(booking) {
  return NEXT_ACTIONS[normalizeBookingStatus(booking)] || [];
}

/**
 * Progress through the pickup→return pipeline, for a compact progress bar.
 * Returns { steps: [{status,label,done,current}], index } or null when the
 * booking isn't in the pipeline yet (pending/confirmed) or has exited it.
 */
export function getFlowProgress(booking) {
  const stage = normalizeBookingStatus(booking);
  // Pre-pickup states that can start the pipeline count as "waiting for pickup".
  const effective =
    stage === S.CONFIRMED || stage === S.UPCOMING_TRIP ? S.PICKUP_AWAITED : stage;
  // return_pending sits between ongoing_trip and driver_arrived.
  const idx = effective === S.RETURN_PENDING ? FLOW_STEPS.indexOf(S.ONGOING_TRIP) : FLOW_STEPS.indexOf(effective);
  if (idx === -1) return null;
  return {
    index: idx,
    steps: FLOW_STEPS.map((status, i) => ({
      status,
      label: STATUS_META[status]?.label || status,
      done: i < idx || (status === S.JOURNEY_COMPLETED && idx === i),
      current: i === idx,
    })),
  };
}

/**
 * Is there money the customer STILL owes beyond the security deposit?
 *
 * `remainingBalanceDue` is a historical figure ("this much exceeded the
 * deposit") that ReturnVerificationModal saves when the booking closes. The
 * dealer can only close after ticking "balance received in full", so the
 * figure is written already-settled. Live UI (booking cards) must therefore
 * show a red "still owed" warning only while it is genuinely unpaid; reports
 * and receipts keep showing the amount as a paid, historical line.
 *
 * Settled if ANY of: balanceSettled flag (new closes), or the booking is
 * already completed (bookings closed before the flag existed).
 */
export function hasOutstandingBalance(booking) {
  if (!(booking?.remainingBalanceDue > 0)) return false;
  if (booking.balanceSettled === true) return false;
  return normalizeBookingStatus(booking) !== S.JOURNEY_COMPLETED;
}

/** Where the customer has the car / trip is live (revenue, filters, counters). */
export { TRIP_IN_PROGRESS_STATUSES } from "./statusTransitions";

/**
 * Status styling in the { label, color, bg, border, glow } shape DealerDashboard
 * and Admin use for their local STATUS_MAP. Spread this FIRST so a dashboard's
 * own entries still win where they define a look, while any stage they don't
 * know about (all the new ones) gets a correct label/colour automatically.
 */
export const FLOW_STATUS_MAP = Object.fromEntries(
  Object.entries(STATUS_META).map(([status, m]) => [
    status,
    {
      label: m.label,
      color: m.color,
      bg: m.bg.replace(/0\.1\)$/, "0.08)"),
      border: m.border,
      glow: m.bg.replace(/0\.1\)$/, "0.15)"),
      icon: m.icon,
    },
  ]),
);

/** Same stages in the shape Profile.jsx's statusMap uses (icon is a function). */
export function toProfileStatusEntry(status) {
  const m = STATUS_META[status];
  return {
    label: m.label,
    color: m.color,
    bg: m.bg,
    border: m.border,
    icon: () => m.icon,
  };
}

/** Filter-dropdown options for the stages a dealer/admin can filter by. */
export const FLOW_FILTER_OPTIONS = FLOW_STEPS.map((status) => ({
  value: status,
  label: STATUS_META[status]?.label || status,
  icon: STATUS_META[status]?.icon || "",
}));