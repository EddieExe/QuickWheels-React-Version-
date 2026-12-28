// src/utils/notificationCategories.js
// The names shown on the Profile > Notifications screen. The category keys must match functions/notificationCategories.js
// (the server decides what is sent; this file only gives the switches their labels).

export const PREF_SECTIONS = {
  customer: {
    title: "As a customer",
    cats: [
      ["booking", "Booking updates", "Approved, declined, cancelled, completed"],
      ["trips", "Trip reminders", "Pickup, return, trip started, weather"],
      ["payments", "Payments and refunds", "Payments, refunds, extra charges"],
      ["other", "Offers and other", "Everything else we send"],
    ],
  },
  dealer: {
    title: "As a dealer",
    cats: [
      ["bookings", "New bookings", "New and changed bookings"],
      ["cancellations", "Cancellations", "A customer cancelled"],
      ["extensions", "Extensions and late returns", "Extension requests, late and due returns"],
      ["documents", "Documents and commission", "Document decisions, commission notices"],
      ["reviews", "Reviews", "A customer left a review"],
      ["roadside", "Roadside help updates", "Customer answers and charges. New and unanswered requests always alert you"],
    ],
  },
  admin: {
    title: "As admin",
    cats: [
      ["bookings", "Bookings and reviews", "New bookings, status changes, reviews"],
      ["money", "Money", "Payments, refunds, commission"],
      ["documents", "Documents", "Dealer documents uploaded"],
      ["emergencies", "Emergencies", "SOS and breakdown alerts"],
      ["digest", "Daily summary", "One summary every morning at 9"],
      ["roadside", "Roadside help updates", "Progress of roadside requests. New, unanswered and disputed ones always alert you"],
    ],
  },
};

export const MUST_TEXT = "SOS, breakdown, no-show penalty, refund failed and document rejected alerts always come through, and so do emergency emails.";

// Email switches (dealers and admins). The keys match emailCategoriesFor() in functions/notificationCategories.js.
// An emergency email can never be switched off, so it has no switch here.
export const EMAIL_SECTIONS = {
  dealer: {
    title: "Emails as a dealer",
    cats: [
      ["bookings", "New and changed bookings"],
      ["cancellations", "Cancellations"],
      ["extensions", "Extensions and late returns"],
      ["documents", "Documents and commission"],
      ["reviews", "Reviews"],
      ["roadside", "Roadside help requests"],
    ],
  },
  admin: {
    title: "Emails as admin",
    cats: [
      ["bookings", "Bookings and reviews"],
      ["money", "Money"],
      ["documents", "Documents"],
      ["digest", "Daily summary"],
      ["roadside", "Roadside help requests"],
    ],
  },
};

// ── The customer's own notices (Profile > Notifications) ──
// Which filter a saved customer notice belongs to. Keep in step with TYPE_CATEGORY.customer in functions/notificationCategories.js.
// A type that is not listed counts as "other".
const CUSTOMER_TYPE_FILTER = {
  booking: "booking", booking_confirmed: "booking", booking_update: "booking", booking_cancelled: "booking", booking_declined: "booking",
  booking_rejected: "booking", booking_on_hold: "booking", journey_completed: "booking", extension_approved: "booking",
  extension_declined: "booking", extension_rejected: "booking", extension_requested: "booking", no_show: "booking", no_show_penalty: "booking",
  trip_started: "trips", trip_reminder: "trips", pickup_reminder: "trips", pickup_soon: "trips", pickup_day: "trips", upcoming_pickup: "trips",
  trip_upcoming: "trips", return_reminder: "trips", return_today: "trips", return_due: "trips", late_return: "trips", weather_alert: "trips",
  trip_update: "trips", sos_alert: "trips", emergency_sos: "trips", assistance_requested: "trips", assistance_update: "trips",
  payment_received: "payments", refund_issued: "payments", refund_initiated: "payments", extra_charges: "payments",
};

export const customerCategoryFor = (type) => CUSTOMER_TYPE_FILTER[type] || "other";

export const CUSTOMER_FILTERS = [
  ["all", "All"],
  ["unread", "Unread"],
  ["booking", "Bookings"],
  ["trips", "Trips"],
  ["payments", "Payments"],
  ["other", "Other"],
];