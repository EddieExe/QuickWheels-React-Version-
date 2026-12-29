/* global module, require */
// functions/siteEmails.js
// Emails that the website used to send itself through EmailJS. The browser now only sends the facts (name, car, dates);
// the wording and layout are built here. Pure logic (no Firebase), so it is tested on its own.
const { finalizeParams } = require("./emailTemplates");

// one short line of plain text: no markup, no line breaks
const clean = (v, max = 120) => String(v == null ? "" : v).replace(/[<>\r\n]+/g, " ").trim().slice(0, max);
const money = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0).toFixed(2);

const BUILDERS = {
  welcome: (f) => ({
    email_subject: "Welcome to QuickWheels 🚗",
    header_color: "linear-gradient(135deg, #4a1d96 0%, #a855f7 100%)",
    header_subtitle: "Welcome",
    email_icon: "👋",
    greeting: `Welcome, ${clean(f.name, 60) || "there"}!`,
    email_subtitle: "Your QuickWheels account is ready.",
    footer_message: "Happy driving!",
  }),

  booking_received: (f) => ({
    email_subject: "Your QuickWheels Booking Request Received 🕐",
    header_color: "linear-gradient(135deg, #4a1d96 0%, #a855f7 100%)",
    header_subtitle: "Booking Request Received",
    email_icon: "⏳",
    greeting: `Thanks for your request, ${clean(f.name, 60)}!`,
    email_subtitle: "Your booking request is pending dealer approval. You'll hear back within 60 minutes.",
    details_title: "Booking Request Details",
    car_model: clean(f.carModel),
    pickup: clean(f.pickup, 200),
    dropoff: clean(f.dropoff, 200),
    date_label: "Duration",
    date_value: `${clean(f.days, 5)} days`,
    extra_label: "🔄 Trip Type",
    extra_value: clean(f.tripType, 40),
    amount_label: "Total (Pay at Pickup)",
    total: money(f.total),
    addons_display: "block",
    addons: (Array.isArray(f.addons) ? f.addons : []).slice(0, 10).map((a) => clean(a, 60)).join(", ") || "None",
    days: clean(f.days, 5),
    car_total: money(f.carTotal),
    addons_total: money(f.addonsTotal),
    footer_message: "⏳ Pending approval — we'll email you once the dealer confirms.",
  }),

  booking_cancelled: (f) => ({
    email_subject: "Your QuickWheels Booking Has Been Cancelled",
    header_color: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
    header_subtitle: "Booking Cancelled",
    email_icon: "❌",
    greeting: `Hi, ${clean(f.name, 60)}`,
    email_subtitle: "Your booking has been cancelled.",
    admin_message: clean(f.reason, 300) || "Your booking has been cancelled.",
    admin_message_bg: "#fff5f5",
    admin_message_border: "4px solid #ff4d4d",
    admin_message_padding: "20px 24px",
    admin_message_margin: "0 0 24px",
    details_title: "Booking Details",
    car_model: clean(f.carModel),
    pickup: clean(f.pickup, 200),
    dropoff: clean(f.dropoff, 200),
    date_label: "Duration",
    date_value: `${clean(f.days, 5)} days`,
    amount_label: "Total",
    total: money(f.total),
    addons_display: "none",
    footer_message: "No charges have been made. You can book again with different dates.",
  }),
};

// "custom": the wording is written by the screen (dealer and admin emails). Only these layout fields are accepted, as text;
// the layout escapes them and message fields are turned into plain text. Who may send to whom is checked in index.js.
const CUSTOM_KEYS = ["email_subject", "header_color", "header_subtitle", "email_icon", "greeting", "email_subtitle", "admin_message",
  "admin_message_bg", "admin_message_border", "admin_message_padding", "admin_message_margin", "details_title", "car_model", "pickup",
  "dropoff", "date_label", "date_value", "extra_label", "extra_value", "amount_label", "total", "addons_display", "addons",
  "car_total", "addons_total", "days", "footer_message", "booking_id", "currency", "currency_symbol"];

function buildCustomEmail(fields) {
  const p = {};
  for (const k of CUSTOM_KEYS) p[k] = String(fields[k] == null ? "" : fields[k]).slice(0, 3000);
  if (!p.email_subject.trim()) return null;
  p.email_subject = clean(p.email_subject, 200);
  if (p.addons_display !== "block") p.addons_display = "none";
  // the "View My Bookings" button only makes sense on an email about a booking
  return finalizeParams(p, p.booking_id ? "booking_confirmed" : "none");
}

// Returns the layout params for one email, or null for an unknown kind.
function buildSiteEmail(kind, fields) {
  const f = fields && typeof fields === "object" ? fields : {};
  if (kind === "custom") return buildCustomEmail(f);
  if (!Object.prototype.hasOwnProperty.call(BUILDERS, kind)) return null;
  const base = {
    admin_message: "", admin_message_bg: "transparent", admin_message_border: "none", admin_message_padding: "0", admin_message_margin: "0",
    addons_display: "none", booking_id: clean(f.bookingId, 60), currency: clean(f.currency, 5) || "USD", currency_symbol: clean(f.currencySymbol, 5) || "$",
  };
  return finalizeParams({ ...base, ...BUILDERS[kind](f) }, "booking_confirmed");
}

module.exports = { buildSiteEmail, SITE_EMAIL_KINDS: Object.keys(BUILDERS) };