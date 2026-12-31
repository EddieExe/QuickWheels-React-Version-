/* global require, module, Buffer, fetch */
// location: src/functions/index.js

const { onSchedule } = require("firebase-functions/v2/scheduler");
const {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentWritten,
} = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { getAuth } = require("firebase-admin/auth");
const { planDealerVerification, mergeDocumentDetails, ALL_DEALER_DOCS, DOC_LABELS } = require("./dealerVerification");
const https = require("https");
const crypto = require("crypto");
const {
  getEmailSubject,
  buildTemplateParams,
  sendEmailOnce,
  queueDocToBooking,
  queueDocToExtra,
  RETRY_DELAYS_MS,
  MAX_EMAIL_RETRIES,
} = require("./emailCore");
const { createPaymentRecord, createNoShowPenalty, createLateReturnPenalty, syncLedgerOnEnd } = require("./paymentLedger");
const { calculateNoShowPenalty, calculateLateReturnPenalty, calculateRefundAmount } = require("./paymentConfig");
const { makeCommissionActions } = require("./commissionActions");
const { makeDealerRazorpay } = require("./dealerRazorpay");
const { makeDealerPrivacy } = require("./dealerPrivacy");
const { getMessaging } = require("firebase-admin/messaging");
const { makePush } = require("./pushNotifications");
const { emailAllowed } = require("./notificationCategories");
const { customerLink, dealerLink, adminLink } = require("./notificationLinks");
const { adminBookingEvents, adminReviewEvent } = require("./adminPushEvents");
const { planReminders, buildReminderNotice } = require("./commissionReminders");
const { returnReminderDue, returnReminderText, reviewRequestDue, reviewRequestText } = require("./tripReminders");
const { makeEmailTemplatesAdmin } = require("./emailTemplatesAdmin");
const { makePersonalData } = require("./personalData");
const { summarizeBookings, summarizeDealers, summarizeCommissions, summarizeHealth, buildDigest } = require("./adminDigest");
const { cancelNotice } = require("./cancelNotice");
const { makeSosAlerts } = require("./sosAlerts");
const { makeRoadsideRequests } = require("./roadsideRequests");

initializeApp();
const db = getFirestore();

// Cost and abuse guard: no function may scale beyond 10 copies at once, so a flood of
// requests (or a bug that loops) cannot run up an unlimited bill.
setGlobalOptions({ maxInstances: 10 });

const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");
const RAZORPAY_KEY_ID = defineSecret("RAZORPAY_KEY_ID");
const RAZORPAY_KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const TWILIO_ACCOUNT_SID = defineSecret("TWILIO_ACCOUNT_SID");
const TWILIO_AUTH_TOKEN = defineSecret("TWILIO_AUTH_TOKEN");
const TWILIO_PHONE_NUMBER = defineSecret("TWILIO_PHONE_NUMBER");
// Every email is sent through Gmail with an app password kept in Secret Manager:
//   firebase functions:secrets:set GMAIL_APP_PASSWORD
const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");

// ── System Logging ─────────────────────────────────────────
// "I ran" record of a repeating server job, shown on the admin System Monitor (system_status/{name}).
// It must never break the job itself.
async function writeHeartbeat(name, data) {
  try {
    await db.collection("system_status").doc(name).set({ ...data, lastRunAt: FieldValue.serverTimestamp() });
  } catch (err) {
    console.error(`Failed to write heartbeat ${name}:`, err.message);
  }
}

async function logSystemEvent(level, message, details = {}) {
  try {
    await db.collection("system_logs").add({
      level, // 'info', 'warn', 'error'
      message,
      details,
      timestamp: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("Failed to write system log:", err.message);
  }
}

// <rate-limit>
// ── Abuse protection ───────────────────────────────────────
// Per-user request limit for callable functions (fixed time window, counted in Firestore
// document rate_limits/{key}_{uid}). Browsers cannot read or write rate_limits at all (no rule
// exists for it), only these functions can. If the check itself breaks, the request is allowed:
// a problem here must never block a real payment or an SOS.
async function enforceRateLimit(uid, key, max, windowSec) {
  const windowId = Math.floor(Date.now() / (windowSec * 1000));
  const ref = db.collection("rate_limits").doc(`${key}_${uid}`);
  let allowed = true;
  try {
    allowed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() : null;
      const count = d && d.windowId === windowId ? Number(d.count) || 0 : 0;
      if (count >= max) return false;
      tx.set(ref, { key, uid, windowId, count: count + 1, updatedAt: FieldValue.serverTimestamp() });
      return true;
    });
  } catch (err) {
    console.error("[rateLimit] check failed, allowing the request:", err.message);
    return;
  }
  if (!allowed) {
    throw new HttpsError("resource-exhausted", "Too many requests. Please wait a few minutes and try again.");
  }
}

// Old counters are useless after a day. Runs from the 15-minute scheduler.
async function cleanupRateLimits() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const snap = await db.collection("rate_limits").where("updatedAt", "<", cutoff).limit(300).get();
  if (snap.empty) return;
  const batch = db.batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}
// </rate-limit>

// <report-error>
// ── Error reporting ────────────────────────────────────────
// Writes to the Cloud Functions log WITH the stack trace (Firebase groups these under
// "Error Reporting") and to the system_logs collection that admins can read. The same problem
// is written at most once per 30 minutes per server instance, so a scheduler that hits the same
// bug every 15 minutes does not flood the log.
const _errorSeen = new Map();
async function reportError(source, err, details = {}) {
  const message = String((err && err.message) || err).slice(0, 500);
  console.error(`[${source}]`, (err && err.stack) || message);
  const sig = `${source}|${message}|${details.bookingId || details.requestId || ""}`;
  const last = _errorSeen.get(sig);
  if (last && Date.now() - last < 30 * 60 * 1000) return;
  _errorSeen.set(sig, Date.now());
  if (_errorSeen.size > 500) _errorSeen.clear();
  let safe = {};
  try {
    safe = JSON.parse(JSON.stringify(details));
  } catch (e) {
    safe = {};
  }
  await logSystemEvent("error", `[${source}] ${message}`, { ...safe, source });
}
// </report-error>

async function logEmailResult(templateParams, type, result) {
  await db.collection("email_logs").add({
    to: templateParams.email,
    type,
    subject: templateParams.email_subject,
    success: result.success,
    error: result.success ? null : result.error,
    sentAt: FieldValue.serverTimestamp(),
  });
}

// ── Status constants ─────────────────────────────────────
const WATCHABLE = [
  "pending_approval",
  "confirmed",
  "upcoming_trip",
  "pickup_awaited",
  "ongoing_trip",
  "return_pending",
  // These used to be missing, so a booking left in any of them (dealer started the
  // pickup or the return and never finished) was never looked at again.
  "picked_up",
  "pickup_inspected",
  "pickup_verified",
  "driver_arrived",
  "return_inspected",
  "extra_charges",
  "on_hold",
];

const VALID_TRANSITIONS = {
  pending_approval: ["confirmed", "rejected", "on_hold", "cancelled"],
  // "no_show" added: a booking whose pickup day passed while still "confirmed" (the
  // scheduler never saw the pickup day) must be able to close as a no-show.
  confirmed: ["upcoming_trip", "pickup_awaited", "on_hold", "cancelled", "no_show"],
  upcoming_trip: ["pickup_awaited", "on_hold", "cancelled", "no_show"],
  pickup_awaited: ["ongoing_trip", "no_show", "cancelled"],
  ongoing_trip: ["return_pending", "completed", "cancelled"],
  return_pending: ["completed", "cancelled"],
  on_hold: ["confirmed", "cancelled", "rejected"],
};

// Statuses after which the booking no longer holds the car.
const RELEASES_AVAILABILITY = new Set(["cancelled", "rejected", "completed", "no_show"]);

function parseDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "object" && typeof value.seconds === "number")
    return new Date(value.seconds * 1000);
  if (typeof value === "string") {
    const s = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value;
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

// A date-only return date ("2026-10-12") means "by the END of that day, India time".
// parseDate() above reads it as the START of the day, which is right for "return day
// begins" but wrong for "when is the car late". Same rule as paymentConfig.js.
function returnDeadline(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T23:59:59.999+05:30`);
  }
  return parseDate(value);
}

// A date-only pickup date ("2026-10-11") means the customer may collect the car at ANY
// time that day (the dealer screen says "Flexible"). So a no-show is judged from the END
// of that day (India time) plus the 2h grace -- not from the start of the day, which
// marked same-day pickups as no-show at about 7:30 am. A pickup WITH a time of day keeps
// "pickup time + 2h".
function noShowDeadline(rawPickup, pickup) {
  const base =
    typeof rawPickup === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawPickup)
      ? new Date(`${rawPickup}T23:59:59.999+05:30`)
      : pickup;
  return base ? base.getTime() + 2 * 60 * 60 * 1000 : null;
}

async function transition(
  bookingId,
  currentStatus,
  newStatus,
  reason,
  extra = {},
) {
  const allowed = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(newStatus))
    return { success: false, error: "Invalid transition" };

  const ref = db.collection("bookings").doc(bookingId);

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("Not found");
      if (snap.data().status !== currentStatus)
        throw new Error("Status changed concurrently");

      tx.update(ref, {
        status: newStatus,
        previousStatus: currentStatus,
        statusUpdatedAt: FieldValue.serverTimestamp(),
        statusUpdatedBy: "system",
        statusTransitionReason: reason,
        // Same per-status timestamp the client-side transition writes.
        [`timeline.${newStatus}`]: new Date().toISOString(),
        ...extra,
      });

      // Audit trail, same shape as the client-side transitionBookingStatus().
      tx.set(ref.collection("statusHistory").doc(`${Date.now()}_${newStatus}`), {
        status: newStatus,
        previousStatus: currentStatus,
        timestamp: new Date().toISOString(),
        confirmedBy: "system",
        reason,
      });

      // FIX: a backend no-show (or cancel/complete) never released the car's
      // slot in /bookingAvailability — only the client-side transition did —
      // so a car stayed "booked" for other customers after a server-side
      // no-show.
      if (RELEASES_AVAILABILITY.has(newStatus)) {
        tx.delete(db.collection("bookingAvailability").doc(bookingId));
      }
    });

    // Log the successful transition
    await logSystemEvent(
      "info",
      `Transitioned booking ${bookingId} from ${currentStatus} to ${newStatus}`,
      { reason },
    );

    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function sendNotification(userId, type, data) {
  if (!userId) return;
  try {
    await db.collection("notifications").add({
      userId,
      type,
      ...data,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.warn("Notification failed:", e.message);
  }
}

// extra: optional per-type payload (e.g. { penaltyAmount } or { lateFee,
// hoursLate }) that gets merged into the queued doc so the eventual email
// send has the real numbers instead of always showing $0.00 — this was
// previously being computed by processBooking() but never actually passed
// through to the queue.
// Firestore rejects `undefined` values; drop them before writing.
function stripUndefined(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

// Queue a customer email without ever letting an email problem break the real work.
async function emailCustomerSafe(booking, bookingId, type, extra = {}) {
  try {
    if (!booking || !booking.userEmail) return;
    await sendReminderEmail({ ...booking, id: bookingId }, type, extra);
  } catch (err) {
    await reportError("email-queue", err, { type, bookingId });
  }
}

// Queue an email to a DEALER (commission and document emails). The address is the dealer's own (dealers/{id}.ownerEmail).
// Like emailCustomerSafe it can never break the real work. extra.note = the text to show; extra.paymentRef = a payment reference.
// May this person be emailed? Their email switches (Profile > Notifications) decide; an emergency (must-send) email always goes,
// and a missing or unreadable settings record never blocks an email.
// Whose settings? The account that owns this address; failing that (the dealer's business e-mail may differ from the login e-mail),
// the dealer's own login account. hint = { dealerUid, dealerId } (dealer emails only).
async function uidForStaffEmail(email, hint = {}) {
  const plain = String(email);
  const lower = plain.toLowerCase();
  // The profile document (users/{email}) often has no "uid" field, so ask Firebase Authentication: it knows the uid of every e-mail.
  // That is the uid under which the person's switches were saved (notification_prefs/{uid}).
  try {
    const rec = await getAuth().getUserByEmail(lower);
    if (rec && rec.uid) return rec.uid;
  } catch (err) {
    // no sign-in account for this address: try the other ways below
  }
  for (const id of [plain, lower]) {
    const u = await db.collection("users").doc(id).get();
    if (u.exists && u.data().uid) return u.data().uid;
  }
  for (const f of [["email", lower], ["email", plain]]) {
    const q = await db.collection("users").where(f[0], "==", f[1]).limit(1).get();
    let uid = null;
    q.forEach((d) => { if (!uid && d.data().uid) uid = d.data().uid; });
    if (uid) return uid;
  }
  if (hint.dealerUid) return hint.dealerUid;
  if (hint.dealerId) {
    const q = await db.collection("users").where("dealerId", "==", hint.dealerId).limit(1).get();
    let uid = null;
    q.forEach((d) => { if (!uid && d.data().uid) uid = d.data().uid; });
    if (uid) return uid;
  }
  return null;
}

async function staffEmailOk(email, kind, cat, type, hint = {}) {
  try {
    if (!cat || !email) return true;
    const uid = await uidForStaffEmail(email, hint);
    if (!uid) {
      await logSystemEvent("warn", `Email switches could not be checked for ${email} (${type}): no account found for this address`, { type, kind });
      return true;
    }
    const p = await db.collection("notification_prefs").doc(uid).get();
    const ok = emailAllowed(kind, cat, type, p.exists ? p.data() : null);
    if (!ok) await logSystemEvent("info", `Email ${type} to ${email} skipped: switched off in Profile > Notifications`, { type, kind });
    return ok;
  } catch (err) {
    return true;
  }
}

// The alert group (= email switch) of a dealer email type. Commission and document emails follow "Documents and commission".
const dealerEmailCat = (type) => (/^(commission|document)/.test(type) ? "documents" : /^roadside/.test(type) ? "roadside" : null);

async function emailDealerSafe(dealerId, type, extra = {}, cat = null) {
  try {
    if (!dealerId) return;
    const snap = await db.collection("dealers").doc(dealerId).get();
    if (!snap.exists) return;
    const d = snap.data();
    const to = d.ownerEmail || d.email;
    if (!to) {
      await logSystemEvent("warn", `Dealer email not sent (${type}): dealer ${dealerId} has no email address`, { dealerId });
      return;
    }
    if (!(await staffEmailOk(to, "dealer", cat || dealerEmailCat(type), type, { dealerId, dealerUid: d.ownerUid || d.userId || d.uid }))) return; // the dealer switched this email off
    await db.collection("email_queue").add(stripUndefined({
      to, type, userEmail: to, userName: d.ownerName || d.businessName || to,
      bookingId: "", note: extra.note, paymentRef: extra.paymentRef,
      carModel: extra.carModel, buttonPath: extra.buttonPath,
      details: Array.isArray(extra.details) ? extra.details.slice(0, 6) : undefined, // label/value rows for the details card
      createdAt: FieldValue.serverTimestamp(), sent: false, retryCount: 0,
    }));
  } catch (err) {
    await reportError("email-queue", err, { type, dealerId });
  }
}

// Queue an email to EVERY admin (the admins collection and the users flagged isAdmin), each only if THEY have not switched it off.
async function emailAdminsSafe(type, extra = {}, cat = null) {
  try {
    const to = new Set();
    const a = await db.collection("admins").get();
    a.forEach((d) => { if (String(d.id).includes("@")) to.add(String(d.id).toLowerCase()); });
    const u = await db.collection("users").where("isAdmin", "==", true).get();
    u.forEach((d) => { if (String(d.id).includes("@")) to.add(String(d.id).toLowerCase()); });
    for (const email of to) {
      if (!(await staffEmailOk(email, "admin", cat, type))) continue;
      await db.collection("email_queue").add(stripUndefined({
        to: email, type, userEmail: email, userName: "Admin",
        bookingId: "", note: extra.note, carModel: extra.carModel, buttonPath: extra.buttonPath,
        details: Array.isArray(extra.details) ? extra.details.slice(0, 6) : undefined,
        createdAt: FieldValue.serverTimestamp(), sent: false, retryCount: 0,
      }));
    }
  } catch (err) {
    await reportError("email-queue", err, { type });
  }
}

async function sendReminderEmail(booking, type, extra = {}) {
  await db.collection("email_queue").add(stripUndefined({
    to: booking.userEmail,
    type,
    // The number the customer knows (QW-...), not the long database id.
    bookingId: booking.bookingId || booking.id,
    bookingDocId: booking.id,
    carModel: booking.carModel,
    userName: booking.userName || booking.userEmail,
    userEmail: booking.userEmail,
    pickup: booking.pickup,
    dropoff: booking.dropoff,
    pickupDate: booking.pickupDate,
    dropoffDate: booking.dropoffDate,
    total: booking.total,
    // Carries the customer's real currency into the queue — without this,
    // buildTemplateParams() in emailCore.js has nothing to fall back on but
    // USD, regardless of what currency the booking was actually made in.
    currency: booking.currency || "USD",
    currencySymbol: booking.currencySymbol || "$",
    totalDisplayed: booking.totalDisplayed ?? null,
    exchangeRateAtBooking: booking.exchangeRateAtBooking ?? null,
    ...extra,
    createdAt: FieldValue.serverTimestamp(),
    sent: false,
    retryCount: 0,
  }));
}

// <stuck-helpers>
// Bookings that sit in a middle step because nobody did the next step. The server
// reminds the dealer, then escalates (customer notice + "needs attention" flag that
// the dealer card and the admin bell show). It never cancels on its own, because the
// car may really be with the customer.
const STUCK_RULES = {
  picked_up: { hours: [6, 24], text: "Car handed over but the pickup inspection was never started", customer: "pickup" },
  pickup_inspected: { hours: [6, 24], text: "Pickup inspection done but the handover was never verified", customer: "pickup" },
  pickup_verified: { hours: [6, 24], text: "Handover verified but payment / trip start was never confirmed", customer: "pickup" },
  driver_arrived: { hours: [6, 24], text: "Car is back but the return inspection was never started", customer: "return" },
  return_inspected: { hours: [6, 24], text: "Return inspected but extra charges were never reviewed", customer: "return" },
  extra_charges: { hours: [6, 24], text: "Extra charges recorded but the trip was never closed", customer: "return" },
  on_hold: { hours: [24, 72], text: "Booking has been on hold with no decision", customer: "hold" },
  return_pending: { hours: [24, 72], text: "Return date passed and the car was never marked as returned", customer: "return" },
};
const STAGE_TIME_FIELD = {
  picked_up: "pickedUpAt",
  pickup_inspected: "pickupInspectedAt",
  pickup_verified: "pickupVerifiedAt",
  driver_arrived: "driverArrivedAt",
  return_inspected: "returnInspectedAt",
  extra_charges: "extraChargesAt",
};

// When did the booking reach its current status? Takes the NEWEST of the known stamps,
// because a stale older stamp would raise a false alarm. Returns null if nothing is known.
function statusSinceMs(b) {
  const s = b.status;
  if (s === "return_pending") {
    const d = returnDeadline(b.dropoffDate);
    return d ? d.getTime() : null;
  }
  const stamps = [b.statusUpdatedAt, b.timeline && b.timeline[s], b[`${s}At`], STAGE_TIME_FIELD[s] && b[STAGE_TIME_FIELD[s]]];
  let best = null;
  for (const v of stamps) {
    const d = parseDate(v);
    if (d && (best === null || d.getTime() > best)) best = d.getTime();
  }
  return best;
}

function stuckLevel(b, nowMs) {
  const rule = STUCK_RULES[b.status];
  if (!rule) return null;
  const since = statusSinceMs(b);
  if (since === null) return null;
  const hours = Math.max(0, (nowMs - since) / 3600000);
  const level = hours >= rule.hours[1] ? 2 : hours >= rule.hours[0] ? 1 : 0;
  return { level, hours: Math.floor(hours), since };
}

function stuckAgeText(hours) {
  return hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`;
}
// </stuck-helpers>

async function flagStuckBooking(booking, nowMs) {
  try {
    const r = stuckLevel(booking, nowMs);
    if (!r || r.level === 0) return;
    const prev = booking.needsAttention;
    const prevLevel = prev && prev.status === booking.status ? Number(prev.level) || 0 : 0;
    if (r.level <= prevLevel) return; // already told at this level
    const rule = STUCK_RULES[booking.status];
    const reason = `${rule.text} (${stuckAgeText(r.hours)} ago)`;
    await db.collection("bookings").doc(booking.id).update({
      needsAttention: {
        status: booking.status, level: r.level, reason,
        since: new Date(r.since).toISOString(), flaggedAt: new Date().toISOString(),
      },
    });
    const car = booking.carModel || "a car";
    await dealerNotice(booking.dealerId, {
      type: "action_needed",
      title: r.level === 2 ? "Booking stuck - action needed" : "Reminder: finish this booking step",
      message: `${who(booking)} - ${car}: ${reason}. Finish the next step, or cancel the booking if it will not go ahead.`,
      bookingId: booking.id, color: r.level === 2 ? "#ef4444" : "#f59e0b",
      priority: r.level === 2 ? "critical" : "high",
      customerName: booking.userName, customerEmail: booking.userEmail,
    });
    if (r.level === 2 && booking.userId) {
      const text = {
        pickup: `Your pickup of ${car} is taking longer than expected. Please contact the dealer if you still need help.`,
        return: `Your return of ${car} is still being processed by the dealer. Please contact them if you have questions.`,
        hold: `Your booking for ${car} is still on hold. You can contact the dealer, or cancel it from My Bookings.`,
      }[rule.customer];
      await sendNotification(booking.userId, "general", {
        title: "Your booking needs an update", body: text, message: text,
        icon: "\u23F3", color: "#f59e0b", priority: "medium", bookingId: booking.id,
      });
    }
  } catch (err) {
    await reportError("stuck-flag", err, { bookingId: booking.id });
  }
}

async function processBooking(booking) {
  // Add logging at the beginning
  await logSystemEvent("info", `Processing booking ${booking.id}`, {
    status: booking.status,
  });

  const now = Date.now();
  const pickup = parseDate(booking.pickupDate);
  const dropoff = parseDate(booking.dropoffDate);
  const status = booking.status;

  await flagStuckBooking(booking, now);

  if (status === "pending_approval") {
    const createdAt = parseDate(booking.createdAt);
    if (createdAt && now >= createdAt.getTime() + 60 * 60 * 1000) {
      const res = await transition(
        booking.id,
        status,
        "confirmed",
        "Auto-confirmed after 60 minutes",
      );
      if (res.success) {
        await sendNotification(booking.userId, "booking_confirmed", {
          title: "Booking Auto-Confirmed",
          body: `Your booking for ${booking.carModel} has been confirmed.`,
          bookingId: booking.id,
        });
        // FIX: this was the actual gap — statusScheduler.js's client-side
        // pendingToConfirmed rule calls createPaymentRecord() here, but
        // this backend auto-confirm path never did. Any booking that
        // happened to auto-confirm while no browser tab was open silently
        // skipped revenue/commission tracking. createPaymentRecord() is
        // idempotent (checks for an existing payment doc by bookingDocId
        // first), so this is safe even if the client scheduler or a
        // dealer/admin manual-approval path handles the same booking at
        // nearly the same moment.
        try {
          await createPaymentRecord(db, booking);
        } catch (err) {
          console.error(
            `[A9.1] Payment record creation failed for ${booking.id}:`,
            err.message,
          );
          await logSystemEvent(
            "error",
            `Payment record creation failed for booking ${booking.id}`,
            { bookingId: booking.id, error: err.message },
          );
        }
        await sendReminderEmail(booking, "booking_confirmed");
        console.log(`[A9.1] Auto-confirmed ${booking.id}`);
      }
    }
    return;
  }

  if (status === "confirmed" && pickup) {
    const windowStart = pickup.getTime() - 24 * 60 * 60 * 1000;
    if (now >= windowStart && now < pickup.getTime()) {
      const res = await transition(
        booking.id,
        status,
        "upcoming_trip",
        "Trip starts within 24 hours",
      );
      if (res.success) {
        await sendNotification(booking.userId, "trip_upcoming", {
          title: "Trip Tomorrow!",
          body: `Your ${booking.carModel} pickup is tomorrow.`,
          bookingId: booking.id,
        });
        await sendReminderEmail(booking, "pickup_reminder");
      }
      return;
    }
  }

  if (["confirmed", "upcoming_trip"].includes(status) && pickup) {
    // Was "now < pickup + 24h": if the scheduler missed that one day, the booking never
    // moved again. Now the window lasts until the no-show deadline; after it, the
    // no-show rule below takes over.
    const dayEnd = noShowDeadline(booking.pickupDate, pickup) ?? pickup.getTime() + 24 * 60 * 60 * 1000;
    if (now >= pickup.getTime() && now < dayEnd) {
      const res = await transition(
        booking.id,
        status,
        "pickup_awaited",
        "Pickup day has arrived",
      );
      if (res.success) {
        await sendNotification(booking.userId, "pickup_day", {
          title: "Pickup Day!",
          body: `Today is your pickup day for ${booking.carModel}.`,
          bookingId: booking.id,
        });
        // A booking that went "upcoming" first already got the pickup email 24 hours ahead; one made on the
        // same day skipped that step, so this is its pickup email.
        if (status === "confirmed") await sendReminderEmail(booking, "pickup_reminder");
      }
      return;
    }
  }

  if (["pickup_awaited", "confirmed", "upcoming_trip"].includes(status) && pickup && !booking.pickupConfirmed) {
    const noShowTime = noShowDeadline(booking.pickupDate, pickup);
    if (noShowTime !== null && now >= noShowTime) {
      // FIX: was a flat 50% of total, inconsistent with both
      // bookingStatus.js's identical inline flat calc and with
      // paymentConfig.js's own (previously unused) percentage formula.
      // Now uses the same canonical calculateNoShowPenalty() as
      // bookingStatus.js, so the two can't drift apart.
      const { penaltyAmount: penalty } = calculateNoShowPenalty(booking.total || 0);
      const res = await transition(
        booking.id,
        status,
        "no_show",
        "Customer did not show up within 2 hours",
        {
          noShowAt: FieldValue.serverTimestamp(),
          penaltyApplied: true,
          penaltyAmount: penalty,
          penaltyPercent: 20,
        },
      );
      if (res.success) {
        await sendNotification(booking.userId, "no_show", {
          title: "No-Show Recorded",
          body: `You missed your pickup for ${booking.carModel}. A penalty of $${penalty} applies.`,
          bookingId: booking.id,
        });
        // Ledger entry — mirrors what statusScheduler.js now does
        // client-side. Populates /penalties, previously dead.
        try {
          await createNoShowPenalty(db, booking);
        } catch (err) {
          console.error(`[A9.2] No-show penalty record failed for ${booking.id}:`, err.message);
          await logSystemEvent("error", `No-show penalty record failed for booking ${booking.id}`, { bookingId: booking.id, error: err.message });
        }
        await sendReminderEmail(booking, "no_show_penalty", {
          penaltyAmount: penalty,
        });
        console.log(`[A9.2] No-show ${booking.id}, penalty $${penalty}`);
      }
      return;
    }
  }

  if (status === "ongoing_trip" && dropoff) {
    // FIX: had an upper bound (return day only), so a trip the scheduler
    // missed for 24h+ stayed "ongoing_trip" forever and never reached the
    // late-return fee. Anything past its drop-off time is now return_pending.
    if (now >= dropoff.getTime()) {
      const res = await transition(
        booking.id,
        status,
        "return_pending",
        "Return day — car return expected today",
      );
      if (res.success) {
        await sendNotification(booking.userId, "return_today", {
          title: "Return Due Today",
          body: `Please return ${booking.carModel} today.`,
          bookingId: booking.id,
        });
        await sendReminderEmail(booking, "return_reminder");
      }
      return;
    }
  }

  const returnDue = returnDeadline(booking.dropoffDate);
  if (
    status === "return_pending" &&
    returnDue &&
    !booking.dropoffConfirmed &&
    !booking.lateReturnNotified
  ) {
    const lateTime = returnDue.getTime() + 2 * 60 * 60 * 1000;
    if (now >= lateTime) {
      const hoursLate = Math.max(
        1,
        Math.round((now - returnDue.getTime()) / 3600000),
      );
      // FIX: was a flat $200/hour with no cap, inconsistent with both
      // bookingStatus.js's identical inline flat calc and with
      // paymentConfig.js's own (previously unused) daily-rate-based
      // formula. Now uses the same canonical calculateLateReturnPenalty()
      // as bookingStatus.js — dailyRate x extraDays x 1.5, 2h grace,
      // 7-day cap — so the two can't drift apart. lateReturnHours is kept
      // alongside the new lateReturnFee for display continuity.
      const dailyRate = (booking.total || 0) / (booking.days || 1);
      const penaltyResult = calculateLateReturnPenalty(
        dailyRate,
        booking.dropoffDate,
        new Date(now),
      );
      const fee = penaltyResult.isLate ? penaltyResult.penaltyAmount : 0;

      await db.runTransaction(async (tx) => {
        const ref = db.collection("bookings").doc(booking.id);
        const snap = await tx.get(ref);
        if (snap.data().lateReturnNotified) return;
        tx.update(ref, {
          lateReturnNotified: true,
          lateReturnAt: FieldValue.serverTimestamp(),
          lateReturnHours: hoursLate,
          lateReturnFee: fee,
        });
      });

      await sendNotification(booking.userId, "late_return", {
        title: "Late Return Fee Applied",
        body: `Your ${booking.carModel} is ${hoursLate}h overdue. Fee: $${fee}.`,
        bookingId: booking.id,
      });
      // Ledger entry — mirrors what statusScheduler.js now does
      // client-side. Populates /penalties, previously dead.
      try {
        await createLateReturnPenalty(db, booking, new Date(now));
      } catch (err) {
        console.error(`[A9.3] Late-return penalty record failed for ${booking.id}:`, err.message);
        await logSystemEvent("error", `Late-return penalty record failed for booking ${booking.id}`, { bookingId: booking.id, error: err.message });
      }
      await sendReminderEmail(booking, "late_return", {
        lateFee: fee,
        hoursLate,
      });
      console.log(`[A9.3] Late fee ${booking.id}: $${fee} (${hoursLate}h)`);
    }
  }
}

// Two more customer reminders, checked on every status sweep (each is sent once; the booking keeps a flag):
//   1) "Return due in about 3 hours" for a trip in progress, 3 hours before the return deadline;
//   2) "How was your trip?" 2 hours after a trip is completed (up to 7 days later), only when no review exists yet.
// ("Trip Tomorrow" and "Pickup in 2 Hours" already exist above.) The rules are in functions/tripReminders.js.
async function sendTripReminders() {
  const now = Date.now();
  const trips = await db.collection("bookings").where("status", "==", "ongoing_trip").get();
  for (const doc of trips.docs) {
    try {
      const b = { id: doc.id, ...doc.data() };
      const due = returnDeadline(b.dropoffDate);
      const deadlineMs = due ? due.getTime() : NaN;
      if (!returnReminderDue(b, deadlineMs, now)) continue;
      const t = returnReminderText(b, deadlineMs);
      await sendNotification(b.userId, "return_reminder", { title: t.title, message: t.body, body: t.body, bookingId: b.id });
      await doc.ref.update({ returnReminderSent3h: true });
    } catch (err) {
      await reportError("return-reminder", err, { bookingId: doc.id });
    }
  }
  // The completed time is saved as ISO text (timeline.completed), so a text range finds the last 7 days without a special index.
  const since = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
  const done = await db.collection("bookings").where("timeline.completed", ">=", since).get();
  for (const doc of done.docs) {
    try {
      const b = { id: doc.id, ...doc.data() };
      if (!reviewRequestDue(b, false, now)) continue; // cheap checks first, so most bookings never read the review
      const review = await db.collection("reviews").doc(doc.id).get(); // a review's id equals its booking's id
      if (review.exists) {
        await doc.ref.update({ reviewRequestSkipped: true });
        continue;
      }
      const t = reviewRequestText(b);
      await sendNotification(b.userId, "review_request", { title: t.title, message: t.body, body: t.body, bookingId: b.id });
      await doc.ref.update({ reviewRequestSent: true });
    } catch (err) {
      await reportError("review-request", err, { bookingId: doc.id });
    }
  }
}

// Replace the entire sendUpcomingReminders function with:
async function sendUpcomingReminders() {
  const now = Date.now();
  const twoHrStart = now + 2 * 60 * 60 * 1000 - 5 * 60 * 1000;
  const twoHrEnd = now + 2 * 60 * 60 * 1000 + 5 * 60 * 1000;

  // Removed the `!=` filter — Firestore excludes docs missing the field
  // entirely from inequality queries, so it never matched anything.
  // Filter in-memory instead.
  const snap = await db
    .collection("bookings")
    .where("status", "in", ["upcoming_trip", "confirmed"])
    .get();

  for (const doc of snap.docs) {
    const b = { id: doc.id, ...doc.data() };
    if (b.pickupReminderSent2h === true) continue;

    const pickup = parseDate(b.pickupDate);
    if (!pickup) continue;

    const ms = pickup.getTime();
    if (ms >= twoHrStart && ms <= twoHrEnd) {
      await sendReminderEmail(b, "pickup_2h_reminder");
      await sendNotification(b.userId, "pickup_soon", {
        title: "Pickup in 2 Hours!",
        body: `Your ${b.carModel} pickup is in about 2 hours.`,
        bookingId: b.id,
      });
      await doc.ref.update({ pickupReminderSent2h: true });
      await logSystemEvent(
        "info",
        `2h pickup reminder sent for booking ${b.id}`,
        { bookingId: b.id },
      );
    }
  }
}

// ── EXPORTS ──────────────────────────────────────────────

// Manual retries still come from reprocess-emails.js bumping `retriedAt` on
// the doc — that trigger mechanism is unchanged, only the send path
// underneath it (now shared via emailCore.js).
module.exports.retryEmailQueue = onDocumentUpdated(
  {
    document: "email_queue/{docId}",
    secrets: [GMAIL_APP_PASSWORD],
    timeoutSeconds: 30,
  },
  async (event) => {
    const after = event.data.after.data();
    const before = event.data.before.data();

    // Compare timestamps instead of presence — handles repeat retries.
    // Each manual retry sets a fresh `retriedAt`, so the millis differ
    // even though both before/after have the field set.
    const beforeMs = before.retriedAt?.toMillis
      ? before.retriedAt.toMillis()
      : null;
    const afterMs = after.retriedAt?.toMillis
      ? after.retriedAt.toMillis()
      : null;
    const retriedAtChanged = afterMs !== null && afterMs !== beforeMs;

    if (after.sent === false && retriedAtChanged) {
      console.log(`[Retry Queue] Manual retry for ${event.params.docId}`);

      await logSystemEvent(
        "info",
        `Manual retry: ${after.type} for ${after.to}`,
        {
          bookingId: after.bookingId,
          retryCount: after.retryCount || 0,
        },
      );

      const booking = queueDocToBooking(after);
      const extra = queueDocToExtra(after);
      const templateParams = await buildTemplateParams(
        db,
        after.type,
        booking,
        extra,
      );
      templateParams.email = after.to;

      const result = await sendEmailOnce(
        templateParams,
        GMAIL_APP_PASSWORD.value(),
      );
      await logEmailResult(templateParams, after.type, result);

      if (result.success) {
        await event.data.after.ref.update({
          sent: true,
          sentAt: FieldValue.serverTimestamp(),
          retriedSuccessfully: true,
        });
        await logSystemEvent(
          "info",
          `Manual retry successful: ${after.type} to ${after.to}`,
          { bookingId: after.bookingId },
        );
      } else {
        await logSystemEvent(
          "error",
          `Manual retry failed: ${after.type} to ${after.to}`,
          { bookingId: after.bookingId, error: result.error },
        );
        await event.data.after.ref.update({
          retryCount: FieldValue.increment(1),
          lastAttemptAt: FieldValue.serverTimestamp(),
          lastError: result.error,
        });
      }
    }
  },
);

module.exports.statusScheduler = onSchedule(
  { schedule: "every 15 minutes", timeZone: "Asia/Kolkata" },
  async () => {
    console.log("[Scheduler] Running at", new Date().toISOString());
    const startedAt = Date.now();
    let failures = 0; // bookings or steps that failed in this sweep (shown on the System Monitor)
    const snap = await db
      .collection("bookings")
      .where("status", "in", WATCHABLE)
      .get();
    console.log(`[Scheduler] Processing ${snap.size} bookings`);
    // allSettled hides failures, so each rejected booking is reported by name here.
    const results = await Promise.allSettled(
      snap.docs.map((d) => processBooking({ id: d.id, ...d.data() })),
    );
    for (let i = 0; i < results.length; i++) {
      if (results[i].status === "rejected") {
        failures += 1;
        await reportError("scheduler-booking", results[i].reason, {
          bookingId: snap.docs[i].id,
          status: snap.docs[i].data().status,
        });
      }
    }
    try {
      await autoApproveExpiredExtensions();
    } catch (err) {
      failures += 1;
      await reportError("scheduler-extensions", err);
    }
    try {
      await cleanupRateLimits();
    } catch (err) {
      console.error("[Scheduler] rate-limit cleanup failed:", err.message);
    }
    await sendUpcomingReminders();
    try {
      await sendTripReminders();
    } catch (err) {
      await reportError("trip-reminders", err);
    }
    await writeHeartbeat("scheduler", { bookingsChecked: snap.size, failures, durationMs: Date.now() - startedAt });
    console.log("[Scheduler] Done");
  },
);

// Single send attempt on creation (no blocking sleep), correct template
// params, secret-managed private key. On failure this schedules a
// `nextRetryAt` instead of retrying inline — the actual retry happens in
// retryFailedEmails below.
module.exports.processEmailQueue = onDocumentCreated(
  {
    document: "email_queue/{docId}",
    secrets: [GMAIL_APP_PASSWORD],
    timeoutSeconds: 30,
  },
  async (event) => {
    const data = event.data.data();
    if (data.sent) return;

    await logSystemEvent(
      "info",
      `Processing email: ${data.type} for ${data.to}`,
      { bookingId: data.bookingId },
    );

    const booking = queueDocToBooking(data);
    const extra = queueDocToExtra(data);
    const templateParams = await buildTemplateParams(db, data.type, booking, extra);
    templateParams.email = data.to;

    const result = await sendEmailOnce(
      templateParams,
      GMAIL_APP_PASSWORD.value(),
    );
    await logEmailResult(templateParams, data.type, result);

    if (result.success) {
      await event.data.ref.update({
        sent: true,
        sentAt: FieldValue.serverTimestamp(),
      });
      await logSystemEvent(
        "info",
        `Email sent successfully: ${data.type} to ${data.to}`,
        { bookingId: data.bookingId },
      );
    } else {
      await event.data.ref.update({
        sent: false,
        retryCount: 0,
        lastAttemptAt: FieldValue.serverTimestamp(),
        lastError: result.error,
        nextRetryAt: new Date(Date.now() + RETRY_DELAYS_MS[0]),
      });
      await logSystemEvent(
        "error",
        `Email send failed, will retry: ${data.type} to ${data.to}`,
        { bookingId: data.bookingId, error: result.error },
      );
    }
  },
);

// Scheduled sweep that replaces the old blocking-sleep retry logic. Runs
// every 5 minutes, picks up any email_queue doc that's still unsent and
// past its nextRetryAt, tries again, and moves it to dead_letter_queue once
// it exceeds MAX_EMAIL_RETRIES.
module.exports.retryFailedEmails = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [GMAIL_APP_PASSWORD],
  },
  async () => {
    const now = Date.now();
    const snap = await db
      .collection("email_queue")
      .where("sent", "==", false)
      .get();

    for (const doc of snap.docs) {
      const data = doc.data();
      const retryCount = data.retryCount || 0;
      if (retryCount >= MAX_EMAIL_RETRIES) continue;

      const nextRetryAt = data.nextRetryAt?.toDate
        ? data.nextRetryAt.toDate().getTime()
        : data.nextRetryAt
          ? new Date(data.nextRetryAt).getTime()
          : 0;
      if (nextRetryAt > now) continue;

      const booking = queueDocToBooking(data);
      const extra = queueDocToExtra(data);
      const templateParams = await buildTemplateParams(
        db,
        data.type,
        booking,
        extra,
      );
      templateParams.email = data.to;

      const result = await sendEmailOnce(
        templateParams,
        GMAIL_APP_PASSWORD.value(),
      );
      await logEmailResult(templateParams, data.type, result);

      if (result.success) {
        await doc.ref.update({ sent: true, sentAt: FieldValue.serverTimestamp() });
        await logSystemEvent(
          "info",
          `Retry successful: ${data.type} to ${data.to}`,
          { bookingId: data.bookingId },
        );
        continue;
      }

      const newRetryCount = retryCount + 1;
      if (newRetryCount >= MAX_EMAIL_RETRIES) {
        await db.collection("dead_letter_queue").add({
          to: data.to,
          type: data.type,
          subject: getEmailSubject(data.type, booking),
          bookingId: data.bookingId,
          carModel: data.carModel,
          userName: data.userName,
          pickup: data.pickup,
          dropoff: data.dropoff,
          pickupDate: data.pickupDate,
          dropoffDate: data.dropoffDate,
          total: data.total,
          error: result.error,
          failedAt: FieldValue.serverTimestamp(),
        });
        await doc.ref.update({
          retryCount: newRetryCount,
          lastAttemptAt: FieldValue.serverTimestamp(),
          lastError: result.error,
          deadLettered: true,
        });
        await logSystemEvent(
          "error",
          `Email moved to dead letter queue: ${data.type} to ${data.to}`,
          { bookingId: data.bookingId },
        );
      } else {
        await doc.ref.update({
          retryCount: newRetryCount,
          lastAttemptAt: FieldValue.serverTimestamp(),
          lastError: result.error,
          nextRetryAt: new Date(now + RETRY_DELAYS_MS[newRetryCount]),
        });
        await logSystemEvent(
          "error",
          `Retry failed, rescheduled: ${data.type} to ${data.to}`,
          { bookingId: data.bookingId, error: result.error },
        );
      }
    }
  },
);

