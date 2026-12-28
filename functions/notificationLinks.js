// functions/notificationLinks.js
// ONE place that decides which page a notification opens (used by the browser push messages, and by the screens in
// the same way). Every link is a plain path on our own site, so it is safe to put in a push message.
// The old "link" / "actionUrl" values saved in the notices are not used: they are empty or point to pages that
// do not exist (for example /dealer/extension-requests).
//
//   customer -> /trip-dashboard/<id>  (trip things)   or  /profile?tab=bookings&booking=<id>   or  /profile?tab=notifications
//   dealer   -> /dealer?tab=<tab>&booking=<id>
//   admin    -> /admin?nav=<screen>&dealer=<id>
// The tab / nav names below are the real ones used by DealerDashboard.jsx (activeTab) and Admin.jsx (activeNav).
// The same rules for the in-app bells are in src/utils/notificationLinks.js: keep the two in step.

const TRIP_TYPES = new Set([
  "trip_started", "trip_reminder", "pickup_reminder", "return_reminder", "extra_charges", "no_show_penalty",
  "sos_alert", "assistance_update", "assistance_requested", "extension_approved", "extension_requested", "weather_alert",
]);

const DEALER_TABS = {
  extension_request: "extensionRequests",
  late_return: "lateReturns",
  late_return_alert: "lateReturns",
  return_due: "lateReturns",
  sos_alert: "assistance",
  breakdown_request: "assistance",
  roadside_update: "assistance",
  review_received: "reviews",
  documents_verified: "documents",
  documents_under_verification: "documents",
  document_verified: "documents",
  document_rejected: "documents",
  commission_due: "commission",
  commission_settled: "commission",
};

const ADMIN_SCREENS = {
  dealer_document: { nav: "dealers", view: "documents" },
  new_booking: { nav: "bookings" },
  booking_event: { nav: "bookings" },
  review: { nav: "reviews" },
  sos_alert: { nav: "emergency" },
  extension_requested: { nav: "emergency" },
  breakdown_request: { nav: "emergency", etab: "roadside" },
  roadside_update: { nav: "emergency", etab: "roadside" }, // roadside help requests (see roadsideRequests.js)
};

const seg = (v) => encodeURIComponent(String(v || "").slice(0, 120));

function customerLink(n) {
  const id = n && n.bookingId;
  if (id && TRIP_TYPES.has(n.type)) return `/trip-dashboard/${seg(id)}`;
  if (id) return `/profile?tab=bookings&booking=${seg(id)}`;
  return "/profile?tab=notifications";
}

function dealerLink(n) {
  const tab = (n && DEALER_TABS[n.type]) || "bookings";
  const id = n && n.bookingId;
  return `/dealer?tab=${tab}${id && tab === "bookings" ? `&booking=${seg(id)}` : ""}`;
}

function adminLink(n) {
  // saved commission notices (written by the commission functions) open the Commission window
  if (n && typeof n.type === "string" && n.type.startsWith("commission")) return "/admin?nav=dealers&open=commission";
  const s = (n && ADMIN_SCREENS[n.type]) || { nav: "overview" };
  const dealerId = s.nav === "emergency" ? null : n && n.metadata && n.metadata.dealerId; // the Emergency page has no per-dealer view: "&dealer=" would open the dealer's info page instead
  const booking = s.nav === "bookings" && n && n.bookingId ? `&booking=${seg(n.bookingId)}` : ""; // the screen scrolls to that booking
  return `/admin?nav=${s.nav}${dealerId ? `&dealer=${seg(dealerId)}` : ""}${s.view ? `&view=${s.view}` : ""}${s.etab ? `&etab=${s.etab}` : ""}${booking}`;
}

module.exports = { customerLink, dealerLink, adminLink };