// functions/sosAlerts.js
// When a customer presses SOS the app saves a document in emergency_events (and emails support). Nothing watched that collection,
// so the admin and the dealer never heard about it. This file tells the people who must act, at once: every admin and the dealer of
// the booking get a saved bell notice AND a browser push.
// An SOS is never muted: it ignores the notification switches and quiet hours on purpose (a safety alert must always arrive).
// index.js calls handleSos from the trigger "alertOnSos".

const DEAD = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);

function makeSosAlerts({ db, FieldValue, getMessaging, safeLink, logSystemEvent, adminLink, dealerLink }) {
  // Push to every device of the admins (rec = { admin: true }) or of one dealer (rec = { dealerId }).
  async function sendCritical(rec, msg) {
    let q = db.collection("push_tokens");
    q = rec.dealerId ? q.where("dealerId", "==", rec.dealerId) : q.where("isAdmin", "==", true);
    const snap = await q.limit(100).get();
    if (snap.empty) return { devices: 0, sent: 0, failed: 0, errors: [] };
    const res = await getMessaging().sendEachForMulticast({
      tokens: snap.docs.map((d) => d.data().token),
      data: { title: clip(msg.title, 100), body: clip(msg.body, 240), link: safeLink(msg.link), tag: clip(msg.tag, 60), type: "sos_alert" },
      webpush: { headers: { Urgency: "high", TTL: "86400" } },
    });
    let sent = 0, failed = 0;
    const dead = [];
    const errors = new Set();
    res.responses.forEach((r, k) => {
      if (r.success) sent++;
      else {
        failed++;
        errors.add((r.error && r.error.code) || "unknown");
        if (r.error && DEAD.has(r.error.code)) dead.push(snap.docs[k].ref); // the browser forgot this device: clean up
      }
    });
    await Promise.all(dead.map((ref) => ref.delete().catch(() => {})));
    return { devices: snap.size, sent, failed, errors: [...errors] };
  }

  // Saves a notice with a fixed id, so a second run of the same SOS (the server may repeat a trigger) saves and pushes nothing twice.
  async function saveOnce(collection, id, doc) {
    try {
      await db.collection(collection).doc(id).create(doc);
      return true;
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(String(err.message)))) return false;
      throw err;
    }
  }

  async function report(label, rec, r) {
    const problem = r.devices === 0 || r.failed > 0;
    await logSystemEvent(problem ? "warn" : "info", `SOS push to ${label}: ${r.sent} of ${r.devices} device(s)`, {
      recipient: label, devices: r.devices, sent: r.sent, failed: r.failed, errors: r.errors,
      note: r.devices === 0 ? "Nobody has alerts turned on for this recipient." : "",
    });
  }

  async function handleSos(eventId, e) {
    if (!e || e.status === "resolved") return { skipped: true };
    let booking = null;
    let bookingDocId = null;
    if (e.bookingId) {
      const q = await db.collection("bookings").where("bookingId", "==", String(e.bookingId)).limit(1).get();
      if (!q.empty) {
        booking = q.docs[0].data();
        bookingDocId = q.docs[0].id;
      }
    }
    const who = clip((booking && (booking.userName || booking.userEmail)) || "A customer", 60);
    const car = booking && booking.carModel ? ` in the ${clip(booking.carModel, 40)}` : "";
    const ref = e.bookingId ? ` Booking ${clip(e.bookingId, 30)}.` : "";
    const adminText = `${who} pressed SOS${car}.${ref} Open the Emergency screen now.`;
    const dealerText = `${who} pressed SOS${car}.${ref} Please contact them now.`;
    const base = { type: "sos_alert", icon: "\u{1F6A8}", accent: "#ef4444", read: false, bookingId: bookingDocId, createdAt: FieldValue.serverTimestamp() };
    const result = { admin: null, dealer: null };

    // origin "booking_event": the existing admin trigger must not push this notice a second time (we push it below).
    const firstRun = await saveOnce("admin_notifications", `sos_${eventId}`, {
      ...base, origin: "booking_event", cat: null, title: "SOS emergency", message: adminText, metadata: { eventId },
    });
    if (!firstRun) return { skipped: true, duplicate: true };

    try {
      result.admin = await sendCritical({ admin: true }, {
        title: "Admin: SOS emergency", body: adminText, link: adminLink({ type: "sos_alert" }), tag: `sos_${eventId}`,
      });
      await report("admin", { admin: true }, result.admin);
    } catch (err) {
      await logSystemEvent("error", "SOS push to admin failed", { error: clip(err.message, 300) });
    }

    if (booking && booking.dealerId) {
      try {
        await saveOnce("dealer_notifications", `sos_${eventId}`, {
          ...base, dealerId: booking.dealerId, origin: "sos_alert", title: "SOS emergency", message: dealerText,
        });
        result.dealer = await sendCritical({ dealerId: booking.dealerId }, {
          title: "Dealer: SOS emergency", body: dealerText, link: dealerLink({ type: "sos_alert" }), tag: `sos_${eventId}`,
        });
        await report(`dealer ${booking.dealerId}`, { dealerId: booking.dealerId }, result.dealer);
      } catch (err) {
        await logSystemEvent("error", "SOS push to dealer failed", { error: clip(err.message, 300) });
      }
    }
    return result;
  }

  return { handleSos, sendCritical };
}

module.exports = { makeSosAlerts };