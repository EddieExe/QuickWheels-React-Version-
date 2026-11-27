// src/utils/notificationLinks.js
// Where a notification takes you when it is clicked (the bells inside the site). The same rules are used on the server for the
// browser push alerts: functions/notificationLinks.js. Keep the two in step.

const TRIP_TYPES = new Set([
  "trip_started", "trip_reminder", "pickup_reminder", "return_reminder", "extra_charges", "no_show_penalty",
  "sos_alert", "assistance_update", "assistance_requested", "extension_approved", "extension_requested", "weather_alert",
]);

/** Customer: a path on the site. */
export function customerLinkFor(n) {
  const id = n && n.bookingId;
  if (id && TRIP_TYPES.has(n.type)) return `/trip-dashboard/${encodeURIComponent(String(id))}`;
  if (id) return `/profile?tab=bookings&booking=${encodeURIComponent(String(id))}`;
  return "/profile?tab=notifications";
}

const DEALER_TABS = {
  extension_request: "extensionRequests",
  late_return: "lateReturns",
  late_return_alert: "lateReturns",
  return_due: "lateReturns",
  sos_alert: "assistance",
  breakdown_request: "assistance",
  review_received: "reviews",
  documents_verified: "documents",
  documents_under_verification: "documents",
  document_verified: "documents",
  document_rejected: "documents",
  commission_due: "commission",
  commission_settled: "commission",
};

/** Dealer: the DealerDashboard tab (its activeTab id) to open for a notice. */
export const dealerTabFor = (n) => (n && DEALER_TABS[n.type]) || "bookings";

const ADMIN_SCREENS = {
  dealer_document: { nav: "dealers", view: "documents" },
  new_booking: { nav: "bookings" },
  booking_event: { nav: "bookings" },
  review: { nav: "reviews" },
};

/**
 * Admin: a path like "/admin?nav=dealers&dealer=ID&view=documents" for an item of the admin bell.
 * Saved notices keep their real type in n.kind (n.type is "event" for every bell item); booking items have a bookingId.
 */
export function adminLinkFor(n) {
  const kind = (n && (n.kind || n.type)) || "";
  if (kind.startsWith("commission")) return "/admin?nav=dealers&open=commission";
  const s = ADMIN_SCREENS[kind] || (n && n.type === "extension" ? { nav: "bookings" } : n && n.bookingId ? { nav: "bookings" } : { nav: "overview" });
  const dealerId = n && n.metadata && n.metadata.dealerId;
  const booking = s.nav === "bookings" && n && n.bookingId ? `&booking=${encodeURIComponent(String(n.bookingId))}` : ""; // the screen scrolls to that booking
  return `/admin?nav=${s.nav}${dealerId ? `&dealer=${encodeURIComponent(String(dealerId))}` : ""}${s.view ? `&view=${s.view}` : ""}${booking}`;
}