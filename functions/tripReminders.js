/* global module */
// functions/tripReminders.js
// The two customer reminders that the status sweep (every 15 minutes) sends on top of the existing "Trip Tomorrow" and
// "Pickup in 2 Hours" ones: (1) "Return due in about 3 hours", (2) "How was your trip?" 2 hours after the trip is completed.
// Pure logic (no Firebase), tested on its own. Each reminder is sent once: the booking keeps a flag.
const HOUR = 3600000;
const RETURN_REMINDER_HOURS = 3;
const REVIEW_REQUEST_DELAY_HOURS = 2;
const REVIEW_REQUEST_MAX_DAYS = 7; // after a week the request is no longer sent

const car = (b) => (b && b.carModel) || "your car";

// deadlineMs = when the car is due back (a date-only return date means 11:59 pm India time that day)
function returnReminderDue(booking, deadlineMs, nowMs) {
  if (!booking || booking.status !== "ongoing_trip" || !booking.userId || booking.returnReminderSent3h === true) return false;
  if (!Number.isFinite(deadlineMs)) return false;
  return nowMs >= deadlineMs - RETURN_REMINDER_HOURS * HOUR && nowMs < deadlineMs; // a trip already past its deadline gets the late-return flow instead
}

function returnReminderText(booking, deadlineMs) {
  const t = new Date(deadlineMs).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  return { title: "Return due in about 3 hours", body: `Please bring ${car(booking)} back to the dealer by ${t} (India time) to avoid a late fee.` };
}

// when the trip was completed (the status change writes timeline.completed as an ISO text; older data may hold a date object)
function completedMs(booking) {
  const v = booking && booking.timeline && booking.timeline.completed;
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function reviewRequestDue(booking, hasReview, nowMs) {
  if (!booking || booking.status !== "completed" || !booking.userId || hasReview) return false;
  if (booking.reviewRequestSent === true || booking.reviewRequestSkipped === true) return false;
  const done = completedMs(booking);
  if (done === null) return false;
  const age = nowMs - done;
  return age >= REVIEW_REQUEST_DELAY_HOURS * HOUR && age <= REVIEW_REQUEST_MAX_DAYS * 24 * HOUR;
}

function reviewRequestText(booking) {
  return { title: "How was your trip?", body: `How was ${car(booking)}? A quick review helps other customers and your dealer.` };
}

module.exports = { returnReminderDue, returnReminderText, reviewRequestDue, reviewRequestText, completedMs, REVIEW_REQUEST_MAX_DAYS };