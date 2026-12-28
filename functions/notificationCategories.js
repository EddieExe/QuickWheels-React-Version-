/* global module */
// functions/notificationCategories.js
// ONE place for: which category each notice type belongs to, which alerts can never be silenced, the default
// preferences, and the decision "may this push be sent to this person right now?". Pure logic (no Firebase), so it
// is tested on its own. The screen labels live in src/utils/notificationCategories.js: keep the category names in step.
//
// Quiet hours and the category switches only silence the PUSH banner. The bell inside the site still saves the notice.

const KINDS = ["customer", "dealer", "admin"];

const CATEGORIES = {
  customer: ["booking", "trips", "payments", "other"],
  dealer: ["bookings", "cancellations", "extensions", "documents", "reviews", "roadside"],
  admin: ["bookings", "money", "documents", "emergencies", "digest", "roadside"],
};

// EMAIL switches (dealer and admin only; a customer's emails are transactional). Every alert group above can have an email switch,
// except "emergencies": an emergency email always comes through.
const emailCategoriesFor = (kind) => (kind === "dealer" || kind === "admin" ? (CATEGORIES[kind] || []).filter((c) => c !== "emergencies") : []);

// notice type -> category. A type that is not listed has NO category: no switch can mute it (quiet hours still can).
const TYPE_CATEGORY = {
  customer: {
    booking: "booking", booking_confirmed: "booking", booking_update: "booking", booking_cancelled: "booking",
    booking_declined: "booking", booking_rejected: "booking", booking_on_hold: "booking", journey_completed: "booking",
    extension_approved: "booking", extension_declined: "booking", extension_rejected: "booking",
    trip_started: "trips", trip_reminder: "trips", pickup_reminder: "trips", upcoming_pickup: "trips",
    return_reminder: "trips", return_due: "trips", weather_alert: "trips", trip_update: "trips",
    pickup_soon: "trips", pickup_day: "trips", trip_upcoming: "trips", return_today: "trips", late_return: "trips",
    payment_received: "payments", refund_issued: "payments", refund_initiated: "payments", extra_charges: "payments",
    general: "other", review_request: "other",
  },
  dealer: {
    booking: "bookings", new_booking: "bookings", booking_request: "bookings", booking_confirmed: "bookings",
    booking_update: "bookings", action_needed: "bookings", payment_received: "bookings", trip_update: "bookings",
    journey_completed: "bookings", no_show: "bookings", no_show_penalty: "bookings",
    booking_cancelled: "cancellations", booking_canceled: "cancellations",
    extension_request: "extensions", extension_requested: "extensions", late_return: "extensions",
    late_return_alert: "extensions", return_due: "extensions",
    documents_verified: "documents", documents_under_verification: "documents", document_verified: "documents",
    document_rejected: "documents", dealer_document: "documents",
    review_received: "reviews",
    roadside_update: "roadside", // progress of a roadside request (customer answered, charges settled ...). New and unanswered requests use breakdown_request and always alert.
  },
  admin: {
    new_booking: "bookings", booking_event: "bookings", review: "bookings",
    dealer_document: "documents",
    dealer_payment_details: "money",
    roadside_update: "roadside",
    daily_digest: "digest",
    sos_alert: "emergencies", emergency_sos: "emergencies", breakdown_request: "emergencies", assistance_requested: "emergencies",
  },
};

// Alerts that are ALWAYS sent (not silenced by a switch or by quiet hours).
const MUST_SEND = {
  customer: new Set(["sos_alert", "emergency_sos", "assistance_requested", "assistance_update", "no_show", "no_show_penalty", "refund_failed", "test"]),
  dealer: new Set(["sos_alert", "breakdown_request", "assistance_requested", "document_rejected", "refund_failed", "test"]),
  admin: new Set(["sos_alert", "emergency_sos", "breakdown_request", "assistance_requested", "refund_failed", "test"]),
};

const DEFAULT_FROM = "22:00";
const DEFAULT_TO = "07:00";
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function defaultPrefs(kind) {
  const cats = {};
  for (const c of CATEGORIES[kind] || []) cats[c] = true;
  const emailCats = {};
  for (const c of emailCategoriesFor(kind)) emailCats[c] = true;
  return { cats, quiet: { on: kind === "customer", from: DEFAULT_FROM, to: DEFAULT_TO }, emailCats };
}

// The saved record of one kind, with every missing or invalid part replaced by the default.
function effectivePrefs(kind, saved) {
  const d = defaultPrefs(kind);
  const s = saved && typeof saved === "object" ? saved : {};
  const cats = { ...d.cats };
  if (s.cats && typeof s.cats === "object") for (const c of Object.keys(cats)) if (typeof s.cats[c] === "boolean") cats[c] = s.cats[c];
  const emailCats = {};
  for (const c of emailCategoriesFor(kind)) emailCats[c] = s.emailCats && typeof s.emailCats[c] === "boolean" ? s.emailCats[c] : true;
  const q = s.quiet && typeof s.quiet === "object" ? s.quiet : {};
  const quiet = {
    on: typeof q.on === "boolean" ? q.on : d.quiet.on,
    from: typeof q.from === "string" && TIME_RE.test(q.from) ? q.from : d.quiet.from,
    to: typeof q.to === "string" && TIME_RE.test(q.to) ? q.to : d.quiet.to,
  };
  return { cats, quiet, emailCats };
}

