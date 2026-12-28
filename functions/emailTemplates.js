/* global module */
// functions/emailTemplates.js
// The pure helpers behind QuickWheels' emails (no Firebase, no network, so everything here is tested on its own).
//
// HOW THE EMAIL SYSTEM FITS TOGETHER (EmailJS' free plan gives only 2 templates, so ONE layout serves every email):
//   * emailLayout.js   = the ONE HTML layout (pasted into the EmailJS template). It shows or hides each block by a "display" value.
//   * emailCore.js     = for each email TYPE, decides the content (colour, icon, text, rows) and calls finalizeParams() below.
//   * this file        = finalizeParams() (turns content into the layout's values), the placeholders an admin may use in custom text,
//                        and the checks for what an admin saves.
//   * emailTemplatesAdmin.js = the admin screen's server steps (list / save / reset / preview / send a test).
// An admin can change the WORDS of an email (subject, heading, message, footer, button). The design and the data rows stay fixed.

// The address of the website, used for the button in emails. It comes from the SITE_URL setting in functions/.env (for example
// SITE_URL=https://your-app.vercel.app). Until a real address exists it is the local test address, which only works on your own computer.
// It must NEVER be a domain QuickWheels does not own: an email link would send people (and their private download links) there.
const rawSite = String(process.env.SITE_URL || "").trim().replace(/\/+$/, "");
const SITE_URL = /^https?:\/\/[^\s<>"']+$/.test(rawSite) ? rawSite : "http://localhost:5173";

const BRAND = {
  siteUrl: SITE_URL,
  supportEmail: "quickwheels.support@gmail.com", // the official QuickWheels support address
  supportPhone: "+91 7447288791",
};

// The text fields an admin can customise, and how long each may be.
const FIELD_LIMITS = { subject: 150, heading: 200, message: 1200, footer: 300, buttonText: 40 };
// admin field -> the email parameter it replaces
const FIELD_PARAM = { subject: "email_subject", heading: "email_subtitle", message: "admin_message", footer: "footer_message", buttonText: "button_text" };

// ── Placeholders: {{name}} inside a custom text is replaced by the real value when the email is sent ──
// `sample` is the value used for previews/test emails; it must be distinctive (it is also used to turn a default text back into
// placeholders for the admin screen). `from` says where the real value comes from; `money` = a number shown with 2 decimals.
const TOKENS = [
  { token: "userName", label: "Customer or dealer name", from: "booking.userName", sample: "Alex Sample" },
  { token: "carModel", label: "Car model", from: "booking.carModel", sample: "Sample Car X1" },
  { token: "bookingId", label: "Booking ID", from: "booking.id", sample: "QW-SAMPLE-1" },
  { token: "pickup", label: "Pickup place", from: "booking.pickup", sample: "Sample Pickup City" },
  { token: "dropoff", label: "Drop-off place", from: "booking.dropoff", sample: "Sample Dropoff City" },
  { token: "pickupDate", label: "Pickup date", from: "booking.pickupDate", sample: "2030-01-15" },
  { token: "dropoffDate", label: "Return date", from: "booking.dropoffDate", sample: "2030-01-18" },
  { token: "currencySymbol", label: "Currency symbol", from: "booking.currencySymbol", sample: "§" },
  { token: "total", label: "Booking amount", from: "booking.total", money: true, sample: 7777.77 },
  { token: "hoursLate", label: "Hours overdue", from: "extra.hoursLate", sample: 3737 },
  { token: "lateFee", label: "Late fee", from: "extra.lateFee", money: true, rate: true, sample: 1111.11 },
  { token: "penalty", label: "No-show penalty", from: "extra.penaltyAmount", money: true, rate: true, sample: 2222.22 },
  { token: "amountPaid", label: "Amount paid", from: "extra.amountPaid", money: true, sample: 3333.33 },
  { token: "paymentRef", label: "Payment reference", from: "extra.paymentRef", sample: "pay_SAMPLE123" },
  { token: "newReturnDate", label: "New return date", from: "extra.newDropoff", sample: "2030-01-20" },
  { token: "extraDays", label: "Extra days", from: "extra.days", sample: 61 },
  { token: "extensionCost", label: "Extension price", from: "extra.extensionCost", money: true, rate: true, sample: 5555.55 },
  { token: "refundAmount", label: "Refund amount", from: "extra.refundAmount", money: true, sample: 1313.13 },
  { token: "refundPercent", label: "Refund percent", from: "extra.refundPercent", sample: 82 },
  { token: "rental", label: "Rental amount", from: "extra.rental", money: true, sample: 8888.88 },
  { token: "extrasTotal", label: "Extra charges", from: "extra.extrasTotal", money: true, sample: 4444.44 },
  { token: "earlyCredit", label: "Early return credit", from: "extra.earlyCredit", money: true, sample: 9999.99 },
  { token: "depositReleased", label: "Deposit returned", from: "extra.depositReleased", money: true, sample: 1212.12 },
  { token: "tripCost", label: "Total trip cost", from: "extra.tripCost", money: true, sample: 6666.66 },
  { token: "returnedOn", label: "Returned on", from: "extra.returnedOn", sample: "2030-01-19" },
  { token: "note", label: "Note / message from the notice", from: "extra.note", sample: "Sample note text" },
];
const TOKEN_NAMES = TOKENS.map((t) => t.token);

const money2 = (n) => Number(n || 0).toFixed(2);

function pick(path, booking, extra) {
  const [src, key] = path.split(".");
  return (src === "booking" ? booking : extra)[key];
}

/** The real value of every placeholder for one email. */
function valuesFor(booking, extra) {
  const b = booking || {};
  const e = extra || {};
  const rate = b.exchangeRateAtBooking || 1;
  const out = {};
  for (const t of TOKENS) {
    let v = pick(t.from, b, e);
    if (t.token === "total") v = b.totalDisplayed ?? b.total; // already in the customer's currency
    if (t.money) v = v === undefined || v === null || v === "" ? "" : money2(t.rate ? Number(v) * rate : v);
    if (t.token === "currencySymbol") v = v || "$";
    out[t.token] = v === undefined || v === null ? "" : String(v);
  }
  return out;
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
/** "Hi {{userName}}" + values -> "Hi Alex". Unknown names become empty. */
function fillPlaceholders(text, values) {
  return String(text == null ? "" : text).replace(PLACEHOLDER_RE, (_, name) => (values && values[name] !== undefined ? String(values[name]) : ""));
}
/** The placeholder names used in a text. */
function placeholdersIn(text) {
  const names = [];
  String(text || "").replace(PLACEHOLDER_RE, (_, n) => { names.push(n); return ""; });
  return names;
}

/** The sample inputs ({ booking, extra }) used for defaults, previews and test emails. */
function sampleInputs() {
  const booking = { userEmail: "sample@example.com", currency: "USD", exchangeRateAtBooking: 1 };
  const extra = { auto: false };
  for (const t of TOKENS) {
    const [src, key] = t.from.split(".");
    (src === "booking" ? booking : extra)[key] = t.sample;
  }
  booking.totalDisplayed = undefined;
  return { booking, extra };
}

/** Turns a rendered default text back into placeholders ("37 hours" -> "{{hoursLate}} hours"), longest sample first. */
function reverseSamples(text) {
  let s = String(text == null ? "" : text);
  const list = TOKENS.map((t) => ({ token: t.token, shown: t.money ? money2(t.sample) : String(t.sample) })).sort((a, b) => b.shown.length - a.shown.length);
  for (const { token, shown } of list) s = s.split(shown).join(`{{${token}}}`);
  return s;
}

// ── plain text ──
// The EmailJS template prints these texts as TEXT (it escapes them), so any <p>/<strong>/<a> would show up literally. Every message is
// therefore turned into plain text with line breaks (the layout keeps the line breaks: white-space: pre-line).
function toPlainText(input) {
  let s = String(input == null ? "" : input);
  s = s.replace(/<a\s+[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => (label.includes(href) || !href ? label : `${label} (${href})`));
  s = s.replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/p>\s*/gi, "\n").replace(/<\/div>\s*/gi, "\n");
  s = s.replace(/<[^>]*>/g, "");
  s = s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  s = s.replace(/<[^>]*>/g, "").replace(/[<>]/g, ""); // text that was escaped markup (a typed "<b>") is dropped too: nothing that looks like markup is ever sent
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const show = (v, on = "block") => (has(v) ? on : "none");

/** Up to 6 label/value rows from extra.details = [{ label, value }]. */
function normalizeRows(details) {
  if (!Array.isArray(details)) return [];
  return details
    .filter((r) => r && has(r.label) && has(r.value))
    .slice(0, 6)
    .map((r) => ({ label: toPlainText(r.label).slice(0, 40), value: toPlainText(r.value).slice(0, 160) }));
}

// The button at the bottom of an email: text + where it opens. Types that are not listed get the customer's "View My Bookings".
const BUTTONS = {
  emergency_sos: null,
  commission_due_soon: { text: "Open Commission", path: "/dealer?tab=commission" },
  commission_overdue: { text: "Pay Commission", path: "/dealer?tab=commission" },
  commission_settled: { text: "View Commission", path: "/dealer?tab=commission" },
  document_verified: { text: "View Documents", path: "/dealer?tab=documents" },
  documents_verified: { text: "Open Dashboard", path: "/dealer" },
  document_rejected: { text: "Upload New File", path: "/dealer?tab=documents" },
  data_export_ready: { text: "Download my data", path: "/profile?tab=danger" },
  account_deleted: null,
  // roadside help: the email carries its own link (the trip with the assistance panel open) in extra.buttonPath
  roadside_requested: { text: "Open On-Road Assistance", path: "/profile?tab=bookings" },
  roadside_offer: { text: "Accept or decline the price", path: "/profile?tab=bookings" },
  roadside_finished: { text: "Review the charges", path: "/profile?tab=bookings" },
  roadside_charges_confirmed: { text: "View my booking", path: "/profile?tab=bookings" },
  roadside_staff_new: { text: "Open the request", path: "/dealer?tab=assistance" }, // the real link comes with the email (dealer or admin page)
  roadside_staff_unanswered: { text: "Answer the request", path: "/dealer?tab=assistance" },
};
const DEFAULT_BUTTON = { text: "📱 View My Bookings", path: "/profile?tab=bookings" };
function buttonFor(type) {
  return Object.prototype.hasOwnProperty.call(BUTTONS, type) ? BUTTONS[type] : DEFAULT_BUTTON;
}

/**
 * The last step for every email: turns the content into the values the ONE layout needs. It hides every block that has nothing in it
 * (no empty "Vehicle" row, no "$ USD", no empty Booking ID chip), so any email type, now or later, looks right.
 */
function finalizeParams(params, type, extra = {}) {
  const p = { ...params };
  p.email_subtitle = toPlainText(p.email_subtitle);
  p.admin_message = toPlainText(p.admin_message);
  p.footer_message = toPlainText(p.footer_message);
  p.preheader = p.email_subtitle || p.header_subtitle || "";

  // a message with no box styling of its own gets a neutral box
  if (has(p.admin_message) && (!p.admin_message_border || p.admin_message_border === "none")) {
    p.admin_message_bg = "#f0f9ff";
    p.admin_message_border = "4px solid #4ce3f7";
    p.admin_message_padding = "20px 24px";
    p.admin_message_margin = "0 0 24px";
  }
  p.message_display = show(p.admin_message);
  p.footer_display = show(p.footer_message);
  p.booking_chip_display = show(p.booking_id); // the pill itself is inline-block, so it stays centred

  // fixed rows
  p.row_vehicle_display = show(p.car_model);
  p.row_pickup_display = show(p.pickup);
  p.row_dropoff_display = show(p.dropoff);
  p.row_date_display = show(p.date_value);
  p.row_extra_display = show(p.extra_value);
  p.row_amount_display = show(p.total);
  // free rows
  const rows = normalizeRows(extra.details);
  for (let i = 1; i <= 6; i++) {
    const r = rows[i - 1];
    p[`g${i}_label`] = r ? r.label : "";
    p[`g${i}_value`] = r ? r.value : "";
    p[`g${i}_display`] = r ? "block" : "none";
  }
  const anyRow = [p.row_vehicle_display, p.row_pickup_display, p.row_dropoff_display, p.row_date_display, p.row_extra_display, p.row_amount_display].some((d) => d !== "none") || rows.length > 0;
  p.details_display = anyRow ? "block" : "none"; // the whole card is hidden when it would be empty
  if (anyRow && !has(p.details_title)) p.details_title = "Details";

  // button
  const b = buttonFor(type);
  if (b) {
    p.button_text = has(p.button_text) ? toPlainText(p.button_text) : b.text;
    // an email may carry its own link (for example a personal data-download link): only a path on our own site is accepted
    const own = typeof extra.buttonPath === "string" && extra.buttonPath.startsWith("/") && !extra.buttonPath.startsWith("//") && !/[\\\s<>"']/.test(extra.buttonPath) && extra.buttonPath.length < 300 ? extra.buttonPath : null;
    p.button_url = `${BRAND.siteUrl}${own || b.path}`;
    p.button_display = "block";
  } else {
    p.button_text = "";
    p.button_url = BRAND.siteUrl;
    p.button_display = "none";
  }
  p.site_url = BRAND.siteUrl;
  p.support_email = BRAND.supportEmail;
  p.support_phone = BRAND.supportPhone;
  p.year = String(new Date().getFullYear());
  return p;
}

/**
 * Applies an admin's saved wording on top of an email's default content. `saved` = the email_templates/{type} document. Only records
 * written by the new editor (version 2) count; the old editor's records (subject/html) never reached the emails and are ignored.
 */
function applyOverride(params, saved, values) {
  if (!saved || saved.version !== 2) return params;
  const p = { ...params };
  for (const [field, param] of Object.entries(FIELD_PARAM)) {
    const v = saved[field];
    if (typeof v === "string" && v.trim() !== "") p[param] = fillPlaceholders(v, values);
  }
  return p;
}

/** Checks what an admin wants to save. Returns { ok: true, value } (cleaned) or { ok: false, message }. */
function validateFields(input) {
  if (!input || typeof input !== "object") return { ok: false, message: "Nothing to save." };
  const value = {};
  for (const field of Object.keys(FIELD_LIMITS)) {
    const raw = input[field];
    if (raw === undefined || raw === null) { value[field] = ""; continue; }
    if (typeof raw !== "string") return { ok: false, message: `The ${field} must be text.` };
    const text = raw.replace(/\r\n/g, "\n").trim();
    if (text.length > FIELD_LIMITS[field]) return { ok: false, message: `The ${field} is too long (at most ${FIELD_LIMITS[field]} characters).` };
    if (/[<>]/.test(text)) return { ok: false, message: `The ${field} cannot contain < or >. Write plain text; the design is added for you.` };
    if (field !== "message" && /\n/.test(text)) return { ok: false, message: `The ${field} must be a single line.` };
    for (const name of placeholdersIn(text)) {
      if (!TOKEN_NAMES.includes(name)) return { ok: false, message: `Unknown placeholder {{${name}}}. Use the buttons to insert a valid one.` };
    }
    value[field] = text;
  }
  return { ok: true, value };
}

// ── the exact HTML the EmailJS layout produces, used for the admin preview (EmailJS escapes {{value}}, so do we) ──
const escapeHtml = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
function renderLayout(layoutHtml, params) {
  return String(layoutHtml)
    .replace(/\{\{\{\s*([A-Za-z0-9_]+)\s*\}\}\}/g, (_, k) => String(params[k] == null ? "" : params[k]))
    .replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) => escapeHtml(params[k]));
}

module.exports = {
  BRAND, FIELD_LIMITS, FIELD_PARAM, TOKENS, TOKEN_NAMES, valuesFor, fillPlaceholders, placeholdersIn, sampleInputs, reverseSamples,
  toPlainText, normalizeRows, buttonFor, finalizeParams, applyOverride, validateFields, renderLayout, escapeHtml,
};