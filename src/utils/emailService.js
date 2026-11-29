import emailjs from "@emailjs/browser";

const SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID || "service_crw994k";
const RECEIPT_ID = import.meta.env.VITE_EMAILJS_RECEIPT_TEMPLATE_ID || "template_npbllll";
const WELCOME_ID = import.meta.env.VITE_EMAILJS_WELCOME_TEMPLATE_ID || "template_eapydsj";
const PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY || "TJIFq6s5ghB-Qg91W";

export function sendWelcomeEmail(username, email) {
  return emailjs.send(SERVICE_ID, WELCOME_ID, { username, email }, PUBLIC_KEY);
}

// emailService.js — sendBookingReceipt (the one called on booking creation)
export function sendBookingReceipt({
  name,
  email,
  carModel,
  pickup,
  dropoff,
  days,
  tripType,
  addons,
  carTotal,
  addonsTotal,
  total,
  bookingId,
  currency = "USD",
  currencySymbol = "$",
}) {
  if (!email) {
    return Promise.reject(new Error("Booking receipt recipient email is missing."));
  }

  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email,
      to_email: email,
      user_email: email,
      email_subject: "Your QuickWheels Booking Request Received 🕐",
      header_color: "linear-gradient(135deg, #4a1d96 0%, #a855f7 100%)",
      header_subtitle: "Booking Request Received",
      email_icon: "⏳", // ← was ✅
      greeting: `Thanks for your request, ${name}!`, // ← was "Thank you... confirmed"
      email_subtitle:
        "Your booking request is pending dealer approval. You'll hear back within 60 minutes.",
      admin_message: "",
      admin_message_bg: "transparent",
      admin_message_border: "none",
      admin_message_padding: "0",
      admin_message_margin: "0",
      details_title: "Booking Request Details",
      car_model: carModel,
      pickup,
      dropoff,
      date_label: "Duration",
      date_value: `${days} days`,
      extra_label: "🔄 Trip Type",
      extra_value: tripType,
      amount_label: "Total (Pay at Pickup)",
      // FIX: the EmailJS template's Total row is literally
      // `${{total}} USD` — it already wraps the value in a $ and " USD".
      // Sending a pre-formatted "$50.00 USD" here produced
      // "$$50.00 USD USD" in the actual email. total/car_total/addons_total
      // must be plain numbers; only fields the template does NOT already
      // wrap (like extra_value below) should include the currency symbol.
      total: Number(total || 0).toFixed(2),
      addons_display: "block",
      addons: addons && addons.length > 0 ? addons.map((a) => a.name).join(", ") : "None",
      days,
      car_total: Number(carTotal || 0).toFixed(2),
      addons_total: Number(addonsTotal || 0).toFixed(2),
      footer_message:
        "⏳ Pending approval — we'll email you once the dealer confirms.",
      booking_id: bookingId,
      currency,
      currency_symbol: currencySymbol,
    },
    PUBLIC_KEY,
  );
}

export function sendApprovalEmail({
  name,
  email,
  carModel,
  pickup,
  dropoff,
  days,
  tripType,
  carTotal,
  addonsTotal,
  total,
  bookingId,
  addons,
  currency = "USD",
  currencySymbol = "$", // ← ADD CURRENCY PARAMETERS
}) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email,
      email_subject: "Your QuickWheels Booking is Approved! ✅",
      header_color: "linear-gradient(135deg, #064e3b 0%, #22c55e 100%)",
      header_subtitle: "Booking Approved",
      email_icon: "✅",
      greeting: `Great news, ${name}! 🎉`,
      email_subtitle: "Your booking has been approved and confirmed!",
      admin_message: "",
      admin_message_bg: "transparent",
      admin_message_border: "none",
      admin_message_padding: "0",
      admin_message_margin: "0",
      details_title: "Trip Details",
      car_model: carModel,
      pickup,
      dropoff,
      date_label: "Duration",
      date_value: `${days} days`,
      extra_label: "🔄 Trip Type",
      extra_value: tripType || "One Way",
      amount_label: "Total Amount",
      // FIX: see note in sendBookingReceipt — template already adds $...USD.
      // Wrapped in Number(x || 0) to match sendBookingReceipt's safety —
      // every current call site happens to pass a numeric value, but a
      // bare `total.toFixed(2)` throws instead of failing gracefully the
      // moment any future caller passes undefined/null.
      total: Number(total || 0).toFixed(2),
      addons_display: "block",
      addons:
        addons && addons.length > 0
          ? addons.map((a) => a.name).join(", ")
          : "None",
      days,
      car_total: Number(carTotal || 0).toFixed(2),
      addons_total: Number(addonsTotal || 0).toFixed(2),
      footer_message:
        "✨ Your car is reserved. Get ready for an amazing journey! ✨",
      booking_id: bookingId,
      currency: currency,
      currency_symbol: currencySymbol,
    },
    PUBLIC_KEY,
  );
}