// ── AI Attraction Context (server-side Gemini call) ──────────
// AttractionsNearby.jsx used to call api.anthropic.com directly from the
// browser with no API key at all — either it silently 401'd every time, or
// (worse) a key was meant to go in there, which would have exposed it to
// every visitor. Now uses Google's Gemini API (free tier, no billing
// required) instead of Anthropic — same reasoning still applies though:
// this MUST run server-side, key lives only in this function's secret
// binding, never sent to or readable by the client.
function callGemini(apiKey, model, prompt) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    });
    const req = https.request(
      {
        hostname: "generativelanguage.googleapis.com",
        path: `/v1beta/models/${model}:generateContent?key=${apiKey}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`Gemini API returned ${res.statusCode}: ${data.slice(0, 300)}`));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error(`Invalid JSON from Gemini: ${e.message} — ${data.slice(0, 200)}`));
          }
        });
      },
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

// ── Trip-start guard (cross-dealer) ──────────────────────────────────────
// A customer can't physically be driving two cars at once. The pickup screen
// used to check only the CURRENT dealer's bookings (a dealer can't list
// another dealer's bookings under the Firestore rules). This callable runs
// with the Admin SDK, so it sees every dealer's bookings for that customer.
// Called by PickupPaymentModal right before a trip starts; fails closed.
const TRIP_IN_PROGRESS = [
  "ongoing_trip",
  "return_pending",
  "driver_arrived",
  "return_inspected",
  "extra_charges",
  "active", // legacy status written by the old dealer flow
];

module.exports.assertNoOtherActiveTrip = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  await enforceRateLimit(request.auth.uid, "active_trip_check", 30, 600);
  const bookingId = request.data && request.data.bookingId;
  if (typeof bookingId !== "string" || !bookingId) {
    throw new HttpsError("invalid-argument", "bookingId is required.");
  }

  const bookingSnap = await db.collection("bookings").doc(bookingId).get();
  if (!bookingSnap.exists) throw new HttpsError("not-found", "Booking not found.");
  const booking = bookingSnap.data();

  // Same authority the Firestore rules use: an admin, or the approved dealer
  // that owns this booking. Nobody else may probe a customer's trips.
  const email = request.auth.token.email;
  if (!email) throw new HttpsError("permission-denied", "No email on this account.");
  const userDoc = await db.collection("users").doc(email).get();
  const u = userDoc.exists ? userDoc.data() : {};
  const adminDoc = await db.collection("admins").doc(email).get();
  const isAdminUser = u.isAdmin === true || adminDoc.exists;
  const isOwningDealer =
    u.isDealer === true &&
    u.dealerStatus === "approved" &&
    !!u.dealerId &&
    u.dealerId === booking.dealerId;
  if (!isAdminUser && !isOwningDealer) {
    throw new HttpsError("permission-denied", "Not allowed for this booking.");
  }

  const activeSnap = await db
    .collection("bookings")
    .where("userId", "==", booking.userId)
    .where("status", "in", TRIP_IN_PROGRESS)
    .get();
  const others = activeSnap.docs.filter((d) => d.id !== bookingId);

  return {
    ok: others.length === 0,
    // Display id only — no customer data leaves this function.
    conflictingBookingId: others.length ? others[0].data().bookingId || others[0].id : null,
  };
});

// ── Trip extensions: customer REQUESTS, dealer APPROVES, auto-confirms in 60 min ──
// Flow: the customer asks (requestExtension) -> a PENDING request is stored with the
// price worked out HERE, on the server -> the dealer approves or rejects
// (decideExtension) -> if nobody answers within 60 minutes the scheduler confirms it
// (autoApproveExpiredExtensions). Only an approval changes the booking. Customers can
// no longer write the return date or price themselves (Firestore rules), and they can't
// create extensionRequests documents either, so a request can always be trusted.
// Money model: the approved extension is kept on the booking (extensionDays /
// extensionCost / extensionHistory) and BILLED AT RETURN for the days actually used.
const EXTENSION_MAX_DAYS = 7;
const EXTENSION_TERMINAL = ["completed", "cancelled", "no_show", "rejected"];
const EXTENSION_RESPONSE_MINUTES = 60;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const plain = (v) =>
  v && typeof v.toDate === "function" ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : v;

// Shift a stored drop-off by whole days keeping its format AND time of day
// ("2026-09-04", "2026-09-04T10:00", "...T10:00:00", Firestore Timestamp, ISO).
function shiftDropoffValue(original, days) {
  const m =
    typeof original === "string" &&
    original.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [, y, mo, d, hh, mi, ss] = m;
    const t = new Date(Date.UTC(+y, +mo - 1, +d + days, +(hh || 0), +(mi || 0), +(ss || 0)));
    const p2 = (n) => String(n).padStart(2, "0");
    const ymd = `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`;
    if (hh === undefined) return ymd;
    return `${ymd}T${p2(t.getUTCHours())}:${p2(t.getUTCMinutes())}${ss !== undefined ? `:${p2(t.getUTCSeconds())}` : ""}`;
  }
  const base = parseDate(original);
  return new Date(base.getTime() + days * 86400000); // Date -> stored as a Timestamp
}

// Best-effort notifications — a failure here must never undo or block an extension.
async function notifyCustomer(userId, { title, message, bookingId, color = "#a855f7", icon = "📅", type = "extension_requested", priority = "medium" }) {
  if (!userId) return;
  try {
    await db.collection("notifications").add({
      userId, type, title, message, icon, color, priority,
      read: false, link: null, bookingId: bookingId || null, metadata: {},
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("[extensions] customer notification failed:", err);
  }
}
async function notifyDealer(dealerId, { title, message, bookingId, customerName, customerEmail, actionData = {}, priority = "high" }) {
  if (!dealerId) return;
  try {
    await db.collection("dealer_notifications").add({
      dealerId, type: "extension_request", title, message,
      color: "#a855f7", priority, read: false,
      actionUrl: "/dealer/extension-requests", actionLabel: "Review Request",
      actionData: { bookingId, ...actionData },
      bookingId: bookingId || null,
      customerName: customerName || null, customerEmail: customerEmail || null,
      createdAt: FieldValue.serverTimestamp(), expiresAt: null,
    });
  } catch (err) {
    console.error("[extensions] dealer notification failed:", err);
  }
}

// Another customer's reservation of this car inside [from, to)?
async function findExtensionClash(booking, bookingId, from, to) {
  if (!booking.carId) return null;
  const others = await db.collection("bookingAvailability").where("carId", "==", booking.carId).get();
  return (
    others.docs.find((d) => {
      if (d.id === bookingId) return false;
      const o = d.data();
      const p = parseDate(o.pickupDate);
      const r = parseDate(o.dropoffDate);
      return p && r && p < to && r > from;
    }) || null
  );
}

// Who is calling? An admin, or the approved dealer (with their dealerId).
async function callerAuthority(request) {
  const email = request.auth && request.auth.token && request.auth.token.email;
  if (!email) return { isAdmin: false, dealerId: null };
  const userDoc = await db.collection("users").doc(email).get();
  const u = userDoc.exists ? userDoc.data() : {};
  const adminDoc = await db.collection("admins").doc(email).get();
  return {
    email,
    isAdmin: u.isAdmin === true || adminDoc.exists,
    dealerId: u.isDealer === true && u.dealerStatus === "approved" && u.dealerId ? u.dealerId : null,
  };
}

const money4customer = (booking, usd) =>
  `${booking.currencySymbol || "$"}${Math.round((Number(usd) || 0) * (booking.exchangeRateAtBooking || 1)).toLocaleString("en-IN")}`;

// ── 1) Customer asks for an extension ─────────────────────────────────────
module.exports.requestExtension = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "request_extension", 6, 3600);
  const { bookingId, days } = request.data || {};
  if (typeof bookingId !== "string" || !bookingId)
    throw new HttpsError("invalid-argument", "bookingId is required.");
  if (!Number.isInteger(days) || days < 1 || days > EXTENSION_MAX_DAYS)
    throw new HttpsError("invalid-argument", `Extension must be 1 to ${EXTENSION_MAX_DAYS} days.`);

  const snap = await db.collection("bookings").doc(bookingId).get();
  if (!snap.exists) throw new HttpsError("not-found", "Booking not found.");
  const booking = snap.data();

  if (booking.userId !== request.auth.uid)
    throw new HttpsError("permission-denied", "You can only extend your own booking.");
  if (EXTENSION_TERMINAL.includes(booking.status))
    throw new HttpsError("failed-precondition", "This trip has already ended and cannot be extended.");

  const dropoff = parseDate(booking.dropoffDate);
  if (!dropoff) throw new HttpsError("failed-precondition", "This booking has no valid return date.");

  // One decision at a time.
  const pending = await db
    .collection("extensionRequests")
    .where("bookingId", "==", bookingId)
    .where("status", "==", "pending")
    .get();
  if (!pending.empty)
    throw new HttpsError("already-exists", "You already have an extension request waiting for your dealer.");

  // Window: up to 7 days past the START of the drop-off day; late = past its END.
  const now = new Date();
  const dayStart = new Date(dropoff.getFullYear(), dropoff.getMonth(), dropoff.getDate());
  const dayEnd = returnDeadline(booking.dropoffDate) && typeof booking.dropoffDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(booking.dropoffDate)
    ? returnDeadline(booking.dropoffDate)
    : new Date(dropoff.getFullYear(), dropoff.getMonth(), dropoff.getDate(), 23, 59, 59);
  const windowEnd = new Date(dayStart.getTime() + EXTENSION_MAX_DAYS * 86400000);
  if (now > windowEnd)
    throw new HttpsError("failed-precondition", "The maximum extension window (7 days past return) has passed.");
  const maxDays = Math.min(EXTENSION_MAX_DAYS, Math.max(1, Math.ceil((windowEnd - now) / 86400000)));
  if (days > maxDays)
    throw new HttpsError("failed-precondition", `You can extend by at most ${maxDays} day(s).`);
  const isLate = now > dayEnd;

  // Price, canonical USD. Never trust a price (or rate) from the client.
  const bookedDays = Math.max(1, Number(booking.days) || 1);
  const dailyRate =
    Number(booking.dailyRate) > 0 ? Number(booking.dailyRate)
    : Number(booking.carTotal) > 0 ? Number(booking.carTotal) / bookedDays
    : Number(booking.total) > 0 ? Number(booking.total) / bookedDays : 0;
  if (!(dailyRate > 0))
    throw new HttpsError("failed-precondition", "This booking has no price to extend from. Contact your dealer.");
  const baseCost = dailyRate * days;
  const penaltyFee = isLate ? baseCost * 0.5 : 0; // late extension: 50% surcharge
  const totalCost = round2(baseCost + penaltyFee);

  const newDropoffDate = parseDate(shiftDropoffValue(booking.dropoffDate, days));
  const clash = await findExtensionClash(booking, bookingId, dropoff, newDropoffDate);
  if (clash)
    throw new HttpsError("failed-precondition", "This car is already reserved by someone else for those days.");

  let dealerName = "";
  if (booking.dealerId) {
    const dealerSnap = await db.collection("dealers").doc(booking.dealerId).get();
    if (dealerSnap.exists) {
      const d = dealerSnap.data();
      dealerName = d.businessName || d.dealerBusinessName || d.name || "";
    }
  }

  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + EXTENSION_RESPONSE_MINUTES * 60000).toISOString();
  const newDateOnly = newDropoffDate.toISOString().split("T")[0];
  const ref = await db.collection("extensionRequests").add({
    bookingId,
    bookingRef: `/bookings/${bookingId}`,
    bookingRefId: booking.bookingId || bookingId,
    customerId: booking.userId,
    customerEmail: booking.userEmail || null,
    customerName: booking.userName || null,
    dealerId: booking.dealerId || null,
    dealerName,
    carModel: booking.carModel || "",
    requestedDays: days,
    reason: "Requested by the customer from the Trip Dashboard",
    currentDropoffDate: plain(booking.dropoffDate),
    requestedNewDropoffDate: newDateOnly,
    proposedCharge: totalCost, // USD
    dailyRate: round2(dailyRate),
    currency: booking.currency || "USD",
    currencySymbol: booking.currencySymbol || "$",
    exchangeRateAtBooking: booking.exchangeRateAtBooking || 1,
    isLate,
    isPremiumRate: isLate,
    status: "pending",
    autoApproved: false,
    createdAt: nowIso,
    expiresAt, // dealer has EXTENSION_RESPONSE_MINUTES; after that it is confirmed automatically
    processedAt: null,
    processedBy: null,
    notes: "",
  });

  const who = booking.userName || booking.userEmail || "A customer";
  await notifyDealer(booking.dealerId, {
    title: "Extension Request — respond within 60 min",
    message:
      `${who} asks to extend ${booking.carModel || "their trip"} by ${days} day(s) to ${newDateOnly}. ` +
      `Charge: ${money4customer(booking, totalCost)}${isLate ? " (late, incl. 50% surcharge)" : ""}. ` +
      `Approve or reject it — if you don't respond within ${EXTENSION_RESPONSE_MINUTES} minutes it is confirmed automatically.`,
    bookingId,
    customerName: booking.userName,
    customerEmail: booking.userEmail,
    actionData: { requestId: ref.id, requestedDays: days, newDropoffDate: newDateOnly },
  });
  // The admin hears about it too (bell notice + push). Before, only the dealer was told.
  try {
    await db.collection("admin_notifications").add({
      type: "extension_requested", title: "Extension request",
      message: `${who} asks to extend ${booking.carModel || "their trip"} by ${days} day(s) to ${newDateOnly}. The dealer has ${EXTENSION_RESPONSE_MINUTES} minutes to respond.`,
      icon: "\u{1F4C5}", accent: "#a855f7", read: false, bookingId: bookingId || null, metadata: { requestId: ref.id, dealerId: booking.dealerId || null },
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("[extensions] admin notification failed:", err);
  }
  await notifyCustomer(booking.userId, {
    title: "Extension request sent",
    message:
      `Your request for +${days} day(s) (${money4customer(booking, totalCost)}) was sent to the dealer. ` +
      `If they don't respond within ${EXTENSION_RESPONSE_MINUTES} minutes it is confirmed automatically.`,
    bookingId,
  });

  return {
    success: true,
    requestId: ref.id,
    extensionDays: days,
    proposedCharge: totalCost, // USD
    baseCost: round2(baseCost),
    penaltyFee: round2(penaltyFee),
    isLate,
    dailyRate: round2(dailyRate),
    newDropoffDate: newDateOnly,
    expiresAt,
    responseMinutes: EXTENSION_RESPONSE_MINUTES,
  };
});

