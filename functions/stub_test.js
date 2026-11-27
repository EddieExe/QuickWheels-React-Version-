const assert = require("assert");
const { makeCommissionActions } = require("./commissionActions");
const { syncLedgerOnEnd } = require("./paymentLedger");
const S = require("./commissionSettlement");

function fakeDb() {
  const store = new Map(); let auto = 0;
  const setPath = (o, p, v) => { const k = p.split("."); let c = o; k.slice(0, -1).forEach((x) => { c[x] = c[x] || {}; c = c[x]; }); c[k[k.length - 1]] = v; };
  const applyUpdate = (cur, upd) => { const o = JSON.parse(JSON.stringify(cur || {})); for (const [k, v] of Object.entries(upd)) setPath(o, k, v); return o; };
  const docRef = (path) => ({
    path, id: path.split("/").pop(),
    async get() { const d = store.get(path); return { exists: !!d, id: path.split("/").pop(), ref: docRef(path), data: () => JSON.parse(JSON.stringify(d)) }; },
    async set(v) { store.set(path, JSON.parse(JSON.stringify(v))); },
    async update(u) { if (!store.has(path)) throw new Error("no doc"); store.set(path, applyUpdate(store.get(path), u)); },
    collection: (n) => colRef(path + "/" + n),
  });
  const colRef = (path) => ({
    doc: (id) => docRef(path + "/" + (id || "auto" + ++auto)),
    async add(v) { const r = docRef(path + "/auto" + ++auto); await r.set(v); return r; },
    where(f, op, val) { return { async get() {
      const docs = [...store.entries()].filter(([p, d]) => p.startsWith(path + "/") && p.split("/").length === path.split("/").length + 1 && d[f] === val)
        .map(([p, d]) => ({ id: p.split("/").pop(), ref: docRef(p), data: () => JSON.parse(JSON.stringify(d)) }));
      return { docs, empty: docs.length === 0, forEach: (fn) => docs.forEach(fn) };
    } }; },
  });
  const db = {
    store, collection: colRef,
    batch() { const ops = []; return { update: (r, u) => ops.push([r, u]), async commit() { for (const [r, u] of ops) await r.update(u); } }; },
    // Firestore transactions are serializable: when two touch the same document, the second retries after the first.
    // The fake models that by running them one after the other.
    async runTransaction(fn) {
      const prev = db._q || Promise.resolve();
      let release; db._q = new Promise((r) => (release = r));
      await prev;
      try { return await db._run(fn); } finally { release(); }
    },
    async _run(fn) {
      const writes = [];
      const tx = { get: (r) => r.get(), update: (r, u) => writes.push(["u", r, u]), set: (r, v) => writes.push(["s", r, v]) };
      const out = await fn(tx);
      for (const [k, r, v] of writes) k === "u" ? await r.update(v) : await r.set(v);
      return out;
    },
  };
  return db;
}
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const FieldValue = { serverTimestamp: () => "TS" };
const crypto = require("crypto");
const KEY_SECRET = "test_secret";
let rzp; // fake Razorpay: remembers the orders it was asked to open, and what each payment looks like
const mk = (db, over = {}) => {
  rzp = { orders: [], payments: {}, calls: [] };
  return makeCommissionActions({
    db, FieldValue, HttpsError, crypto,
    formatMoney: (b, usd) => `${b.currencySymbol}${Math.round(usd * b.exchangeRateAtBooking)}`,
    razorpay: {
      keyId: () => "rzp_test_key", keySecret: () => KEY_SECRET,
      request: async (method, path, body) => {
        rzp.calls.push(method + " " + path);
        if (method === "POST" && path === "/orders") { const o = { id: "order_" + (rzp.orders.length + 1), ...body }; rzp.orders.push(o); return o; }
        const m = path.match(/^\/payments\/(\w+)(\/capture)?$/);
        if (m) { const p = rzp.payments[m[1]]; if (m[2]) { p.status = "captured"; } return { ...p }; }
        throw new Error("unexpected " + method + " " + path);
      },
      ...over,
    },
  });
};
const sign = (orderId, paymentId, secret = KEY_SECRET) => crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
const code = async (p) => { try { await p; return "OK"; } catch (e) { return e.code || e.message; } };
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

