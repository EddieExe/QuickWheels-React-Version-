// functions/roadsideRequests.js
// The server side of ROADSIDE help requests (assistance_requests that are NOT an SOS; an SOS is handled by sosAlerts.js).
//
//  1. handleCreated : a customer asked for help -> notices for the customer, the booking's dealer and the admin.
//  2. handleUpdated : every step tells the right people (bell notice; the existing push triggers then send the banner + sound):
//       - the dealer sent a price offer / confirmed the team / changed the arrival time / helped / finished / rejected,
//       - the customer answered: accepted or declined the offer, accepted or disputed the final charges.
//     The customer can only write the two small answer fields ("offerResponse", "chargesResponse"; see firestore.rules).
//     THIS code applies the answer, because the money fields (offer, agreed, charges, status) are dealer/admin/server only.
//  3. applyCharges  : when the final charges become "accepted" (by the customer, or by the admin after a dispute) they are
//                     added ONCE to the booking as "roadsideCharges" (the receipt and the return bill read it).
//  4. sweepWaiting  : a request nobody answered gets reminders (10 and 30 minutes); a price the customer did not answer too.
// Notices carry origin "roadside" so pushOnCustomerNotice / pushOnDealerNotice / pushOnAdminNotice send the push for them.

const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const money = (n) => `\u20b9${Number(n || 0).toLocaleString("en-IN")}`;
const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);