// ── Apply an approved request to its booking (used by dealer approval AND auto-confirm) ──
async function applyApprovedExtension(requestId, { by, auto = false, notes = "" }) {
  const reqRef = db.collection("extensionRequests").doc(requestId);
  const reqSnap = await reqRef.get();
  if (!reqSnap.exists) return { ok: false, code: "not-found", reason: "Request not found." };
  const rq = reqSnap.data();
  if (rq.status !== "pending") return { ok: false, code: "failed-precondition", reason: `This request was already ${rq.status}.` };

  const bookingRef = db.collection("bookings").doc(rq.bookingId);
  const bSnap = await bookingRef.get();
  if (!bSnap.exists || EXTENSION_TERMINAL.includes(bSnap.data().status))
    return { ok: false, code: "failed-precondition", reason: "The trip has already ended.", ended: true };
  const booking = bSnap.data();

  const dropoff = parseDate(booking.dropoffDate);
  if (!dropoff) return { ok: false, code: "failed-precondition", reason: "The booking has no valid return date." };
  const days = rq.requestedDays;
  const charge = round2(rq.proposedCharge);
  const newDropoff = shiftDropoffValue(booking.dropoffDate, days);
  const newDropoffDate = parseDate(newDropoff);

  const clash = await findExtensionClash(booking, rq.bookingId, dropoff, newDropoffDate);
  if (clash) return { ok: false, code: "failed-precondition", reason: "The car is already reserved by someone else for those days.", clash: true };

  const nowIso = new Date().toISOString();
  await db.runTransaction(async (tx) => {
    const freshReq = await tx.get(reqRef);
    const freshBooking = await tx.get(bookingRef);
    const availRef = db.collection("bookingAvailability").doc(rq.bookingId);
    const availSnap = await tx.get(availRef); // all reads before any write
    if (!freshReq.exists || freshReq.data().status !== "pending")
      throw new HttpsError("aborted", "This request was just decided by someone else.");
    const b = freshBooking.data();
    if (JSON.stringify(b.dropoffDate) !== JSON.stringify(booking.dropoffDate))
      throw new HttpsError("aborted", "The booking just changed. Please try again.");

    const history = Array.isArray(b.extensionHistory) ? b.extensionHistory : [];
    tx.update(bookingRef, {
      dropoffDate: newDropoff,
      originalDropoffDate: b.originalDropoffDate || b.dropoffDate,
      extensionDays: (b.extensionDays || 0) + days,
      extensionCost: round2((b.extensionCost || 0) + charge),
      extensionHistory: [
        ...history,
        { date: nowIso, daysExtended: days, charge, dailyRate: rq.dailyRate || null, isLate: !!rq.isLate, type: auto ? "auto_approved" : "dealer_approved", requestId },
      ],
      extensionApprovedAt: FieldValue.serverTimestamp(),
      // restart the late-return timer from the new date
      lateReturnNotified: false,
      lateReturnFee: null,
      // "Return pending" means "the return day has come". If the new return day is still in the future, the trip is ongoing again
      // (before, the trip dashboard kept saying "return pending" after an approved extension).
      ...(b.status === "return_pending" && newDropoffDate && Date.now() < newDropoffDate.getTime() ? { status: "ongoing_trip" } : {}),
    });
    tx.update(reqRef, {
      status: "approved",
      autoApproved: !!auto,
      processedAt: nowIso,
      processedBy: by || "system",
      notes: notes || (auto ? `Auto-confirmed: no dealer response within ${EXTENSION_RESPONSE_MINUTES} minutes` : ""),
    });
    tx.set(bookingRef.collection("statusHistory").doc(`${Date.now()}_extension`), {
      status: b.status === "return_pending" && newDropoffDate && Date.now() < newDropoffDate.getTime() ? "ongoing_trip" : b.status, previousStatus: b.status, timestamp: nowIso,
      confirmedBy: auto ? "system" : "dealer",
      reason: `Trip extended by ${days} day(s)${auto ? " (auto-confirmed)" : " (dealer approved)"}`,
    });
    // keep the PII-free availability index in step, or the car looks free too early
    if (availSnap.exists) tx.update(availRef, { dropoffDate: newDropoff });
  });

  const newDateOnly = newDropoffDate.toISOString().split("T")[0];
  await notifyCustomer(booking.userId, {
    title: "Trip extended",
    message:
      `Your ${booking.carModel || "trip"} was extended by ${days} day(s)${auto ? " (confirmed automatically — the dealer didn't respond in time)" : ""}. ` +
      `New return date: ${newDateOnly}. The extension (${money4customer(booking, charge)}) is settled when you return the car, for the days you actually use.`,
    bookingId: rq.bookingId, color: "#22c55e", type: "extension_approved",
  });
  await emailCustomerSafe(booking, rq.bookingId, "extension_approved", {
    days, extensionCost: charge, newDropoff: newDateOnly, auto: !!auto,
  });
  if (auto)
    await notifyDealer(booking.dealerId, {
      title: "Extension auto-confirmed",
      message: `${rq.customerName || rq.customerEmail || "A customer"}'s +${days} day extension of ${booking.carModel || "their trip"} was confirmed automatically after ${EXTENSION_RESPONSE_MINUTES} minutes without a response. New return date: ${newDateOnly}.`,
      bookingId: rq.bookingId, customerName: rq.customerName, customerEmail: rq.customerEmail, priority: "medium",
    });
  return { ok: true, days, charge, newDropoffDate: newDateOnly };
}

async function rejectExtension(requestId, { by, notes, reasonForCustomer }) {
  const reqRef = db.collection("extensionRequests").doc(requestId);
  const snap = await reqRef.get();
  if (!snap.exists) return { ok: false, code: "not-found", reason: "Request not found." };
  const rq = snap.data();
  if (rq.status !== "pending") return { ok: false, code: "failed-precondition", reason: `This request was already ${rq.status}.` };
  await reqRef.update({ status: "rejected", autoApproved: false, processedAt: new Date().toISOString(), processedBy: by || "system", notes: notes || "" });
  await notifyCustomer(rq.customerId, {
    title: "Extension declined",
    message: `Your request to extend ${rq.carModel || "your trip"} by ${rq.requestedDays} day(s) was declined${reasonForCustomer ? `: ${reasonForCustomer}` : "."} Please return the car by the original time.`,
    bookingId: rq.bookingId, color: "#ef4444", type: "general", priority: "high",
  });
  await emailCustomerSafe(
    { userEmail: rq.customerEmail, userName: rq.customerName, carModel: rq.carModel, dropoffDate: rq.currentDropoffDate },
    rq.bookingId,
    "extension_rejected",
    { note: reasonForCustomer || notes || "" },
  );
  return { ok: true };
}

// ── 2) Dealer (or admin) decides ──────────────────────────────────────────
module.exports.decideExtension = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "decide_extension", 40, 3600);
  const { requestId, action, notes } = request.data || {};
  if (typeof requestId !== "string" || !requestId) throw new HttpsError("invalid-argument", "requestId is required.");
  if (action !== "approve" && action !== "reject") throw new HttpsError("invalid-argument", "action must be approve or reject.");

  const reqSnap = await db.collection("extensionRequests").doc(requestId).get();
  if (!reqSnap.exists) throw new HttpsError("not-found", "Request not found.");
  const rq = reqSnap.data();

  const who = await callerAuthority(request);
  if (!who.isAdmin && !(who.dealerId && who.dealerId === rq.dealerId))
    throw new HttpsError("permission-denied", "Only this booking's dealer or an admin can decide it.");

  const cleanNotes = String(notes || "").slice(0, 300);
  const result =
    action === "approve"
      ? await applyApprovedExtension(requestId, { by: who.email, auto: false, notes: cleanNotes })
      : await rejectExtension(requestId, { by: who.email, notes: cleanNotes, reasonForCustomer: cleanNotes });
  if (!result.ok) {
    if (result.ended) await rejectExtension(requestId, { by: "system", notes: "Trip ended before the request was decided" });
    throw new HttpsError(result.code || "failed-precondition", result.reason || "Could not process the request.");
  }
  return { success: true, status: action === "approve" ? "approved" : "rejected", ...(result.newDropoffDate ? { newDropoffDate: result.newDropoffDate } : {}) };
});

// ── The dealer's "Send Reminder" button on the Late Returns screen ──
// It used to send the email straight from the browser with an EmailJS template that does not exist in the account
// ("template_late_return"), so it always failed. Now the server does it, with the SAME late-return email and bell
// notice the scheduler uses: only this booking's dealer (or an admin) can ask, only for a trip that is really past
// its return time, and only once an hour per booking so a customer is not flooded.
module.exports.sendLateReturnReminder = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "late_reminder", 40, 3600);
  const { bookingId } = request.data || {};
  if (typeof bookingId !== "string" || !bookingId) throw new HttpsError("invalid-argument", "bookingId is required.");

  const ref = db.collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Booking not found.");
  const b = snap.data();

  const who = await callerAuthority(request);
  if (!who.isAdmin && !(who.dealerId && who.dealerId === b.dealerId))
    throw new HttpsError("permission-denied", "Only this booking's dealer or an admin can send this reminder.");
  if (!["ongoing_trip", "active", "return_pending"].includes(b.status) || b.dropoffConfirmed)
    throw new HttpsError("failed-precondition", "This trip is not waiting for its return any more.");

  const due = returnDeadline(b.dropoffDate);
  const now = Date.now();
  if (!due || now <= due.getTime()) throw new HttpsError("failed-precondition", "This trip is not past its return time yet.");

  const last = b.lastLateReminderAt && typeof b.lastLateReminderAt.toMillis === "function" ? b.lastLateReminderAt.toMillis() : 0;
  if (last && now - last < 3600000) throw new HttpsError("resource-exhausted", "A reminder was already sent less than an hour ago.");

  const hoursLate = Math.max(1, Math.round((now - due.getTime()) / 3600000));
  const dailyRate = (b.total || 0) / (b.days || 1);
  const penalty = calculateLateReturnPenalty(dailyRate, b.dropoffDate, new Date(now));
  const fee = penalty.isLate ? penalty.penaltyAmount : 0;

  await ref.update({ lastLateReminderAt: FieldValue.serverTimestamp(), lastLateReminderBy: who.email || request.auth.uid });
  await sendNotification(b.userId, "late_return", {
    title: "Please return the car",
    body: `Your ${b.carModel} is about ${hoursLate}h past the return time. Please return it as soon as you can.`,
    bookingId,
  });
  await emailCustomerSafe(b, bookingId, "late_return", { lateFee: fee, hoursLate });
  return { success: true, to: b.userEmail || "", hoursLate };
});

// ── 3) Nobody answered within 60 minutes -> confirm automatically (called by statusScheduler) ──
async function autoApproveExpiredExtensions() {
  const snap = await db.collection("extensionRequests").where("status", "==", "pending").get();
  const now = Date.now();
  for (const d of snap.docs) {
    const rq = d.data();
    const expires = Date.parse(rq.expiresAt);
    if (!(expires <= now)) continue; // still inside the dealer's 60 minutes (or no deadline)
    try {
      const r = await applyApprovedExtension(d.id, { by: "system", auto: true });
      if (!r.ok) {
        // e.g. someone else reserved the car meanwhile, or the trip ended: close it out and say why
        await rejectExtension(d.id, { by: "system", notes: `Auto-confirm failed: ${r.reason}`, reasonForCustomer: r.reason });
        await notifyDealer(rq.dealerId, { title: "Extension couldn't be confirmed", message: `${rq.customerName || "A customer"}'s extension request was closed: ${r.reason}`, bookingId: rq.bookingId, priority: "medium" });
      }
    } catch (err) {
      await reportError("extension-auto-confirm", err, { requestId: d.id });
    }
  }
}

// ── 4) Whenever a booking ends, free the car and close its open extension requests ──
// Several screens (customer cancel, dealer/admin actions) change `status` directly and
// forgot to release the car's slot in /bookingAvailability, so a cancelled car stayed
// "booked" for everybody else. Doing it here, off the status change itself, means no
// screen can forget.
module.exports.releaseBookingSlot = onDocumentUpdated(
  { document: "bookings/{bookingId}", secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] },
  async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!before || !after || before.status === after.status) return;
  if (!RELEASES_AVAILABILITY.has(after.status)) return;
  const bookingId = event.params.bookingId;
  await db.collection("bookingAvailability").doc(bookingId).delete();
  const open = await db.collection("extensionRequests").where("bookingId", "==", bookingId).where("status", "==", "pending").get();
  await Promise.all(
    open.docs.map((d) =>
      d.ref.update({ status: "rejected", processedAt: new Date().toISOString(), processedBy: "system", notes: "Trip ended before the request was decided" }),
    ),
  );
  // Customer emails for the end of a booking, and an automatic refund when an
  // online payment was made and the booking is cancelled or declined.
  if (after.status === "completed") {
    await emailCustomerSafe(after, bookingId, "trip_completed", tripSummaryExtra(after));
  }
  if (after.status === "rejected") {
    await emailCustomerSafe(after, bookingId, "booking_rejected", {
      note: after.dealerActionReason || after.adminActionReason || "",
    });
  }
  await refundOnlinePaymentIfAny(bookingId, after);
  await refundOnlineDepositIfAny(bookingId, after);
  if (after.status === "completed") await refundOnCompletion(bookingId, after);
  // Make the dealer ledger match the real revenue (final amount when completed, nothing owed when cancelled).
  try {
    // Read the booking again: the refund above has just recorded how much was given back.
    const fresh = await db.collection("bookings").doc(bookingId).get();
    await syncLedgerOnEnd(db, bookingId, fresh.exists ? { id: bookingId, ...fresh.data() } : after);
  } catch (err) {
    await reportError("ledger-sync", err, { bookingId });
  }
  }
);

// Amounts for the "trip completed" email, all in the booking's own currency.
function tripSummaryExtra(b) {
  const rental = Number(b.totalDisplayed ?? b.total) || 0;
  const extras = Number(b.extraCharges && b.extraCharges.total) || 0;
  const credit = Number(b.extraCharges && b.extraCharges.earlyReturnCredit) || 0;
  return {
    rental,
    extrasTotal: extras,
    earlyCredit: credit,
    depositReleased: Number(b.depositReleased) || 0,
    tripCost: Math.max(0, rental + extras - credit),
    returnedOn: new Date().toISOString().split("T")[0],
  };
}

// Refund of an ONLINE payment when the booking ends as "rejected" (100%) or
// "cancelled" (same sliding scale as the refund policy in paymentConfig.js).
// No automatic refund for no-shows or completed trips. Runs at most once per booking:
// the refund record is claimed inside a transaction BEFORE Razorpay is called.
async function refundOnlinePaymentIfAny(bookingId, booking) {
  try {
    const op = booking.onlinePayment;
    if (!op || op.status !== "paid" || !op.paymentId || op.refund) return;
    if (!["cancelled", "rejected", "no_show"].includes(booking.status)) return;

    let rate = 1;
    // A cancel by the dealer or admin is not the customer's fault: always 100%.
    // Only a customer's own cancel follows the 100/75/50/0 tiers by hours before pickup.
    if (booking.status === "cancelled" && !["dealer", "admin"].includes(booking.cancelledBy)) {
      const raw = booking.pickupDate;
      const pickupAt =
        typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)
          ? new Date(`${raw}T00:00:00+05:30`)
          : parseDate(raw);
      rate = pickupAt ? calculateRefundAmount(1, pickupAt, new Date()).refundRate : 0;
    }
    // No-show: the customer keeps paying only the penalty (20% of the booking, the same number as the
    // policy and the penalty record) and gets the rest of the online payment back automatically.
    if (booking.status === "no_show") {
      const total = Number(booking.total) || 0;
      const penaltyUsd = Math.min(calculateNoShowPenalty(total).penaltyAmount, total);
      rate = total > 0 ? Math.round((1 - penaltyUsd / total) * 10000) / 10000 : 1;
    }
    const paise = Math.floor((Number(op.amount) || 0) * rate);

    const ref = db.collection("bookings").doc(bookingId);
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.data() && snap.data().onlinePayment;
      if (!cur || cur.refund) return false;
      tx.update(ref, {
        "onlinePayment.refund": { status: paise >= 100 ? "processing" : "none", rate, startedAt: new Date().toISOString() },
      });
      return true;
    });
    if (!claimed || paise < 100) return;

    let result;
    try {
      result = await razorpayRequest("POST", `/payments/${op.paymentId}/refund`, {
        amount: paise,
        notes: { bookingId, reason: booking.status },
      }, await dealerRazorpay.credsFor(op.account || "platform", booking.dealerId));
    } catch (err) {
      await ref.update({
        "onlinePayment.refund": { status: "failed", rate, error: String(err.message || err), at: new Date().toISOString() },
      });
      await reportError("refund-razorpay", err, { bookingId });
      await dealerNotice(booking.dealerId, {
        type: "refund_issued", title: "Refund failed - action needed", bookingId,
        message: `The automatic refund for ${who(booking)}'s ${booking.carModel || "booking"} could not be completed. Please contact QuickWheels support to finish it.`,
        color: "#ef4444", priority: "critical", customerName: booking.userName, customerEmail: booking.userEmail,
      });
      return;
    }

    const amount = paise / 100;
    await ref.update({
      "onlinePayment.refund": { status: "initiated", refundId: result.id, amount, rate, reason: booking.status, at: new Date().toISOString() },
    });
    await writeReceipt(bookingId, booking, {
      kind: "refund_rental", label: `Refund: rental (${Math.round(rate * 100)}%)`, direction: "out",
      amount, method: "refund", reference: result.id,
    });
    const symbol = booking.currencySymbol || "₹";
    try {
      await db.collection("notifications").add({
        userId: booking.userId, type: "general", title: "Refund initiated",
        message: `${symbol}${amount.toLocaleString("en-IN")} is being refunded to your original payment method (5-7 business days).`,
        icon: "💸", color: "#3b82f6", priority: "medium", read: false, link: null,
        bookingId, metadata: {}, createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.error("[refund] notification failed:", err);
    }
    await dealerNotice(booking.dealerId, {
      type: "refund_issued", title: "Refund issued to customer", bookingId,
      message: `${symbol}${amount.toLocaleString("en-IN")} (${Math.round(rate * 100)}%) was refunded to ${who(booking)} for the ${booking.status === "rejected" ? "declined" : "cancelled"} booking of ${booking.carModel || "a car"}.`,
      color: "#3b82f6", priority: "medium", customerName: booking.userName, customerEmail: booking.userEmail,
    });
    await emailCustomerSafe(booking, bookingId, "refund_initiated", {
      refundAmount: amount,
      refundPercent: Math.round(rate * 100),
      reason: booking.status,
    });
  } catch (err) {
    await reportError("refund", err, { bookingId });
  }
}