// Checks what the browser sent for one kind. Returns { ok:true, value } or { ok:false, message }.
function cleanKindPrefs(kind, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Invalid settings." };
  const allowed = CATEGORIES[kind];
  const cats = {};
  for (const c of allowed) {
    const v = input.cats ? input.cats[c] : undefined;
    if (v !== undefined && typeof v !== "boolean") return { ok: false, message: "Invalid settings." };
    cats[c] = v === undefined ? true : v;
  }
  if (input.cats && typeof input.cats === "object") {
    for (const k of Object.keys(input.cats)) if (!allowed.includes(k)) return { ok: false, message: "Unknown alert group." };
  }
  const q = input.quiet;
  if (!q || typeof q !== "object" || typeof q.on !== "boolean") return { ok: false, message: "Invalid quiet hours." };
  if (typeof q.from !== "string" || !TIME_RE.test(q.from) || typeof q.to !== "string" || !TIME_RE.test(q.to)) return { ok: false, message: "Quiet hours need times like 22:00 and 07:00." };
  if (q.on && q.from === q.to) return { ok: false, message: "Quiet hours cannot start and end at the same time." };
  // Email switches are optional in what the browser sends (an older screen does not send them: the saved ones are kept).
  let emailCats;
  if (input.emailCats !== undefined) {
    const allowedEmail = emailCategoriesFor(kind);
    if (!input.emailCats || typeof input.emailCats !== "object" || Array.isArray(input.emailCats)) return { ok: false, message: "Invalid email settings." };
    emailCats = {};
    for (const c of allowedEmail) {
      const v = input.emailCats[c];
      if (v !== undefined && typeof v !== "boolean") return { ok: false, message: "Invalid email settings." };
      emailCats[c] = v === undefined ? true : v;
    }
    for (const k of Object.keys(input.emailCats)) if (!allowedEmail.includes(k)) return { ok: false, message: "Unknown email group." };
  }
  return { ok: true, value: { cats, quiet: { on: q.on, from: q.from, to: q.to }, ...(emailCats ? { emailCats } : {}) } };
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Quiet hours always run on India time (IST = UTC + 5:30). A window such as 22:00 to 07:00 crosses midnight.
function isQuietNow(quiet, nowMs) {
  if (!quiet || !quiet.on) return false;
  const m = ((Math.floor(nowMs / 60000) + 330) % 1440 + 1440) % 1440;
  const from = toMinutes(quiet.from);
  const to = toMinutes(quiet.to);
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

// msg may carry cat (an explicit category, used by the admin booking events) and must (true = never silence).
function categoryFor(kind, msg) {
  const cats = CATEGORIES[kind] || [];
  if (msg && typeof msg.cat === "string" && cats.includes(msg.cat)) return msg.cat;
  const t = msg && typeof msg.type === "string" ? msg.type : "";
  const found = (TYPE_CATEGORY[kind] || {})[t];
  if (found) return found;
  if (t.startsWith("commission")) return kind === "dealer" ? "documents" : kind === "admin" ? "money" : null;
  return null;
}

function isMust(kind, msg) {
  if (msg && msg.must === true) return true;
  const t = msg && typeof msg.type === "string" ? msg.type : "";
  return !!(MUST_SEND[kind] && MUST_SEND[kind].has(t));
}

// May this EMAIL be sent to this person? cat = the alert group of the email; saved = their notification_prefs document (or null).
// An emergency (must-send) email always comes through. A person with no saved record gets every email.
function emailAllowed(kind, cat, type, saved) {
  if (!KINDS.includes(kind) || isMust(kind, { type })) return true;
  const eff = effectivePrefs(kind, saved && saved[kind]);
  return !(cat && eff.emailCats[cat] === false);
}

// kind = "customer" | "dealer" | "admin" (who the alert is for); saved = the person's notification_prefs document (or null)
function shouldSend(kind, msg, saved, nowMs) {
  if (!KINDS.includes(kind) || isMust(kind, msg)) return { send: true, reason: "" };
  const eff = effectivePrefs(kind, saved && saved[kind]);
  const cat = categoryFor(kind, msg);
  if (cat && eff.cats[cat] === false) return { send: false, reason: "category" };
  if (isQuietNow(eff.quiet, nowMs)) return { send: false, reason: "quiet" };
  return { send: true, reason: "" };
}

module.exports = { KINDS, CATEGORIES, TYPE_CATEGORY, MUST_SEND, defaultPrefs, effectivePrefs, cleanKindPrefs, isQuietNow, categoryFor, isMust, shouldSend, emailCategoriesFor, emailAllowed };