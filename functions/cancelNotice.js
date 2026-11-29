// functions/cancelNotice.js
// The in-app notice (and so the push alert) a customer gets when a booking is cancelled by the dealer or by QuickWheels (the admin).
// Who cancelled is read from cancelledBy (written by the Dealer and Admin screens) and also from statusUpdatedBy.
// A customer's own cancel (cancelledBy "user") never produces this notice.

function cancelActor(b) {
  const x = b || {};
  if (x.cancelledBy === "user") return null;
  if (x.cancelledBy === "admin" || x.statusUpdatedBy === "admin") return "admin";
  if (x.cancelledBy === "dealer" || x.statusUpdatedBy === "dealer") return "dealer";
  return null;
}

// Returns { title, icon, color, message } or null when the customer should not get this notice.
function cancelNotice(after, car, paidOnline) {
  const actor = cancelActor(after);
  if (!actor) return null;
  const reason = actor === "admin" ? after.adminActionReason : after.dealerActionReason;
  const refund = paidOnline ? " You will get a full refund of your online payment." : "";
  const who = actor === "admin" ? "QuickWheels" : "the dealer";
  return {
    title: actor === "admin" ? "Booking cancelled by QuickWheels" : "Booking cancelled by the dealer",
    icon: "\u274C",
    color: "#ef4444",
    message: `Your ${car} booking was cancelled by ${who}${reason ? ` (reason: ${reason})` : ""}.${refund}`,
  };
}

module.exports = { cancelActor, cancelNotice };