module.exports.generateAttractionContext = onCall(
  { secrets: [GEMINI_API_KEY] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "You must be signed in to use this feature.");
    }
    await enforceRateLimit(request.auth.uid, "attraction_ai", 30, 3600);

    const { cityName, attractionNames } = request.data || {};
    if (!cityName || typeof cityName !== "string") {
      throw new HttpsError("invalid-argument", "cityName is required.");
    }
    if (!Array.isArray(attractionNames) || attractionNames.length === 0) {
      throw new HttpsError("invalid-argument", "attractionNames must be a non-empty array.");
    }

    const prompt = `You are a travel expert for India. For the city "${cityName}", provide rich travel context for these attractions: ${attractionNames.join(", ")}.

Return ONLY a valid JSON object (no markdown, no backticks) in this exact shape:
{
  "cityHighlight": "One compelling sentence about why ${cityName} is worth visiting",
  "bestTime": "Best months to visit ${cityName}",
  "mustTryFood": ["dish1", "dish2", "dish3"],
  "attractions": {
    "ATTRACTION_NAME": {
      "speciality": "What makes it unique in one sentence",
      "tip": "One practical visitor tip",
      "category": "nature|culture|food|adventure"
    }
  }
}

Use the exact attraction names as keys. Keep every string under 100 characters.`;

    let geminiRes;
      const maxRetries = 2;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          geminiRes = await callGemini(
            GEMINI_API_KEY.value(),
            "gemini-3.6-flash",
            prompt,
          );

          break;
        } catch (err) {
          console.error(
            `[generateAttractionContext] Gemini attempt ${attempt + 1} failed:`,
            err.message,
          );

          const isTemporaryError =
            err.message.includes("Gemini API returned 503") ||
            err.message.includes("Gemini API returned 429");

          if (!isTemporaryError || attempt === maxRetries) {
            throw new HttpsError(
              "internal",
              "Failed to generate attraction context.",
            );
          }

          const delay = (attempt + 1) * 2000;

          console.log(
            `[generateAttractionContext] Retrying Gemini in ${delay}ms...`,
          );

          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }

    const text = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const clean = text.replace(/```json|```/g, "").trim();

    try {
      return JSON.parse(clean);
    } catch (err) {
      console.error("[generateAttractionContext] Failed to parse AI response:", err.message, clean.slice(0, 300));
      throw new HttpsError("internal", "Failed to parse AI response.");
    }
  },
);

// ── Emergency SMS (server-side Twilio call) ──────────────────
// /api/send-sms was never a real endpoint — every SOS activation's SMS
// step was silently 404ing. Twilio's Auth Token is a real credential (can
// send messages and spend money on the account) so it has to live in a
// secret, exactly like the Anthropic key — never in client code.
function sendTwilioSMS({ accountSid, authToken, from, to, body }) {
  return new Promise((resolve, reject) => {
    const payload = new URLSearchParams({ To: to, From: from, Body: body }).toString();
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");

    const req = https.request(
      {
        hostname: "api.twilio.com",
        path: `/2010-04-01/Accounts/${accountSid}/Messages.json`,
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(payload),
          "Authorization": `Basic ${auth}`,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          let parsed;
          try {
            parsed = JSON.parse(data);
          } catch (e) {
            reject(new Error(`Invalid JSON from Twilio: ${e.message} — ${data.slice(0, 200)}`));
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            // Twilio's error responses include a human-readable `message`
            // field — e.g. "The number +91... is unverified" on a trial
            // account. Surface that instead of just the status code.
            reject(new Error(parsed?.message || `Twilio API returned ${res.statusCode}`));
            return;
          }
          resolve(parsed);
        });
      },
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

module.exports.sendEmergencySMS = onCall(
  { secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "You must be signed in to use this feature.");
    }
    await enforceRateLimit(request.auth.uid, "emergency_sms", 6, 600);

    const { to, message } = request.data || {};
    if (!to || typeof to !== "string") {
      throw new HttpsError("invalid-argument", "to (phone number) is required.");
    }
    if (!message || typeof message !== "string") {
      throw new HttpsError("invalid-argument", "message is required.");
    }

    // Twilio requires E.164 format (+<country code><number>) — emergency
    // contacts are saved as bare 10-digit Indian numbers (e.g.
    // "7447288791"), which Twilio rejects outright ("Invalid 'To' Phone
    // Number"). Normalize here rather than requiring every existing saved
    // contact to be re-entered.
    const normalizedTo = normalizePhoneNumber(to);
    if (!normalizedTo) {
      throw new HttpsError(
        "invalid-argument",
        `"${to}" doesn't look like a valid phone number.`,
      );
    }

    try {
      const result = await sendTwilioSMS({
        accountSid: TWILIO_ACCOUNT_SID.value(),
        authToken: TWILIO_AUTH_TOKEN.value(),
        from: TWILIO_PHONE_NUMBER.value(),
        to: normalizedTo,
        body: message,
      });
      return { success: true, sid: result.sid };
    } catch (err) {
      await reportError("emergency-sms", err);
      // On a trial account this is very likely "recipient not verified" —
      // surface the real reason to the client rather than a generic error,
      // since the SOS flow already has a native-SMS-app fallback that
      // should kick in when this fails.
      throw new HttpsError("internal", err.message || "Failed to send SMS.");
    }
  },
);

// Normalizes a phone number to E.164 format. Assumes India (+91) for any
// number that doesn't already have a country code, since that's this app's
// primary market — adjust if you expand elsewhere.
function normalizePhoneNumber(raw) {
  const digitsOnly = raw.replace(/[^\d+]/g, "");
  if (digitsOnly.startsWith("+")) {
    return /^\+\d{8,15}$/.test(digitsOnly) ? digitsOnly : null;
  }
  // Strip a leading trunk-prefix "0" some people include (e.g. "07447288791")
  const withoutLeadingZero = digitsOnly.replace(/^0+/, "");
  if (/^\d{10}$/.test(withoutLeadingZero)) {
    return `+91${withoutLeadingZero}`;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// ONLINE PAYMENT (Razorpay)
//
// After the dealer confirms a booking the customer may pay the base rental online
// (UPI / card / net banking). Paying at pickup stays available. The browser never
// decides that a payment happened: the server creates the order, then checks the
// Razorpay signature AND asks Razorpay for the payment itself before it marks the
// booking paid. The refundable security deposit is still collected at pickup.
//
//   createRazorpayOrder   customer: opens (or re-uses) an order for this booking
//   verifyRazorpayPayment customer: proves the payment and records it
// Keys live in Secret Manager (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET), never in code.
// ─────────────────────────────────────────────────────────────────────────
const ONLINE_PAYABLE_STATUSES = ["confirmed", "dealer_confirmed", "upcoming_trip", "pickup_awaited"];

// creds = { keyId, keySecret } of the account to use; left out = QuickWheels' own account
async function razorpayRequest(method, path, body, creds) {
  const token = Buffer.from(`${creds ? creds.keyId : RAZORPAY_KEY_ID.value()}:${creds ? creds.keySecret : RAZORPAY_KEY_SECRET.value()}`).toString("base64");
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: { Authorization: `Basic ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    await reportError("razorpay-api", new Error(`${method} ${path} returned ${res.status}`), { response: data });
    throw new HttpsError("unavailable", "The payment service could not be reached. Please try again in a moment.");
  }
  return data;
}

// Each dealer's own Razorpay account (see dealerRazorpay.js). Customers' rental and deposit payments go to it.
const dealerRazorpay = makeDealerRazorpay({
  db, crypto, FieldValue, HttpsError,
  platform: { keyId: () => RAZORPAY_KEY_ID.value(), keySecret: () => RAZORPAY_KEY_SECRET.value() },
});

function assertCustomerOwnsBooking(request, booking) {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  if (booking.userId !== request.auth.uid) {
    throw new HttpsError("permission-denied", "You can only pay for your own booking.");
  }
}

// Receipts: one document per payment event, readable by the customer, the dealer and admins
// (see the receipts rules). The id is fixed per booking+kind, so a retry can never duplicate one.
async function writeReceipt(bookingId, booking, r) {
  try {
    const ref = db.collection("receipts").doc(`${bookingId}_${r.kind}`);
    if ((await ref.get()).exists) return;
    const d = new Date();
    const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    await ref.set(stripUndefined({
      receiptNo: `QW-RC-${stamp}-${Math.floor(10000 + Math.random() * 90000)}`,
      kind: r.kind, label: r.label, direction: r.direction || "in",
      bookingDocId: bookingId, bookingId: booking.bookingId || bookingId,
      userId: booking.userId, dealerId: booking.dealerId,
      userName: booking.userName || null, userEmail: booking.userEmail || null,
      carModel: booking.carModel || null,
      amount: Number(r.amount) || 0, currency: booking.currency || "INR", currencySymbol: booking.currencySymbol || "₹",
      method: r.method || null, reference: r.reference || null, note: r.note || null,
      createdAt: FieldValue.serverTimestamp(),
    }));
  } catch (err) {
    await reportError("receipt", err, { kind: r.kind });
  }
}

// Refundable security deposit in INR -- the SAME rules as getDepositPolicy() in
// src/config/extraChargePolicy.js (INR only): stored value, per-booking override,
// the dealer's own setting (clamped), otherwise 1.5 days of the car's daily rate,
// clamped to 2,000-10,000 in 500 steps.
function depositAmountInr(booking, dealerDeposit) {
  const stored = Number(booking.securityDeposit);
  if (stored > 0) return stored;
  const override = Number(booking.chargePolicy && booking.chargePolicy.securityDeposit);
  if (override > 0) return override;
  const floor = 2000, cap = 10000, roundTo = 500;
  const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
  const dv = Number(dealerDeposit);
  if (dv > 0) return clamp(Math.round(dv), floor, cap);
  const rate = Number(booking.exchangeRateAtBooking) || 1;
  const days = Number(booking.days) || Math.max(1, Math.ceil((new Date(booking.dropoffDate) - new Date(booking.pickupDate)) / 86400000) || 1);
  const dailyUsd = ((booking.carTotal ?? booking.total ?? 0) / days) || 0;
  const raw = dailyUsd * rate * 1.5;
  return clamp(Math.round(clamp(raw || floor, floor, cap) / roundTo) * roundTo, floor, cap);
}

// "rental" = the base rental (after the dealer confirms, before pickup);
// "deposit" = the refundable security deposit (during pickup, before the trip starts).
const PAY_KINDS = {
  rental: { field: "onlinePayment", statuses: ONLINE_PAYABLE_STATUSES },
  deposit: { field: "onlineDeposit", statuses: ["picked_up", "pickup_inspected", "pickup_verified"] },
};

// Records a verified payment on the booking (once) and tells both sides.
async function markBookingPaidOnline(bookingId, payment, kind = "rental") {
  const field = PAY_KINDS[kind].field;
  const ref = db.collection("bookings").doc(bookingId);
  let booking = null;
  let alreadyPaid = false;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Booking not found.");
    booking = snap.data();
    const op = booking[field] || {};
    if (op.status === "paid") {
      alreadyPaid = true;
      return;
    }
    tx.update(ref, {
      ...(kind === "rental" ? { onlinePaid: true } : {}),
      [field]: {
        ...op,
        status: "paid",
        paymentId: payment.id,
        method: payment.method || null,
        paidAmount: (Number(payment.amount) || 0) / 100,
        currency: payment.currency || "INR",
        paidAt: new Date().toISOString(),
      },
    });
  });
  if (alreadyPaid) return { alreadyPaid: true };

  const rupees = (Number(payment.amount) || 0) / 100;
  const paid = `${booking.currencySymbol || "₹"}${rupees.toLocaleString("en-IN")}`;
  const what = kind === "deposit" ? "refundable security deposit" : "rental";
  // Separate blocks: a problem telling the customer must never stop the dealer being told.
  try {
    await db.collection("notifications").add({
      userId: booking.userId, type: "payment_received",
      title: kind === "deposit" ? "Deposit received" : "Payment received",
      message: kind === "deposit"
        ? `We received your ${paid} refundable deposit for ${booking.carModel || "your car"}. It is returned after the trip, minus any charges.`
        : `We received ${paid} for your ${booking.carModel || "car"} booking. Only the refundable deposit is left to pay at pickup.`,
      icon: "💳", color: "#22c55e", priority: "medium", read: false, link: null,
      bookingId, metadata: {}, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("[payments] customer notification failed:", err);
  }
  try {
    await db.collection("dealer_notifications").add({
      dealerId: booking.dealerId, type: "payment_received",
      title: kind === "deposit" ? "Deposit paid online" : "Online payment received",
      message: `${booking.userName || "A customer"} paid the ${what} (${paid}) online for ${booking.carModel || "a car"}.${kind === "deposit" ? " No deposit to collect at pickup." : " At pickup, collect only the refundable deposit."}`,
      color: "#22c55e", priority: "medium", read: false,
      actionUrl: null, actionLabel: "View Details", actionData: { bookingId },
      bookingId, customerName: booking.userName || null, customerEmail: booking.userEmail || null,
      createdAt: FieldValue.serverTimestamp(), expiresAt: null,
    });
  } catch (err) {
    console.error("[payments] dealer notification failed:", err);
  }
  await writeReceipt(bookingId, booking, {
    kind: kind === "deposit" ? "deposit_online" : "rental_online",
    label: kind === "deposit" ? "Security deposit (paid online)" : "Rental payment (paid online)",
    amount: rupees, method: payment.method, reference: payment.id,
  });
  await emailCustomerSafe(booking, bookingId, kind === "deposit" ? "deposit_received" : "payment_received", {
    amountPaid: rupees,
    paymentRef: payment.id,
  });
  return { alreadyPaid: false };
}

module.exports.createRazorpayOrder = onCall(
  { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    await enforceRateLimit(request.auth.uid, "razorpay_order", 15, 600);
    const bookingId = request.data && request.data.bookingId;
    if (typeof bookingId !== "string" || !bookingId) throw new HttpsError("invalid-argument", "bookingId is required.");
    const kind = request.data.kind === "deposit" ? "deposit" : "rental";
    const { field, statuses } = PAY_KINDS[kind];

    const ref = db.collection("bookings").doc(bookingId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError("not-found", "Booking not found.");
    const booking = snap.data();
    assertCustomerOwnsBooking(request, booking);

    if (!statuses.includes(booking.status)) {
      throw new HttpsError(
        "failed-precondition",
        kind === "deposit"
          ? "The deposit can be paid online during pickup, before the trip starts."
          : "Online payment opens after your dealer confirms the booking, and closes at pickup.",
      );
    }
    if (booking.currency !== "INR") {
      throw new HttpsError("failed-precondition", "Online payment is available for bookings in Indian rupees (INR). Please pay at pickup.");
    }
    const op = booking[field] || {};
    if (op.status === "paid") return { alreadyPaid: true };
    if (booking.pickupPaymentReceived) {
      throw new HttpsError("failed-precondition", "Payment for this booking was already confirmed at pickup.");
    }

    let rupees;
    if (kind === "deposit") {
      let dealerDeposit;
      try {
        const d = await db.collection("dealers").doc(booking.dealerId).get();
        dealerDeposit = d.exists ? d.data().securityDeposit : undefined;
      } catch {
        dealerDeposit = undefined;
      }
      rupees = depositAmountInr(booking, dealerDeposit);
    } else {
      rupees = Number(booking.totalDisplayed ?? booking.total) || 0;
    }
    const paise = Math.round(rupees * 100);
    if (!(paise >= 100)) throw new HttpsError("failed-precondition", "There is no amount to pay online here. Please pay at pickup.");

    // Which Razorpay account takes this payment: the dealer's own. An order opened before this existed, or earlier
    // in this booking, keeps the account it started with.
    const account = op.account || (op.orderId ? "platform" : (await dealerRazorpay.chooseAccount(booking.dealerId)).account);
    const creds = await dealerRazorpay.credsFor(account, booking.dealerId);

    // A payment may have gone through while the browser window was closed:
    // look at the existing order first and record it if Razorpay says it is paid.
    if (op.orderId && op.status === "created") {
      const existing = await razorpayRequest("GET", `/orders/${op.orderId}/payments`, undefined, creds);
      const done = (existing.items || []).find((p) => p.status === "captured" && p.amount === op.amount);
      if (done) {
        await markBookingPaidOnline(bookingId, done, kind);
        return { alreadyPaid: true };
      }
    }

    let orderId = op.orderId;
    if (!(orderId && op.status === "created" && op.amount === paise)) {
      const order = await razorpayRequest("POST", "/orders", {
        amount: paise,
        currency: "INR",
        receipt: `qw_${kind === "deposit" ? "d_" : ""}${bookingId}`.slice(0, 40),
        notes: { bookingId, userId: request.auth.uid, kind },
      }, creds);
      orderId = order.id;
      await ref.update({
        [field]: {
          orderId, amount: paise, currency: "INR", status: "created", account, createdAt: new Date().toISOString(),
          ...(kind === "deposit" ? { depositAmount: rupees } : {}),
        },
      });
    }

    return {
      keyId: creds.keyId,
      orderId,
      amount: paise,
      currency: "INR",
      name: booking.userName || "",
      email: booking.userEmail || "",
      description: kind === "deposit" ? `${booking.carModel || "Car"} refundable deposit` : `${booking.carModel || "Car"} rental`,
    };
  },
);

module.exports.verifyRazorpayPayment = onCall(
  { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    await enforceRateLimit(request.auth.uid, "razorpay_verify", 30, 600);
    const { bookingId, orderId, paymentId, signature } = request.data || {};
    const kind = request.data && request.data.kind === "deposit" ? "deposit" : "rental";
    const field = PAY_KINDS[kind].field;
    if ([bookingId, orderId, paymentId, signature].some((v) => typeof v !== "string" || !v)) {
      throw new HttpsError("invalid-argument", "Missing payment details.");
    }

    const snap = await db.collection("bookings").doc(bookingId).get();
    if (!snap.exists) throw new HttpsError("not-found", "Booking not found.");
    const booking = snap.data();
    assertCustomerOwnsBooking(request, booking);

    const op = booking[field] || {};
    if (op.status === "paid" && op.paymentId === paymentId) return { ok: true, alreadyPaid: true };
    if (!op.orderId || op.orderId !== orderId) {
      throw new HttpsError("failed-precondition", "This payment does not match the booking.");
    }

    // The payment was taken by the account the order was opened with.
    const creds = await dealerRazorpay.credsFor(op.account || "platform", booking.dealerId);

    // 1) the signature proves the details came from Razorpay's checkout
    const expected = crypto.createHmac("sha256", creds.keySecret).update(`${orderId}|${paymentId}`).digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new HttpsError("permission-denied", "The payment could not be verified.");
    }

    // 2) ask Razorpay itself: right order, right amount, really paid
    let payment = await razorpayRequest("GET", `/payments/${paymentId}`, undefined, creds);
    if (payment.order_id !== orderId || payment.amount !== op.amount || payment.currency !== "INR") {
      throw new HttpsError("failed-precondition", "The payment does not match this booking.");
    }
    if (payment.status === "authorized") {
      payment = await razorpayRequest("POST", `/payments/${paymentId}/capture`, { amount: payment.amount, currency: payment.currency }, creds);
    }
    if (payment.status !== "captured") {
      throw new HttpsError("failed-precondition", "The payment was not completed.");
    }

    const result = await markBookingPaidOnline(bookingId, payment, kind);
    return { ok: true, alreadyPaid: result.alreadyPaid };
  },
);

// ─────────────────────────────────────────────────────────────────────────
// DEALER NOTIFICATIONS (Notifications tab + bell)
// Written by the server from what happens to the booking, so they arrive no matter
// which screen caused the change or whether anyone has a tab open.
// ─────────────────────────────────────────────────────────────────────────
const who = (b) => b.userName || b.userEmail || "A customer";
const bookingAmount = (b) => `${b.currencySymbol || "$"}${(Number(b.totalDisplayed ?? b.total) || 0).toLocaleString("en-IN")}`;

async function dealerNotice(dealerId, n) {
  if (!dealerId) return;
  try {
    await db.collection("dealer_notifications").add(
      stripUndefined({
        dealerId, type: n.type, title: n.title, message: n.message || "",
        color: n.color || "#22c55e", priority: n.priority || "medium", read: false,
        actionUrl: null, actionLabel: "View Details",
        actionData: { bookingId: n.bookingId || null }, bookingId: n.bookingId || null,
        customerName: n.customerName || null, customerEmail: n.customerEmail || null,
        createdAt: FieldValue.serverTimestamp(), expiresAt: null,
      }),
    );
  } catch (err) {
    console.error("[dealer-notice] failed:", n.type, err.message);
  }
}

// A dealer may only read the profile of a customer who has booked with THAT dealer. The security rules check
// for this small link record (dealerCustomers/{dealerId}_{email}); only the server can write it.
async function linkDealerCustomer(b) {
  if (!b || !b.dealerId || !b.userEmail) return;
  await db.collection("dealerCustomers").doc(`${b.dealerId}_${b.userEmail}`).set(
    { dealerId: b.dealerId, userEmail: b.userEmail, userId: b.userId || null, linkedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
}

module.exports.notifyDealerNewBooking = onDocumentCreated("bookings/{bookingId}", async (event) => {
  const b = event.data && event.data.data();
  if (!b || !b.dealerId) return;
  try {
    await linkDealerCustomer(b);
  } catch (err) {
    await reportError("dealer-customer-link", err, { bookingId: event.params.bookingId });
  }
  await dealerNotice(b.dealerId, {
    type: "booking_confirmed", title: "New booking request", bookingId: event.params.bookingId,
    message: `${who(b)} booked ${b.carModel || "a car"} for ${b.pickupDate || "?"} to ${b.dropoffDate || "?"} (${bookingAmount(b)}). Approve it, or it is confirmed automatically after 60 minutes.`,
    color: "#22c55e", priority: "high", customerName: b.userName, customerEmail: b.userEmail,
  });
});

const TRIP_STEP_TITLES = {
  picked_up: "Car picked up",
  pickup_inspected: "Pickup inspection done",
  pickup_verified: "Pickup verified",
  ongoing_trip: "Trip started",
  driver_arrived: "Driver arrived back",
  return_inspected: "Return inspection done",
  extra_charges: "Extra charges recorded",
  completed: "Trip completed",
  on_hold: "Booking put on hold",
};

module.exports.notifyDealerOnBookingChange = onDocumentUpdated("bookings/{bookingId}", async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!before || !after || !after.dealerId) return;
  const base = { bookingId: event.params.bookingId, customerName: after.userName, customerEmail: after.userEmail };
  const car = after.carModel || "the car";
  const paidOnline = after.onlinePayment && after.onlinePayment.status === "paid";

  if (before.status !== after.status) {
    if (after.status === "cancelled") {
      await dealerNotice(after.dealerId, {
        ...base, type: "booking_cancelled", title: "Booking cancelled", color: "#ef4444", priority: "high",
        message: `${who(after)} cancelled ${car} (pickup ${after.pickupDate || "?"}).${paidOnline ? " It was paid online, and the refund is handled automatically." : ""}`,
      });
    } else if (after.status === "no_show") {
      await dealerNotice(after.dealerId, {
        ...base, type: "no_show", title: "Customer did not show up", color: "#ef4444", priority: "high",
        message: `${who(after)} did not collect ${car}. It was marked as a no-show and the penalty was applied.`,
      });
    } else if (after.status === "confirmed" && before.status === "pending_approval" && after.statusUpdatedBy === "system") {
      await dealerNotice(after.dealerId, {
        ...base, type: "booking_confirmed", title: "Booking auto-confirmed", color: "#22c55e", priority: "medium",
        message: `There was no response within 60 minutes, so ${who(after)}'s booking of ${car} was confirmed automatically.`,
      });
    } else if (after.status === "pickup_awaited") {
      await dealerNotice(after.dealerId, {
        ...base, type: "upcoming_pickup", title: "Pickup day", color: "#4ce3f7", priority: "high",
        message: `${who(after)} collects ${car} today (${after.pickupDate || "?"}).${paidOnline ? " The rental is already paid online, so collect only the deposit." : ""}`,
      });
    } else if (after.status === "return_pending") {
      await dealerNotice(after.dealerId, {
        ...base, type: "return_due", title: "Return due", color: "#f59e0b", priority: "high",
        message: `${car} is due back from ${who(after)}.`,
      });
    } else if (TRIP_STEP_TITLES[after.status]) {
      await dealerNotice(after.dealerId, {
        ...base, type: "trip_update", title: TRIP_STEP_TITLES[after.status], color: "#4ce3f7",
        priority: after.status === "completed" ? "low" : "medium",
        message: `${car} - ${who(after)}.`,
      });
    }
  }

  if (after.lateReturnNotified && !before.lateReturnNotified) {
    await dealerNotice(after.dealerId, {
      ...base, type: "late_return", title: "Late return", color: "#ef4444", priority: "critical",
      message: `${car} is ${after.lateReturnHours ?? "?"} hour(s) late. Late fee so far: ${money4customer(after, after.lateReturnFee || 0)}. Customer: ${who(after)}.`,
    });
  }
});

