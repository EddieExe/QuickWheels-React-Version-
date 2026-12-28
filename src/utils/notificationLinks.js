// src/utils/notificationLinks.js
// ONE place that decides which page a notification opens from the in-app bells (the website twin of
// functions/notificationLinks.js, which does the same for browser push messages: keep the two in step).
// Every link is a plain path on our own site.
//
//   customer -> /trip-dashboard/<id>  (trip things)   or  /profile?tab=bookings&booking=<id>   or  /profile?tab=notifications
//   dealer   -> a tab name of DealerDashboard.jsx (activeTab)
//   admin    -> /admin?nav=<screen>&dealer=<id>  (nav names of Admin.jsx)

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
  roadside_update: { nav: "emergency", etab: "roadside" }, // roadside help requests
};

const seg = (v) => encodeURIComponent(String(v || "").slice(0, 120));

export function customerLinkFor(n) {
  const id = n && n.bookingId;
  if (id && TRIP_TYPES.has(n.type)) return `/trip-dashboard/${seg(id)}`;
  if (id) return `/profile?tab=bookings&booking=${seg(id)}`;
  return "/profile?tab=notifications";
}

// The dealer screens switch tabs on the page, so the bell only needs the tab name.
export function dealerTabFor(n) {
  return (n && DEALER_TABS[n.type]) || "bookings";
}

export function dealerLinkFor(n) {
  const tab = dealerTabFor(n);
  const id = n && n.bookingId;
  return `/dealer?tab=${tab}${id && tab === "bookings" ? `&booking=${seg(id)}` : ""}`;
}

export function adminLinkFor(n) {
  // saved commission notices (written by the commission functions) open the Commission window
  if (n && typeof n.type === "string" && n.type.startsWith("commission")) return "/admin?nav=dealers&open=commission";
  const s = (n && ADMIN_SCREENS[n.type]) || { nav: "overview" };
  const dealerId = s.nav === "emergency" ? null : n && n.metadata && n.metadata.dealerId; // the Emergency page has no per-dealer view: "&dealer=" would open the dealer's info page instead
  const booking = s.nav === "bookings" && n && n.bookingId ? `&booking=${seg(n.bookingId)}` : ""; // the screen scrolls to that booking
  return `/admin?nav=${s.nav}${dealerId ? `&dealer=${seg(dealerId)}` : ""}${s.view ? `&view=${s.view}` : ""}${s.etab ? `&etab=${s.etab}` : ""}${booking}`;
}

// Same names as the server twin, in case a screen uses them.
export const customerLink = customerLinkFor;
export const dealerLink = dealerLinkFor;
export const adminLink = adminLinkFor;