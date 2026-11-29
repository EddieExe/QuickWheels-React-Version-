/* global module */
// functions/commissionActions.js
// The server steps of the commission / payout flow. index.js wraps each one as a callable.
// Everything it needs from Firebase is passed in, so it can be tested with a fake database.
const { SETTLE_METHODS, cleanPlatformDetails, cleanDealerPaymentDetails, inrAmountFor } = require("./commissionSettlement");

function makeCommissionActions({ db, FieldValue, HttpsError, razorpay, crypto, formatMoney, emailDealer }) {
  const PAYABLE = ["due", "awaiting_confirmation"]; // "awaiting_confirmation" = left over from the removed manual form
  const ts = () => FieldValue.serverTimestamp();
  const bad = (m) => new HttpsError("invalid-argument", m);
  const denied = (m) => new HttpsError("permission-denied", m);
  const wrong = (m) => new HttpsError("failed-precondition", m);

  async function bookingOf(x) {
    try {
      const s = await db.collection("bookings").doc(x.bookingDocId).get();
      return s.exists ? { id: s.id, ...s.data() } : null;
    } catch { return null; }
  }
  const amountText = (b, x) =>
    b && formatMoney ? formatMoney(b, x.settlementAmount) : `$${(Number(x.settlementAmount) || 0).toFixed(2)}`;

  async function noticeDealer(dealerId, n) {
    try {
      await db.collection("dealer_notifications").add({
        dealerId, type: n.type, title: n.title, message: n.message, color: n.color || "#22c55e", priority: "high",
        read: false, actionUrl: null, actionLabel: null, actionData: { commissionId: n.commissionId || null },
        bookingId: n.bookingId || null, createdAt: ts(), expiresAt: null,
      });
    } catch (e) { console.error("[commission] dealer notice failed:", e.message); }
  }

  // An email to the dealer (queued; a failed email must never break the payment step itself).
  async function mailDealer(dealerId, type, extra) {
    if (typeof emailDealer !== "function") return;
    try { await emailDealer(dealerId, type, extra); } catch (e) { console.error("[commission] dealer email failed:", e.message); }
  }

  // A SAVED notification for the admin (admin_notifications). The admin bell shows it live, and it is still there
  // when the admin opens the page later. Only the server creates these.
  async function noticeAdmins(n) {
    try {
      await db.collection("admin_notifications").add({
        type: n.type, title: n.title, message: n.message,
        icon: n.icon || "\u{1F514}", accent: n.accent || (n.type === "commission_paid" ? "#22c55e" : "#f59e0b"),
        read: false, metadata: n.metadata || {}, createdAt: ts(),
      });
    } catch (e) { console.error("[commission] admin notice failed:", e.message); }
  }

  async function audit(action, who, extra) {
    try {
      await db.collection("admin_audit_logs").add({ action, by: who.email || null, ...extra, createdAt: ts() });
    } catch (e) { console.error("[commission] audit failed:", e.message); }
  }

  // ── where dealers pay the commission ──
  async function getPlatformPaymentDetails(who) {
    if (!who.isAdmin && !who.dealerId) throw denied("Only an approved dealer or the admin can see this.");
    const s = await db.collection("platform_settings").doc("payment").get();
    return { details: s.exists ? s.data() : null };
  }
  async function savePlatformPaymentDetails(who, data) {
    if (!who.isAdmin) throw denied("Only the admin can do this.");
    const r = cleanPlatformDetails(data);
    if (!r.ok) throw bad(r.message);
    await db.collection("platform_settings").doc("payment").set({ ...r.value, updatedAt: ts(), updatedBy: who.email });
    await audit("platform_payment_details_saved", who, {});
    return { success: true };
  }

  // ── where customers pay the dealer (private; only the dealer, the admin, and later the booking's own customer) ──
  async function getDealerPaymentDetails(who, data) {
    const dealerId = who.isAdmin ? String((data && data.dealerId) || who.dealerId || "") : who.dealerId;
    if (!dealerId) throw denied("Not allowed.");
    const s = await db.collection("dealers").doc(dealerId).collection("private").doc("payment").get();
    return { details: s.exists ? s.data() : null };
  }
  async function saveDealerPaymentDetails(who, data) {
    if (!who.dealerId) throw denied("Only an approved dealer can save payment details.");
    const r = cleanDealerPaymentDetails(data);
    if (!r.ok) throw bad(r.message);
    const ref = db.collection("dealers").doc(who.dealerId).collection("private").doc("payment");
    const old = await ref.get();
    const keys = ["upiId", "accountName", "bankName", "accountNumber", "ifsc"];
    const changed = !old.exists || keys.some((k) => (old.data()[k] || "") !== r.value[k]);
    await ref.set({ ...r.value, updatedAt: ts(), updatedBy: who.email });
    if (changed) {
      await audit("dealer_payment_details_changed", who, { dealerId: who.dealerId });
      await noticeAdmins({ type: "dealer_payment_details", title: "Dealer payment details changed", message: `A dealer (${who.dealerId}) saved new payment details.`, metadata: { dealerId: who.dealerId } });
    }
    return { success: true, changed };
  }

  // ── dealer pays the commission through Razorpay ──
  // 1) createCommissionOrder: the SERVER decides the amount from the commission entries, then opens an order
  // 2) verifyCommissionPayment: the server checks the signature AND asks Razorpay, then marks the entries settled
  async function createCommissionOrder(who, data) {
    if (!who.dealerId) throw denied("Only an approved dealer can pay a commission.");
    const ids = Array.isArray(data && data.commissionIds) ? [...new Set(data.commissionIds.map(String))] : [];
    if (ids.length < 1 || ids.length > 10) throw bad("Choose 1 to 10 bookings to pay.");
    let paise = 0;
    for (const id of ids) {
      const snap = await db.collection("commissions").doc(id).get();
      if (!snap.exists) throw new HttpsError("not-found", "Commission not found.");
      const x = snap.data();
      if (x.dealerId !== who.dealerId) throw denied("This is not your commission.");
      if (x.direction !== "dealer_owes_platform" || !PAYABLE.includes(x.settlementStatus)) throw wrong(`Booking ${x.bookingId || id} has nothing to pay.`);
      const rupees = x.settlementAmountInr != null ? Number(x.settlementAmountInr) : inrAmountFor(await bookingOf(x), x.settlementAmount);
      if (!(rupees > 0)) throw wrong(`Booking ${x.bookingId || id} was not booked in rupees, so it cannot be paid online. Please contact QuickWheels.`);
      paise += Math.round(rupees * 100);
    }
    if (paise < 100) throw wrong("The amount is below the ₹1 minimum.");
    const order = await razorpay.request("POST", "/orders", {
      amount: paise, currency: "INR", receipt: `qwc_${Date.now()}`.slice(0, 40),
      notes: { type: "commission", dealerId: who.dealerId, count: String(ids.length) },
    });
    await db.collection("commission_orders").doc(order.id).set({
      dealerId: who.dealerId, commissionIds: ids, amountPaise: paise, status: "created", createdAt: ts(), createdBy: who.email,
    });
    return { keyId: razorpay.keyId(), orderId: order.id, amount: paise, currency: "INR", email: who.email || "", description: `QuickWheels commission for ${ids.length} booking(s)` };
  }

  async function verifyCommissionPayment(who, data) {
    if (!who.dealerId) throw denied("Only an approved dealer can do this.");
    const { orderId, paymentId, signature } = data || {};
    if ([orderId, paymentId, signature].some((v) => typeof v !== "string" || !v)) throw bad("Missing payment details.");
    const orderRef = db.collection("commission_orders").doc(orderId);
    const os = await orderRef.get();
    if (!os.exists) throw wrong("This payment does not match any commission order.");
    const o = os.data();
    if (o.dealerId !== who.dealerId) throw denied("This payment is not yours.");
    if (o.status === "paid" && o.paymentId === paymentId) return { ok: true, alreadyPaid: true };

    const expected = crypto.createHmac("sha256", razorpay.keySecret()).update(`${orderId}|${paymentId}`).digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw denied("The payment could not be verified.");

    let payment = await razorpay.request("GET", `/payments/${paymentId}`);
    if (payment.order_id !== orderId || payment.amount !== o.amountPaise || payment.currency !== "INR") throw wrong("The payment does not match this order.");
    if (payment.status === "authorized") payment = await razorpay.request("POST", `/payments/${paymentId}/capture`, { amount: payment.amount, currency: payment.currency });
    if (payment.status !== "captured") throw wrong("The payment was not completed.");

    let already = false;
    const entries = [];
    await db.runTransaction(async (tx) => {
      const cur = await tx.get(orderRef);
      if (cur.data().status === "paid") { already = true; return; }
      const refs = o.commissionIds.map((id) => db.collection("commissions").doc(id));
      const snaps = [];
      for (const r of refs) snaps.push(await tx.get(r));
      snaps.forEach((sn, i) => {
        if (!sn.exists) return;
        const x = sn.data();
        if (x.settlementStatus === "settled" || x.dealerId !== who.dealerId) return; // paid twice by mistake: leave as is
        tx.update(refs[i], {
          settlementStatus: "settled", status: "settled", settledAt: ts(), updatedAt: ts(),
          settlement: { method: "razorpay", reference: paymentId, orderId, paidBy: who.email, paidAt: ts(), confirmedBy: "razorpay" },
        });
        entries.push(x);
      });
      tx.update(orderRef, { status: "paid", paymentId, paidAt: ts() });
    });
    if (already) return { ok: true, alreadyPaid: true };
    const rupees = (o.amountPaise / 100).toLocaleString("en-IN");
    await noticeAdmins({ type: "commission_paid", title: "Commission received", message: `Dealer ${who.dealerId} paid ₹${rupees} commission for ${entries.length} booking(s). Payment ${paymentId}.`, metadata: { orderId } });
    const paidText = `Thank you. ₹${rupees} commission for ${entries.length} booking(s) is settled (payment ${paymentId}).`;
    await noticeDealer(who.dealerId, { type: "commission_settled", title: "Commission paid", message: paidText, commissionId: o.commissionIds[0] });
    await mailDealer(who.dealerId, "commission_settled", { note: paidText, paymentRef: paymentId, details: [{ label: "Bookings", value: String(entries.length) }, { label: "Amount", value: `₹${rupees}` }, { label: "Payment ID", value: paymentId }, { label: "Method", value: "Razorpay" }] });
    await audit("commission_paid_razorpay", who, { orderId, paymentId, commissionIds: o.commissionIds });
    return { ok: true, alreadyPaid: false, count: entries.length };
  }

  // ── admin records a commission received OUTSIDE Razorpay (cash or bank transfer; or a booking that is not in rupees) ──
  async function recordCommissionReceived(who, data) {
    if (!who.isAdmin) throw denied("Only the admin can do this.");
    const ids = Array.isArray(data && data.commissionIds) ? [...new Set(data.commissionIds.map(String))] : [];
    if (ids.length < 1 || ids.length > 50) throw bad("Choose 1 to 50 bookings.");
    if (!SETTLE_METHODS.includes(data.method)) throw bad("Choose how the dealer paid.");
    const reference = String(data.reference || "").trim();
    if (!/^[A-Za-z0-9 \-_/.,]{3,40}$/.test(reference)) throw bad("Enter a reference (3 to 40 letters or digits), for example a bank reference or 'cash 12 Nov'.");
    const note = String(data.note || "").slice(0, 200);
    const perDealer = new Map();
    const perDealerInr = new Map(); // rupees recorded per dealer (only entries that have a rupee amount)
    await db.runTransaction(async (tx) => {
      const refs = ids.map((id) => db.collection("commissions").doc(id));
      const snaps = [];
      for (const r of refs) snaps.push(await tx.get(r));
      snaps.forEach((sn, i) => {
        if (!sn.exists) throw new HttpsError("not-found", `Commission ${ids[i]} not found.`);
        const x = sn.data();
        if (x.direction !== "dealer_owes_platform" || !PAYABLE.includes(x.settlementStatus)) throw wrong(`Booking ${x.bookingId || ids[i]} has nothing to record.`);
      });
      snaps.forEach((sn, i) => {
        const x = sn.data();
        tx.update(refs[i], {
          settlementStatus: "settled", status: "settled", settledAt: ts(), updatedAt: ts(),
          settlement: { method: data.method, reference, note, recordedBy: who.email, paidAt: ts(), confirmedBy: "admin" },
        });
        perDealer.set(x.dealerId, [...(perDealer.get(x.dealerId) || []), x.bookingId]);
        if (typeof x.settlementAmountInr === "number") perDealerInr.set(x.dealerId, (perDealerInr.get(x.dealerId) || 0) + x.settlementAmountInr);
      });
    });
    for (const [dealerId, bookings] of perDealer) {
      const recordedText = `QuickWheels recorded your commission for ${bookings.length} booking(s) as paid: ${bookings.join(", ")} (${reference}).`;
      await noticeDealer(dealerId, { type: "commission_settled", title: "Commission recorded as paid", message: recordedText, commissionId: ids[0] });
      const inr = perDealerInr.get(dealerId);
      const methodText = { upi: "UPI", bank_transfer: "Bank transfer", cash: "Cash" }[data.method] || data.method;
      const rows = [{ label: "Bookings", value: String(bookings.length) }];
      if (inr > 0) rows.push({ label: "Amount", value: `₹${Math.round(inr * 100) / 100}` });
      rows.push({ label: "Method", value: methodText }, { label: "Reference", value: reference });
      await mailDealer(dealerId, "commission_settled", { note: recordedText, paymentRef: reference, details: rows });
    }
    await audit("commission_recorded_by_admin", who, { commissionIds: ids, reference, method: data.method });
    return { success: true, count: ids.length };
  }

  return { getPlatformPaymentDetails, savePlatformPaymentDetails, getDealerPaymentDetails, saveDealerPaymentDetails, createCommissionOrder, verifyCommissionPayment, recordCommissionReceived };
}

module.exports = { makeCommissionActions };