module.exports.notifyDealerNewReview = onDocumentCreated("reviews/{reviewId}", async (event) => {
  const r = event.data && event.data.data();
  if (!r || !r.dealerId) return;
  const text = r.comment ? ` "${String(r.comment).slice(0, 80)}"` : "";
  await dealerNotice(r.dealerId, {
    type: "review_received", title: "New review", bookingId: r.bookingDocId, color: "#fbbf24", priority: "low",
    message: `${r.userName || "A customer"} rated ${r.carModel || "a trip"} ${r.rating}/5.${text}`,
  });
});

// ─────────────────────────────────────────────────────────────────────────
// CUSTOMER NOTIFICATIONS for what the dealer or an admin does to a booking
// (approved, declined, trip started, car received, extra charges, completed, on hold,
// cancelled by the dealer/admin). Moves made by the scheduler already notify the
// customer themselves, so a "confirmed" made by the system is skipped here.
// ─────────────────────────────────────────────────────────────────────────
module.exports.notifyCustomerOnBookingChange = onDocumentUpdated("bookings/{bookingId}", async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!before || !after || !after.userId || before.status === after.status) return;

  const car = after.carModel || "your car";
  const sym = after.currencySymbol || "$";
  const paidOnline = after.onlinePayment && after.onlinePayment.status === "paid";
  const extras = Number(after.extraCharges && after.extraCharges.total) || 0;
  const credit = Number(after.extraCharges && after.extraCharges.earlyReturnCredit) || 0;

  // A no-show marked by the dealer by hand now sends the same email as an automatic one (it did not).
  if (before.status !== "no_show" && after.status === "no_show" && after.statusUpdatedBy !== "system" && after.userEmail) {
    await emailCustomerSafe(after, event.params.bookingId, "no_show_penalty", {
      penaltyAmount: calculateNoShowPenalty(Number(after.total) || 0).penaltyAmount,
    });
  }


  const make = {
    confirmed:
      before.status === "pending_approval" && after.statusUpdatedBy !== "system"
        ? { title: "Booking approved", icon: "✅", color: "#22c55e", message: `Your ${car} booking was approved.${after.currency === "INR" && !paidOnline ? " You can pay online now, or at pickup." : ""}` }
        : null,
    rejected: { title: "Booking declined", icon: "❌", color: "#ef4444", message: `The dealer could not accept your ${car} booking.${paidOnline ? " Your online payment will be refunded." : ""}` },
    // Steps the dealer completes at pickup and return. These had no customer message before.
    picked_up: { title: "Car handed over", icon: "🔑", color: "#4ce3f7", message: `The dealer handed over ${car}. The pickup inspection comes next.` },
    pickup_inspected: { title: "Pickup inspection done", icon: "📸", color: "#4ce3f7", message: `The inspection photos for ${car} are saved. Next: identity check and handover signatures.` },
    pickup_verified: { title: "Handover verified", icon: "✍️", color: "#4ce3f7", message: `Your handover for ${car} is verified. The trip starts once payment is confirmed.` },
    return_inspected: { title: "Return inspection done", icon: "🔍", color: "#4ce3f7", message: `The dealer finished inspecting ${car}. Your bill is being prepared.` },
    // The scheduler sends its own no-show message (statusUpdatedBy "system"); this one is for a dealer marking it by hand.
    no_show: after.statusUpdatedBy !== "system"
      ? { title: "Marked as no-show", icon: "👻", color: "#ef4444", message: `The dealer marked your ${car} booking as a no-show.` }
      : null,
    ongoing_trip: { title: "Your trip has started", icon: "🚗", color: "#4ce3f7", message: `Payment confirmed for ${car}. Drive safe!` },
    driver_arrived: { title: "Car received", icon: "🏁", color: "#4ce3f7", message: `The dealer received ${car} and will inspect it now.` },
    extra_charges: {
      title: "Charges from your return inspection", icon: "💰", color: "#f59e0b",
      message: `Extra charges: ${sym}${extras.toLocaleString("en-IN")}.${credit > 0 ? ` An early-return credit of ${sym}${credit.toLocaleString("en-IN")} applies.` : ""}`,
    },
    completed: { title: "Trip completed", icon: "🏁", color: "#22c55e", message: `Thanks for riding with us! Your trip summary was emailed to you.` },
    on_hold: { title: "Booking on hold", icon: "⏸️", color: "#f59e0b", message: `Your ${car} booking was put on hold.` },
    cancelled: cancelNotice(after, car, paidOnline),
  }[after.status];
  if (!make) return;

  try {
    await db.collection("notifications").add({
      userId: after.userId, type: "booking_update", title: make.title, message: make.message,
      icon: make.icon, color: make.color, priority: "medium", read: false, link: null,
      bookingId: event.params.bookingId, metadata: {}, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("[customer-notice] failed:", after.status, err.message);
  }
});

// ── Refund helpers for the deposit and for early-return credit ───────────
// field = "onlineDeposit" | "onlinePayment"; key = where the refund record is kept on that
// payment ("refund" | "earlyRefund"). The record is CLAIMED in a transaction before Razorpay
// is called, so a retried trigger can never refund twice.
async function claimAndRefund(bookingId, booking, field, key, rupees, meta) {
  try {
    const op = booking[field];
    if (!op || op.status !== "paid" || !op.paymentId || op[key]) return false;
    const paise = Math.floor((Number(rupees) || 0) * 100);
    const ref = db.collection("bookings").doc(bookingId);
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.data() && snap.data()[field];
      if (!cur || cur[key]) return false;
      tx.update(ref, { [`${field}.${key}`]: { status: paise >= 100 ? "processing" : "none", startedAt: new Date().toISOString() } });
      return true;
    });
    if (!claimed || paise < 100) return false;

    let result;
    try {
      result = await razorpayRequest("POST", `/payments/${op.paymentId}/refund`, {
        amount: paise, notes: { bookingId, reason: meta.reason },
      }, await dealerRazorpay.credsFor(op.account || "platform", booking.dealerId));
    } catch (err) {
      await ref.update({ [`${field}.${key}`]: { status: "failed", error: String(err.message || err), at: new Date().toISOString() } });
      await dealerNotice(booking.dealerId, {
        type: "refund_issued", title: "Refund failed - action needed", bookingId,
        message: `The automatic refund (${meta.label}) for ${who(booking)} could not be completed. Please contact QuickWheels support.`,
        color: "#ef4444", priority: "critical", customerName: booking.userName, customerEmail: booking.userEmail,
      });
      return false;
    }

    const amount = paise / 100;
    await ref.update({ [`${field}.${key}`]: { status: "initiated", refundId: result.id, amount, reason: meta.reason, at: new Date().toISOString() } });
    const symbol = booking.currencySymbol || "₹";
    try {
      await db.collection("notifications").add({
        userId: booking.userId, type: "general", title: "Refund initiated",
        message: `${symbol}${amount.toLocaleString("en-IN")} (${meta.label}) is being refunded to your original payment method (5-7 business days).`,
        icon: "💸", color: "#3b82f6", priority: "medium", read: false, link: null,
        bookingId, metadata: {}, createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.error("[refund] notification failed:", err);
    }
    await dealerNotice(booking.dealerId, {
      type: "refund_issued", title: "Refund issued to customer", bookingId,
      message: `${symbol}${amount.toLocaleString("en-IN")} (${meta.label}) was refunded to ${who(booking)} for ${booking.carModel || "a booking"}.`,
      color: "#3b82f6", priority: "medium", customerName: booking.userName, customerEmail: booking.userEmail,
    });
    await writeReceipt(bookingId, booking, {
      kind: meta.receiptKind, label: `Refund: ${meta.label}`, direction: "out", amount, method: "refund", reference: result.id,
    });
    await emailCustomerSafe(booking, bookingId, "refund_initiated", {
      refundAmount: amount, refundPercent: meta.percent ?? 100, reason: meta.reason,
    });
    return true;
  } catch (err) {
    await reportError("refund", err, { bookingId });
    return false;
  }
}

// Booking cancelled or declined after the deposit was paid online: give it all back.
async function refundOnlineDepositIfAny(bookingId, booking) {
  if (!["cancelled", "rejected"].includes(booking.status)) return;
  const dep = booking.onlineDeposit;
  if (!dep || dep.status !== "paid") return;
  await claimAndRefund(bookingId, booking, "onlineDeposit", "refund", dep.paidAmount, {
    reason: "deposit", label: "security deposit", receiptKind: "refund_deposit", percent: 100,
  });
}

// Trip completed: send back what the dealer released. Online money goes back online:
//   - the online deposit, up to what was released from the deposit itself;
//   - any early-return credit that is larger than the extra charges, from the online rental payment.
async function refundOnCompletion(bookingId, booking) {
  const release = Number(booking.depositReleased) || 0;
  const early = Number(booking.earlyReturnRefund) || 0;
  const dep = booking.onlineDeposit;
  const rent = booking.onlinePayment;
  if (dep && dep.status === "paid") {
    const amt = Math.min(Math.max(release - early, 0), Number(dep.paidAmount) || 0);
    await claimAndRefund(bookingId, booking, "onlineDeposit", "refund", amt, {
      reason: "deposit", label: "security deposit returned", receiptKind: "refund_deposit", percent: 100,
    });
  }
  if (rent && rent.status === "paid" && early > 0) {
    const amt = Math.min(early, Number(rent.paidAmount) || 0);
    await claimAndRefund(bookingId, booking, "onlinePayment", "earlyRefund", amt, {
      reason: "early_return", label: "early-return credit", receiptKind: "refund_early", percent: 100,
    });
  }
}