(async () => {
  // pure logic
  await t("paidVia online/pickup", () => {
    assert.equal(S.paidViaFor({ onlinePayment: { status: "paid" } }), "online");
    assert.equal(S.paidViaFor({}), "pickup");
    assert.equal(S.paidViaFor({ onlinePayment: { status: "created" } }), "pickup");
  });
  await t("settlementFor: ALWAYS the dealer owes the commission (online or cash)", () => {
    const a = { commissionAmount: 1000, dealerEarning: 9000 };
    const exp = (via) => ({ collectedBy: "dealer", direction: "dealer_owes_platform", paidVia: via, settlementStatus: "due", settlementAmount: 1000, settlementAmountInr: null });
    assert.deepEqual(S.settlementFor({ onlinePayment: { status: "paid" } }, a), exp("online"));
    assert.deepEqual(S.settlementFor({}, a), exp("pickup"));
  });
  await t("rupee amount: only INR bookings, from the rate locked at booking", () => {
    assert.equal(S.inrAmountFor({ currency: "INR", exchangeRateAtBooking: 83 }, 10), 830);
    assert.equal(S.inrAmountFor({ currency: "INR", exchangeRateAtBooking: 82.5 }, 10.79), 890.18);
    assert.equal(S.inrAmountFor({ currency: "USD", exchangeRateAtBooking: 1 }, 10), null);
    assert.equal(S.inrAmountFor({ currency: "INR", exchangeRateAtBooking: 1 }, 10), null); // broken rate: refuse to guess
    assert.equal(S.inrAmountFor(null, 10), null);
  });
  await t("validators", () => {
    assert.equal(S.cleanReference("ab"), null); assert.equal(S.cleanReference("<script>x</script>"), null); assert.equal(S.cleanReference(" 412345678901 "), "412345678901");
    assert.equal(S.cleanPlatformDetails({ upiId: "bad" }).ok, false);
    assert.equal(S.cleanPlatformDetails({ upiId: "qw@okhdfc" }).ok, true);
    assert.equal(S.cleanPlatformDetails({ accountNumber: "123456789012", ifsc: "hdfc0001234" }).value.ifsc, "HDFC0001234");
    assert.equal(S.cleanPlatformDetails({ accountNumber: "12ab", ifsc: "HDFC0001234" }).ok, false);
    assert.equal(S.cleanPlatformDetails({ upiId: "qw@bank", qrUrl: "http://x.com/a.png" }).ok, false);
    assert.equal(S.cleanPlatformDetails({}).ok, false);
  });
  await t("commission numbers count up", async () => {
    const db = fakeDb(); const y = new Date().getFullYear();
    assert.equal(await S.nextCommissionNumber(db), `QW-COM-${y}-00001`);
    assert.equal(await S.nextCommissionNumber(db), `QW-COM-${y}-00002`);
  });

  // ledger: completed booking paid at pickup + one paid online + old finalized entry + settled entry + void case
  const mkLedger = (db, id, b, com, pay) => {
    db.store.set(`bookings/${id}`, b);
    db.store.set(`commissions/c_${id}`, { bookingDocId: id, bookingId: "QW-" + id, dealerId: "dA", status: "pending", commissionRate: 0.1, commissionAmount: 5, dealerEarning: 45, grossAmount: 50, ...com });
    db.store.set(`payments/p_${id}`, { bookingDocId: id, status: "pending", commissionRate: 0.1, ...pay });
  };
  await t("ledger: sets who-owes-whom + number on end; finalized old entry too; settled untouched; second run does nothing", async () => {
    const db = fakeDb();
    mkLedger(db, "b1", { status: "completed", total: 100, dealerId: "dA" }, {}, {});
    mkLedger(db, "b2", { status: "completed", total: 100, dealerId: "dA", onlinePayment: { status: "paid" } }, { finalizedAt: "old" }, {});
    mkLedger(db, "b3", { status: "completed", total: 100, dealerId: "dA" }, { status: "settled" }, { status: "settled" });
    mkLedger(db, "b4", { status: "rejected", total: 100, dealerId: "dA" }, {}, {});
    const run = async (id) => syncLedgerOnEnd(db, id, { id, ...db.store.get("bookings/" + id) });
    await run("b1"); await run("b2"); await run("b3"); await run("b4");
    const c1 = db.store.get("commissions/c_b1"), c2 = db.store.get("commissions/c_b2");
    assert.equal(c1.direction, "dealer_owes_platform"); assert.equal(c1.settlementAmount, 10); assert.equal(c1.settlementStatus, "due"); assert.match(c1.commissionNumber, /^QW-COM-\d{4}-00001$/);
    assert.equal(c2.direction, "dealer_owes_platform"); assert.equal(c2.paidVia, "online"); assert.equal(c2.settlementStatus, "due"); assert.match(c2.commissionNumber, /00002$/);
    assert.equal(c2.settlementAmount, 5); // old finalized amounts kept; even an ONLINE payment means the dealer owes us
    assert.equal(db.store.get("payments/p_b1").collectedBy, "dealer"); assert.equal(db.store.get("payments/p_b2").paidVia, "online");
    assert.equal(db.store.get("commissions/c_b3").settlementStatus, undefined);
    assert.equal(db.store.get("commissions/c_b4").settlementStatus, "void");
    const again = await run("b1"); assert.equal(again.changed, 0);
    assert.equal(db.store.get("commissions/c_b1").commissionNumber, c1.commissionNumber);
  });
  await t("ledger: entries made under the old wrong model are corrected; settled ones untouched", async () => {
    const db = fakeDb();
    mkLedger(db, "b1", { status: "completed", total: 100, dealerId: "dA", onlinePayment: { status: "paid" } }, { finalizedAt: "old", settlementStatus: "due", direction: "platform_owes_dealer", collectedBy: "platform", settlementAmount: 45, commissionNumber: "QW-COM-2026-00009" }, { collectedBy: "platform" });
    mkLedger(db, "b2", { status: "completed", total: 100, dealerId: "dA" }, { finalizedAt: "old", settlementStatus: "settled", direction: "platform_owes_dealer" }, {});
    await syncLedgerOnEnd(db, "b1", { id: "b1", ...db.store.get("bookings/b1") });
    await syncLedgerOnEnd(db, "b2", { id: "b2", ...db.store.get("bookings/b2") });
    const c = db.store.get("commissions/c_b1");
    assert.equal(c.direction, "dealer_owes_platform"); assert.equal(c.settlementAmount, 5); assert.equal(c.collectedBy, "dealer"); assert.equal(c.commissionNumber, "QW-COM-2026-00009");
    assert.equal(db.store.get("payments/p_b1").collectedBy, "dealer");
    assert.equal(db.store.get("commissions/c_b2").direction, "platform_owes_dealer"); // settled: never touched
  });
  await t("ledger: rupee amount is stored, and added to older entries that lack it", async () => {
    const db = fakeDb();
    mkLedger(db, "b1", { status: "completed", total: 100, dealerId: "dA", currency: "INR", exchangeRateAtBooking: 83 }, {}, {});
    mkLedger(db, "b2", { status: "completed", total: 100, dealerId: "dA", currency: "INR", exchangeRateAtBooking: 80 }, { finalizedAt: "old", settlementStatus: "due", direction: "dealer_owes_platform", settlementAmount: 5, commissionNumber: "QW-COM-2026-00004" }, {});
    await syncLedgerOnEnd(db, "b1", { id: "b1", ...db.store.get("bookings/b1") });
    await syncLedgerOnEnd(db, "b2", { id: "b2", ...db.store.get("bookings/b2") });
    assert.equal(db.store.get("commissions/c_b1").settlementAmountInr, 830); // recalculated final commission 10 USD x 83
    assert.equal(db.store.get("commissions/c_b2").settlementAmountInr, 400); assert.equal(db.store.get("commissions/c_b2").commissionNumber, "QW-COM-2026-00004");
    const again = await syncLedgerOnEnd(db, "b2", { id: "b2", ...db.store.get("bookings/b2") }); assert.equal(again.changed, 0);
  });
  await t("ledger: dryRun changes nothing and uses no number", async () => {
    const db = fakeDb(); mkLedger(db, "b1", { status: "completed", total: 100, dealerId: "dA" }, {}, {});
    const r = await syncLedgerOnEnd(db, "b1", { id: "b1", ...db.store.get("bookings/b1") }, { dryRun: true });
    assert.ok(r.changed > 0); assert.equal(db.store.get("commissions/c_b1").settlementStatus, undefined); assert.equal(db.store.has(`counters/commission_${new Date().getFullYear()}`), false);
  });

  // actions
  const seedFlow = () => {
    const db = fakeDb();
    db.store.set("bookings/b1", { currency: "INR", currencySymbol: "₹", exchangeRateAtBooking: 83 });
    db.store.set("bookings/b4", { currency: "USD", currencySymbol: "$", exchangeRateAtBooking: 1 });
    db.store.set("commissions/c1", { dealerId: "dA", bookingDocId: "b1", bookingId: "QW-1", commissionNumber: "QW-COM-2026-00001", direction: "dealer_owes_platform", settlementStatus: "due", settlementAmount: 10, status: "pending" });
    db.store.set("commissions/c2", { dealerId: "dA", bookingDocId: "b1", bookingId: "QW-2", direction: "platform_owes_dealer", settlementStatus: "due", settlementAmount: 90, status: "pending" });
    db.store.set("commissions/c3", { dealerId: "dB", bookingDocId: "b1", bookingId: "QW-3", direction: "platform_owes_dealer", settlementStatus: "due", settlementAmount: 20, status: "pending" });
    db.store.set("commissions/c1", { dealerId: "dA", bookingDocId: "b1", bookingId: "QW-1", commissionNumber: "QW-COM-2026-00001", direction: "dealer_owes_platform", settlementStatus: "due", settlementAmount: 10, settlementAmountInr: 830, status: "pending" });
    db.store.set("commissions/c4", { dealerId: "dA", bookingDocId: "b4", bookingId: "QW-4", direction: "dealer_owes_platform", settlementStatus: "due", settlementAmount: 7, settlementAmountInr: null, status: "pending" });
    db.store.set("commissions/c5", { dealerId: "dA", bookingDocId: "b1", bookingId: "QW-5", direction: "dealer_owes_platform", settlementStatus: "awaiting_confirmation", settlementAmount: 5, status: "pending" });
    db.store.set("platform_settings/payment", { upiId: "qw@bank" });
    db.store.set("users/admin@t.com", { isAdmin: true, uid: "adm" });
    return db;
  };
  const dA = { email: "a@t.com", dealerId: "dA", isAdmin: false }, dB = { email: "b@t.com", dealerId: "dB", isAdmin: false }, adm = { email: "admin@t.com", isAdmin: true, dealerId: null }, cust = { email: "c@t.com", isAdmin: false, dealerId: null };
  await t("pay commission with Razorpay: amount set by the server, verified, settled, notices", async () => {
    const db = seedFlow(), A = mk(db);
    const C = (id) => db.store.get("commissions/" + id);
    assert.equal(await code(A.createCommissionOrder(cust, { commissionIds: ["c1"] })), "permission-denied");
    assert.equal(await code(A.createCommissionOrder(dB, { commissionIds: ["c1"] })), "permission-denied"); // not their entry
    assert.equal(await code(A.createCommissionOrder(dA, { commissionIds: [] })), "invalid-argument");
    assert.equal(await code(A.createCommissionOrder(dA, { commissionIds: Array.from({ length: 11 }, (_, i) => "x" + i) })), "invalid-argument");
    assert.equal(await code(A.createCommissionOrder(dA, { commissionIds: ["c2"] })), "failed-precondition"); // leftover of the old wrong model
    assert.equal(await code(A.createCommissionOrder(dA, { commissionIds: ["c4"] })), "failed-precondition"); // booked in dollars
    // the browser cannot choose the amount: it only names the entries
    const o = await A.createCommissionOrder(dA, { commissionIds: ["c1", "c5"], amount: 1, amountPaise: 1 });
    assert.equal(o.amount, 83000 + 41500 ); // c1: 10 USD x 83 = 830 (stored INR), c5: 5 USD x 83 = 415 (computed from the locked rate; was "awaiting")
    assert.equal(rzp.orders[0].amount, 124500); assert.equal(rzp.orders[0].currency, "INR"); assert.equal(o.keyId, "rzp_test_key"); assert.equal(o.orderId, "order_1");
    rzp.payments.pay_1 = { order_id: "order_1", amount: 124500, currency: "INR", status: "authorized" };
    assert.equal(await code(A.verifyCommissionPayment(dB, { orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") })), "permission-denied");
    assert.equal(await code(A.verifyCommissionPayment(dA, { orderId: "order_1", paymentId: "pay_1", signature: "bad" })), "permission-denied");
    assert.equal(await code(A.verifyCommissionPayment(dA, { orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1", "wrong_secret") })), "permission-denied");
    assert.equal(C("c1").settlementStatus, "due"); // nothing changed by the failed attempts
    rzp.payments.pay_1.amount = 100; // Razorpay says a different amount was paid
    assert.equal(await code(A.verifyCommissionPayment(dA, { orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") })), "failed-precondition");
    rzp.payments.pay_1.amount = 124500;
    assert.equal(await code(A.verifyCommissionPayment(dA, { orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") })), "OK");
    assert.ok(rzp.calls.includes("POST /payments/pay_1/capture")); // authorized payments get captured
    for (const id of ["c1", "c5"]) { assert.equal(C(id).settlementStatus, "settled"); assert.equal(C(id).status, "settled"); assert.equal(C(id).settlement.reference, "pay_1"); assert.equal(C(id).settlement.method, "razorpay"); }
    assert.equal(C("c3").settlementStatus, "due"); // not part of the order
    const again = await A.verifyCommissionPayment(dA, { orderId: "order_1", paymentId: "pay_1", signature: sign("order_1", "pay_1") });
    assert.equal(again.alreadyPaid, true); // pressing twice / retry is safe
    assert.equal(await code(A.createCommissionOrder(dA, { commissionIds: ["c1"] })), "failed-precondition"); // cannot pay twice
    const bell = [...db.store.entries()].filter(([p]) => p.startsWith("admin_notifications/")).map(([, v]) => v);
    assert.equal(bell.length, 1); assert.equal(bell[0].read, false); assert.equal(bell[0].type, "commission_paid"); assert.equal(bell[0].accent, "#22c55e");
    assert.match(bell[0].message, /1,245/); assert.match(bell[0].message, /pay_1/); // a SAVED notice: it waits if the admin page is closed
    assert.equal([...db.store.keys()].filter((p) => p.startsWith("notifications/")).length, 0); // no longer written to the customer-style place
    assert.deepEqual([...db.store.entries()].filter(([p]) => p.startsWith("dealer_notifications/")).map(([, v]) => v.type), ["commission_settled"]);
    assert.equal(db.store.get("commission_orders/order_1").status, "paid");
  });
  await t("admin records a commission received outside Razorpay (cash / bank / non-rupee booking)", async () => {
    const db = seedFlow(), A = mk(db);
    const args = { commissionIds: ["c4", "c5"], method: "bank_transfer", reference: "NEFT 884411", note: "paid at office" };
    assert.equal(await code(A.recordCommissionReceived(dA, args)), "permission-denied"); // a dealer cannot mark their own as paid
    assert.equal(await code(A.recordCommissionReceived(adm, { ...args, method: "gold" })), "invalid-argument");
    assert.equal(await code(A.recordCommissionReceived(adm, { ...args, reference: "<b>" })), "invalid-argument");
    assert.equal(await code(A.recordCommissionReceived(adm, { ...args, commissionIds: ["c4", "c2"] })), "failed-precondition"); // c2 = wrong-model leftover
    assert.equal(db.store.get("commissions/c4").settlementStatus, "due"); // all or nothing
    assert.equal(await code(A.recordCommissionReceived(adm, args)), "OK");
    for (const id of ["c4", "c5"]) { const c = db.store.get("commissions/" + id); assert.equal(c.settlementStatus, "settled"); assert.equal(c.settlement.method, "bank_transfer"); assert.equal(c.settlement.recordedBy, "admin@t.com"); }
    assert.equal(await code(A.recordCommissionReceived(adm, args)), "failed-precondition"); // not twice
    assert.equal([...db.store.keys()].filter((p) => p.startsWith("dealer_notifications/")).length, 1); // one notice per dealer
  });
  await t("ledger: stuck 'awaiting' entries go back to due; entries without a rupee amount get one (or null)", async () => {
    const db = fakeDb();
    mkLedger(db, "b1", { status: "completed", total: 100, dealerId: "dA", currency: "INR", exchangeRateAtBooking: 80 }, { finalizedAt: "old", settlementStatus: "awaiting_confirmation", direction: "dealer_owes_platform", settlementAmount: 5, commissionNumber: "QW-COM-2026-00017", settlement: { reference: "UTR1" } }, {});
    mkLedger(db, "b2", { status: "completed", total: 100, dealerId: "dA", currency: "USD", exchangeRateAtBooking: 1 }, { finalizedAt: "old", settlementStatus: "due", direction: "dealer_owes_platform", settlementAmount: 5 }, {});
    await syncLedgerOnEnd(db, "b1", { id: "b1", ...db.store.get("bookings/b1") });
    await syncLedgerOnEnd(db, "b2", { id: "b2", ...db.store.get("bookings/b2") });
    const c1 = db.store.get("commissions/c_b1"), c2 = db.store.get("commissions/c_b2");
    assert.equal(c1.settlementStatus, "due"); assert.equal(c1.settlementAmountInr, 400); assert.equal(c1.settlement, null); assert.equal(c1.commissionNumber, "QW-COM-2026-00017");
    assert.equal(c2.settlementAmountInr, null); // dollar booking: cannot be paid online, the admin records it
    assert.equal((await syncLedgerOnEnd(db, "b1", { id: "b1", ...c1, ...db.store.get("bookings/b1") })).changed, 0);
    assert.equal((await syncLedgerOnEnd(db, "b2", { id: "b2", ...db.store.get("bookings/b2") })).changed, 0);
  });
  await t("ledger entry rate for a new booking: the admin's private rate wins, then the old public one, then 10%", async () => {
    const { createPaymentRecord } = require("./paymentLedger");
    const mkBooking = (dealerId) => ({ id: "bk_" + dealerId, bookingId: "QW-X", userId: "u", userEmail: "u@t.com", dealerId, total: 100, pickupDate: "2026-11-01" });
    const rateFor = async (setup, dealerId) => { const db = fakeDb(); setup(db); await createPaymentRecord(db, mkBooking(dealerId)); return [...db.store.values()].find((v) => v.commissionRate !== undefined && v.commissionAmount !== undefined).commissionRate; };
    assert.equal(await rateFor((db) => { db.store.set("dealers/d1", { commissionRate: 0.1 }); db.store.set("dealers/d1/private/profile", { commissionRate: 0.15 }); }, "d1"), 0.15);
    assert.equal(await rateFor((db) => { db.store.set("dealers/d2", { commissionRate: 0.12 }); }, "d2"), 0.12);
    assert.equal(await rateFor((db) => { db.store.set("dealers/d3", { businessName: "x" }); }, "d3"), 0.1);
    assert.equal(await rateFor(() => {}, "d4"), 0.1);
  });
  await t("two verify calls at once settle only once", async () => {
    const db = seedFlow(), A = mk(db);
    await A.createCommissionOrder(dA, { commissionIds: ["c1"] });
    rzp.payments.pay_9 = { order_id: "order_1", amount: 83000, currency: "INR", status: "captured" };
    const args = { orderId: "order_1", paymentId: "pay_9", signature: sign("order_1", "pay_9") };
    await Promise.all([A.verifyCommissionPayment(dA, args), A.verifyCommissionPayment(dA, args)]);
    assert.equal([...db.store.keys()].filter((p) => p.startsWith("admin_notifications/")).length, 1);
  });
  await t("payment details: dealer reads, only admin writes", async () => {
    const db = seedFlow(), A = mk(db);
    assert.equal(await code(A.getPlatformPaymentDetails(cust)), "permission-denied");
    assert.equal((await A.getPlatformPaymentDetails(dA)).details.upiId, "qw@bank");
    assert.equal(await code(A.savePlatformPaymentDetails(dA, { upiId: "evil@bank" })), "permission-denied");
    assert.equal(await code(A.savePlatformPaymentDetails(adm, { upiId: "new@bank" })), "OK");
    assert.equal(db.store.get("platform_settings/payment").upiId, "new@bank");
    assert.equal(await code(A.savePlatformPaymentDetails(adm, { upiId: "bad" })), "invalid-argument");
  });
  await t("dealer payment details: only the approved dealer saves; private; admin can read any; admin alerted once on change", async () => {
    const db = seedFlow(), A = mk(db);
    assert.equal(await code(A.saveDealerPaymentDetails(cust, { upiId: "a@bank" })), "permission-denied");
    assert.equal(await code(A.saveDealerPaymentDetails(adm, { upiId: "a@bank" })), "permission-denied"); // admin has no dealer record
    assert.equal(await code(A.saveDealerPaymentDetails(dA, { upiId: "bad" })), "invalid-argument");
    assert.equal((await A.saveDealerPaymentDetails(dA, { upiId: "sam@okhdfc", accountName: "Sam" })).changed, true);
    assert.equal((await A.saveDealerPaymentDetails(dA, { upiId: "sam@okhdfc", accountName: "Sam" })).changed, false);
    assert.equal((await A.getDealerPaymentDetails(dA, { dealerId: "dB" })).details.upiId, "sam@okhdfc"); // dealer always reads OWN
    assert.equal((await A.getDealerPaymentDetails(dB, {})).details, null);
    assert.equal((await A.getDealerPaymentDetails(adm, { dealerId: "dA" })).details.accountName, "Sam");
    assert.equal(await code(A.getDealerPaymentDetails(cust, { dealerId: "dA" })), "permission-denied");
    assert.equal([...db.store.keys()].filter((p) => p.startsWith("admin_notifications/")).length, 1);
  });
  await t("no payout-to-dealer function exists any more", () => {
    const A = mk(seedFlow());
    assert.deepEqual(Object.keys(A).sort(), ["createCommissionOrder", "getDealerPaymentDetails", "getPlatformPaymentDetails", "recordCommissionReceived", "saveDealerPaymentDetails", "savePlatformPaymentDetails", "verifyCommissionPayment"]);
  });
  console.log(`\nALL ${n} STUB TESTS PASSED`);
})().catch((e) => { console.error("FAILED:", e); process.exit(1); });