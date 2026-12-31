/* global require, module, Buffer */
// functions/emailCore.js
//
// Shared email-building/sending logic used by BOTH the deployed Cloud
// Functions (index.js) and the manual reprocess script
// (scripts/reprocess-emails.js). This used to be duplicated in both files
// with two different (both wrong) sets of template params — pulling it out
// here means there's only one place to keep in sync with the actual
// EmailJS template.

const nodemailer = require("nodemailer");
const { LAYOUT_HTML } = require("./emailLayout");
const { renderLayout } = require("./emailTemplates");

const { valuesFor, applyOverride, finalizeParams } = require("./emailTemplates");

function getEmailSubject(type, booking) {
  const subjects = {
    pickup_reminder: `🚗 Pickup Reminder: ${booking.carModel}`,
    return_reminder: `🔄 Return Reminder: ${booking.carModel}`,
    late_return: `⚠️ Late Return Alert: ${booking.carModel}`,
    no_show_penalty: `❌ No-Show Penalty Applied`,
    booking_confirmed: `✅ Booking Confirmed: ${booking.carModel}`,
    pickup_2h_reminder: `⏰ Pickup in 2 Hours: ${booking.carModel}`,
    emergency_sos: `🚨 EMERGENCY — QuickWheels SOS Alert`,
    roadside_requested: `🛠️ Roadside help requested: ${booking.carModel}`,
    roadside_offer: `💰 Price for your roadside help: ${booking.carModel}`,
    roadside_finished: `✅ Roadside help finished: ${booking.carModel}`,
    roadside_charges_confirmed: `🧾 Roadside charges confirmed: ${booking.carModel}`,
    roadside_staff_new: `🛠️ Roadside help needed${booking.carModel ? `: ${booking.carModel}` : ""}`,
    roadside_staff_unanswered: `⏰ Roadside request still waiting${booking.carModel ? `: ${booking.carModel}` : ""}`,
    payment_received: `💳 Payment Received: ${booking.carModel}`,
    deposit_received: `💳 Deposit Received: ${booking.carModel}`,
    extension_approved: `✅ Trip Extension Approved: ${booking.carModel}`,
    extension_rejected: `❌ Trip Extension Declined: ${booking.carModel}`,
    trip_completed: `🏁 Your Trip Summary: ${booking.carModel}`,
    booking_rejected: `❌ Booking Declined: ${booking.carModel}`,
    refund_initiated: `💸 Refund Initiated: ${booking.carModel}`,
    // dealer emails (commission and document decisions): they do not depend on a booking
    commission_due_soon: "⏳ QuickWheels commission due soon",
    commission_overdue: "⚠️ QuickWheels commission overdue",
    commission_settled: "✅ QuickWheels commission received",
    document_verified: "✅ Document verified",
    documents_verified: "🎉 All documents verified: your cars are now visible",
    document_rejected: "❌ Document rejected: action needed",
    data_export_ready: "📦 Your QuickWheels data is ready to download",
    account_deleted: "👋 Your QuickWheels account has been deleted",
  };
  return subjects[type] || "QuickWheels Update";
}

// The order-confirmation EmailJS template (template_npbllll) wraps
// total/car_total/addons_total in a literal "$" ... "USD":
//   <div class="detail-value" ...>${{total}} USD</div>
// After the template edit (swapping those to
// `{{currency_symbol}}{{total}} {{currency}}`), these three fields must
// still be sent as PLAIN numbers ("50.00") — the template supplies the
// symbol/code via currency_symbol/currency now, not this code.
function formatMoney(amount) {
  return Number(amount || 0).toFixed(2);
}

