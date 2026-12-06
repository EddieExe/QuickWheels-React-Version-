// functions/sosAlerts.js
// The whole SOS mechanism on the server.
//
//  1. handleSos        : a customer pressed SOS (document in emergency_events). We create ONE working record, an
//                        "assistance_requests" document (isSos: true) that the dealer and the admin handle like any request
//                        (status, notes, who responded, live location), tell the admin and the booking's dealer at once
//                        (bell notice + browser push that ignores switches and quiet hours), and link everything together.
//  2. handleSosUpdate  : every status change of that record tells the customer ("Dealer has seen your SOS", "Help is on the
//                        way", ...), keeps emergency_events in step, and tells dealer/admin when the customer cancels (false alarm).
//  3. sweepUnanswered  : every minute. An SOS nobody answered is escalated: after 3 minutes and after 10 minutes the dealer and
//                        the admin get a repeat alert, and the customer is told to call 112.
// An SOS is never muted: it ignores the notification switches and quiet hours on purpose (a safety alert must always arrive).

const DEAD = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

function makeSosAlerts({ db, FieldValue, getMessaging, safeLink, logSystemEvent, adminLink, dealerLink, customerLink, now = () => Date.now() }) {
  // ---------- push ----------
  // rec = { admin: true } | { dealerId } | { uid }
  async function sendCritical(rec, msg) {
    let q = db.collection("push_tokens");
    if (rec.dealerId) q = q.where("dealerId", "==", rec.dealerId);
    else if (rec.uid) q = q.where("uid", "==", rec.uid);
    else q = q.where("isAdmin", "==", true);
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

  async function pushTo(label, rec, msg) {
    try {
      const r = await sendCritical(rec, msg);
      const problem = r.devices === 0 || r.failed > 0;
      await logSystemEvent(problem ? "warn" : "info", `SOS push to ${label}: ${r.sent} of ${r.devices} device(s)`, {
        recipient: label, devices: r.devices, sent: r.sent, failed: r.failed, errors: r.errors,
        note: r.devices === 0 ? "Nobody has alerts turned on for this recipient." : "",
      });
      return r;
    } catch (err) {
      await logSystemEvent("error", `SOS push to ${label} failed`, { error: clip(err.message, 300) });
      return null;
    }
  }

  // ---------- small helpers ----------
  async function read(col, id) {
    if (!id) return null;
    const s = await db.collection(col).doc(String(id)).get();
    return s.exists ? s.data() : null;
  }

  // Saves a document with a fixed id: a second run of the same SOS (the server may repeat a trigger) saves and sends nothing twice.
  async function saveOnce(collection, id, doc) {
    try {
      await db.collection(collection).doc(id).create(doc);
      return true;
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(String(err.message)))) return false;
      throw err;
    }
  }

  const historyEntry = (status, note, by) => ({ status, timestamp: new Date(now()).toISOString(), note: clip(note, 300), by });
  const whoOf = (r) => clip((r.customer && r.customer.name) || "A customer", 60);
  const carOf = (r) => (r.bookingInfo && r.bookingInfo.carModel ? ` in the ${clip(r.bookingInfo.carModel, 40)}` : "");

  // ---------- 1. a customer pressed SOS ----------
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
    const dealerId = (booking && booking.dealerId) || null;
    const userDoc = booking && booking.userEmail ? await read("users", booking.userEmail) : null;
    const contact = e.userId ? await read("emergency_contacts", e.userId) : null;
    const dealer = dealerId ? await read("dealers", dealerId) : null;

    const customer = {
      name: clip((booking && (booking.userName || (userDoc && userDoc.name))) || "A customer", 80),
      phone: clip((booking && booking.userPhone) || (userDoc && (userDoc.phone || userDoc.phoneNumber)) || "", 30),
      email: clip((booking && booking.userEmail) || "", 120),
    };
    // The customer's own choice decides whether the emergency contact's number is shown to the dealer and the admin.
    const emergencyContact = contact
      ? {
          name: clip(contact.name, 80), relation: clip(contact.relation, 40),
          phone: contact.shareWithSupport === false ? "" : clip(contact.phone, 30),
          phoneShared: contact.shareWithSupport !== false,
        }
      : null;
    const lat = num(e.location && e.location.lat);
    const lng = num(e.location && e.location.lng);
    const location = Number.isFinite(lat) && Number.isFinite(lng)
      ? { lat, lng, accuracy: num(e.location.accuracy) || null, address: "Live location", googleMapsUrl: clip((e.location && e.location.googleMapsUrl) || `https://maps.google.com/?q=${lat},${lng}`, 300) }
      : null;

    const reqId = `sos_${eventId}`;
    const request = {
      isSos: true, serviceType: "SOS", serviceName: "SOS Emergency", serviceIcon: "\u{1F6A8}", priority: "critical",
      userId: e.userId || null, dealerId,
      dealerName: clip((dealer && (dealer.businessName || dealer.name)) || "", 80),
      dealerPhone: clip((dealer && (dealer.phone || dealer.businessPhone || dealer.phoneNumber || dealer.contactNumber)) || "", 30),
      status: "pending",
      emergencyEventId: eventId,
      location, locationUpdatedAt: FieldValue.serverTimestamp(),
      bookingInfo: {
        bookingId: e.bookingId ? clip(e.bookingId, 40) : null, bookingDocId,
        carModel: (booking && booking.carModel) || null, carNumberPlate: (booking && (booking.carNumberPlate || booking.carPlate)) || null,
      },
      customer, emergencyContact,
      escalationLevel: 0,
      statusHistory: [historyEntry("pending", "SOS pressed by the customer", { role: "customer", name: customer.name })],
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    };
    try {
      await saveOnce("assistance_requests", reqId, request);
      await db.collection("emergency_events").doc(eventId).update({ assistanceRequestId: reqId, dealerId });
    } catch (err) {
      await logSystemEvent("error", "SOS request could not be created", { eventId, error: clip(err.message, 300) });
    }

    const who = customer.name;
    const car = booking && booking.carModel ? ` in the ${clip(booking.carModel, 40)}` : "";
    const ref = e.bookingId ? ` Booking ${clip(e.bookingId, 30)}.` : "";
    const adminText = `${who} pressed SOS${car}.${ref} Open the Emergency screen now.`;
    const dealerText = `${who} pressed SOS${car}.${ref} Please contact them now.`;
    const base = { type: "sos_alert", icon: "\u{1F6A8}", accent: "#ef4444", read: false, bookingId: bookingDocId, createdAt: FieldValue.serverTimestamp() };
    const result = { admin: null, dealer: null, requestId: reqId };

    // origin "booking_event": the existing admin trigger must not push this notice a second time (we push it below).
    const firstRun = await saveOnce("admin_notifications", `sos_${eventId}`, {
      ...base, origin: "booking_event", cat: null, title: "SOS emergency", message: adminText, metadata: { eventId, requestId: reqId },
    });
    if (!firstRun) return { skipped: true, duplicate: true };

    result.admin = await pushTo("admin", { admin: true }, { title: "Admin: SOS emergency", body: adminText, link: adminLink({ type: "sos_alert" }), tag: `sos_${eventId}` });
    if (dealerId) {
      try {
        await saveOnce("dealer_notifications", `sos_${eventId}`, {
          ...base, dealerId, origin: "sos_alert", title: "SOS emergency", message: dealerText, metadata: { eventId, requestId: reqId },
        });
      } catch (err) {
        await logSystemEvent("error", "SOS dealer notice failed", { error: clip(err.message, 300) });
      }
      result.dealer = await pushTo(`dealer ${dealerId}`, { dealerId }, { title: "Dealer: SOS emergency", body: dealerText, link: dealerLink({ type: "sos_alert" }), tag: `sos_${eventId}` });
    }
    return result;
  }

  // ---------- 2. the SOS request changed ----------
  const EVENT_STATUS = { completed: "resolved", cancelled: "resolved" };

  // New chat messages: a message from the dealer / admin reaches the customer's phone at once; a message from the
  // customer reaches the dealer and every admin. Each message is delivered once (fixed notice ids).
  async function deliverMessages(requestId, before, after) {
    const old = before && Array.isArray(before.messages) ? before.messages.length : 0;
    const all = Array.isArray(after.messages) ? after.messages : [];
    const out = [];
    for (let i = old; i < all.length; i++) {
      const m = all[i] || {};
      const text = clip(m.text, 140);
      if (!text) continue;
      const tag = `sosmsg_${requestId}_${i}`;
      const bookingDocId = (after.bookingInfo && after.bookingInfo.bookingDocId) || null;
      if (m.from === "customer") {
        const msg = `${whoOf(after)}: ${text}`;
        const first = await saveOnce("admin_notifications", tag, {
          type: "sos_alert", icon: "\u{1F4AC}", accent: "#ef4444", read: false, bookingId: bookingDocId, origin: "booking_event",
          title: "SOS message", message: msg, metadata: { requestId }, createdAt: FieldValue.serverTimestamp(),
        }).catch(() => false);
        if (first) {
          await pushTo("admin", { admin: true }, { title: "Admin: SOS message", body: msg, link: adminLink({ type: "sos_alert" }), tag });
          if (after.dealerId) await pushTo(`dealer ${after.dealerId}`, { dealerId: after.dealerId }, { title: "Dealer: SOS message", body: msg, link: dealerLink({ type: "sos_alert" }), tag });
        }
        out.push({ to: "staff", i });
      } else if (m.from === "dealer" || m.from === "admin") {
        const who = m.from === "dealer" ? "Your dealer" : "QuickWheels";
        const body = `${who}: ${text}`;
        if (after.userId) {
          const first = await saveOnce("notifications", tag, {
            userId: after.userId, type: "sos_alert", origin: "sos_alert", title: "SOS message", message: body,
            icon: "\u{1F4AC}", color: "#ef4444", priority: "high", read: false, link: null, bookingId: bookingDocId, metadata: { requestId }, createdAt: FieldValue.serverTimestamp(),
          }).catch(() => false);
          if (first) await pushTo("customer", { uid: after.userId }, { title: "QuickWheels SOS message", body, link: customerLink({ type: "sos_alert", bookingId: bookingDocId }), tag });
        }
        out.push({ to: "customer", i });
      }
    }
    return out;
  }

  async function handleSosUpdate(requestId, before, after) {
    if (!after || !after.isSos) return { skipped: true };
    const messages = await deliverMessages(requestId, before, after);
    if (before && before.status === after.status) return messages.length ? { messages } : { skipped: true, reason: "no status change" };
    const st = after.status;
    const last = (Array.isArray(after.statusHistory) && after.statusHistory[after.statusHistory.length - 1]) || {};
    const by = last.by || {};
    const staff = by.role === "dealer" ? "The dealer" : by.role === "admin" ? "QuickWheels" : "Staff";
    const bookingDocId = after.bookingInfo && after.bookingInfo.bookingDocId;
    const result = { customer: null, dealer: null, admin: null };

    // keep the original event in step (resolved / acknowledged)
    if (after.emergencyEventId) {
      try {
        const upd = { status: EVENT_STATUS[st] || "acknowledged", assistanceStatus: st, updatedAt: FieldValue.serverTimestamp() };
        if (st === "completed" || st === "cancelled") { upd.resolvedAt = FieldValue.serverTimestamp(); upd.resolvedBy = clip(by.role || "", 20); }
        if (st === "cancelled" && by.role === "customer") upd.falseAlarm = true;
        await db.collection("emergency_events").doc(after.emergencyEventId).update(upd);
      } catch (err) {
        await logSystemEvent("warn", "SOS event could not be synced", { requestId, error: clip(err.message, 200) });
      }
    }

    // the customer cancelled (false alarm): dealer and admin must know that nobody has to rush
    if (st === "cancelled" && by.role === "customer") {
      const text = `${whoOf(after)} cancelled the SOS${carOf(after)} (false alarm). No action needed.`;
      await saveOnce("admin_notifications", `sosupd_${requestId}_${st}`, {
        type: "sos_alert", icon: "\u2705", accent: "#22c55e", read: false, bookingId: bookingDocId || null, origin: "booking_event",
        title: "SOS cancelled", message: text, metadata: { requestId }, createdAt: FieldValue.serverTimestamp(),
      }).catch(() => {});
      result.admin = await pushTo("admin", { admin: true }, { title: "Admin: SOS cancelled", body: text, link: adminLink({ type: "sos_alert" }), tag: `sosupd_${requestId}_${st}` });
      if (after.dealerId) result.dealer = await pushTo(`dealer ${after.dealerId}`, { dealerId: after.dealerId }, { title: "Dealer: SOS cancelled", body: text, link: dealerLink({ type: "sos_alert" }), tag: `sosupd_${requestId}_${st}` });
      return result;
    }

    // everything else: tell the customer what is happening
    const providerName = after.assignedProvider && after.assignedProvider.name ? ` (${clip(after.assignedProvider.name, 40)})` : "";
    const customerText = {
      confirmed: "Your dealer has seen your SOS and is responding.",
      dispatched: `Help has been dispatched to your location${providerName}.`,
      en_route: "Help is on the way to you now.",
      arrived: "Help has arrived at your location.",
      in_progress: "Help is assisting you now.",
      completed: "Your SOS was marked resolved. Stay safe.",
      cancelled: `${staff} closed your SOS. If you still need help, press SOS again or call 112.`,
    }[st];
    if (customerText && after.userId) {
      const firstTime = await saveOnce("notifications", `sosupd_${requestId}_${st}`, {
        userId: after.userId, type: "sos_alert", origin: "sos_alert", title: "SOS update", message: customerText,
        icon: "\u{1F6A8}", color: st === "completed" ? "#22c55e" : "#ef4444", priority: "high", read: false, link: null,
        bookingId: bookingDocId || null, metadata: { requestId }, createdAt: FieldValue.serverTimestamp(),
      });
      if (firstTime) {
        result.customer = await pushTo("customer", { uid: after.userId }, {
          title: "QuickWheels SOS update", body: customerText,
          link: customerLink({ type: "sos_alert", bookingId: bookingDocId || null }), tag: `sosupd_${requestId}_${st}`,
        });
      }
    }
    // a bell note for the admin (no push: the admin already heard about the SOS itself)
    if (st !== "pending") {
      const verb = { confirmed: "is responding to", dispatched: "dispatched help for", en_route: "has help on the way for", arrived: "has help on site for", in_progress: "is assisting", completed: "resolved", cancelled: "closed" }[st];
      if (verb) {
        await saveOnce("admin_notifications", `sosupd_${requestId}_${st}`, {
          type: "sos_alert", icon: "\u{1F6A8}", accent: st === "completed" ? "#22c55e" : "#f59e0b", read: false, bookingId: bookingDocId || null, origin: "booking_event",
          title: "SOS update", message: `${staff} ${verb} the SOS of ${whoOf(after)}${carOf(after)}.`, metadata: { requestId }, createdAt: FieldValue.serverTimestamp(),
        }).catch(() => {});
      }
    }
    return result;
  }

  // ---------- 3. nobody answered ----------
  async function sweepUnanswered() {
    const snap = await db.collection("assistance_requests").where("isSos", "==", true).where("status", "==", "pending").limit(100).get();
    let escalated = 0;
    for (const d of snap.docs) {
      const r = d.data();
      const created = r.createdAt && r.createdAt.toMillis ? r.createdAt.toMillis() : null;
      if (!created) continue;
      const ageMin = Math.floor((now() - created) / 60000);
      const level = Number(r.escalationLevel || 0);
      const target = ageMin >= 10 ? 2 : ageMin >= 3 ? 1 : 0;
      if (target <= level) continue;
      // claim it first, so two overlapping runs never send twice
      const claimed = await db.runTransaction(async (tx) => {
        const cur = await tx.get(d.ref);
        if (!cur.exists || cur.data().status !== "pending" || Number(cur.data().escalationLevel || 0) >= target) return false;
        tx.update(d.ref, { escalationLevel: target, escalatedAt: FieldValue.serverTimestamp() });
        return true;
      });
      if (!claimed) continue;
      escalated++;
      const who = whoOf(r);
      const staffText = target === 2
        ? `${who}'s SOS has had NO response for ${ageMin} minutes. Call the customer now.`
        : `${who}'s SOS has been waiting ${ageMin} minutes. Open it and respond now.`;
      const customerText = target === 2
        ? "Your SOS has not been answered yet. If you are in danger, call 112 now. QuickWheels support has been alerted."
        : "QuickWheels is still trying to reach help for you. If you are in danger, call 112 now.";
      const title = target === 2 ? "SOS STILL UNANSWERED" : "SOS not answered";
      const tag = `sosesc_${d.id}_${target}`;
      await logSystemEvent("warn", `SOS unanswered for ${ageMin} min`, { requestId: d.id, level: target, dealerId: r.dealerId || null });
      await saveOnce("admin_notifications", tag, {
        type: "sos_alert", icon: "\u{1F6A8}", accent: "#ef4444", read: false, bookingId: (r.bookingInfo && r.bookingInfo.bookingDocId) || null, origin: "booking_event",
        title, message: staffText, metadata: { requestId: d.id, level: target }, createdAt: FieldValue.serverTimestamp(),
      }).catch(() => {});
      await pushTo("admin", { admin: true }, { title: `Admin: ${title}`, body: staffText, link: adminLink({ type: "sos_alert" }), tag });
      if (r.dealerId) await pushTo(`dealer ${r.dealerId}`, { dealerId: r.dealerId }, { title: `Dealer: ${title}`, body: staffText, link: dealerLink({ type: "sos_alert" }), tag });
      if (r.userId) await pushTo("customer", { uid: r.userId }, { title: "QuickWheels SOS", body: customerText, link: customerLink({ type: "sos_alert", bookingId: (r.bookingInfo && r.bookingInfo.bookingDocId) || null }), tag });
    }
    return { checked: snap.size, escalated };
  }

  return { handleSos, handleSosUpdate, sweepUnanswered, sendCritical };
}

module.exports = { makeSosAlerts };