function makeRoadsideRequests({ db, FieldValue, logSystemEvent, emailCustomer, emailDealer, emailAdmins, now = () => Date.now() }) {
  const iso = () => new Date(now()).toISOString();
  const historyEntry = (status, note, by) => ({ status, timestamp: iso(), note: clip(note, 300), by });

  // A notice is saved with a fixed id, so a repeated trigger never sends it twice.
  async function saveOnce(collection, id, doc) {
    try {
      await db.collection(collection).doc(id).create(doc);
      return true;
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(String(err.message)))) return false;
      throw err;
    }
  }

  // The customer's email about this step (never breaks the real work). Uses the booking's own data (name, address, currency).
  async function emailBooking(requestId, r, type, extra) {
    if (!emailCustomer) return;
    const bookingDocId = r.bookingInfo && r.bookingInfo.bookingDocId;
    if (!bookingDocId) return;
    try {
      const snap = await db.collection("bookings").doc(bookingDocId).get();
      if (!snap.exists) return;
      await emailCustomer(snap.data(), bookingDocId, type, { ...extra, buttonPath: `/trip-dashboard/${bookingDocId}?panel=assistance` });
    } catch (err) {
      if (logSystemEvent) await logSystemEvent("warn", `Roadside ${requestId}: email ${type} failed`, { error: String(err && err.message).slice(0, 200) });
    }
  }

  // spec = { customer: {title, message}, dealer: {...}, admin: {...}, email: { type, extra } }  (leave a part out to skip it)
  // The email is sent only the FIRST time the customer's notice is saved, so a repeated trigger never sends it twice.
  async function notify(requestId, r, tag, spec) {
    const id = `rs_${requestId}_${tag}`;
    const bookingId = (r.bookingInfo && r.bookingInfo.bookingDocId) || null;
    const meta = { requestId };
    const out = [];
    let customerSaved = null;
    if (spec.customer && r.userId) {
      customerSaved = saveOnce("notifications", id, {
        userId: r.userId, type: "assistance_update", origin: "roadside", title: clip(spec.customer.title, 80), message: clip(spec.customer.message, 240),
        icon: "\ud83d\udee0\ufe0f", color: "#f59e0b", priority: "high", read: false, link: null, bookingId, metadata: meta, createdAt: FieldValue.serverTimestamp(),
      });
      out.push(customerSaved);
    }
    // "urgent" notices (a new or unanswered request, a price to act on, a dispute) use type breakdown_request: they ALWAYS alert.
    // The others (progress, settled charges) use roadside_update: the dealer / admin can switch those alerts off in Profile > Notifications.
    let dealerSaved = null;
    let adminSaved = null;
    if (spec.dealer && r.dealerId) {
      dealerSaved = saveOnce("dealer_notifications", id, {
        dealerId: r.dealerId, type: spec.dealer.urgent ? "breakdown_request" : "roadside_update", origin: "roadside", icon: "\ud83d\udee0\ufe0f", accent: "#f59e0b", read: false, bookingId,
        title: clip(spec.dealer.title, 80), message: clip(spec.dealer.message, 240), metadata: meta, createdAt: FieldValue.serverTimestamp(),
      });
      out.push(dealerSaved);
    }
    if (spec.admin) {
      adminSaved = saveOnce("admin_notifications", id, {
        type: spec.admin.urgent ? "breakdown_request" : "roadside_update", origin: "roadside", icon: "\ud83d\udee0\ufe0f", accent: "#f59e0b", read: false, bookingId,
        title: clip(spec.admin.title, 80), message: clip(spec.admin.message, 240), metadata: { ...meta, dealerId: r.dealerId || null }, createdAt: FieldValue.serverTimestamp(),
      });
      out.push(adminSaved);
    }
    await Promise.all(out);
    if (spec.email && customerSaved && (await customerSaved)) await emailBooking(requestId, r, spec.email.type, spec.email.extra || {});
    // Emails to the dealer / the admins (only the first time, and only if THEY have not switched that email off: see emailDealerSafe / emailAdminsSafe)
    if (spec.dealerEmail && dealerSaved && (await dealerSaved)) await emailStaff("dealer", r, requestId, spec.dealerEmail);
    if (spec.adminEmail && adminSaved && (await adminSaved)) await emailStaff("admin", r, requestId, spec.adminEmail);
  }

  async function emailStaff(audience, r, requestId, mail) {
    try {
      const extra = { ...mail.extra, carModel: r.bookingInfo && r.bookingInfo.carModel ? clip(r.bookingInfo.carModel, 60) : undefined };
      if (audience === "dealer") {
        if (emailDealer && r.dealerId) await emailDealer(r.dealerId, mail.type, { ...extra, buttonPath: "/dealer?tab=assistance" }, "roadside");
      } else if (emailAdmins) {
        await emailAdmins(mail.type, { ...extra, buttonPath: "/admin?nav=emergency&etab=roadside" }, "roadside");
      }
    } catch (err) {
      if (logSystemEvent) await logSystemEvent("warn", `Roadside ${requestId}: ${audience} email ${mail.type} failed`, { error: String(err && err.message).slice(0, 200) });
    }
  }

  const where = (r) => clip(r.location && (r.location.address || (r.location.lat != null ? `${Number(r.location.lat).toFixed(4)}, ${Number(r.location.lng).toFixed(4)}` : "")), 90) || "Location shared in the app";
  const staffRows = (r, extraRows = []) => [
    { label: "Customer", value: who(r) },
    { label: "Service", value: what(r) },
    ...(r.bookingInfo && r.bookingInfo.carModel ? [{ label: "Vehicle", value: clip(r.bookingInfo.carModel, 50) }] : []),
    { label: "Location", value: where(r) },
    ...extraRows,
  ].slice(0, 6);

  // The provider is free again when the job is over or cancelled, unless another ACTIVE request is still assigned to them.
  // (Not decided by "currentRequestId": a dealer who taps "On duty" by hand clears that field, and the provider used to stay busy.)
  // A provider the dealer set to "Off duty" is left alone.
  async function releaseProvider(requestId, r) {
    const p = r && r.assignedProvider;
    if (!p || !p.id || !r.dealerId) return false;
    const ref = db.collection("dealers").doc(r.dealerId).collection("serviceProviders").doc(p.id);
    const snap = await ref.get();
    if (!snap.exists || (snap.data() || {}).availability !== "on_duty") return false;
    const others = await db.collection("assistance_requests").where("dealerId", "==", r.dealerId).where("assignedProvider.id", "==", p.id).get();
    const busy = others.docs.some((d) => d.id !== requestId && ["confirmed", "dispatched", "en_route", "arrived", "in_progress"].includes((d.data() || {}).status));
    if (busy) return false;
    await ref.update({ availability: "available", currentRequestId: null, availabilityUpdatedAt: FieldValue.serverTimestamp() });
    return true;
  }

  // A request only stores dealerId. The dealer's business name is read once and remembered, then put on a copy of the request.
  const dealerNames = new Map();
  async function withDealer(r) {
    if (!r || r.dealerName || !r.dealerId) return r;
    if (!dealerNames.has(r.dealerId)) {
      let name = "";
      try {
        const snap = await db.collection("dealers").doc(r.dealerId).get();
        const d = snap.exists ? snap.data() || {} : {};
        name = d.businessName || d.name || d.dealerName || "";
      } catch (err) {
        name = "";
      }
      dealerNames.set(r.dealerId, name);
    }
    const name = dealerNames.get(r.dealerId);
    return name ? { ...r, dealerName: name } : r;
  }

  // What the customer wrote and attached, added to the dealer's and admin's email text.
  const noteTail = (r) => {
    const parts = [];
    if (r.customerNote) parts.push(`Customer's note: \u201c${clip(r.customerNote, 220)}\u201d`);
    const photos = Array.isArray(r.customerPhotos) ? r.customerPhotos.length : 0;
    if (photos > 0) parts.push(`The customer added ${photos} photo${photos === 1 ? "" : "s"}: open the request to see ${photos === 1 ? "it" : "them"}.`);
    return parts.length ? ` ${parts.join(" ")}` : "";
  };

  const who = (r) => clip(r.customerName || "A customer", 60);
  const what = (r) => clip(r.serviceName || r.serviceType || "roadside help", 60);
  const car = (r) => (r.bookingInfo && r.bookingInfo.carModel ? ` (${clip(r.bookingInfo.carModel, 40)})` : "");
  const eta = (r) => (r.eta && r.eta.minutes ? ` Arrival in about ${r.eta.minutes} min.` : "");

  // ---------- 1. a customer asked for help ----------
  async function handleCreated(requestId, request) {
    if (!request || request.isSos) return { skipped: true };
    const r = await withDealer(request);
    const q = r.priceQuote || {};
    const priceText = q.kind === "included" ? "Free (Roadside add-on)." : q.kind === "paid" ? `Agreed price ${money(q.total)}.` : "No listed price: please send the customer a price.";
    await notify(requestId, r, "new", {
      customer: { title: "Help requested", message: `We told your dealer about your ${what(r)} request. They will confirm shortly.` },
      dealer: { urgent: true, title: "New roadside request", message: `${who(r)} needs ${what(r)}${car(r)}. ${priceText}` },
      admin: { urgent: true, title: "New roadside request", message: `${who(r)} needs ${what(r)}${car(r)}. ${priceText}` },
      email: {
        type: "roadside_requested",
        extra: {
          note: "Your roadside help request was received. We told your dealer, and you will get an alert as soon as they answer. You can follow it on your Trip Dashboard.",
          details: [{ label: "Service", value: what(r) }, { label: "Price", value: q.kind === "included" ? "Free (Roadside add-on)" : q.kind === "paid" ? money(q.total) : "Your dealer will send you a price" }],
        },
      },
      dealerEmail: {
        type: "roadside_staff_new",
        extra: { note: `A customer needs help on the road. Please open the request and answer, so that help can start. The customer is waiting.${noteTail(r)}`, details: staffRows(r, [{ label: "Price", value: q.kind === "included" ? "Free (Roadside add-on)" : q.kind === "paid" ? money(q.total) : "No listed price: send one" }]) },
      },
      adminEmail: {
        type: "roadside_staff_new",
        extra: { note: `A customer asked ${clip(r.dealerName || "the dealer", 60)} for roadside help. You will be alerted again if nobody answers.${noteTail(r)}`, details: staffRows(r, [{ label: "Dealer", value: clip(r.dealerName || "—", 60) }]) },
      },
    });
    return { notified: true };
  }

  // ---------- money: add the accepted charges to the booking, once ----------
  async function applyCharges(requestId, after) {
    const bookingDocId = after.bookingInfo && after.bookingInfo.bookingDocId;
    const total = Number(after.charges && after.charges.total) || 0;
    if (!bookingDocId || total <= 0) return { applied: false };
    const ref = db.collection("bookings").doc(bookingDocId);
    let applied = false;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const cur = snap.data().roadsideCharges || { total: 0, items: [] };
      const items = Array.isArray(cur.items) ? cur.items : [];
      if (items.some((i) => i.requestId === requestId)) return; // already added: a repeated trigger changes nothing
      const next = items.concat([{ requestId, service: clip(after.serviceName || after.serviceType, 60), amount: total, lines: (after.charges.lines || []).slice(0, 12), at: iso() }]);
      tx.update(ref, {
        roadsideCharges: { currency: "INR", total: next.reduce((s, i) => s + (Number(i.amount) || 0), 0), items: next },
        roadsideChargesUpdatedAt: FieldValue.serverTimestamp(),
      });
      applied = true;
    });
    return { applied };
  }

  // ---------- 2. every change of a request ----------
  async function handleUpdated(requestId, before, afterRaw) {
    if (!before || !afterRaw || afterRaw.isSos) return { skipped: true };
    const after = await withDealer(afterRaw);
    // The admin closed an old or stuck request by hand ("Mark resolved" / "Dismiss"): just free the provider, tell nobody.
    if (after.adminClosed && !before.adminClosed) {
      const freed = await releaseProvider(requestId, after);
      if (logSystemEvent) await logSystemEvent("info", `Roadside ${requestId}: closed by admin${freed ? ", provider freed" : ""}`, { requestId });
      return { done: ["closed by admin"] };
    }
    const ref = db.collection("assistance_requests").doc(requestId);
    const done = [];
    const q = after;

    // A. the customer answered the dealer's price offer: apply the answer
    if (after.offerResponse && !same(before.offerResponse, after.offerResponse) && after.offer && after.offer.status === "waiting_customer") {
      const decision = after.offerResponse.decision;
      if (decision === "accepted") {
        const o = after.offer;
        const provider = o.provider || {};
        await ref.update({
          "offer.status": "accepted",
          status: "confirmed",
          assignedProvider: { id: provider.id || null, name: clip(provider.name, 80), phone: clip(provider.phone, 20), kind: provider.kind || o.mode || "own_team" },
          eta: { minutes: Number(o.etaMinutes) || 30, setAt: iso() },
          agreed: { total: Number(o.total) || 0, source: "offer", items: [{ label: "Service charge", amount: Number(o.serviceCharge) || 0, kind: "service" }, { label: "Travel charge", amount: Number(o.travelCharge) || 0, kind: "travel" }] },
          statusHistory: FieldValue.arrayUnion(historyEntry("confirmed", `Customer accepted ${money(o.total)}. ${clip(provider.name, 60)} is coming.`, "customer")),
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (provider.id && after.dealerId) {
          await db.collection("dealers").doc(after.dealerId).collection("serviceProviders").doc(provider.id)
            .update({ availability: "on_duty", currentRequestId: requestId, availabilityUpdatedAt: FieldValue.serverTimestamp() }).catch(() => {});
        }
        await notify(requestId, after, "offer_yes", {
          customer: { title: "Price accepted", message: `${clip(provider.name, 60)} is on the way for ${money(o.total)}. Arrival in about ${Number(o.etaMinutes) || 30} min.` },
          dealer: { urgent: true, title: "Customer accepted your price", message: `${who(after)} accepted ${money(o.total)}. Send ${clip(provider.name, 60)} now.` },
          admin: { title: "Roadside price accepted", message: `${who(after)} accepted ${money(o.total)} for ${what(after)}.` },
        });
        done.push("offer accepted");
      } else if (decision === "declined") {
        await ref.update({
          "offer.status": "declined",
          status: "cancelled",
          statusHistory: FieldValue.arrayUnion(historyEntry("cancelled", "Customer declined the price", "customer")),
          updatedAt: FieldValue.serverTimestamp(),
        });
        await notify(requestId, after, "offer_no", {
          customer: { title: "Request cancelled", message: "You declined the price, so the request was cancelled. You can ask again any time." },
          dealer: { title: "Customer declined your price", message: `${who(after)} declined ${money(after.offer.total)}. The request is cancelled.` },
          admin: { title: "Roadside price declined", message: `${who(after)} declined the price for ${what(after)}. Request cancelled.` },
        });
        done.push("offer declined");
      }
    }

    // B. the customer answered the final charges: apply the answer
    if (after.chargesResponse && !same(before.chargesResponse, after.chargesResponse) && after.charges && after.charges.status === "waiting_customer") {
      const decision = after.chargesResponse.decision;
      const total = Number(after.charges.total) || 0;
      if (decision === "accepted") {
        await ref.update({ "charges.status": "accepted", "charges.answeredAt": iso(), statusHistory: FieldValue.arrayUnion(historyEntry("completed", `Customer accepted the charges of ${money(total)}`, "customer")), updatedAt: FieldValue.serverTimestamp() });
        done.push("charges accepted"); // the booking is updated below, when charges.status becomes "accepted"
      } else if (decision === "disputed") {
        const reason = clip(after.chargesResponse.reason, 300) || "No reason given";
        await ref.update({ "charges.status": "disputed", "charges.disputeReason": reason, "charges.answeredAt": iso(), statusHistory: FieldValue.arrayUnion(historyEntry("completed", `Customer disputed the charges: ${reason}`, "customer")), updatedAt: FieldValue.serverTimestamp() });
        await notify(requestId, after, "charges_dispute", {
          customer: { title: "Dispute received", message: "We told your dealer and QuickWheels. We will look into the charges." },
          dealer: { urgent: true, title: "Customer disputed the charges", message: `${who(after)} disputed ${money(total)}: ${clip(reason, 120)}` },
          admin: { urgent: true, title: "Roadside charges disputed", message: `${who(after)} disputed ${money(total)} for ${what(after)}: ${clip(reason, 120)}` },
        });
        done.push("charges disputed");
      }
    }

    // C. the charges became accepted (by the customer, or by the admin after a dispute): add them to the booking once
    const bs = before.charges && before.charges.status;
    const as = after.charges && after.charges.status;
    if (bs !== "accepted" && as === "accepted") {
      const res = await applyCharges(requestId, after);
      await notify(requestId, after, "charges_yes", {
        customer: { title: "Charges confirmed", message: `${money(after.charges.total)} for ${what(after)} was added to your booking.` },
        dealer: { title: "Charges accepted", message: `${who(after)} accepted ${money(after.charges.total)}. It is added to the booking.` },
        admin: { title: "Roadside charges accepted", message: `${who(after)} accepted ${money(after.charges.total)} for ${what(after)}.` },
        email: {
          type: "roadside_charges_confirmed",
          extra: {
            note: "The roadside charges were added to your booking. You will see them on your receipt after the trip.",
            details: [{ label: "Service", value: what(after) }, { label: "Amount", value: money(after.charges.total) }],
          },
        },
      });
      done.push(res.applied ? "charges added to booking" : "charges already on booking");
    }
    if (bs !== "waived" && as === "waived") {
      await notify(requestId, after, "charges_waived", {
        customer: { title: "Charges waived", message: `The charges for ${what(after)} were waived. You pay nothing.` },
        dealer: { title: "Charges waived by admin", message: `QuickWheels waived the charges of ${who(after)} for ${what(after)}.` },
        email: {
          type: "roadside_charges_confirmed",
          extra: { note: "QuickWheels waived the disputed roadside charges. You pay nothing for this help.", details: [{ label: "Service", value: what(after) }, { label: "Amount", value: "Waived" }] },
        },
      });
      done.push("charges waived");
    }

    // D. a price offer from the dealer (new, or sent again)
    const bo = before.offer;
    const ao = after.offer;
    if (ao && ao.status === "waiting_customer" && (!bo || bo.status !== "waiting_customer" || !same(bo.sentAt, ao.sentAt))) {
      await notify(requestId, after, `offer_${clip(ao.sentAt, 30).replace(/[^0-9]/g, "")}`, {
        customer: { title: "Price from your dealer", message: `${clip((ao.provider && ao.provider.name) || "Your dealer", 60)} can help for ${money(ao.total)}${ao.etaMinutes ? ` (arrival about ${ao.etaMinutes} min)` : ""}. Open On-Road Assistance to accept or decline.` },
        admin: { title: "Roadside price sent", message: `${clip(after.dealerName || "A dealer", 60)} offered ${money(ao.total)} to ${who(after)} for ${what(after)}.` },
        email: {
          type: "roadside_offer",
          extra: {
            note: "Please open On-Road Assistance and accept or decline this price, so that help can start.",
            details: [
              { label: "Provider", value: clip((ao.provider && ao.provider.name) || "Your dealer", 60) },
              { label: "Service charge", value: money(ao.serviceCharge) },
              { label: "Travel charge", value: money(ao.travelCharge) },
              { label: "Total", value: money(ao.total) },
              ...(ao.etaMinutes ? [{ label: "Arrival", value: `about ${ao.etaMinutes} min` }] : []),
            ],
          },
        },
      });
      done.push("offer sent");
    }

    // E. the dealer changed the arrival time
    if (after.eta && after.eta.minutes && before.eta && before.status === after.status && !same(before.eta.setAt, after.eta.setAt)) {
      await notify(requestId, after, `eta_${clip(after.eta.setAt, 30).replace(/[^0-9]/g, "")}`, {
        customer: { title: "Arrival time updated", message: `Your helper will arrive in about ${after.eta.minutes} min.` },
        admin: { title: "Roadside arrival time changed", message: `${what(after)} for ${who(after)}: arrival in about ${after.eta.minutes} min.` },
      });
      done.push("eta changed");
    }

    // F. the status changed (by the dealer)
    if (before.status !== after.status) {
      const st = after.status;
      if ((st === "cancelled" || st === "completed") && (await releaseProvider(requestId, after))) done.push("provider freed");
      const last = Array.isArray(after.statusHistory) && after.statusHistory.length ? after.statusHistory[after.statusHistory.length - 1] : null;
      const lastNote = clip(last && last.note, 300);
      const helper = clip((after.assignedProvider && after.assignedProvider.name) || "Your helper", 60);
      if (st === "confirmed" && before.status === "pending" && !(after.agreed && after.agreed.source === "offer")) {
        await notify(requestId, after, "st_confirmed", {
          customer: { title: "Help confirmed", message: `${helper} is coming for your ${what(after)}.${eta(after)}` },
          admin: { title: "Roadside help confirmed", message: `${clip(after.dealerName || "The dealer", 60)} confirmed ${what(after)} for ${who(after)}.` },
        });
        done.push("confirmed");
      } else if (st === "dispatched" || st === "en_route" || st === "arrived" || st === "in_progress") {
        const text = { dispatched: `${helper} has set off.`, en_route: `${helper} is on the way.`, arrived: `${helper} has arrived.`, in_progress: `${helper} is fixing the problem.` }[st];
        await notify(requestId, after, `st_${st}`, {
          customer: { title: { dispatched: "Help dispatched", en_route: "Help is on the way", arrived: "Help has arrived", in_progress: "Work has started" }[st], message: `${text}${st === "en_route" ? eta(after) : ""}` },
          admin: { title: "Roadside request update", message: `${what(after)} for ${who(after)}: ${st.replace("_", " ")}.` },
        });
        done.push(st);
      } else if (st === "completed") {
        const t = after.charges && Number(after.charges.total) > 0 ? Number(after.charges.total) : 0;
        await notify(requestId, after, "st_completed", {
          customer: { title: "Help finished", message: t > 0 ? `Your ${what(after)} is done. Please check the charges of ${money(t)} and accept or dispute them.` : `Your ${what(after)} is done. There is nothing to pay.` },
          dealer: { title: "Roadside request finished", message: `${what(after)} for ${who(after)} is saved in Resolved.${t > 0 ? ` Charges ${money(t)} sent to the customer.` : ""}` },
          admin: { title: "Roadside request finished", message: `${what(after)} for ${who(after)} is done${t > 0 ? `, charges ${money(t)}` : ""}.` },
          email: {
            type: "roadside_finished",
            extra: {
              note: `${clip(after.completion && after.completion.helpProvided, 300) || "Your roadside help is finished."}${t > 0 ? " Please open On-Road Assistance and accept or dispute the charges." : " There is nothing to pay."}`,
              details: [
                ...((after.charges && after.charges.lines) || []).slice(0, 5).map((l) => ({ label: clip(l.label, 40), value: money(l.amount) })),
                { label: "Total", value: t > 0 ? money(t) : "Free" },
              ],
            },
          },
        });
        done.push("completed");
      } else if (st === "cancelled" && !/^Customer declined the price/.test(lastNote)) {
        const byCustomer = /Cancelled by user/i.test(lastNote);
        await notify(requestId, after, "st_cancelled", byCustomer
          ? {
            dealer: { urgent: true, title: "Roadside request cancelled", message: `${who(after)} cancelled the ${what(after)} request.` },
            admin: { title: "Roadside request cancelled", message: `${who(after)} cancelled ${what(after)}.` },
          }
          : {
            customer: { title: "Request not accepted", message: `Your dealer could not take the ${what(after)} request.${lastNote ? ` Reason: ${clip(lastNote, 120)}` : ""} Please try again or contact support.` },
            admin: { title: "Roadside request rejected", message: `${clip(after.dealerName || "The dealer", 60)} rejected ${what(after)} for ${who(after)}.` },
          });
        done.push(byCustomer ? "cancelled by customer" : "cancelled by dealer");
      }
    }
    if (done.length && logSystemEvent) await logSystemEvent("info", `Roadside ${requestId}: ${done.join(", ")}`, { requestId });
    return { done };
  }

  // ---------- 4. nobody answered: wake the right people up (called every few minutes by the scheduler) ----------
  // dealer has not answered      10 min -> reminder to the dealer, heads-up to the admin, "still waiting" to the customer
  //                              30 min -> the admin must step in, the customer is told they can cancel / call support
  // customer has not answered the dealer's price for 10 min -> a reminder to the customer
  // Every notice has a fixed id, so a request is reminded at most once per level.
  const toMs = (v) => {
    if (!v) return 0;
    if (typeof v.toMillis === "function") return v.toMillis();
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : 0;
  };

  async function sweepWaiting() {
    const snap = await db.collection("assistance_requests").where("status", "==", "pending").limit(200).get();
    let checked = 0;
    for (const d of snap.docs) {
      if (d.data().isSos) continue;
      const r = await withDealer(d.data());
      checked += 1;
      const id = d.id;
      const offer = r.offer;
      if (offer && offer.status === "waiting_customer") {
        const waited = (now() - (toMs(offer.sentAt) || toMs(r.createdAt))) / 60000;
        if (waited >= 10) {
          await notify(id, r, "offer_wait", {
            customer: { title: "Your answer is needed", message: `Your dealer sent you ${money(offer.total)} for ${what(r)}. Open On-Road Assistance to accept or decline, so help can start.` },
          });
        }
        continue;
      }
      const created = toMs(r.createdAt);
      if (!created) continue;
      const age = (now() - created) / 60000;
      if (age >= 30) {
        await notify(id, r, "esc2", {
          customer: { title: "Still no answer from your dealer", message: `It has been ${Math.floor(age)} min. You can cancel and ask again, or call QuickWheels support.` },
          dealer: { urgent: true, title: "Roadside request unanswered", message: `${who(r)} has waited ${Math.floor(age)} min for ${what(r)}. Please answer now.` },
          admin: { urgent: true, title: "Roadside request unanswered", message: `${who(r)} has waited ${Math.floor(age)} min for ${what(r)} and ${clip(r.dealerName || "the dealer", 60)} has not answered. Please call the dealer.` },
          dealerEmail: { type: "roadside_staff_unanswered", extra: { note: `This customer has been waiting a long time. Please answer the request now.${noteTail(r)}`, details: staffRows(r, [{ label: "Waiting", value: `${Math.floor(age)} min` }]) } },
          adminEmail: { type: "roadside_staff_unanswered", extra: { note: `The dealer has not answered this request. Please call the dealer or help the customer.${noteTail(r)}`, details: staffRows(r, [{ label: "Waiting", value: `${Math.floor(age)} min` }, { label: "Dealer", value: clip(r.dealerName || "—", 60) }]) } },
        });
      } else if (age >= 10) {
        await notify(id, r, "esc1", {
          customer: { title: "Still waiting for your dealer", message: `Your ${what(r)} request has not been answered yet (${Math.floor(age)} min). We reminded your dealer.` },
          dealer: { urgent: true, title: "Roadside request waiting", message: `${who(r)} is waiting for ${what(r)}. Please confirm who will help.` },
          admin: { title: "Roadside request waiting", message: `${who(r)} has waited ${Math.floor(age)} min for ${what(r)}.` },
        });
      }
    }
    if (logSystemEvent && checked > 0) await logSystemEvent("info", `Roadside sweep checked ${checked} waiting request(s)`, {});
    return { checked };
  }

  return { handleCreated, handleUpdated, applyCharges, sweepWaiting };
}

module.exports = { makeRoadsideRequests };