// Money collected at pickup (cash, card, UPI taken by the dealer) also gets a receipt.
module.exports.recordPickupReceipt = onDocumentUpdated("bookings/{bookingId}", async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!before || !after) return;
  const was = before.pickupPayment && before.pickupPayment.received;
  const now = after.pickupPayment && after.pickupPayment.received;
  const amt = Number(after.pickupPayment && after.pickupPayment.collectedAtPickup);
  if (was || !now || !(amt > 0)) return;
  await writeReceipt(event.params.bookingId, after, {
    kind: "pickup_collection", label: "Collected at pickup",
    amount: amt, method: after.pickupPayment.method, reference: after.pickupPayment.reference,
  });
});

// ── One-time clean-up of the dealer ledger for bookings that ended before the ledger sync existed ──
// Admin only. dryRun (the default) only COUNTS what would change. Nothing is ever deleted: cancelled
// bookings' pending entries are marked "void", completed ones get their final amount, and anything
// already settled or paid is left alone. Safe to run again (finished entries are skipped).
module.exports.repairLedger = onCall({ timeoutSeconds: 300 }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in.");
  const who = await callerAuthority(request);
  if (!who.isAdmin) throw new HttpsError("permission-denied", "Only the admin can do this.");
  await enforceRateLimit(request.auth.uid, "repair_ledger", 10, 3600);

  const dryRun = !(request.data && request.data.dryRun === false);
  const snap = await db
    .collection("bookings")
    .where("status", "in", ["completed", "cancelled", "rejected", "no_show"])
    .limit(3000)
    .get();

  let bookingsChanged = 0;
  let entriesChanged = 0;
  let skipped = 0;
  for (let i = 0; i < snap.docs.length; i += 25) {
    const results = await Promise.all(
      snap.docs.slice(i, i + 25).map((d) => syncLedgerOnEnd(db, d.id, { id: d.id, ...d.data() }, { dryRun })),
    );
    results.forEach((r) => {
      if (r.changed > 0) {
        bookingsChanged++;
        entriesChanged += r.changed;
      }
      if (r.skipped) skipped++;
    });
  }

  // Same button also creates the dealer-customer links for bookings made before they existed, so dealers keep
  // seeing their own customers' photos once dealers can no longer read every profile. Safe to repeat.
  const allBookings = await db.collection("bookings").limit(3000).get();
  const pairs = new Map();
  allBookings.docs.forEach((d) => {
    const x = d.data();
    if (x.dealerId && x.userEmail) pairs.set(`${x.dealerId}_${x.userEmail}`, { dealerId: x.dealerId, userEmail: x.userEmail, userId: x.userId || null });
  });
  const existing = await Promise.all([...pairs.keys()].map((id) => db.collection("dealerCustomers").doc(id).get()));
  const missing = [...pairs.entries()].filter((_, i) => !existing[i].exists);
  if (!dryRun) {
    for (let i = 0; i < missing.length; i += 400) {
      const batch = db.batch();
      missing.slice(i, i + 400).forEach(([id, v]) =>
        batch.set(db.collection("dealerCustomers").doc(id), { ...v, linkedAt: FieldValue.serverTimestamp() }, { merge: true }),
      );
      await batch.commit();
    }
  }
  const customerLinks = missing.length;

  await logSystemEvent("info", dryRun ? "Ledger repair preview" : "Ledger repair applied", {
    bookingsChecked: snap.size, bookingsChanged, entriesChanged, skipped, customerLinks, by: who.email,
  });
  return { dryRun, bookingsChecked: snap.size, bookingsChanged, entriesChanged, skipped, customerLinks };
});

// ─────────────────────────────────────────────────────────────────────────
// DEALER DOCUMENT VERIFICATION
// A dealer is shown to customers (and can take new bookings) only when the three required documents
// (GST certificate, business registration, owner ID) are verified by the admin. The dealer can upload
// files, but can never write the document records or the verification flags: only this server can.
// ─────────────────────────────────────────────────────────────────────────

// 1) The dealer uploaded a file to Firebase Storage and now asks us to record it as "pending".
module.exports.submitDealerDocument = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "dealer_document", 30, 3600);
  const { docId, storagePath, fileName } = request.data || {};
  if (!ALL_DEALER_DOCS.includes(docId)) throw new HttpsError("invalid-argument", "Unknown document type.");

  const who = await callerAuthority(request);
  if (!who.dealerId) throw new HttpsError("permission-denied", "Only an approved dealer can upload documents.");

  // The file must be inside THIS dealer's documents folder and named after this document type.
  const prefix = `dealers/${who.dealerId}/documents/${docId}_`;
  if (typeof storagePath !== "string" || !storagePath.startsWith(prefix) || storagePath.includes(".."))
    throw new HttpsError("invalid-argument", "Invalid file location.");

  const file = getStorage().bucket().file(storagePath);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError("failed-precondition", "The file was not found. Please upload it again.");
  const [meta] = await file.getMetadata();
  const type = String(meta.contentType || "");
  const size = Number(meta.size) || 0;
  if (!(type.startsWith("image/") || type === "application/pdf") || size > 10 * 1024 * 1024) {
    try { await file.delete(); } catch (e) { console.error("[dealer-doc] cleanup failed:", e.message); }
    throw new HttpsError("invalid-argument", "Only images or PDF files up to 10 MB are accepted.");
  }

  const cleanName = String(fileName || storagePath.split("/").pop()).slice(0, 150);
  // Who uploaded it, the file name and the admin's notes are private details (dealers/{id}/private/documents);
  // the public record keeps only the status, dates and the file location.
  await db.collection("dealers").doc(who.dealerId).collection("private").doc("documents").set({
    [docId]: { fileName: cleanName, uploadedBy: who.email, verifiedBy: null, rejectedBy: null, rejectionNote: "", adminNotes: "" },
  }, { merge: true });
  await db.collection("dealers").doc(who.dealerId).update({
    [`documents.${docId}`]: {
      storagePath, fileType: type, fileSize: size,
      status: "pending", uploadedAt: FieldValue.serverTimestamp(),
      verifiedAt: null, rejectedAt: null,
    },
    updatedAt: FieldValue.serverTimestamp(),
  });
  // Tell the admin (a SAVED notification: the bell shows it live, and it waits if the admin page is closed).
  try {
    const dealerSnap = await db.collection("dealers").doc(who.dealerId).get();
    const dealerName = (dealerSnap.exists && dealerSnap.data().businessName) || "A dealer";
    await db.collection("admin_notifications").add({
      type: "dealer_document", title: "Document uploaded", icon: "\u{1F4C4}", accent: "#f59e0b", read: false,
      message: `${dealerName} uploaded ${DOC_LABELS[docId] || docId}. Review it in Dealers, then Verification Vault.`,
      metadata: { dealerId: who.dealerId, docId }, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error("[dealer-doc] admin notice failed:", e.message); // never block the upload
  }
  await db.collection("admin_audit_logs").add({
    action: "document_uploaded", dealerId: who.dealerId, documentId: docId,
    uploadedBy: who.email, createdAt: FieldValue.serverTimestamp(),
  });
  return { success: true, status: "pending" };
});

// 1b) The dealer deletes one of their own documents (the file and its record). If it was a required
// document, the trigger below puts the dealer back to "under verification" and hides their cars.
module.exports.deleteDealerDocument = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "dealer_document", 30, 3600);
  const { docId } = request.data || {};
  if (!ALL_DEALER_DOCS.includes(docId)) throw new HttpsError("invalid-argument", "Unknown document type.");

  const who = await callerAuthority(request);
  if (!who.dealerId) throw new HttpsError("permission-denied", "Only an approved dealer can delete documents.");

  const ref = db.collection("dealers").doc(who.dealerId);
  const snap = await ref.get();
  const rec = snap.exists ? (snap.data().documents || {})[docId] : null;
  if (!rec) throw new HttpsError("not-found", "That document is not uploaded.");

  // Only files inside this dealer's own folder are ever deleted.
  if (typeof rec.storagePath === "string" && rec.storagePath.startsWith(`dealers/${who.dealerId}/documents/`)) {
    try { await getStorage().bucket().file(rec.storagePath).delete(); }
    catch (e) { console.error("[dealer-doc] file delete failed:", e.message); }
  }
  try {
    await ref.collection("private").doc("documents").update({ [docId]: FieldValue.delete() });
  } catch (e) {
    console.error("[dealer-doc] private details delete skipped:", e.message); // nothing stored yet: fine
  }
  await ref.update({ [`documents.${docId}`]: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
  await db.collection("admin_audit_logs").add({
    action: "document_deleted", dealerId: who.dealerId, documentId: docId,
    deletedBy: who.email, createdAt: FieldValue.serverTimestamp(),
  });
  return { success: true };
});

// Applies what planDealerVerification decided: flags, removal of old public links, notices.
async function applyDealerPlan(dealerId, plan) {
  const patch = {};
  for (const [k, v] of Object.entries(plan.set)) patch[k] = v === "__NOW__" ? FieldValue.serverTimestamp() : v;
  for (const path of plan.remove) patch[path] = FieldValue.delete();
  if (Object.keys(patch).length) {
    patch.verificationUpdatedAt = FieldValue.serverTimestamp();
    await db.collection("dealers").doc(dealerId).update(patch);
  }
  for (const n of plan.notices) {
    await dealerNotice(dealerId, n);
    // the decisions the dealer must not miss are also sent by email (informational "under verification" notices are not)
    if (["document_verified", "documents_verified", "document_rejected"].includes(n.type)) await emailDealerSafe(dealerId, n.type, { note: n.message });
  }
}

const dealerPrivacy = makeDealerPrivacy({ db, FieldValue });

// 2) Any change to a dealer record: work out "verified" / "under_verification" from the documents.
// It only writes when something is different, so it cannot loop.
module.exports.onDealerRecordWritten = onDocumentWritten("dealers/{dealerId}", async (event) => {
  try {
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after) return;
    const before = event.data.before && event.data.before.exists ? event.data.before.data() : null;
    // The rejection reason lives in the private document details: put it back for the notice text only.
    const details = after.documents ? await dealerPrivacy.documentDetails(event.params.dealerId) : {};
    const afterWithDetails = { ...after, documents: mergeDocumentDetails(after.documents, details) };
    await applyDealerPlan(event.params.dealerId, planDealerVerification(before, afterWithDetails));
    await dealerPrivacy.apply(event.params.dealerId, after); // keep the private details in the private record
  } catch (err) {
    console.error("[dealer-verify] failed:", err.message);
    await logSystemEvent("error", "Dealer verification update failed", { dealerId: event.params.dealerId, error: err.message });
  }
});

// 3) Safety net: once an hour, bring every dealer record in line (also fixes dealers created before this feature).
module.exports.syncDealerVerificationAll = onSchedule(
  { schedule: "every 60 minutes", timeZone: "Asia/Kolkata", timeoutSeconds: 180 },
  async () => {
    const snap = await db.collection("dealers").get();
    let fixed = 0;
    let failed = 0;
    for (const d of snap.docs) {
      try {
        const plan = planDealerVerification(null, d.data());
        if (Object.keys(plan.set).length || plan.remove.length) fixed += 1;
        await applyDealerPlan(d.id, plan);
        await dealerPrivacy.apply(d.id, d.data());
      } catch (err) {
        failed += 1;
        await logSystemEvent("error", "Hourly dealer verification sync failed", { dealerId: d.id, error: err.message });
      }
    }
    await writeHeartbeat("dealerSync", { dealersChecked: snap.size, updated: fixed, failures: failed });
    console.log(`[dealer-verify] checked ${snap.size} dealers, updated ${fixed}`);
  },
);

// ─────────────────────────────────────────────────────────────────────────
// COMMISSION AND PAYOUT SETTLEMENT (who owes whom). Logic lives in commissionActions.js.
// Browsers cannot write these records; only these functions can. Each one checks who is calling.
// ─────────────────────────────────────────────────────────────────────────
const commissionActions = makeCommissionActions({
  db, FieldValue, HttpsError, crypto,
  formatMoney: money4customer,
  emailDealer: emailDealerSafe, // commission-received emails to the dealer
  razorpay: { request: razorpayRequest, keyId: () => RAZORPAY_KEY_ID.value(), keySecret: () => RAZORPAY_KEY_SECRET.value() },
});
const commissionCallable = (key, max, handler, options = {}) =>
  onCall(options, async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in.");
    await enforceRateLimit(request.auth.uid, key, max, 3600);
    const who = await callerAuthority(request);
    return handler(who, request.data || {});
  });
module.exports.getPlatformPaymentDetails = commissionCallable("com_get_platform", 120, commissionActions.getPlatformPaymentDetails);
module.exports.savePlatformPaymentDetails = commissionCallable("com_save_platform", 30, commissionActions.savePlatformPaymentDetails);
module.exports.getDealerPaymentDetails = commissionCallable("com_get_dealer_pay", 120, commissionActions.getDealerPaymentDetails);
module.exports.saveDealerPaymentDetails = commissionCallable("com_save_dealer_pay", 30, commissionActions.saveDealerPaymentDetails);
module.exports.connectDealerRazorpay = commissionCallable("rzp_connect", 20, dealerRazorpay.connect, { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] });
module.exports.getDealerRazorpayStatus = commissionCallable("rzp_status", 120, dealerRazorpay.status, { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] });
module.exports.getDealersOnlinePayments = commissionCallable("rzp_status_all", 60, dealerRazorpay.statusForAll, { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] });
module.exports.createCommissionOrder = commissionCallable("com_order", 60, commissionActions.createCommissionOrder, { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] });
module.exports.recordCommissionReceived = commissionCallable("com_record", 60, commissionActions.recordCommissionReceived);
module.exports.verifyCommissionPayment = commissionCallable("com_verify", 60, commissionActions.verifyCommissionPayment, { secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] });

// ── Admin > Email Templates (the admin edits the WORDS of each email; the server checks and saves, previews, and sends a test) ──
const emailTemplatesAdmin = makeEmailTemplatesAdmin({ db, FieldValue, HttpsError, emailKey: () => GMAIL_APP_PASSWORD.value() });
module.exports.getEmailTemplates = commissionCallable("tpl_list", 120, emailTemplatesAdmin.list);
module.exports.saveEmailTemplate = commissionCallable("tpl_save", 60, emailTemplatesAdmin.save);
module.exports.resetEmailTemplate = commissionCallable("tpl_reset", 60, emailTemplatesAdmin.reset);
module.exports.previewEmailTemplate = commissionCallable("tpl_preview", 300, emailTemplatesAdmin.preview);
module.exports.sendTestEmail = commissionCallable("tpl_test", 20, emailTemplatesAdmin.sendTest, { secrets: [GMAIL_APP_PASSWORD] });

// ── A person's own data: "Download my data" and "Delete my account" (rules and limits are in functions/personalData.js) ──
const personalData = makePersonalData({
  db, FieldValue, HttpsError,
  bucket: () => getStorage().bucket(),
  deleteAuthUser: (uid) => getAuth().deleteUser(uid),
  // emails about a person's own data (download link, deletion confirmation) go through the normal email queue
  queueEmail: (o) => db.collection("email_queue").add(stripUndefined({ ...o, createdAt: FieldValue.serverTimestamp(), sent: false, retryCount: 0 })),
});
const whoAmI = async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  const a = await callerAuthority(request);
  return { uid: request.auth.uid, email: request.auth.token.email || null, isAdmin: !!a.isAdmin, dealerId: a.dealerId || null };
};
// "Download now": the signed-in person gets their data file straight away. (The alternative below emails a private link instead.)
module.exports.exportMyData = onCall({ timeoutSeconds: 120 }, async (request) => {
  const who = await whoAmI(request);
  await enforceRateLimit(who.uid, "export_my_data_now", 5, 3600);
  return personalData.exportData(who);
});
// "Email me my data": the file is saved privately and a link is emailed to the account's own address.
module.exports.requestDataExport = onCall({ timeoutSeconds: 120 }, async (request) => {
  const who = await whoAmI(request);
  await enforceRateLimit(who.uid, "export_my_data", 3, 3600);
  return personalData.requestExport(who);
});
// the page opened from that email asks for the file (same signed-in account only, link valid 7 days)
module.exports.getDataExport = onCall({ timeoutSeconds: 120 }, async (request) => {
  const who = await whoAmI(request);
  await enforceRateLimit(who.uid, "get_data_export", 20, 3600);
  return personalData.fetchExport(who, request.data || {});
});
module.exports.deleteMyAccount = onCall({ timeoutSeconds: 300 }, async (request) => {
  const who = await whoAmI(request);
  await enforceRateLimit(who.uid, "delete_my_account", 10, 3600);
  const authTime = Number(request.auth.token.auth_time) || 0; // deleting needs a sign-in within the last 10 minutes
  const recentLogin = Date.now() / 1000 - authTime < 600;
  return personalData.deleteAccount(who, request.data || {}, { recentLogin });
});

// ─────────────────────────────────────────────────────────────────────────
// BROWSER PUSH NOTIFICATIONS (Firebase Cloud Messaging, free)
// A device registers once. After that, every saved notice (customer, dealer, admin) is also sent as a push message,
// so it arrives even when QuickWheels is closed. Logic and tests: functions/pushNotifications.js.
// ─────────────────────────────────────────────────────────────────────────
const push = makePush({ db, FieldValue, getMessaging, HttpsError });

module.exports.registerPushToken = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "push_register", 40, 3600);
  const who = await callerAuthority(request); // admin / approved dealer is decided here, never by the browser
  return push.registerToken(
    { uid: request.auth.uid, email: who.email || null, isAdmin: !!who.isAdmin, dealerId: who.dealerId || null },
    request.data || {},
  );
});

module.exports.unregisterPushToken = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "push_unregister", 60, 3600);
  return push.unregisterToken(request.auth.uid, request.data || {});
});

// The "Send me a test" button on the Notifications tab: pushes to the caller's own devices only.
module.exports.sendTestPush = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "push_test", 10, 3600);
  const r = await push.sendPush({ uid: request.auth.uid }, {
    title: "QuickWheels test", body: "Alerts are working on this device.", link: "/profile?tab=notifications",
    tag: "qw_test", type: "test",
  });
  return { success: true, ...r };
});