export function sendRejectionEmail({
  name,
  email,
  carModel,
  pickup,
  dropoff,
  days,
  total,
  bookingId,
  reason,
  currency = "USD",
  currencySymbol = "$", // ← ADD CURRENCY PARAMETERS
}) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email,
      email_subject: "Your QuickWheels Booking Request — Update",
      header_color: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
      header_subtitle: "Booking Request Declined",
      email_icon: "❌",
      greeting: `Hi, ${name}`,
      email_subtitle:
        "Unfortunately your booking request could not be approved.",
      admin_message:
        reason || "We were unable to fulfill this booking request.",
      admin_message_bg: "#fff5f5",
      admin_message_border: "4px solid #ff4d4d",
      admin_message_padding: "20px 24px",
      admin_message_margin: "0 0 24px",
      details_title: "Booking Details",
      car_model: carModel,
      pickup,
      dropoff,
      date_label: "Duration",
      date_value: `${days} days`,
      extra_label: "💰 Amount",
      // NOTE: extra_value is NOT wrapped by the template (only the
      // total/car_total/addons_total row is), so this one correctly keeps
      // its own $...USD formatting — left unchanged. Wrapped in
      // Number(x || 0) so a missing/undefined total fails gracefully
      // instead of throwing on .toFixed().
      extra_value: `${currencySymbol}${Number(total || 0).toFixed(2)} ${currency} (not charged)`,
      amount_label: "Total",
      // FIX: see note in sendBookingReceipt — template already adds $...USD
      total: Number(total || 0).toFixed(2),
      addons_display: "none",
      addons: "",
      days: "",
      car_total: "",
      addons_total: "",
      footer_message:
        "No charges have been made. You can book again with different dates.",
      booking_id: bookingId,
      currency: currency,
      currency_symbol: currencySymbol,
    },
    PUBLIC_KEY,
  );
}

export function sendAutoConfirmEmail({
  name,
  email,
  carModel,
  pickup,
  dropoff,
  days,
  tripType,
  carTotal,
  addonsTotal,
  total,
  bookingId,
  addons,
  currency = "USD",
  currencySymbol = "$", // ← ADD CURRENCY PARAMETERS
}) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email,
      email_subject: "Your QuickWheels Booking is Confirmed! 🎉",
      header_color: "linear-gradient(135deg, #0400ff 0%, #4ce3f7 100%)",
      header_subtitle: "Booking Auto-Confirmed",
      email_icon: "✅",
      greeting: `You're all set, ${name}! 🎉`,
      email_subtitle: "Your booking has been automatically confirmed.",
      admin_message: "",
      admin_message_bg: "transparent",
      admin_message_border: "none",
      admin_message_padding: "0",
      admin_message_margin: "0",
      details_title: "Trip Details",
      car_model: carModel,
      pickup,
      dropoff,
      date_label: "Duration",
      date_value: `${days} days`,
      extra_label: "🔄 Trip Type",
      extra_value: tripType || "One Way",
      amount_label: "Total Amount",
      // FIX: see note in sendBookingReceipt — template already adds $...USD.
      // Wrapped in Number(x || 0) to match sendBookingReceipt's safety.
      total: Number(total || 0).toFixed(2),
      addons_display: "block",
      addons:
        addons && addons.length > 0
          ? addons.map((a) => a.name).join(", ")
          : "None",
      days,
      car_total: Number(carTotal || 0).toFixed(2),
      addons_total: Number(addonsTotal || 0).toFixed(2),
      footer_message: "✨ Thank you for choosing QuickWheels! Drive safe! ✨",
      booking_id: bookingId,
      currency: currency,
      currency_symbol: currencySymbol,
    },
    PUBLIC_KEY,
  );
}

export function sendCancellationEmail({
  name,
  email,
  carModel,
  pickup,
  dropoff,
  days,
  total,
  bookingId,
  reason = "Your booking has been cancelled.",
  currency = "USD",
  currencySymbol = "$",
}) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email,
      email_subject: "Your QuickWheels Booking Has Been Cancelled",
      header_color: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
      header_subtitle: "Booking Cancelled",
      email_icon: "❌",
      greeting: `Hi, ${name}`,
      email_subtitle: "Your booking has been cancelled.",
      admin_message: reason,
      admin_message_bg: "#fff5f5",
      admin_message_border: "4px solid #ff4d4d",
      admin_message_padding: "20px 24px",
      admin_message_margin: "0 0 24px",
      details_title: "Booking Details",
      car_model: carModel,
      pickup,
      dropoff,
      date_label: "Duration",
      date_value: `${days} days`,
      extra_label: "💰 Amount",
      // NOTE: extra_value is NOT wrapped by the template, so this one
      // correctly keeps its own $...USD formatting — left unchanged.
      // Wrapped in Number(x || 0) so a missing/undefined total fails
      // gracefully instead of throwing on .toFixed().
      extra_value: `${currencySymbol}${Number(total || 0).toFixed(2)} ${currency} (not charged)`,
      amount_label: "Total",
      // FIX: see note in sendBookingReceipt — template already adds $...USD
      total: Number(total || 0).toFixed(2),
      addons_display: "none",
      addons: "",
      days: "",
      car_total: "",
      addons_total: "",
      footer_message:
        "No charges have been made. You can book again with different dates.",
      booking_id: bookingId,
      currency,
      currency_symbol: currencySymbol,
    },
    PUBLIC_KEY,
  );
}