// Customer/dealer-written text goes into an HTML email body: escape it.
function esc(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const HEADER_COLOR = {
  brand: "linear-gradient(135deg, #4a1d96 0%, #a855f7 100%)",
  reminder: "linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%)",
  warning: "linear-gradient(135deg, #7c2d12 0%, #f97316 100%)",
  danger: "linear-gradient(135deg, #7f0000 0%, #ff4d4d 100%)",
  success: "linear-gradient(135deg, #064e3b 0%, #22c55e 100%)",
};

// db: a Firestore instance (admin SDK), passed in by the caller rather than
// imported here, so this module has no hard dependency on how the caller
// initialized Firebase.
// Builds every value the ONE email layout needs for an email of this `type`.
//   saved = the admin's saved wording for this type (email_templates/{type}) or null.
// (Synchronous and pure on purpose: the admin screen uses it for defaults, previews and test emails too.)
function buildParamsSync(type, booking, extra = {}, saved = null) {
  // Currency: booking docs carry currency/currencySymbol/totalDisplayed/
  // exchangeRateAtBooking (set by Payment.jsx at booking time). Fall back
  // to USD for bookings that predate these fields.
  const currency = booking.currency || "USD";
  const currencySymbol = booking.currencySymbol || "$";
  const rate = booking.exchangeRateAtBooking || 1;

  const base = {
    email: booking.userEmail || booking.to,
    email_subject: getEmailSubject(type, booking),
    header_color: HEADER_COLOR.brand,
    header_subtitle: "Update",
    email_icon: "ℹ️",
    greeting: `Hi, ${booking.userName || "there"}!`,
    email_subtitle: `Update on your ${booking.carModel || "booking"}.`,
    admin_message: "",
    admin_message_bg: "transparent",
    admin_message_border: "none",
    admin_message_padding: "0",
    admin_message_margin: "0",
    details_title: "Booking Details",
    car_model: booking.carModel || "",
    pickup: booking.pickup || "",
    dropoff: booking.dropoff || "",
    date_label: "Duration",
    date_value: "",
    extra_label: "",
    extra_value: "",
    amount_label: "Total Amount",
    // totalDisplayed is already in the customer's currency (converted at
    // booking time) — prefer it over the canonical USD `total`.
    total: formatMoney(booking.totalDisplayed ?? booking.total),
    addons_display: "none",
    addons: "",
    days: "",
    car_total: "",
    addons_total: "",
    footer_message: "",
    booking_id: booking.id || "",
    currency,
    currency_symbol: currencySymbol,
  };

  switch (type) {
    case "pickup_reminder":
      Object.assign(base, {
        header_color: HEADER_COLOR.brand,
        header_subtitle: "Pickup Reminder",
        email_icon: "🚗",
        email_subtitle: "Your pickup is coming up — here are the details.",
        details_title: "Pickup Details",
        date_label: "Pickup Date",
        date_value: booking.pickupDate || "",
        extra_label: "Drop-off Date",
        extra_value: booking.dropoffDate || "",
        footer_message: "See you soon — drive safe!",
      });
      break;

    case "pickup_2h_reminder":
      Object.assign(base, {
        header_color: HEADER_COLOR.warning,
        header_subtitle: "Pickup in 2 Hours",
        email_icon: "⏰",
        email_subtitle: "Your pickup window opens in about 2 hours.",
        details_title: "Pickup Details",
        date_label: "Pickup Date",
        date_value: booking.pickupDate || "",
        extra_label: "Location",
        extra_value: booking.pickup || "",
        footer_message: "Please head to the pickup location on time.",
      });
      break;

    case "return_reminder":
      Object.assign(base, {
        header_color: HEADER_COLOR.reminder,
        header_subtitle: "Return Reminder",
        email_icon: "🔄",
        email_subtitle: "Your return is due today.",
        details_title: "Return Details",
        date_label: "Return Date",
        date_value: booking.dropoffDate || "",
        extra_label: "Return Location",
        extra_value: booking.dropoff || "",
        footer_message:
          "Please return the vehicle on time to avoid late fees.",
      });
      break;

    // Roadside help (see functions/roadsideRequests.js). extra.note = the message, extra.details = rows [{ label, value }],
    // extra.buttonPath = the link of the trip (the On-Road Assistance panel opens). These have no booking amount / dates of their own.
    case "roadside_requested":
    case "roadside_offer":
    case "roadside_finished":
    case "roadside_charges_confirmed":
    case "roadside_staff_new":
    case "roadside_staff_unanswered": {
      const look = {
        roadside_requested: { color: HEADER_COLOR.reminder, sub: "Roadside Help Requested", icon: "🛠️", line: "We told your dealer. They will confirm who is coming and when.", bg: "#eff6ff", border: "4px solid #3b82f6" },
        roadside_offer: { color: HEADER_COLOR.warning, sub: "Price From Your Dealer", icon: "💰", line: "Your dealer sent you a price for the help.", bg: "#fff7ed", border: "4px solid #f97316" },
        roadside_finished: { color: HEADER_COLOR.success, sub: "Roadside Help Finished", icon: "✅", line: "Your roadside help is done.", bg: "#f0fdf4", border: "4px solid #22c55e" },
        roadside_charges_confirmed: { color: HEADER_COLOR.brand, sub: "Roadside Charges Confirmed", icon: "🧾", line: "The roadside charges are settled.", bg: "#faf5ff", border: "4px solid #a855f7" },
        roadside_staff_new: { color: HEADER_COLOR.warning, sub: "Roadside Help Needed", icon: "🛠️", line: "A customer needs help on the road.", bg: "#fff7ed", border: "4px solid #f97316" },
        roadside_staff_unanswered: { color: HEADER_COLOR.warning, sub: "Roadside Request Still Waiting", icon: "⏰", line: "A customer is still waiting for an answer.", bg: "#fef2f2", border: "4px solid #ef4444" },
      }[type];
      Object.assign(base, {
        header_color: look.color,
        header_subtitle: look.sub,
        email_icon: look.icon,
        email_subtitle: look.line,
        admin_message: extra.note || "",
        admin_message_bg: look.bg,
        admin_message_border: look.border,
        admin_message_padding: "16px 20px",
        admin_message_margin: "0 0 24px",
        details_title: "Roadside help",
        pickup: "",
        dropoff: "",
        date_label: "",
        date_value: "",
        amount_label: "",
        total: "",
        footer_message: "Safe travels from the QuickWheels team.",
      });
      break;
    }

    case "late_return":
      Object.assign(base, {
        header_color: HEADER_COLOR.danger,
        header_subtitle: "Late Return Alert",
        email_icon: "⚠️",
        email_subtitle: "Your vehicle is overdue for return.",
        admin_message: `This booking is ${extra.hoursLate || "some"} hour(s) overdue. Please return the vehicle immediately to avoid further charges.`,
        admin_message_bg: "#fff5f5",
        admin_message_border: "4px solid #ff4d4d",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Return Details",
        date_label: "Original Return Date",
        date_value: booking.dropoffDate || "",
        extra_label: "Hours Overdue",
        extra_value: `${extra.hoursLate ?? "-"}`,
        amount_label: "Late Fee",
        total: formatMoney((extra.lateFee || 0) * rate),
        footer_message: "Please return the vehicle as soon as possible.",
      });
      break;

    case "no_show_penalty":
      Object.assign(base, {
        header_color: HEADER_COLOR.danger,
        header_subtitle: "No-Show Penalty Applied",
        email_icon: "❌",
        email_subtitle:
          "You missed your pickup window, and a penalty has been applied.",
        admin_message:
          "A penalty was applied because the vehicle was not picked up within 2 hours of the scheduled pickup time.",
        admin_message_bg: "#fff5f5",
        admin_message_border: "4px solid #ff4d4d",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Booking Details",
        date_label: "Scheduled Pickup",
        date_value: booking.pickupDate || "",
        amount_label: "Penalty Amount",
        total: formatMoney((extra.penaltyAmount || 0) * rate),
        footer_message:
          "Contact support if you believe this was applied in error.",
      });
      break;

    case "booking_confirmed":
      Object.assign(base, {
        header_color: HEADER_COLOR.success,
        header_subtitle: "Booking Confirmed",
        email_icon: "✅",
        greeting: `You're all set, ${booking.userName || "there"}! 🎉`,
        email_subtitle: "Your booking has been automatically confirmed.",
        details_title: "Trip Details",
        date_label: "Pickup Date",
        date_value: booking.pickupDate || "",
        extra_label: "Return Date",
        extra_value: booking.dropoffDate || "",
        footer_message: "Thank you for choosing QuickWheels! Drive safe!",
      });
      break;

    case "payment_received":
      Object.assign(base, {
        header_color: HEADER_COLOR.success,
        header_subtitle: "Payment Received",
        email_icon: "💳",
        email_subtitle: "We received your online payment. Thank you!",
        details_title: "Payment Details",
        date_label: "Pickup Date",
        date_value: booking.pickupDate || "",
        extra_label: "Payment Reference",
        extra_value: extra.paymentRef || "",
        amount_label: "Amount Paid",
        total: formatMoney(extra.amountPaid),
        footer_message: "Only the refundable security deposit is left to pay at pickup.",
      });
      break;

    case "deposit_received":
      Object.assign(base, {
        header_color: HEADER_COLOR.success,
        header_subtitle: "Deposit Received",
        email_icon: "💳",
        email_subtitle: "We received your refundable security deposit.",
        details_title: "Deposit Details",
        date_label: "Pickup Date",
        date_value: booking.pickupDate || "",
        extra_label: "Payment Reference",
        extra_value: extra.paymentRef || "",
        amount_label: "Deposit Paid",
        total: formatMoney(extra.amountPaid),
        footer_message: "The deposit is returned after the trip, minus any charges found at the return inspection.",
      });
      break;

    case "extension_approved":
      Object.assign(base, {
        header_color: HEADER_COLOR.success,
        header_subtitle: "Extension Approved",
        email_icon: "✅",
        email_subtitle: extra.auto
          ? "Your extension was confirmed automatically."
          : "Your dealer approved your extension.",
        details_title: "Extension Details",
        date_label: "New Return Date",
        date_value: extra.newDropoff || "",
        extra_label: "Extra Days",
        extra_value: `${extra.days ?? ""}`,
        amount_label: "Extension Price",
        total: formatMoney((extra.extensionCost || 0) * rate),
        footer_message:
          "The extension is billed when you return the car, only for the days you actually use.",
      });
      break;

    case "extension_rejected":
      Object.assign(base, {
        header_color: HEADER_COLOR.danger,
        header_subtitle: "Extension Declined",
        email_icon: "❌",
        email_subtitle: "Your dealer could not extend your trip.",
        admin_message: extra.note
          ? `<p><strong>Dealer note:</strong> ${esc(extra.note)}</p>`
          : "<p>Please return the car on the original return date.</p>",
        admin_message_bg: "#fff5f5",
        admin_message_border: "4px solid #ff4d4d",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Return Details",
        date_label: "Return Date",
        date_value: booking.dropoffDate || "",
        amount_label: "",
        total: "",
        footer_message: "Please return the vehicle on time to avoid late fees.",
      });
      break;

    case "trip_completed": {
      const sym = currencySymbol;
      const lines = [`<p><strong>Rental:</strong> ${sym}${formatMoney(extra.rental)}</p>`];
      if (extra.extrasTotal > 0)
        lines.push(`<p><strong>Extra charges:</strong> ${sym}${formatMoney(extra.extrasTotal)}</p>`);
      if (extra.earlyCredit > 0)
        lines.push(`<p><strong>Early return credit:</strong> -${sym}${formatMoney(extra.earlyCredit)}</p>`);
      if (extra.depositReleased > 0)
        lines.push(`<p><strong>Security deposit returned:</strong> ${sym}${formatMoney(extra.depositReleased)}</p>`);
      Object.assign(base, {
        header_color: HEADER_COLOR.success,
        header_subtitle: "Trip Completed",
        email_icon: "🏁",
        greeting: `Thanks for riding with us, ${booking.userName || "there"}!`,
        email_subtitle: "Here is your final trip summary.",
        admin_message: lines.join(""),
        admin_message_bg: "#f0fdf4",
        admin_message_border: "4px solid #22c55e",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Trip Summary",
        date_label: "Returned On",
        date_value: extra.returnedOn || "",
        amount_label: "Total Trip Cost",
        total: formatMoney(extra.tripCost),
        footer_message: "We hope to see you again soon. Please leave a review!",
      });
      break;
    }

    case "booking_rejected":
      Object.assign(base, {
        header_color: HEADER_COLOR.danger,
        header_subtitle: "Booking Declined",
        email_icon: "❌",
        email_subtitle: "Unfortunately the dealer could not accept this booking.",
        admin_message: extra.note
          ? `<p><strong>Dealer note:</strong> ${esc(extra.note)}</p>`
          : "<p>Please choose another car or different dates.</p>",
        admin_message_bg: "#fff5f5",
        admin_message_border: "4px solid #ff4d4d",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Booking Details",
        date_label: "Requested Pickup",
        date_value: booking.pickupDate || "",
        amount_label: "Booking Amount",
        footer_message: "Browse other cars anytime on QuickWheels.",
      });
      break;

    case "refund_initiated":
      Object.assign(base, {
        header_color: HEADER_COLOR.reminder,
        header_subtitle: "Refund Initiated",
        email_icon: "💸",
        email_subtitle: "Your refund is on its way back to your original payment method.",
        admin_message: `<p>${
          extra.reason === "deposit"
            ? "Your refundable security deposit is being returned to your original payment method."
            : extra.reason === "early_return"
              ? "An early-return credit is being refunded to your original payment method."
              : `${esc(extra.refundPercent ?? "")}% of your online payment is being refunded because the booking was ${esc(extra.reason === "rejected" ? "declined by the dealer" : "cancelled")}.`
        }</p>`,
        admin_message_bg: "#eff6ff",
        admin_message_border: "4px solid #3b82f6",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Refund Details",
        date_label: "Booked Pickup",
        date_value: booking.pickupDate || "",
        extra_label: "Expected Within",
        extra_value: "5-7 business days",
        amount_label: "Refund Amount",
        total: formatMoney(extra.refundAmount),
        footer_message: "Refunds reach your account in 5 to 7 business days, depending on your bank.",
      });
      break;

    case "emergency_sos": {
      const details = [];
      details.push(
        `<p><strong>User:</strong> ${booking.userName || "Unknown"} (${booking.userEmail || "no email"})</p>`,
      );
      details.push(
        booking.locationUrl
          ? `<p><strong>📍 Location:</strong> <a href="${booking.locationUrl}">${booking.locationUrl}</a></p>`
          : "<p>📍 Location: Not available</p>",
      );
      if (booking.coordinates) {
        details.push(`<p><strong>Coordinates:</strong> ${booking.coordinates}</p>`);
      }
      if (booking.carModel) {
        details.push(
          `<p><strong>🚗 Vehicle:</strong> ${booking.carModel} (${booking.numberPlate || "N/A"})</p>`,
        );
      }
      if (booking.id) {
        details.push(`<p><strong>🆔 Booking:</strong> ${booking.id}</p>`);
      }

      Object.assign(base, {
        header_color: HEADER_COLOR.danger,
        header_subtitle: "SOS Alert",
        email_icon: "🚨",
        greeting: "Emergency Alert",
        email_subtitle: "An SOS alert requires immediate attention.",
        admin_message: details.join(""),
        admin_message_bg: "#fff5f5",
        admin_message_border: "4px solid #ef4444",
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "",
        car_model: "",
        pickup: "",
        dropoff: "",
        date_label: "",
        date_value: "",
        amount_label: "",
        total: "",
        footer_message: "Please respond immediately.",
      });
      break;
    }

    // ── Dealer emails: commission reminders / receipts and document decisions ──
    // Same pattern as emergency_sos: no booking details table, the whole message goes into the highlighted block.
    // extra.note = the text of the matching dealer notice (already written for the dealer, and it contains the payment reference).
    case "commission_due_soon":
    case "commission_overdue":
    case "commission_settled":
    case "document_verified":
    case "documents_verified":
    case "document_rejected":
    case "data_export_ready":
    case "account_deleted": {
      const LOOK = {
        commission_due_soon: { color: HEADER_COLOR.warning, tag: "Commission due soon", icon: "⏳", sub: "Your QuickWheels commission is due soon.", bg: "#fffbeb", line: "#f59e0b", foot: "Paying on time keeps your account in good standing." },
        commission_overdue: { color: HEADER_COLOR.danger, tag: "Commission overdue", icon: "⚠️", sub: "Your QuickWheels commission is overdue.", bg: "#fff5f5", line: "#ef4444", foot: "Please pay it as soon as you can. Questions? Reply to this email." },
        commission_settled: { color: HEADER_COLOR.success, tag: "Commission received", icon: "✅", sub: "We have received your commission payment.", bg: "#f0fdf4", line: "#22c55e", foot: "Thank you for your payment." },
        document_verified: { color: HEADER_COLOR.success, tag: "Document verified", icon: "✅", sub: "QuickWheels has verified one of your documents.", bg: "#f0fdf4", line: "#22c55e", foot: "" },
        documents_verified: { color: HEADER_COLOR.success, tag: "Documents verified", icon: "🎉", sub: "Your business is verified on QuickWheels.", bg: "#f0fdf4", line: "#22c55e", foot: "Welcome aboard. Customers can now book your cars." },
        document_rejected: { color: HEADER_COLOR.danger, tag: "Document rejected", icon: "❌", sub: "One of your documents needs to be uploaded again.", bg: "#fff5f5", line: "#ef4444", foot: "Your cars stay hidden from customers until all required documents are verified." },
        data_export_ready: { color: HEADER_COLOR.reminder, tag: "Your data is ready", icon: "📦", sub: "You asked for a copy of your QuickWheels data.", bg: "#f0f9ff", line: "#3b82f6", foot: "Did not ask for this? Ignore this email: the file is only reachable after signing in to your account. If you are worried, write to our support." },
        account_deleted: { color: HEADER_COLOR.brand, tag: "Account deleted", icon: "👋", sub: "Your QuickWheels account has been deleted.", bg: "#faf5ff", line: "#a855f7", foot: "Did not ask for this? Write to quickwheels.support@gmail.com right away." },
      }[type];
      // PLAIN TEXT on purpose: the EmailJS template prints admin_message as text (HTML tags would show up literally), and the notice
      // text already says what to do next ("pay it from the Commission tab", "upload a new file from the Documents tab").
      // The < and > characters are removed so a typed note can never become markup if the template is ever changed.
      const message = String(extra.note || "").replace(/[<>]/g, "").trim();
      Object.assign(base, {
        header_color: LOOK.color,
        header_subtitle: LOOK.tag,
        email_icon: LOOK.icon,
        email_subtitle: LOOK.sub,
        admin_message: message,
        admin_message_bg: LOOK.bg,
        admin_message_border: `4px solid ${LOOK.line}`,
        admin_message_padding: "20px 24px",
        admin_message_margin: "0 0 24px",
        details_title: "Details", // shown only when extra.details has rows
        car_model: "",
        pickup: "",
        dropoff: "",
        date_label: "",
        date_value: "",
        extra_label: "",
        extra_value: "",
        amount_label: "",
        total: "",
        footer_message: LOOK.foot,
      });
      break;
    }

    default:
      // Unknown type falls back to the generic `base` shape above.
      break;
  }

  // admin's custom wording (placeholders filled with this email's real values), then hide every block that is empty
  const customised = applyOverride(base, saved, valuesFor(booking, extra));
  return finalizeParams(customised, type, extra);
}

// The version used when sending: reads the admin's saved wording from Firestore first. A failed read never blocks an email.
async function buildTemplateParams(db, type, booking, extra = {}) {
  let saved = null;
  try {
    const doc = await db.collection("email_templates").doc(type).get();
    if (doc.exists) saved = doc.data();
  } catch (e) {
    console.error(`[buildTemplateParams] template lookup failed for ${type}:`, e.message);
  }
  return buildParamsSync(type, booking, extra, saved);
}

// Single-attempt send through Gmail (SMTP with an app password, kept in the GMAIL_APP_PASSWORD secret). No retry/sleep logic
// in here: callers decide what to do with a failure. Returns { success: true } or { success: false, error }.
// The HTML is the same layout the admin preview draws (emailLayout.js), so the emails look as before.
const GMAIL_USER = "quickwheels.support@gmail.com";

async function sendEmailOnce(templateParams, appPassword) {
  const to = String((templateParams && templateParams.email) || "").trim();
  if (!to) return { success: false, error: "No recipient address" };
  const pass = String(appPassword || "").replace(/\s+/g, "");
  if (!pass) return { success: false, error: "Gmail app password is not set" };
  try {
    const transport = nodemailer.createTransport({
      service: "gmail",
      auth: { user: GMAIL_USER, pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    });
    const link = /^https?:\/\//.test(String(templateParams.button_url || "")) ? templateParams.button_url : "";
    await transport.sendMail({
      from: { name: "QuickWheels", address: GMAIL_USER },
      to: { name: "", address: to }, // one address only: a typed comma can never add more recipients
      subject: String(templateParams.email_subject || "QuickWheels"),
      html: renderLayout(LAYOUT_HTML, templateParams),
      ...(templateParams.attachment ? { attachments: [templateParams.attachment] } : {}),
      text: [templateParams.email_subtitle, templateParams.admin_message, templateParams.booking_id && `Booking: ${templateParams.booking_id}`, link]
        .filter(Boolean).join("\n\n"),
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: `Gmail: ${String(err.message).slice(0, 300)}` };
  }
}

function queueDocToBooking(data) {
  return {
    id: data.bookingId,
    to: data.to,
    carModel: data.carModel,
    userName: data.userName,
    userEmail: data.userEmail || data.to,
    pickup: data.pickup,
    dropoff: data.dropoff,
    pickupDate: data.pickupDate,
    dropoffDate: data.dropoffDate,
    total: data.total,
    // Carries the customer's real currency through the queue — previously
    // missing entirely, so every backend-sent email defaulted to USD
    // regardless of what the customer actually selected.
    currency: data.currency,
    currencySymbol: data.currencySymbol,
    totalDisplayed: data.totalDisplayed,
    exchangeRateAtBooking: data.exchangeRateAtBooking,
    locationUrl: data.locationUrl,
    coordinates: data.coordinates,
    numberPlate: data.numberPlate,
  };
}

function queueDocToExtra(data) {
  return {
    penaltyAmount: data.penaltyAmount,
    lateFee: data.lateFee,
    hoursLate: data.hoursLate,
    // payment / extension / trip summary / refund emails
    amountPaid: data.amountPaid,
    paymentRef: data.paymentRef,
    days: data.days,
    newDropoff: data.newDropoff,
    auto: data.auto,
    extensionCost: data.extensionCost,
    note: data.note,
    rental: data.rental,
    extrasTotal: data.extrasTotal,
    earlyCredit: data.earlyCredit,
    depositReleased: data.depositReleased,
    tripCost: data.tripCost,
    returnedOn: data.returnedOn,
    refundAmount: data.refundAmount,
    refundPercent: data.refundPercent,
    reason: data.reason,
    details: data.details, // extra label/value rows for the details card (dealer emails): [{ label, value }]
    buttonPath: data.buttonPath, // a link of our own for the button (a path such as /profile?tab=danger&export=ID)
  };
}

const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]; // 1m, 5m, 15m
const MAX_EMAIL_RETRIES = RETRY_DELAYS_MS.length;

module.exports = {
  getEmailSubject,
  buildTemplateParams,
  buildParamsSync,
  sendEmailOnce,
  queueDocToBooking,
  queueDocToExtra,
  RETRY_DELAYS_MS,
  MAX_EMAIL_RETRIES,
};