// ── Admin daily summary ─────────────────────────────────────
// Every morning at 9:00 India time: one saved admin notice (the bell) and, through pushOnAdminNotice, one browser push with the
// same one-line text. It counts documents waiting, approvals pending, overdue commissions, late returns, stuck bookings and
// system problems of the last 24 hours. It is saved under a fixed id per day, so a retried run can never send it twice.
module.exports.adminDailyDigest = onSchedule(
  { schedule: "0 9 * * *", timeZone: "Asia/Kolkata", timeoutSeconds: 180 },
  async () => {
    try {
      const nowMs = Date.now();
      const [pendingSnap, watchedSnap, dealerSnap, comSnap, logSnap, schedSnap] = await Promise.all([
        db.collection("bookings").where("status", "==", "pending_approval").limit(500).get(),
        db.collection("bookings").where("status", "in", Object.keys(STUCK_RULES)).limit(500).get(),
        db.collection("dealers").get(),
        db.collection("commissions").where("settlementStatus", "in", ["due", "awaiting_confirmation"]).limit(1000).get(),
        db.collection("system_logs").where("timestamp", ">=", new Date(nowMs - 24 * 3600 * 1000)).limit(1000).get(),
        db.collection("system_status").doc("scheduler").get(),
      ]);
      const sd = schedSnap.exists ? schedSnap.data() : null;
      const lastRun = sd && sd.lastRunAt && sd.lastRunAt.toMillis ? sd.lastRunAt.toMillis() : null;
      const digest = buildDigest({
        pendingApprovals: pendingSnap.size,
        bookings: summarizeBookings(watchedSnap.docs.map((d) => d.data())),
        dealers: summarizeDealers(dealerSnap.docs.map((d) => d.data())),
        commissions: summarizeCommissions(comSnap.docs.map((d) => d.data()), nowMs),
        health: summarizeHealth(logSnap.docs.map((d) => d.data()), lastRun ? { lastRunAtMs: lastRun, failures: sd.failures } : null, nowMs),
      });
      const dateKey = new Date(nowMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      let created = true;
      try {
        await db.collection("admin_notifications").doc(`digest_${dateKey}`).create({
          type: "daily_digest", title: digest.title, message: digest.message, icon: "\u{1F4CB}", accent: digest.accent,
          read: false, metadata: { date: dateKey, counts: digest.counts }, createdAt: FieldValue.serverTimestamp(),
        });
      } catch (e) {
        if (e && (e.code === 6 || /ALREADY_EXISTS/.test(String(e.message)))) created = false; // today's summary was already sent
        else throw e;
      }
      await writeHeartbeat("adminDigest", { sent: created, allClear: digest.allClear, ...digest.counts });
      // Saved admin notices (booking events included) older than 30 days are removed, so the collection does not grow forever.
      try {
        const old = await db.collection("admin_notifications").where("createdAt", "<", new Date(nowMs - 30 * 24 * 3600 * 1000)).limit(400).get();
        if (!old.empty) {
          const batch = db.batch();
          old.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      } catch (e) {
        await reportError("admin-notice-cleanup", e);
      }
      // expired personal-data download links (and their files) are removed too
      try {
        await personalData.purgeExpiredExports();
      } catch (e) {
        await reportError("data-export-cleanup", e);
      }
    } catch (err) {
      await reportError("admin-digest", err);
    }
  },
);

// ── Commission reminders to dealers ─────────────────────────
// Every day at 10:00 India time: a dealer who owes QuickWheels commission gets ONE notice (and a push, through pushOnDealerNotice)
// at day 5 ("due soon"), day 7 ("overdue") and then every 7 days. Each commission remembers its last reminder (reminderStage),
// so nothing is sent twice. The rules are in functions/commissionReminders.js.
module.exports.commissionReminders = onSchedule(
  { schedule: "0 10 * * *", timeZone: "Asia/Kolkata", timeoutSeconds: 180 },
  async () => {
    try {
      const nowMs = Date.now();
      const snap = await db.collection("commissions").where("settlementStatus", "in", ["due", "awaiting_confirmation"]).limit(2000).get();
      const plans = planReminders(snap.docs.map((d) => ({ id: d.id, data: d.data() })), nowMs);
      const dateKey = new Date(nowMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      let sent = 0;
      let failed = 0;
      for (const p of Object.values(plans)) {
        try {
          const n = buildReminderNotice(p);
          try {
            await db.collection("dealer_notifications").doc(`commrem_${p.dealerId}_${dateKey}`).create({
              dealerId: p.dealerId, type: n.type, title: n.title, message: n.message, color: n.color, priority: n.priority,
              read: false, actionUrl: null, actionLabel: null, actionData: { commissionId: p.firstId },
              bookingId: null, createdAt: FieldValue.serverTimestamp(), expiresAt: null,
            });
          } catch (e) {
            if (e && (e.code === 6 || /ALREADY_EXISTS/.test(String(e.message)))) continue; // already told today: the entries stay unmarked, tomorrow's run reminds
            throw e;
          }
          sent += 1;
          const rupees = (v) => `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
          const rows = [{ label: "Bookings", value: String(p.count) }];
          if (p.totalInr > 0) rows.push({ label: "Amount", value: rupees(p.totalInr) });
          if (p.overdue > 0) rows.push({ label: "Oldest", value: `${p.oldestDays} days` });
          else if (p.minDaysLeft) rows.push({ label: "Becomes overdue in", value: p.minDaysLeft === 1 ? "1 day" : `${p.minDaysLeft} days` });
          await emailDealerSafe(p.dealerId, p.overdue > 0 ? "commission_overdue" : "commission_due_soon", { note: n.message, details: rows });
          for (let i = 0; i < p.updates.length; i += 400) {
            const batch = db.batch();
            p.updates.slice(i, i + 400).forEach((u) => batch.update(db.collection("commissions").doc(u.id), { reminderStage: u.stage, lastReminderAt: FieldValue.serverTimestamp() }));
            await batch.commit();
          }
        } catch (e) {
          failed += 1;
          await reportError("commission-reminder", e, { dealerId: p.dealerId });
        }
      }
      await writeHeartbeat("commissionReminders", { dealers: Object.keys(plans).length, sent, failed });
    } catch (err) {
      await reportError("commission-reminders", err);
    }
  },
);

// Notification settings (switches per group + quiet hours). The browser only uses these two steps; the collection itself is closed to browsers.
module.exports.getNotificationPrefs = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "prefs_get", 120, 3600);
  const who = await callerAuthority(request);
  return push.getPrefs({ uid: request.auth.uid, isAdmin: !!who.isAdmin, dealerId: who.dealerId || null });
});

module.exports.saveNotificationPrefs = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  await enforceRateLimit(request.auth.uid, "prefs_save", 40, 3600);
  const who = await callerAuthority(request);
  return push.savePrefs({ uid: request.auth.uid, isAdmin: !!who.isAdmin, dealerId: who.dealerId || null }, request.data || {});
});

// Push problems are always written to system_logs (Admin > System Monitor): nobody registered for the recipient, a send failed, or an
// error happened. With PUSH_LOG_ALL = true EVERY push also writes one line (who, how many devices, how many sent, error codes).
const PUSH_LOG_ALL = false; // set to true while debugging alerts: then every push writes a line to System Monitor

async function sendAndLog(label, rec, msg) {
  const r = await push.sendPush(rec, msg);
  const allMuted = r.muted > 0 && r.sent === 0 && r.failed === 0; // every device was silenced by the person's own switch or quiet hours: their choice, so INFO, never a warning
  const problem = r.devices === 0 || r.failed > 0;
  if (PUSH_LOG_ALL || problem || allMuted) {
    await logSystemEvent(problem ? "warn" : "info", `Push ${label}: ${msg.title}`, {
      recipient: rec.admin ? "admin" : rec.dealerId ? `dealer ${rec.dealerId}` : `user ${rec.uid}`,
      devices: r.devices, sent: r.sent, failed: r.failed, removed: r.removed, muted: r.muted || 0, errors: r.errors,
      note: r.devices === 0 ? "Nobody has alerts turned on for this recipient." : allMuted ? "Every device was silenced by an alert switch or by quiet hours (type: " + (msg.type || "?") + ")." : "",
    });
  }
  return r;
}

// A push must never block or break the notice itself, so every handler swallows its own errors (and writes them to system_logs).
const pushSafely = async (label, fn) => {
  try { await fn(); } catch (err) {
    console.error(`[push] ${label} failed:`, err.message);
    await logSystemEvent("error", `Push ${label} failed`, { error: String(err.message).slice(0, 300) });
  }
};

module.exports.pushOnCustomerNotice = onDocumentCreated("notifications/{id}", (event) =>
  pushSafely("customer", async () => {
    const n = event.data && event.data.data();
    if (!n || !n.userId || n.read === true || n.origin === "sos_alert") return; // SOS updates are pushed by onSosRequestUpdated (they can never be muted)
    await sendAndLog("customer", { uid: n.userId }, {
      title: n.title, body: n.message || n.body, link: customerLink(n), tag: `${n.type || "n"}_${n.bookingId || event.params.id}`, type: n.type,
    });
  }));

module.exports.pushOnDealerNotice = onDocumentCreated("dealer_notifications/{id}", (event) =>
  pushSafely("dealer", async () => {
    const n = event.data && event.data.data();
    if (!n || !n.dealerId || n.read === true || n.origin === "sos_alert") return; // an SOS is pushed by alertOnSos below (it can never be muted)
    await sendAndLog("dealer", { dealerId: n.dealerId }, {
      title: `Dealer: ${n.title || "Update"}`, body: n.message, link: dealerLink(n), tag: `${n.type || "n"}_${n.bookingId || event.params.id}`, type: n.type,
    });
  }));

module.exports.pushOnAdminNotice = onDocumentCreated("admin_notifications/{id}", (event) =>
  pushSafely("admin", async () => {
    const n = event.data && event.data.data();
    if (!n || n.read === true || n.origin === "booking_event") return; // booking events are pushed by pushAdminEvents below
    await sendAndLog("admin", { admin: true }, {
      title: `Admin: ${n.title || "Update"}`, body: n.message, link: adminLink(n), tag: `${n.type || "n"}_${event.params.id}`, type: n.type,
    });
  }));

// Important booking events for the admin. Each one is (1) SAVED in admin_notifications, so the bell and the notifications page still show
// it when the admin opens the dashboard later, and (2) sent as a browser push. (origin: "booking_event" tells pushOnAdminNotice not to push
// the saved copy a second time, and tells the Admin page, which also builds the same events live while it is open, to show only the saved
// ones that happened BEFORE it was opened: see src/hooks/useAdminNotifications.js.)
const ADMIN_EVENT_ICON = { new_booking: "\u{1F697}", review: "\u2B50" };
const pushAdminEvents = (events, bookingId) =>
  Promise.all(events.map(async (e) => {
    try {
      await db.collection("admin_notifications").add({
        type: e.type, origin: "booking_event", cat: e.cat || null, title: e.title, message: e.body,
        icon: ADMIN_EVENT_ICON[e.type] || "\u{1F514}", accent: e.must ? "#ef4444" : e.cat === "money" ? "#22c55e" : "#6366f1",
        read: false, bookingId: bookingId || null, metadata: {}, createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.error("[push] admin event could not be saved:", err.message); // the push below still goes out
    }
    return sendAndLog("admin", { admin: true }, {
      title: `Admin: ${e.title}`, body: e.body, link: adminLink({ type: e.type, bookingId }), tag: `adm_${e.type}_${bookingId}_${e.title}`.slice(0, 60), type: e.type, cat: e.cat, must: e.must === true,
    });
  }));

module.exports.pushAdminOnNewBooking = onDocumentCreated("bookings/{bookingId}", (event) =>
  pushSafely("admin new booking", async () => {
    const b = event.data && event.data.data();
    if (!b) return;
    await pushAdminEvents(adminBookingEvents(null, b), event.params.bookingId);
  }));

module.exports.pushAdminOnBookingChange = onDocumentUpdated("bookings/{bookingId}", (event) =>
  pushSafely("admin booking change", async () => {
    if (!event.data || !event.data.before || !event.data.after) return;
    await pushAdminEvents(adminBookingEvents(event.data.before.data(), event.data.after.data()), event.params.bookingId);
  }));

module.exports.pushAdminOnReview = onDocumentCreated("reviews/{reviewId}", (event) =>
  pushSafely("admin review", async () => {
    const r = event.data && event.data.data();
    if (!r) return;
    await pushAdminEvents([adminReviewEvent(r)], event.params.reviewId);
  }));

// SOS (see sosAlerts.js): the SOS button saves a document in emergency_events. From that one event the server
//  - creates the working record (assistance_requests, isSos: true) that the dealer and the admin handle,
//  - tells every admin and the booking's dealer at once (bell notice + browser push that ignores switches and quiet hours),
//  - tells the customer about every step ("Dealer has seen your SOS", "Help is on the way", ...), and
//  - repeats the alert (3 and 10 minutes) when nobody answers.
const sosAlerts = makeSosAlerts({ db, FieldValue, getMessaging, safeLink: push.safeLink, logSystemEvent, adminLink, dealerLink, customerLink });
module.exports.alertOnSos = onDocumentCreated("emergency_events/{eventId}", (event) =>
  pushSafely("sos", async () => {
    await sosAlerts.handleSos(event.params.eventId, event.data && event.data.data());
  }));

module.exports.onSosRequestUpdated = onDocumentUpdated("assistance_requests/{requestId}", (event) =>
  pushSafely("sos update", async () => {
    const before = event.data && event.data.before && event.data.before.data();
    const after = event.data && event.data.after && event.data.after.data();
    if (!after || !after.isSos) return; // ordinary roadside requests are not handled here
    await sosAlerts.handleSosUpdate(event.params.requestId, before, after);
  }));

// Roadside help (see roadsideRequests.js): every step of an ordinary roadside request (not an SOS) tells the customer, the dealer and the
// admin (bell notice; the notice triggers above then send the banner + sound), applies the customer's answers (accept / decline the price,
// accept / dispute the final charges) and adds accepted charges to the booking once.
const roadside = makeRoadsideRequests({ db, FieldValue, logSystemEvent, emailCustomer: emailCustomerSafe, emailDealer: emailDealerSafe, emailAdmins: emailAdminsSafe });
module.exports.onRoadsideRequestCreated = onDocumentCreated("assistance_requests/{requestId}", (event) =>
  pushSafely("roadside new", async () => {
    await roadside.handleCreated(event.params.requestId, event.data && event.data.data());
  }));

module.exports.onRoadsideRequestUpdated = onDocumentUpdated("assistance_requests/{requestId}", (event) =>
  pushSafely("roadside update", async () => {
    const before = event.data && event.data.before && event.data.before.data();
    const after = event.data && event.data.after && event.data.after.data();
    if (!before || !after || after.isSos) return; // an SOS is handled by onSosRequestUpdated
    await roadside.handleUpdated(event.params.requestId, before, after);
  }));

// Roadside requests nobody answered (see roadside.sweepWaiting): reminders after 10 and 30 minutes.
module.exports.roadsideEscalation = onSchedule(
  { schedule: "every 5 minutes", timeZone: "Asia/Kolkata", timeoutSeconds: 120 },
  async () => {
    try {
      await roadside.sweepWaiting();
    } catch (err) {
      await logSystemEvent("error", "Roadside escalation sweep failed", { error: String(err.message).slice(0, 300) });
    }
  },
);

module.exports.sosEscalation = onSchedule(
  { schedule: "every 1 minutes", timeZone: "Asia/Kolkata", timeoutSeconds: 120 },
  async () => {
    try {
      await sosAlerts.sweepUnanswered();
    } catch (err) {
      await logSystemEvent("error", "SOS escalation sweep failed", { error: String(err.message).slice(0, 300) });
    }
  },
);

// ── Emails the website asks for (see siteEmails.js) ──
// The permission rules are inside: the address is never taken on trust.
module.exports.sendSiteEmail = onCall({ secrets: [GMAIL_APP_PASSWORD] }, async (request) => {
  const own = request.auth && request.auth.token && request.auth.token.email;
  if (!own) throw new HttpsError("unauthenticated", "You must be signed in.");
  const { buildSiteEmail } = require("./siteEmails");
  const { sendEmailOnce } = require("./emailCore");
  const data = request.data || {};
  const params = buildSiteEmail(data.kind, data.fields);
  if (!params) throw new HttpsError("invalid-argument", "Unknown email.");
  // Who may receive it: anyone -> their own address; an admin -> anyone; a dealer -> a customer who has a booking with them.
  const who = await callerAuthority(request);
  await enforceRateLimit(request.auth.uid, "site_email", who.isAdmin || who.dealerId ? 150 : 20, 3600);
  const to = String(data.to || own).trim().toLowerCase();
  if (to !== own.toLowerCase() && !who.isAdmin) {
    let allowed = false;
    if (who.dealerId) {
      const addresses = [...new Set([to, String(data.to).trim()])];
      const found = await db.collection("bookings").where("userEmail", "in", addresses).limit(200).get();
      allowed = found.docs.some((d) => d.data().dealerId === who.dealerId);
    }
    if (!allowed) throw new HttpsError("permission-denied", "You cannot email this address.");
  }
  params.email = to;
  // A PDF attachment (the receipt): only a dealer or an admin may add one, and only a real, small PDF.
  const file = data.attachment;
  if (file && typeof file.data === "string" && (who.isAdmin || who.dealerId)) {
    if (file.data.length > 2000000 || !Buffer.from(file.data.slice(0, 8), "base64").toString().startsWith("%PDF")) {
      throw new HttpsError("invalid-argument", "The attachment must be a small PDF.");
    }
    const name = String(file.name || "Receipt").replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "").replace(/\.pdf$/i, "").slice(0, 80) || "Receipt";
    params.attachment = { filename: `${name}.pdf`, content: file.data, encoding: "base64", contentType: "application/pdf" };
  }
  const result = await sendEmailOnce(params, GMAIL_APP_PASSWORD.value());
  if (!result.success) {
    console.error("sendSiteEmail failed:", data.kind, result.error);
    throw new HttpsError("internal", "The email could not be sent.");
  }
  return { sent: true };
});

// ── Chat on a roadside request (see roadsideChat.js) ──
module.exports.sendRoadsideMessage = onCall(async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  const { sendRoadsideMessageCore } = require("./roadsideChat");
  const who = await callerAuthority(request);
  await enforceRateLimit(request.auth.uid, "roadside_chat", 120, 3600);
  const data = request.data || {};
  const result = await sendRoadsideMessageCore({ db, FieldValue, uid: request.auth.uid, who, requestId: data.requestId, text: data.text });
  if (!result.ok) throw new HttpsError(result.code, result.message);
  return { sent: true };
});