// ─────────────────────────────────────────────────────────────
// Dealer account emails — approval, rejection, suspension of a dealer's
// application/account itself (not booking-related). These reuse the same
// shared template as everything above (no new EmailJS template needed —
// still within the 2-template plan limit). Since there's no car/pickup/
// dropoff/amount to show, those template fields are left blank and the
// content lives in admin_message instead, same pattern used for the
// emergency_sos type in the backend.
// ─────────────────────────────────────────────────────────────

export function sendDealerApprovalEmail({ businessName, ownerEmail, ownerName }) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email: ownerEmail,
      email_subject: "Your QuickWheels Dealer Application is Approved! ✅",
      header_color: "linear-gradient(135deg, #064e3b 0%, #22c55e 100%)",
      header_subtitle: "Dealer Application Approved",
      email_icon: "✅",
      greeting: `Congratulations, ${ownerName || businessName}! 🎉`,
      email_subtitle: "Your dealer application has been approved.",
      admin_message: `<p><strong>${businessName}</strong> is now a verified QuickWheels dealer. Log in to your dealer dashboard to start listing vehicles and managing bookings.</p>`,
      admin_message_bg: "#f0fdf4",
      admin_message_border: "4px solid #22c55e",
      admin_message_padding: "20px 24px",
      admin_message_margin: "0 0 24px",
      details_title: "",
      car_model: "",
      pickup: "",
      dropoff: "",
      date_label: "",
      date_value: "",
      extra_label: "",
      extra_value: "",
      amount_label: "",
      total: "",
      addons_display: "none",
      addons: "",
      days: "",
      car_total: "",
      addons_total: "",
      footer_message: "Welcome to the QuickWheels dealer network!",
      booking_id: "",
      currency: "USD",
      currency_symbol: "$",
    },
    PUBLIC_KEY,
  );
}

export function sendDealerRejectionEmail({ businessName, ownerEmail, ownerName }) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email: ownerEmail,
      email_subject: "Update on Your QuickWheels Dealer Application",
      header_color: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
      header_subtitle: "Dealer Application Update",
      email_icon: "❌",
      greeting: `Hi, ${ownerName || businessName}`,
      email_subtitle: "Unfortunately your dealer application was not approved at this time.",
      admin_message: `<p>We were unable to approve the application for <strong>${businessName}</strong> at this time. You're welcome to reapply in the future.</p>`,
      admin_message_bg: "#fff5f5",
      admin_message_border: "4px solid #ff4d4d",
      admin_message_padding: "20px 24px",
      admin_message_margin: "0 0 24px",
      details_title: "",
      car_model: "",
      pickup: "",
      dropoff: "",
      date_label: "",
      date_value: "",
      extra_label: "",
      extra_value: "",
      amount_label: "",
      total: "",
      addons_display: "none",
      addons: "",
      days: "",
      car_total: "",
      addons_total: "",
      footer_message: "Contact us at quickwheels.support@gmail.com with any questions.",
      booking_id: "",
      currency: "USD",
      currency_symbol: "$",
    },
    PUBLIC_KEY,
  );
}

export function sendDealerSuspensionEmail({ businessName, ownerEmail, ownerName, subject, reason }) {
  return emailjs.send(
    SERVICE_ID,
    RECEIPT_ID,
    {
      email: ownerEmail,
      email_subject: subject || "Your QuickWheels Dealer Account Has Been Suspended",
      header_color: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
      header_subtitle: "Dealer Account Suspended",
      email_icon: "🚫",
      greeting: `Hi, ${ownerName || businessName}`,
      email_subtitle: subject || "Your dealer account has been suspended.",
      admin_message: reason || `Your account for ${businessName} has been suspended.`,
      admin_message_bg: "#fff5f5",
      admin_message_border: "4px solid #ff4d4d",
      admin_message_padding: "20px 24px",
      admin_message_margin: "0 0 24px",
      details_title: "",
      car_model: "",
      pickup: "",
      dropoff: "",
      date_label: "",
      date_value: "",
      extra_label: "",
      extra_value: "",
      amount_label: "",
      total: "",
      addons_display: "none",
      addons: "",
      days: "",
      car_total: "",
      addons_total: "",
      footer_message: "Contact us at quickwheels.support@gmail.com if you believe this is an error.",
      booking_id: "",
      currency: "USD",
      currency_symbol: "$",
    },
    PUBLIC_KEY,
  );
}