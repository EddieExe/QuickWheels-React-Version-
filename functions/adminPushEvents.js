// functions/adminPushEvents.js
// What the ADMIN is told about by browser push when a booking is created or changes. It mirrors the events the Admin screen's
// bell builds from live data (adminEventsFor in Admin.jsx), because that bell only works while the Admin page is open.
// The five small inspection steps (pickup_awaited, pickup_inspected, pickup_verified, driver_arrived, return_inspected) are left
// out of push on purpose: they would be 5 extra alerts per booking. Add them here if you want them.

const who = (b) => b.userName || b.userEmail || "A customer";
const car = (b) => b.carModel || "a car";
const paid = (b) => !!(b.onlinePayment && b.onlinePayment.status === "paid");
const refundState = (b) => (b.onlinePayment && b.onlinePayment.refund && b.onlinePayment.refund.status) || "";

const STATUS_EVENTS = {
  cancelled: (b) => ["Booking cancelled", `${who(b)} - ${car(b)} (pickup ${b.pickupDate || "?"})`],
  no_show: (b) => ["No-show", `${who(b)} did not collect ${car(b)}; penalty applied`],
  rejected: (b) => ["Booking declined", `A dealer declined ${who(b)}'s booking of ${car(b)}`],
  completed: (b) => ["Trip completed", `${who(b)} - ${car(b)}`],
  confirmed: (b) => ["Booking approved", `${who(b)} - ${car(b)}`],
  picked_up: (b) => ["Car picked up", `${who(b)} - ${car(b)}`],
  ongoing_trip: (b) => ["Trip started", `${who(b)} - ${car(b)}`],
  return_pending: (b) => ["Return due", `${car(b)} is due back from ${who(b)}`],
  extra_charges: (b) => ["Extra charges recorded", `${who(b)} - ${car(b)}`],
  on_hold: (b) => ["Booking on hold", `${who(b)} - ${car(b)}`],
};

// before = null when the booking was just created.  Returns [{ type, title, body }]
function adminBookingEvents(before, after) {
  const b = after || {};
  const out = [];
  // cat = the admin's notification group (bookings | money | documents | emergencies); must = true means preferences never silence it
  const add = (type, title, body, cat = "bookings", must = false) => out.push({ type, title, body, cat, must });
  if (!before) {
    add("new_booking", "New booking", `${who(b)} booked ${car(b)}${b.pickupDate ? `, pickup ${b.pickupDate}` : ""}`);
    return out;
  }
  if (b.status !== before.status && STATUS_EVENTS[b.status]) {
    const [title, body] = STATUS_EVENTS[b.status](b);
    add("booking_event", title, body, b.status === "extra_charges" ? "money" : "bookings");
  }
  if (b.extensionDays > (before.extensionDays || 0)) {
    add("booking_event", "Trip extended", `${who(b)} extended ${car(b)} by ${b.extensionDays - (before.extensionDays || 0)} day(s)`);
  }
  if (paid(b) && !paid(before)) {
    const amt = Number(b.onlinePayment.paidAmount) || 0;
    add("booking_event", "Online payment received", `${who(b)} paid ${b.currencySymbol || "$"}${amt.toLocaleString("en-IN")} for ${car(b)}`, "money");
  }
  if (refundState(b) !== refundState(before)) {
    if (refundState(b) === "initiated") {
      const amt = Number(b.onlinePayment.refund.amount) || 0;
      add("booking_event", "Refund initiated", `${b.currencySymbol || "$"}${amt.toLocaleString("en-IN")} refunded to ${who(b)} (${car(b)})`, "money");
    } else if (refundState(b) === "failed") {
      add("booking_event", "Refund failed - action needed", `The automatic refund for ${who(b)} (${car(b)}) did not go through. Refund it manually in the Razorpay Dashboard.`, "money", true);
    }
  }
  if (b.lateReturnNotified && !before.lateReturnNotified) add("booking_event", "Late return", `${car(b)} is overdue - ${who(b)}`);
  return out;
}

function adminReviewEvent(r) {
  const x = r || {};
  return { type: "review", title: "New review", body: `${x.userName || "A customer"} rated ${x.carModel || "a trip"} ${x.rating}/5`, cat: "bookings", must: false };
}

module.exports = { adminBookingEvents, adminReviewEvent };