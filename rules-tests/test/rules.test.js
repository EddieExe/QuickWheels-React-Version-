// QuickWheels rules tests (Firestore + Storage), run on the Firebase emulator.
// Every case says who tries what, and whether it must be ALLOWED or BLOCKED.
const fs = require("fs");
const path = require("path");
const { describe, it, before, beforeEach, after } = require("node:test");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, addDoc, serverTimestamp,
} = require("firebase/firestore");
const { ref, uploadBytes, getBytes } = require("firebase/storage");

const PROJECT = "demo-quickwheels";
const root = path.join(__dirname, "..");
let env;

// uid + email of every pretend person
const PEOPLE = {
  cust:     ["cust1", "cust@t.com"],      // customer who booked with dealer A
  cust2:    ["cust2", "cust2@t.com"],     // another customer, booked with dealer B
  stranger: ["str1", "stranger@t.com"],   // signed in, has a plain profile, no bookings
  newbie:   ["new1", "newbie@t.com"],     // signed in, has NO profile yet (just signing up)
  dealerA:  ["dA", "dealerA@t.com"],
  dealerU:  ["dU", "dealerU@t.com"],      // approved dealer whose documents are NOT verified yet
  dealerB:  ["dB", "dealerB@t.com"],
  dealerP:  ["dP", "dealerP@t.com"],      // dealer who is still PENDING approval
  dealerS:  ["dS", "dealerS@t.com"],      // dealer who was SUSPENDED
  dealerQ:  ["dQ", "dealerQ@t.com"],      // approved dealer AFTER the privacy switch: the public record has NO owner email
  newq:     ["nq1", "newq@t.com"],        // signing up as a dealer; owner email only in the private profile
  newr:     ["nr1", "newr@t.com"],        // signing up as a dealer; owner email still in the public record (not cleaned yet)
  newx:     ["nx1", "newx@t.com"],        // signing up, tries to claim somebody else's dealer record
  admin:    ["adm", "admin@t.com"],       // isAdmin on profile, NO admins document (like your real setup)
};
const ctx = (who) =>
  who === "anon" ? env.unauthenticatedContext() : env.authenticatedContext(PEOPLE[who][0], { email: PEOPLE[who][1] });

const BK = { carId: "c1", status: "confirmed", total: 100, pickupDate: "2026-12-01", dropoffDate: "2026-12-03" };
// unique file name for every upload test, so files left over from an earlier test can never get in the way
const u = (dir, ext) => `${dir}f_${Date.now()}_${Math.floor(Math.random() * 1e6)}.${ext}`;
const IMG = { contentType: "image/jpeg" };
const BYTES = new Uint8Array([1, 2, 3]);
const P1 = "private/bookings/b1/pickup/p1.jpg";

async function seed() {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    const put = (p, d) => setDoc(doc(db, p), d);
    await Promise.all([
      put("users/cust@t.com", { name: "Cust" }),
      put("users/cust2@t.com", { name: "Cust2" }),
      put("users/stranger@t.com", { name: "Stranger" }),
      put("users/dealerA@t.com", { isDealer: true, dealerStatus: "approved", dealerId: "dealerA" }),
      put("users/dealerU@t.com", { isDealer: true, dealerStatus: "approved", dealerId: "dealerU" }),
      put("users/dealerB@t.com", { isDealer: true, dealerStatus: "approved", dealerId: "dealerB" }),
      put("users/dealerP@t.com", { isDealer: true, dealerStatus: "pending", dealerId: "dealerP" }),
      put("users/dealerS@t.com", { isDealer: true, dealerStatus: "suspended", dealerId: "dealerS" }),
      put("dealers/dealerP/private/profile", { ownerName: "P", adminActionReason: "documents incomplete" }),
      put("dealers/dealerS/private/profile", { ownerName: "S", adminActionReason: "late payments" }),
      put("users/admin@t.com", { isAdmin: true }),
      put("dealers/dealerA", { ownerEmail: "dealerA@t.com", status: "approved", commissionRate: 0.1, businessName: "A", verificationStatus: "verified", rating: 4, totalRevenue: 10, totalBookings: 2 }),
      put("dealers/dealerU", { ownerEmail: "dealerU@t.com", status: "approved", commissionRate: 0.1, businessName: "U", verificationStatus: "under_verification" }),
      put("dealers/dealerB", { ownerEmail: "dealerB@t.com", status: "approved", commissionRate: 0.1, businessName: "B", verificationStatus: "verified" }),
      put("dealers/dealerA/cars/car1", { name: "Car" }),
      put("dealerCustomers/dealerA_cust@t.com", { dealerId: "dealerA" }),
      put("dealerCustomers/dealerB_cust2@t.com", { dealerId: "dealerB" }),
      put("bookings/b1", { ...BK, userId: "cust1", dealerId: "dealerA", userEmail: "cust@t.com" }),
      put("bookings/b2", { ...BK, userId: "cust2", dealerId: "dealerB", userEmail: "cust2@t.com" }),
      put("bookings/b3", { ...BK, status: "completed", userId: "cust1", dealerId: "dealerA", userEmail: "cust@t.com" }),
      put("bookings/b1/inspections/i1", { note: "x" }),
      put("notifications/n1", { userId: "cust1" }),
      put("dealer_notifications/dn1", { dealerId: "dealerA", bookingId: "b1" }),
      put("receipts/r1", { userId: "cust1", dealerId: "dealerA" }),
      put("extensionRequests/e1", { customerId: "cust1", dealerId: "dealerA" }),
      put("assistance_requests/a1", { userId: "cust1", dealerId: "dealerA" }),
      put("assistance_requests/a2", { userId: "cust1", dealerId: "dealerA", isSos: true, status: "active" }),
      put("roadside_prices/dealerA", { dealerId: "dealerA", approved: { flat_tire: { price: 800 } }, pendingStatus: "approved" }),
      put("emergency_events/ev1", { userId: "cust1", status: "active" }),
      put("emergency_contacts/cust1", { phone: "1" }),
      put("payments/p1", { userId: "cust1", dealerId: "dealerA", bookingDocId: "b1", grossAmount: 100, status: "pending", paidAmount: 0 }),
      put("commissions/cm1", { dealerId: "dealerA" }),
      put("platform_settings/payment", { upiId: "qw@bank" }),
      put("dealers/dealerA/private/payout", { upiId: "a@bank" }),
      put("dealers/dealerA/private/payment", { upiId: "a@bank" }),
      put("dealers/dealerA/private/razorpay", { keyId: "rzp_test_x", mode: "test" }),
      put("users/dealerQ@t.com", { isDealer: true, dealerStatus: "approved", dealerId: "dealerQ" }),
      put("dealers/dealerQ", { status: "approved", businessName: "Q", verificationStatus: "verified" }), // no ownerEmail, like a real record now
      put("dealers/dealerQ/private/profile", { ownerEmail: "dealerQ@t.com", ownerName: "Q" }),
      put("dealers/newq1", { status: "pending", businessName: "NQ" }),
      put("dealers/newq1/private/profile", { ownerEmail: "newq@t.com" }),
      put("dealers/newr1", { status: "pending", businessName: "NR", ownerEmail: "newr@t.com" }),
      put("dealers/orphan1", { status: "pending", businessName: "Orphan" }), // no owner email anywhere
      put("system_status/scheduler", { bookingsChecked: 5, failures: 0 }),
      put("push_tokens/pt1", { token: "tok_secret_value_000000000000", uid: "cust1", email: "cust@t.com", isAdmin: false, dealerId: null }),
      put("data_exports/exp1", { uid: "cust1", email: "cust@t.com", path: "data-exports/cust1/exp1.json" }),
      put("notification_prefs/cust1", { customer: { cats: { booking: true, trips: true, payments: true, other: true }, quiet: { on: true, from: "22:00", to: "07:00" } } }),
      put("admin_notifications/an1", { type: "dealer_document", title: "Document uploaded", message: "Sam uploaded a document", read: false }),
      put("admin_notifications/an2", { type: "commission_paid", title: "Commission received", message: "paid", read: false }),
      put("dealers/dealerA/private/documents", { gst_certificate: { fileName: "gst.jpg", uploadedBy: "a@t.com", verifiedBy: "admin@t.com" } }),
      put("dealers/dealerA/private/profile", { ownerEmail: "a@t.com", ownerName: "A", commissionRate: 0.1 }),
      put("counters/commission_2026", { last: 1 }),
      put("payouts/po1", { dealerId: "dealerA" }),
      put("penalties/pn1", { userId: "cust1", dealerId: "dealerA", bookingDocId: "b1", status: "pending", penaltyAmount: 10 }),
      put("reviews/rv1", { userId: "cust1" }),
      put("system_logs/s1", { msg: "x" }),
      put("admin_audit_logs/al1", { action: "x" }),
      put("email_queue/q1", { type: "x" }),
    ]);
    const st = c.storage();
    await uploadBytes(ref(st, P1), BYTES, IMG);
    await uploadBytes(ref(st, "profile-images/pic.jpg"), BYTES, IMG);
    await uploadBytes(ref(st, "dealers/dealerA/documents/gst.pdf"), BYTES, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "dealers/dealerQ/documents/gst.pdf"), BYTES, { contentType: "application/pdf" });
    await uploadBytes(ref(st, "dealers/dealerA/commission-proofs/cm1_proof.jpg"), BYTES, IMG);
  });
}

// ── case tables ──
const cases = [];
const fcase = (who, expect, name, fn) => cases.push({ kind: "db", who, expect, name, fn });
const scase = (who, expect, name, fn) => cases.push({ kind: "storage", who, expect, name, fn });
const D = (db, p) => doc(db, p);
const newBooking = (uid, extra = {}) => ({
  userId: uid, dealerId: "dealerA", carId: "c1", status: "pending_approval", total: 100,
  pickupDate: "2026-12-01", dropoffDate: "2026-12-03", ...extra,
});

// ═════ USERS ═════
fcase("cust", "allow", "USERS: read own profile", (db) => getDoc(D(db, "users/cust@t.com")));
fcase("cust", "deny", "USERS: read another customer's profile", (db) => getDoc(D(db, "users/cust2@t.com")));
fcase("stranger", "deny", "USERS: read a customer's profile", (db) => getDoc(D(db, "users/cust@t.com")));
fcase("dealerA", "allow", "USERS: read profile of own customer", (db) => getDoc(D(db, "users/cust@t.com")));
fcase("dealerB", "deny", "USERS: read profile of another dealer's customer", (db) => getDoc(D(db, "users/cust@t.com")));
fcase("dealerA", "deny", "USERS: read profile of someone who never booked with them", (db) => getDoc(D(db, "users/cust2@t.com")));
fcase("admin", "allow", "USERS: read any profile", (db) => getDoc(D(db, "users/cust2@t.com")));
fcase("cust", "deny", "USERS: make self admin", (db) => updateDoc(D(db, "users/cust@t.com"), { isAdmin: true }));
fcase("cust", "deny", "USERS: make self dealer", (db) => updateDoc(D(db, "users/cust@t.com"), { isDealer: true }));
fcase("cust", "allow", "USERS: change own phone", (db) => updateDoc(D(db, "users/cust@t.com"), { phone: "999" }));
fcase("cust", "deny", "USERS: edit another person's profile", (db) => updateDoc(D(db, "users/cust2@t.com"), { phone: "1" }));
fcase("newbie", "deny", "USERS: sign up as admin", (db) => setDoc(D(db, "users/newbie@t.com"), { isAdmin: true }));
fcase("newbie", "allow", "USERS: sign up normally", (db) => setDoc(D(db, "users/newbie@t.com"), { name: "New" }));
fcase("newbie", "deny", "USERS: sign up as already-approved dealer", (db) =>
  setDoc(D(db, "users/newbie@t.com"), { isDealer: true, dealerStatus: "approved" }));
fcase("newbie", "deny", "USERS: create a profile for another email", (db) => setDoc(D(db, "users/other@t.com"), { name: "x" }));

// ═════ DEALERS + CARS ═════
fcase("anon", "allow", "DEALERS: public read of a dealer (not signed in)", (db) => getDoc(D(db, "dealers/dealerA")));
fcase("dealerA", "allow", "DEALERS: change own phone", (db) => updateDoc(D(db, "dealers/dealerA"), { phone: "1" }));
fcase("dealerA", "deny", "DEALERS: change own commission", (db) => updateDoc(D(db, "dealers/dealerA"), { commissionRate: 0.01 }));
fcase("dealerA", "deny", "DEALERS: change own approval status", (db) => updateDoc(D(db, "dealers/dealerA"), { status: "suspended" }));
fcase("dealerA", "deny", "DEALERS: edit another dealer", (db) => updateDoc(D(db, "dealers/dealerB"), { phone: "1" }));
fcase("cust", "deny", "DEALERS: customer edits a dealer", (db) => updateDoc(D(db, "dealers/dealerA"), { phone: "1" }));
fcase("admin", "allow", "DEALERS: admin changes a dealer's commission", (db) => updateDoc(D(db, "dealers/dealerA"), { commissionRate: 0.12 }));
fcase("dealerA", "allow", "CARS: add a car to own dealership", (db) => setDoc(D(db, "dealers/dealerA/cars/car9"), { name: "x" }));
fcase("dealerA", "deny", "CARS: add a car to another dealership", (db) => setDoc(D(db, "dealers/dealerB/cars/car9"), { name: "x" }));
fcase("cust", "deny", "CARS: customer adds a car", (db) => setDoc(D(db, "dealers/dealerA/cars/car9"), { name: "x" }));
fcase("anon", "allow", "CARS: public read of cars", (db) => getDocs(collection(db, "dealers/dealerA/cars")));
fcase("newbie", "deny", "DEALERS: create dealer with a commission rate", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", commissionRate: 0.01, ownerEmail: "newbie@t.com" }));
fcase("newbie", "allow", "DEALERS: create dealer as pending", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", ownerEmail: "newbie@t.com" }));

// ═════ BOOKINGS ═════
fcase("cust", "allow", "BOOKINGS: read own booking", (db) => getDoc(D(db, "bookings/b1")));
fcase("cust", "deny", "BOOKINGS: read another customer's booking", (db) => getDoc(D(db, "bookings/b2")));
fcase("stranger", "deny", "BOOKINGS: stranger reads a booking", (db) => getDoc(D(db, "bookings/b1")));
fcase("dealerA", "allow", "BOOKINGS: read own dealership's booking", (db) => getDoc(D(db, "bookings/b1")));
fcase("dealerA", "deny", "BOOKINGS: read another dealership's booking", (db) => getDoc(D(db, "bookings/b2")));
fcase("dealerB", "deny", "BOOKINGS: dealer B reads dealer A's booking", (db) => getDoc(D(db, "bookings/b1")));
fcase("cust", "allow", "BOOKINGS: list own bookings", (db) => getDocs(query(collection(db, "bookings"), where("userId", "==", "cust1"))));
fcase("cust", "deny", "BOOKINGS: list ALL bookings", (db) => getDocs(collection(db, "bookings")));
fcase("dealerA", "allow", "BOOKINGS: list own dealership's bookings", (db) => getDocs(query(collection(db, "bookings"), where("dealerId", "==", "dealerA"))));
fcase("dealerA", "deny", "BOOKINGS: list another dealership's bookings", (db) => getDocs(query(collection(db, "bookings"), where("dealerId", "==", "dealerB"))));
fcase("admin", "allow", "BOOKINGS: admin lists all bookings", (db) => getDocs(collection(db, "bookings")));
fcase("cust", "allow", "BOOKINGS: create own booking", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust1")));
fcase("cust", "deny", "BOOKINGS: create booking for someone else", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust2")));
fcase("cust", "deny", "BOOKINGS: create booking already 'confirmed'", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust1", { status: "confirmed" })));
fcase("cust", "deny", "BOOKINGS: create booking pre-marked inspected", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust1", { pickupInspected: true })));
fcase("cust", "allow", "BOOKINGS: customer cancels own booking", (db) => updateDoc(D(db, "bookings/b1"), { status: "cancelled", cancelledBy: "customer" }));
fcase("cust", "deny", "BOOKINGS: customer labels own cancel as 'dealer'", (db) => updateDoc(D(db, "bookings/b1"), { status: "cancelled", cancelledBy: "dealer" }));
fcase("cust", "deny", "BOOKINGS: customer labels own cancel as 'admin'", (db) => updateDoc(D(db, "bookings/b1"), { status: "cancelled", cancelledBy: "admin" }));
fcase("cust", "deny", "BOOKINGS: customer changes the price", (db) => updateDoc(D(db, "bookings/b1"), { total: 1 }));
fcase("cust", "deny", "BOOKINGS: customer changes the dates", (db) => updateDoc(D(db, "bookings/b1"), { dropoffDate: "2026-12-30" }));
fcase("cust", "deny", "BOOKINGS: customer sets status to completed", (db) => updateDoc(D(db, "bookings/b1"), { status: "completed" }));
fcase("cust", "deny", "BOOKINGS: customer marks online payment", (db) => updateDoc(D(db, "bookings/b1"), { onlinePaid: true }));
fcase("cust2", "deny", "BOOKINGS: another customer cancels my booking", (db) => updateDoc(D(db, "bookings/b1"), { status: "cancelled" }));
fcase("dealerA", "allow", "BOOKINGS: dealer updates own booking", (db) => updateDoc(D(db, "bookings/b1"), { dealerNote: "x" }));
fcase("dealerB", "deny", "BOOKINGS: dealer B updates dealer A's booking", (db) => updateDoc(D(db, "bookings/b1"), { dealerNote: "x" }));
fcase("admin", "allow", "BOOKINGS: admin cancels a booking", (db) => updateDoc(D(db, "bookings/b1"), { status: "cancelled", cancelledBy: "admin" }));
fcase("admin", "allow", "BOOKINGS: admin deletes a booking", (db) => deleteDoc(D(db, "bookings/b1")));
fcase("dealerA", "deny", "BOOKINGS: dealer deletes a booking", (db) => deleteDoc(D(db, "bookings/b1")));
fcase("cust", "deny", "BOOKINGS: customer deletes a booking", (db) => deleteDoc(D(db, "bookings/b1")));
fcase("cust", "allow", "INSPECTIONS: customer reads own report", (db) => getDoc(D(db, "bookings/b1/inspections/i1")));
fcase("cust2", "deny", "INSPECTIONS: another customer reads the report", (db) => getDoc(D(db, "bookings/b1/inspections/i1")));
fcase("dealerA", "allow", "INSPECTIONS: dealer reads own report", (db) => getDoc(D(db, "bookings/b1/inspections/i1")));
fcase("dealerB", "deny", "INSPECTIONS: other dealer reads the report", (db) => getDoc(D(db, "bookings/b1/inspections/i1")));
fcase("dealerA", "allow", "INSPECTIONS: dealer writes a report", (db) => setDoc(D(db, "bookings/b1/inspections/i2"), { note: "y" }));
fcase("dealerB", "deny", "INSPECTIONS: other dealer writes a report", (db) => setDoc(D(db, "bookings/b1/inspections/i2"), { note: "y" }));
fcase("cust", "deny", "INSPECTIONS: customer writes a report", (db) => setDoc(D(db, "bookings/b1/inspections/i2"), { note: "y" }));

// ═════ AVAILABILITY ═════
const avail = (uid) => ({ carId: "c1", dealerId: "dealerA", userId: uid, pickupDate: "2026-12-01", dropoffDate: "2026-12-03", status: "pending_approval" });
fcase("stranger", "allow", "AVAILABILITY: signed-in user lists it", (db) => getDocs(collection(db, "bookingAvailability")));
fcase("anon", "deny", "AVAILABILITY: not signed in lists it", (db) => getDocs(collection(db, "bookingAvailability")));
fcase("cust", "allow", "AVAILABILITY: create own record", (db) => setDoc(D(db, "bookingAvailability/av9"), avail("cust1")));
fcase("cust", "deny", "AVAILABILITY: create record in someone else's name", (db) => setDoc(D(db, "bookingAvailability/av9"), avail("cust2")));

// ═════ MONEY LEDGER ═════
const pay = (gross) => ({ userId: "cust1", dealerId: "dealerA", bookingDocId: "b1", grossAmount: gross, status: "pending", paidAmount: 0 });
fcase("cust", "allow", "PAYMENTS: read own payment", (db) => getDoc(D(db, "payments/p1")));
fcase("cust2", "deny", "PAYMENTS: another customer reads it", (db) => getDoc(D(db, "payments/p1")));
fcase("dealerA", "allow", "PAYMENTS: own dealer reads it", (db) => getDoc(D(db, "payments/p1")));
fcase("dealerB", "deny", "PAYMENTS: other dealer reads it", (db) => getDoc(D(db, "payments/p1")));
fcase("cust", "deny", "PAYMENTS: create with the wrong amount", (db) => setDoc(D(db, "payments/p9"), pay(1)));
fcase("cust", "allow", "PAYMENTS: create with the right amount", (db) => setDoc(D(db, "payments/p9"), pay(100)));
fcase("cust", "deny", "PAYMENTS: customer marks a payment paid", (db) => updateDoc(D(db, "payments/p1"), { status: "paid" }));
fcase("admin", "allow", "PAYMENTS: admin marks a payment paid", (db) => updateDoc(D(db, "payments/p1"), { status: "paid" }));
fcase("dealerA", "allow", "COMMISSIONS: own dealer reads", (db) => getDoc(D(db, "commissions/cm1")));
fcase("dealerB", "deny", "COMMISSIONS: other dealer reads", (db) => getDoc(D(db, "commissions/cm1")));
fcase("cust", "deny", "COMMISSIONS: customer reads", (db) => getDoc(D(db, "commissions/cm1")));
fcase("admin", "allow", "COMMISSIONS: admin reads", (db) => getDoc(D(db, "commissions/cm1")));
fcase("dealerA", "allow", "PAYOUTS: own dealer reads", (db) => getDoc(D(db, "payouts/po1")));
fcase("dealerB", "deny", "PAYOUTS: other dealer reads", (db) => getDoc(D(db, "payouts/po1")));
fcase("dealerA", "deny", "PAYOUTS: dealer writes", (db) => updateDoc(D(db, "payouts/po1"), { amount: 1 }));
fcase("admin", "allow", "PAYOUTS: admin writes", (db) => updateDoc(D(db, "payouts/po1"), { amount: 1 }));
fcase("cust", "allow", "PENALTIES: customer reads own", (db) => getDoc(D(db, "penalties/pn1")));
fcase("cust2", "deny", "PENALTIES: another customer reads", (db) => getDoc(D(db, "penalties/pn1")));
fcase("dealerA", "allow", "PENALTIES: dealer changes the amount of a pending one", (db) => updateDoc(D(db, "penalties/pn1"), { penaltyAmount: 5 }));
fcase("dealerA", "deny", "PENALTIES: dealer settles a penalty", (db) => updateDoc(D(db, "penalties/pn1"), { status: "settled" }));
fcase("cust", "deny", "PENALTIES: customer changes a penalty", (db) => updateDoc(D(db, "penalties/pn1"), { penaltyAmount: 0 }));
fcase("cust2", "deny", "PENALTIES: another customer creates a penalty on my booking", (db) =>
  setDoc(D(db, "penalties/pn9"), { bookingDocId: "b1", userId: "cust1", dealerId: "dealerA", status: "pending" }));
fcase("cust", "allow", "RECEIPTS: customer reads own", (db) => getDoc(D(db, "receipts/r1")));
fcase("cust2", "deny", "RECEIPTS: another customer reads", (db) => getDoc(D(db, "receipts/r1")));
fcase("dealerA", "allow", "RECEIPTS: own dealer reads", (db) => getDoc(D(db, "receipts/r1")));
fcase("dealerB", "deny", "RECEIPTS: other dealer reads", (db) => getDoc(D(db, "receipts/r1")));
fcase("admin", "deny", "RECEIPTS: even admin cannot write from browser", (db) => setDoc(D(db, "receipts/r9"), { userId: "cust1" }));
fcase("cust", "deny", "RECEIPTS: customer writes a receipt", (db) => setDoc(D(db, "receipts/r9"), { userId: "cust1" }));

// ═════ NOTIFICATIONS ═════
fcase("cust", "allow", "NOTIFICATIONS: read own", (db) => getDoc(D(db, "notifications/n1")));
fcase("cust2", "deny", "NOTIFICATIONS: read someone else's", (db) => getDoc(D(db, "notifications/n1")));
fcase("cust2", "deny", "NOTIFICATIONS: edit someone else's", (db) => updateDoc(D(db, "notifications/n1"), { read: true }));
fcase("cust", "allow", "NOTIFICATIONS: put one in own inbox", (db) => setDoc(D(db, "notifications/n9"), { userId: "cust1" }));
fcase("cust", "deny", "NOTIFICATIONS: put one in a stranger's inbox", (db) => setDoc(D(db, "notifications/n9"), { userId: "cust2" }));
fcase("dealerA", "allow", "NOTIFICATIONS: dealer notifies own booking's customer", (db) => setDoc(D(db, "notifications/n9"), { userId: "cust1", bookingId: "b1" }));
fcase("dealerB", "deny", "NOTIFICATIONS: other dealer notifies that customer", (db) => setDoc(D(db, "notifications/n9"), { userId: "cust1", bookingId: "b1" }));
fcase("dealerA", "allow", "DEALER NOTICES: read own", (db) => getDoc(D(db, "dealer_notifications/dn1")));
fcase("dealerB", "deny", "DEALER NOTICES: read another dealer's", (db) => getDoc(D(db, "dealer_notifications/dn1")));
fcase("dealerA", "allow", "DEALER NOTICES: list own", (db) => getDocs(query(collection(db, "dealer_notifications"), where("dealerId", "==", "dealerA"))));
fcase("dealerB", "deny", "DEALER NOTICES: list another dealer's", (db) => getDocs(query(collection(db, "dealer_notifications"), where("dealerId", "==", "dealerA"))));
fcase("cust", "allow", "DEALER NOTICES: customer notifies the dealer of own booking", (db) => setDoc(D(db, "dealer_notifications/dn9"), { bookingId: "b1", dealerId: "dealerA" }));
fcase("cust2", "deny", "DEALER NOTICES: customer notifies about someone else's booking", (db) => setDoc(D(db, "dealer_notifications/dn9"), { bookingId: "b1", dealerId: "dealerA" }));
fcase("cust", "deny", "DEALER NOTICES: customer addresses the wrong dealer", (db) => setDoc(D(db, "dealer_notifications/dn9"), { bookingId: "b1", dealerId: "dealerB" }));

// ═════ EXTENSIONS, SOS, ASSISTANCE, REVIEWS ═════
fcase("cust", "allow", "EXTENSIONS: customer reads own", (db) => getDoc(D(db, "extensionRequests/e1")));
fcase("cust2", "deny", "EXTENSIONS: another customer reads", (db) => getDoc(D(db, "extensionRequests/e1")));
fcase("dealerA", "allow", "EXTENSIONS: own dealer reads", (db) => getDoc(D(db, "extensionRequests/e1")));
fcase("dealerB", "deny", "EXTENSIONS: other dealer reads", (db) => getDoc(D(db, "extensionRequests/e1")));
fcase("cust", "deny", "EXTENSIONS: customer creates one", (db) => setDoc(D(db, "extensionRequests/e9"), { customerId: "cust1", dealerId: "dealerA" }));
fcase("dealerA", "deny", "EXTENSIONS: dealer approves one directly", (db) => updateDoc(D(db, "extensionRequests/e1"), { status: "approved" }));
const assist = (uid, dealerId) => ({ userId: uid, dealerId, bookingInfo: { bookingDocId: "b1" } });
fcase("cust", "allow", "ASSISTANCE: customer asks for help on own booking", (db) => setDoc(D(db, "assistance_requests/a9"), assist("cust1", "dealerA")));
fcase("cust", "deny", "ASSISTANCE: wrong dealer on the request", (db) => setDoc(D(db, "assistance_requests/a9"), assist("cust1", "dealerB")));
fcase("cust2", "deny", "ASSISTANCE: help request on someone else's booking", (db) => setDoc(D(db, "assistance_requests/a9"), assist("cust2", "dealerA")));
fcase("cust", "allow", "ASSISTANCE: customer reads own", (db) => getDoc(D(db, "assistance_requests/a1")));
fcase("cust2", "deny", "ASSISTANCE: another customer reads", (db) => getDoc(D(db, "assistance_requests/a1")));
fcase("dealerA", "allow", "ASSISTANCE: own dealer reads", (db) => getDoc(D(db, "assistance_requests/a1")));
fcase("dealerB", "deny", "ASSISTANCE: other dealer reads", (db) => getDoc(D(db, "assistance_requests/a1")));
fcase("cust", "deny", "ROADSIDE: customer writes roadside charges on own booking", (db) => updateDoc(D(db, "bookings/b1"), { roadsideCharges: { total: 0, items: [] } }));
fcase("cust", "allow", "ROADSIDE: customer cancels own request", (db) => updateDoc(D(db, "assistance_requests/a1"), { status: "cancelled" }));
fcase("cust", "allow", "ROADSIDE: customer accepts the dealer's price offer", (db) => updateDoc(D(db, "assistance_requests/a1"), { offerResponse: { decision: "accepted" } }));
fcase("cust", "allow", "ROADSIDE: customer answers the final charges", (db) => updateDoc(D(db, "assistance_requests/a1"), { chargesResponse: { decision: "disputed", reason: "Too much" } }));
fcase("cust", "deny", "ROADSIDE: customer marks own request completed", (db) => updateDoc(D(db, "assistance_requests/a1"), { status: "completed" }));
fcase("cust", "deny", "ROADSIDE: customer edits the charges", (db) => updateDoc(D(db, "assistance_requests/a1"), { charges: { total: 0, status: "accepted" } }));
fcase("cust", "deny", "ROADSIDE: customer edits the offer price", (db) => updateDoc(D(db, "assistance_requests/a1"), { offer: { total: 1 } }));
fcase("cust", "deny", "ROADSIDE: customer edits the agreed price", (db) => updateDoc(D(db, "assistance_requests/a1"), { agreed: { total: 0 } }));
fcase("cust2", "deny", "ROADSIDE: another customer answers the request", (db) => updateDoc(D(db, "assistance_requests/a1"), { offerResponse: { decision: "accepted" } }));
fcase("dealerA", "allow", "ROADSIDE: dealer sends an offer and charges", (db) => updateDoc(D(db, "assistance_requests/a1"), { offer: { status: "waiting_customer", total: 1500 }, charges: { total: 800, status: "waiting_customer" } }));
fcase("dealerB", "deny", "ROADSIDE: another dealer sends an offer", (db) => updateDoc(D(db, "assistance_requests/a1"), { offer: { status: "waiting_customer", total: 1 } }));
fcase("cust", "allow", "SOS: customer still updates own SOS freely", (db) => updateDoc(D(db, "assistance_requests/a2"), { lastLocation: { lat: 1, lng: 2 } }));
const RP = (id, pending, extra = {}) => ({ dealerId: id, pendingStatus: "pending", pending, ...extra });
const OKP = { flat_tire: { price: 800 }, towing: { price: 1500, perKm: 60, freeKm: 10 } };
fcase("dealerB", "allow", "ROADSIDE PRICES: dealer creates own new price list (pending)", (db) => setDoc(D(db, "roadside_prices/dealerB"), RP("dealerB", OKP)));
fcase("dealerB", "deny", "ROADSIDE PRICES: dealer tries to create it already approved", (db) => setDoc(D(db, "roadside_prices/dealerB"), RP("dealerB", OKP, { approved: OKP })));
fcase("dealerA", "deny", "ROADSIDE PRICES: dealer writes another dealer's list", (db) => setDoc(D(db, "roadside_prices/dealerB"), RP("dealerA", OKP)));
fcase("dealerA", "allow", "ROADSIDE PRICES: dealer sends new prices for approval (existing list)", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", OKP), { merge: true }));
fcase("dealerA", "deny", "ROADSIDE PRICES: dealer changes the approved prices", (db) => updateDoc(D(db, "roadside_prices/dealerA"), { approved: { flat_tire: { price: 49000 } } }));
fcase("dealerA", "deny", "ROADSIDE PRICES: dealer approves own prices", (db) => updateDoc(D(db, "roadside_prices/dealerA"), { pendingStatus: "approved", pending: OKP }));
fcase("dealerA", "deny", "ROADSIDE PRICES: price too high", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", { flat_tire: { price: 60000 } }), { merge: true }));
fcase("dealerA", "deny", "ROADSIDE PRICES: negative price", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", { flat_tire: { price: -5 } }), { merge: true }));
fcase("dealerA", "deny", "ROADSIDE PRICES: unknown service name", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", { teleport: { price: 5 } }), { merge: true }));
fcase("dealerA", "deny", "ROADSIDE PRICES: empty price list", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", {}), { merge: true }));
fcase("dealerA", "deny", "ROADSIDE PRICES: dealer deletes the list", (db) => deleteDoc(D(db, "roadside_prices/dealerA")));
fcase("dealerP", "deny", "ROADSIDE PRICES: dealer still pending approval writes prices", (db) => setDoc(D(db, "roadside_prices/dP"), RP("dP", OKP)));
fcase("cust", "deny", "ROADSIDE PRICES: customer writes prices", (db) => setDoc(D(db, "roadside_prices/dealerA"), RP("dealerA", OKP), { merge: true }));
fcase("cust", "allow", "ROADSIDE PRICES: customer reads prices", (db) => getDoc(D(db, "roadside_prices/dealerA")));
fcase("anon", "deny", "ROADSIDE PRICES: signed-out person reads prices", (db) => getDoc(D(db, "roadside_prices/dealerA")));
fcase("admin", "allow", "ROADSIDE PRICES: admin approves prices", (db) => updateDoc(D(db, "roadside_prices/dealerA"), { approved: OKP, pendingStatus: "approved" }));
fcase("cust", "allow", "SOS: create own active SOS", (db) => setDoc(D(db, "emergency_events/ev9"), { userId: "cust1", status: "active" }));
fcase("cust", "deny", "SOS: create SOS for someone else", (db) => setDoc(D(db, "emergency_events/ev9"), { userId: "cust2", status: "active" }));
fcase("cust", "allow", "SOS: read own", (db) => getDoc(D(db, "emergency_events/ev1")));
fcase("cust2", "deny", "SOS: read someone else's", (db) => getDoc(D(db, "emergency_events/ev1")));
fcase("cust", "deny", "SOS: customer edits an SOS record", (db) => updateDoc(D(db, "emergency_events/ev1"), { status: "resolved" }));
fcase("cust", "allow", "SOS CONTACTS: read own", (db) => getDoc(D(db, "emergency_contacts/cust1")));
fcase("cust2", "deny", "SOS CONTACTS: read someone else's", (db) => getDoc(D(db, "emergency_contacts/cust1")));
const review = (extra = {}) => ({
  bookingId: "QW-1", bookingDocId: "b3", userId: "cust1", userName: "C", carModel: "x",
  dealerId: "dealerA", dealerName: "A", rating: 5, comment: "good", createdAt: serverTimestamp(), ...extra,
});
fcase("cust", "allow", "REVIEWS: review own completed booking", (db) => setDoc(D(db, "reviews/b3"), review()));
fcase("cust", "deny", "REVIEWS: review a booking that is not completed", (db) => setDoc(D(db, "reviews/b1"), review({ bookingDocId: "b1" })));
fcase("cust2", "deny", "REVIEWS: review someone else's booking", (db) => setDoc(D(db, "reviews/b3"), review({ userId: "cust2" })));
fcase("cust", "deny", "REVIEWS: rating 9", (db) => setDoc(D(db, "reviews/b3"), review({ rating: 9 })));
fcase("cust", "deny", "REVIEWS: customer edits a review", (db) => updateDoc(D(db, "reviews/rv1"), { rating: 1 }));
fcase("admin", "allow", "REVIEWS: admin moderates a review", (db) => updateDoc(D(db, "reviews/rv1"), { viewedByAdmin: true }));

// ═════ EMAIL, LOGS, ADMIN-ONLY ═════
const sos = (extra = {}) => ({ type: "emergency_sos", to: "quickwheels.support@gmail.com", userEmail: "cust@t.com", sent: false, ...extra });
fcase("cust", "allow", "EMAIL QUEUE: SOS email to support", (db) => addDoc(collection(db, "email_queue"), sos()));
fcase("cust", "deny", "EMAIL QUEUE: email to a stranger's address", (db) => addDoc(collection(db, "email_queue"), sos({ to: "x@y.com" })));
fcase("cust", "deny", "EMAIL QUEUE: a non-SOS email", (db) => addDoc(collection(db, "email_queue"), sos({ type: "booking_confirmed" })));
fcase("cust", "deny", "EMAIL QUEUE: SOS email in another person's name", (db) => addDoc(collection(db, "email_queue"), sos({ userEmail: "cust2@t.com" })));
fcase("cust", "deny", "EMAIL QUEUE: customer reads the queue", (db) => getDocs(collection(db, "email_queue")));
fcase("admin", "allow", "EMAIL QUEUE: admin reads the queue", (db) => getDocs(collection(db, "email_queue")));
fcase("admin", "allow", "EMAIL LOGS: admin reads", (db) => getDocs(collection(db, "email_logs")));
fcase("cust", "deny", "EMAIL LOGS: customer reads", (db) => getDocs(collection(db, "email_logs")));
fcase("admin", "allow", "SYSTEM LOGS: admin reads", (db) => getDoc(D(db, "system_logs/s1")));
fcase("dealerA", "deny", "SYSTEM LOGS: dealer reads", (db) => getDoc(D(db, "system_logs/s1")));
fcase("cust", "deny", "SYSTEM LOGS: customer reads", (db) => getDoc(D(db, "system_logs/s1")));
fcase("admin", "allow", "AUDIT LOGS: admin reads", (db) => getDoc(D(db, "admin_audit_logs/al1")));
fcase("admin", "allow", "AUDIT LOGS: admin writes an entry", (db) => addDoc(collection(db, "admin_audit_logs"), { action: "y" }));
fcase("dealerA", "deny", "AUDIT LOGS: dealer writes an entry", (db) => addDoc(collection(db, "admin_audit_logs"), { action: "y" }));
fcase("dealerA", "deny", "AUDIT LOGS: dealer reads", (db) => getDoc(D(db, "admin_audit_logs/al1")));
fcase("admin", "allow", "ADMINS: admin writes the admins list", (db) => setDoc(D(db, "admins/x@t.com"), { adminRole: "manager" }));
fcase("cust", "deny", "ADMINS: customer writes the admins list", (db) => setDoc(D(db, "admins/cust@t.com"), { adminRole: "super_admin" }));
fcase("admin", "deny", "EMAIL TEMPLATES: even the admin cannot write a template from the browser (only the server does)", (db) => setDoc(D(db, "email_templates/t1"), { body: "x" }));
fcase("admin", "deny", "EMAIL TEMPLATES: the admin cannot delete a template from the browser", (db) => deleteDoc(D(db, "email_templates/t1")));
fcase("dealerA", "deny", "EMAIL TEMPLATES: a dealer cannot write a template", (db) => setDoc(D(db, "email_templates/t1"), { version: 2, subject: "x" }));
fcase("anon", "deny", "EMAIL TEMPLATES: a signed-out visitor cannot write a template", (db) => setDoc(D(db, "email_templates/t1"), { version: 2, subject: "x" }));
fcase("cust", "deny", "EMAIL TEMPLATES: customer writes", (db) => setDoc(D(db, "email_templates/t1"), { body: "x" }));
fcase("admin", "allow", "DEALER LINKS: admin reads", (db) => getDoc(D(db, "dealerCustomers/dealerA_cust@t.com")));
fcase("dealerA", "deny", "DEALER LINKS: dealer reads", (db) => getDoc(D(db, "dealerCustomers/dealerA_cust@t.com")));
fcase("admin", "deny", "DEALER LINKS: even admin cannot write from browser", (db) => setDoc(D(db, "dealerCustomers/z"), { a: 1 }));
const attempt = (extra = {}) => ({ email: "a@b.com", success: false, ipAddress: "1.1.1.1", userAgent: "x", timestamp: serverTimestamp(), ...extra });
fcase("anon", "allow", "LOGIN ATTEMPTS: log a failed login (not signed in)", (db) => addDoc(collection(db, "admin_login_attempts"), attempt()));
fcase("anon", "deny", "LOGIN ATTEMPTS: log with an extra field", (db) => addDoc(collection(db, "admin_login_attempts"), attempt({ isAdmin: true })));
fcase("cust", "deny", "LOGIN ATTEMPTS: customer reads the log", (db) => getDocs(collection(db, "admin_login_attempts")));


// ═════ DEALER VERIFICATION (documents, flags, new bookings) ═════
fcase("dealerA", "deny", "VERIFY: dealer marks own document verified", (db) => updateDoc(D(db, "dealers/dealerA"), { "documents.gst_certificate.status": "verified" }));
fcase("dealerA", "deny", "VERIFY: dealer writes a whole document record", (db) => updateDoc(D(db, "dealers/dealerA"), { "documents.owner_id": { status: "pending" } }));
fcase("dealerU", "deny", "VERIFY: unverified dealer sets own verificationStatus to verified", (db) => updateDoc(D(db, "dealers/dealerU"), { verificationStatus: "verified" }));
fcase("dealerA", "deny", "VERIFY: verified dealer changes own verificationStatus", (db) => updateDoc(D(db, "dealers/dealerA"), { verificationStatus: "under_verification" }));
fcase("dealerA", "deny", "VERIFY: dealer sets documentsVerified", (db) => updateDoc(D(db, "dealers/dealerA"), { documentsVerified: true }));
fcase("dealerA", "deny", "VERIFY: dealer changes own rating", (db) => updateDoc(D(db, "dealers/dealerA"), { rating: 5 }));
fcase("dealerA", "deny", "VERIFY: dealer changes own totalRevenue", (db) => updateDoc(D(db, "dealers/dealerA"), { totalRevenue: 999999 }));
fcase("dealerA", "allow", "VERIFY: dealer still edits normal fields (logo)", (db) => updateDoc(D(db, "dealers/dealerA"), { logo: "https://x/y.png" }));
fcase("admin", "allow", "VERIFY: admin verifies a document", (db) => updateDoc(D(db, "dealers/dealerA"), { "documents.gst_certificate.status": "verified" }));
fcase("admin", "allow", "VERIFY: admin uploads a document record", (db) => updateDoc(D(db, "dealers/dealerA"), { "documents.owner_id": { status: "pending" } }));
fcase("newbie", "deny", "VERIFY: new dealer record arrives pre-verified", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", ownerEmail: "newbie@t.com", verificationStatus: "verified" }));
fcase("newbie", "deny", "VERIFY: new dealer record arrives with verified documents", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", ownerEmail: "newbie@t.com", documents: { gst_certificate: { status: "verified" } } }));
fcase("newbie", "deny", "VERIFY: new dealer record arrives with a rating", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", ownerEmail: "newbie@t.com", rating: 5 }));
fcase("newbie", "allow", "VERIFY: normal dealer sign-up record (zero rating / revenue)", (db) =>
  setDoc(D(db, "dealers/new1"), { status: "pending", ownerEmail: "newbie@t.com", rating: 0, totalBookings: 0, totalRevenue: 0, isActive: false }));
fcase("cust", "deny", "VERIFY: booking with a dealer that is under verification", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust1", { dealerId: "dealerU" })));
fcase("cust", "allow", "VERIFY: booking with a verified dealer", (db) => setDoc(D(db, "bookings/new1"), newBooking("cust1", { dealerId: "dealerB" })));

// ═════ STORAGE ═════
scase("cust", "allow", "PHOTOS: customer reads own booking photo", (s) => getBytes(ref(s, P1)));
scase("cust2", "deny", "PHOTOS: another customer reads it", (s) => getBytes(ref(s, P1)));
scase("dealerA", "allow", "PHOTOS: own dealer reads it", (s) => getBytes(ref(s, P1)));
scase("dealerB", "deny", "PHOTOS: other dealer reads it", (s) => getBytes(ref(s, P1)));
scase("admin", "allow", "PHOTOS: admin reads it", (s) => getBytes(ref(s, P1)));
scase("anon", "deny", "PHOTOS: not signed in reads it", (s) => getBytes(ref(s, P1)));
scase("dealerA", "allow", "PHOTOS: own dealer uploads a photo", (s) => uploadBytes(ref(s, u("private/bookings/b1/pickup/", "jpg")), BYTES, IMG));
scase("admin", "allow", "PHOTOS: admin uploads a photo", (s) => uploadBytes(ref(s, u("private/bookings/b1/pickup/", "jpg")), BYTES, IMG));
scase("dealerB", "deny", "PHOTOS: other dealer uploads a photo", (s) => uploadBytes(ref(s, u("private/bookings/b1/pickup/", "jpg")), BYTES, IMG));
scase("cust", "deny", "PHOTOS: customer uploads a photo", (s) => uploadBytes(ref(s, u("private/bookings/b1/pickup/", "jpg")), BYTES, IMG));
scase("dealerA", "deny", "PHOTOS: dealer uploads a non-image", (s) => uploadBytes(ref(s, u("private/bookings/b1/pickup/", "txt")), BYTES, { contentType: "text/plain" }));
scase("dealerA", "deny", "PHOTOS: dealer overwrites an existing photo", (s) => uploadBytes(ref(s, P1), BYTES, IMG));
scase("cust", "allow", "ROADSIDE PHOTOS: customer adds a photo of the problem to own booking", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/customer/", "jpg")), BYTES, IMG));
scase("cust2", "deny", "ROADSIDE PHOTOS: another customer adds a photo to someone else's booking", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/customer/", "jpg")), BYTES, IMG));
scase("cust", "deny", "ROADSIDE PHOTOS: customer adds a non-image", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/customer/", "txt")), BYTES, { contentType: "text/plain" }));
scase("cust", "deny", "ROADSIDE PHOTOS: customer writes into the dealer's work photos", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/work/", "jpg")), BYTES, IMG));
scase("dealerA", "allow", "ROADSIDE PHOTOS: own dealer adds work photos", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/work/", "jpg")), BYTES, IMG));
scase("dealerB", "deny", "ROADSIDE PHOTOS: other dealer adds work photos", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/work/", "jpg")), BYTES, IMG));
scase("stranger", "deny", "ROADSIDE PHOTOS: stranger adds a photo", (s) => uploadBytes(ref(s, u("private/bookings/b1/assistance/customer/", "jpg")), BYTES, IMG));
scase("anon", "allow", "PROFILE IMAGES: public read", (s) => getBytes(ref(s, "profile-images/pic.jpg")));
scase("stranger", "allow", "PROFILE IMAGES: signed-in user uploads an image", (s) => uploadBytes(ref(s, u("profile-images/", "jpg")), BYTES, IMG));
scase("stranger", "deny", "PROFILE IMAGES: upload a non-image", (s) => uploadBytes(ref(s, u("profile-images/", "txt")), BYTES, { contentType: "text/plain" }));
scase("stranger", "deny", "OTHER PATHS: upload to a random folder", (s) => uploadBytes(ref(s, "random/x.jpg"), BYTES, IMG));
// Dealer documents (GST certificate etc.): only that dealer's owner and the admin.
scase("stranger", "deny", "DEALER DOCUMENTS: a stranger overwrites a dealer's GST file", (s) =>
  uploadBytes(ref(s, "dealers/dealerA/documents/gst.pdf"), BYTES, { contentType: "application/pdf" }));
scase("cust", "deny", "DEALER DOCUMENTS: a customer uploads into a dealer's documents folder", (s) =>
  uploadBytes(ref(s, "dealers/dealerA/documents/id.pdf"), BYTES, { contentType: "application/pdf" }));

const PDF = { contentType: "application/pdf" };
scase("dealerA", "allow", "DEALER DOCUMENTS: owner uploads own document", (s) => uploadBytes(ref(s, u("dealers/dealerA/documents/", "pdf")), BYTES, PDF));
scase("dealerB", "deny", "DEALER DOCUMENTS: other dealer uploads into dealer A's folder", (s) => uploadBytes(ref(s, u("dealers/dealerA/documents/", "pdf")), BYTES, PDF));
scase("dealerA", "allow", "DEALER DOCUMENTS: owner reads own document", (s) => getBytes(ref(s, "dealers/dealerA/documents/gst.pdf")));
scase("admin", "deny", "DEALER DOCUMENTS: admin uploads a document for a dealer", (s) => uploadBytes(ref(s, u("dealers/dealerA/documents/", "pdf")), BYTES, PDF));
scase("admin", "deny", "DEALER DOCUMENTS: admin replaces a dealer's document", (s) => uploadBytes(ref(s, "dealers/dealerA/documents/gst.pdf"), BYTES, PDF));
scase("admin", "allow", "DEALER DOCUMENTS: admin reads a dealer document", (s) => getBytes(ref(s, "dealers/dealerA/documents/gst.pdf")));
scase("dealerB", "deny", "DEALER DOCUMENTS: other dealer reads dealer A's document", (s) => getBytes(ref(s, "dealers/dealerA/documents/gst.pdf")));
scase("cust", "deny", "DEALER DOCUMENTS: customer reads a dealer document", (s) => getBytes(ref(s, "dealers/dealerA/documents/gst.pdf")));

// ── commission / payout settlement: only the server functions may touch these ──
for (const who of ["admin", "dealerA", "dealerB", "cust", "anon"]) {
  fcase(who, "deny", "SETTLEMENT: read the admin payment details document directly", (db) => getDoc(D(db, "platform_settings/payment")));
  fcase(who, "deny", "SETTLEMENT: write the admin payment details document directly", (db) => setDoc(D(db, "platform_settings/payment"), { upiId: "x@bank" }));
  fcase(who, "deny", "SETTLEMENT: read the commission counter directly", (db) => getDoc(D(db, "counters/commission_2026")));
  fcase(who, "deny", "SETTLEMENT: write the commission counter directly", (db) => setDoc(D(db, "counters/commission_2026"), { last: 99 }));
}
for (const who of ["admin", "dealerA", "dealerB", "cust", "anon"]) {
  fcase(who, "deny", "SETTLEMENT: read a dealer's private payout details directly", (db) => getDoc(D(db, "dealers/dealerA/private/payout")));
  fcase(who, "deny", "SETTLEMENT: write a dealer's private payout details directly", (db) => setDoc(D(db, "dealers/dealerA/private/payout"), { upiId: "x@bank" }));
  fcase(who, "deny", "PAYMENT DETAILS: read a dealer's private payment details directly", (db) => getDoc(D(db, "dealers/dealerA/private/payment")));
  fcase(who, "deny", "PAYMENT DETAILS: write a dealer's private payment details directly", (db) => setDoc(D(db, "dealers/dealerA/private/payment"), { upiId: "x@bank" }));
  fcase(who, "deny", "RAZORPAY KEYS: read a dealer's private Razorpay connection directly", (db) => getDoc(D(db, "dealers/dealerA/private/razorpay")));
  fcase(who, "deny", "RAZORPAY KEYS: write a dealer's private Razorpay connection directly", (db) => setDoc(D(db, "dealers/dealerA/private/razorpay"), { keyId: "rzp_test_evil", mode: "test" }));
}
// ── private document details: only that dealer and the admin read them; only the admin writes them (verify / reject) ──
fcase("admin", "allow", "DOC DETAILS: admin reads a dealer's private document details", (db) => getDoc(D(db, "dealers/dealerA/private/documents")));
fcase("admin", "allow", "DOC DETAILS: admin records a verification there", (db) => setDoc(D(db, "dealers/dealerA/private/documents"), { gst_certificate: { verifiedBy: "admin@t.com" } }, { merge: true }));
fcase("dealerA", "allow", "DOC DETAILS: the dealer reads their OWN private document details", (db) => getDoc(D(db, "dealers/dealerA/private/documents")));
fcase("dealerA", "deny", "DOC DETAILS: the dealer writes their own document details (e.g. fakes who verified)", (db) => setDoc(D(db, "dealers/dealerA/private/documents"), { gst_certificate: { verifiedBy: "me" } }, { merge: true }));
fcase("dealerB", "deny", "DOC DETAILS: another dealer reads dealer A's document details", (db) => getDoc(D(db, "dealers/dealerA/private/documents")));
fcase("cust", "deny", "DOC DETAILS: a customer reads a dealer's document details", (db) => getDoc(D(db, "dealers/dealerA/private/documents")));
fcase("anon", "deny", "DOC DETAILS: a signed-out visitor reads a dealer's document details", (db) => getDoc(D(db, "dealers/dealerA/private/documents")));
fcase("cust", "deny", "DOC DETAILS: a customer writes a dealer's document details", (db) => setDoc(D(db, "dealers/dealerA/private/documents"), { x: 1 }, { merge: true }));

// ── AFTER the privacy switch: the public dealer record has no owner email. Owner checks must not depend on it. ──
scase("dealerQ", "allow", "NO-PUBLIC-EMAIL: dealer uploads a verification document (public record has no owner email)", (s) => uploadBytes(ref(s, u("dealers/dealerQ/documents/", "jpg")), BYTES, IMG));
scase("dealerQ", "allow", "NO-PUBLIC-EMAIL: dealer uploads a PDF document", (s) => uploadBytes(ref(s, u("dealers/dealerQ/documents/", "pdf")), BYTES, PDF));
scase("dealerQ", "allow", "NO-PUBLIC-EMAIL: dealer opens their own document", (s) => getBytes(ref(s, "dealers/dealerQ/documents/gst.pdf")));
scase("dealerQ", "allow", "NO-PUBLIC-EMAIL: dealer uploads a commission screenshot", (s) => uploadBytes(ref(s, u("dealers/dealerQ/commission-proofs/", "jpg")), BYTES, IMG));
scase("admin", "allow", "NO-PUBLIC-EMAIL: admin opens that dealer's document", (s) => getBytes(ref(s, "dealers/dealerQ/documents/gst.pdf")));
scase("dealerA", "deny", "NO-PUBLIC-EMAIL: another dealer uploads into that dealer's folder", (s) => uploadBytes(ref(s, u("dealers/dealerQ/documents/", "jpg")), BYTES, IMG));
scase("dealerA", "deny", "NO-PUBLIC-EMAIL: another dealer opens that dealer's document", (s) => getBytes(ref(s, "dealers/dealerQ/documents/gst.pdf")));
scase("cust", "deny", "NO-PUBLIC-EMAIL: a customer uploads into a dealer's folder", (s) => uploadBytes(ref(s, u("dealers/dealerQ/documents/", "jpg")), BYTES, IMG));
scase("dealerQ", "deny", "NO-PUBLIC-EMAIL: a dealer uploads into ANOTHER dealer's folder", (s) => uploadBytes(ref(s, u("dealers/dealerA/documents/", "jpg")), BYTES, IMG));
fcase("newq", "allow", "SIGNUP: new dealer account for a record whose owner email is only in the PRIVATE profile", (db) => setDoc(D(db, "users/newq@t.com"), { isDealer: true, dealerStatus: "pending", dealerId: "newq1" }));
fcase("newr", "allow", "SIGNUP: new dealer account for a record whose owner email is still in the public record", (db) => setDoc(D(db, "users/newr@t.com"), { isDealer: true, dealerStatus: "pending", dealerId: "newr1" }));
fcase("newx", "deny", "SIGNUP: claim another owner's dealer record (private owner email differs)", (db) => setDoc(D(db, "users/newx@t.com"), { isDealer: true, dealerStatus: "pending", dealerId: "dealerQ" }));
fcase("newx", "deny", "SIGNUP: claim a dealer record that has no owner email anywhere", (db) => setDoc(D(db, "users/newx@t.com"), { isDealer: true, dealerStatus: "pending", dealerId: "orphan1" }));

// ── saved admin notifications: only the admin reads / marks read / clears; only the server creates ──
fcase("admin", "allow", "ADMIN NOTICES: admin reads the saved notifications", (db) => getDoc(D(db, "admin_notifications/an1")));
fcase("admin", "allow", "ADMIN NOTICES: admin marks one as read", (db) => updateDoc(D(db, "admin_notifications/an1"), { read: true }));
fcase("admin", "deny", "ADMIN NOTICES: admin cannot rewrite the message", (db) => updateDoc(D(db, "admin_notifications/an2"), { message: "changed" }));
fcase("admin", "deny", "ADMIN NOTICES: even the admin cannot create one from the browser", (db) => setDoc(D(db, "admin_notifications/forged"), { title: "x", message: "y", read: false }));
fcase("dealerA", "deny", "ADMIN NOTICES: a dealer reads the admin's notifications", (db) => getDoc(D(db, "admin_notifications/an2")));
fcase("dealerA", "deny", "ADMIN NOTICES: a dealer marks an admin notification as read", (db) => updateDoc(D(db, "admin_notifications/an2"), { read: true }));
fcase("cust", "deny", "ADMIN NOTICES: a customer reads the admin's notifications", (db) => getDoc(D(db, "admin_notifications/an2")));
fcase("anon", "deny", "ADMIN NOTICES: a signed-out visitor reads the admin's notifications", (db) => getDoc(D(db, "admin_notifications/an2")));
fcase("cust", "deny", "ADMIN NOTICES: a customer creates an admin notification", (db) => setDoc(D(db, "admin_notifications/forged2"), { title: "x", message: "y", read: false }));
fcase("cust", "deny", "PUSH TOKENS: the owner of a device reads its token", (db) => getDoc(D(db, "push_tokens/pt1")));
fcase("cust", "deny", "PUSH TOKENS: a customer saves a token from the browser", (db) => setDoc(D(db, "push_tokens/forged"), { token: "x", uid: "cust1", isAdmin: true }));
fcase("cust", "deny", "PUSH TOKENS: a customer marks their own token as admin", (db) => updateDoc(D(db, "push_tokens/pt1"), { isAdmin: true }));
fcase("cust", "deny", "PUSH TOKENS: a customer deletes a token", (db) => deleteDoc(D(db, "push_tokens/pt1")));
fcase("cust2", "deny", "PUSH TOKENS: another customer reads someone's token", (db) => getDoc(D(db, "push_tokens/pt1")));
fcase("dealerA", "deny", "PUSH TOKENS: a dealer lists all tokens", (db) => getDocs(collection(db, "push_tokens")));
fcase("admin", "deny", "PUSH TOKENS: even the admin cannot read a token from the browser", (db) => getDoc(D(db, "push_tokens/pt1")));
fcase("admin", "deny", "PUSH TOKENS: even the admin cannot write a token from the browser", (db) => setDoc(D(db, "push_tokens/forged2"), { token: "x", uid: "adm", isAdmin: true }));
fcase("anon", "deny", "PUSH TOKENS: a signed-out visitor reads a token", (db) => getDoc(D(db, "push_tokens/pt1")));
fcase("anon", "deny", "PUSH TOKENS: a signed-out visitor saves a token", (db) => setDoc(D(db, "push_tokens/forged3"), { token: "x" }));
fcase("cust", "deny", "DATA EXPORTS: the owner reads their own download-link record", (db) => getDoc(D(db, "data_exports/exp1")));
fcase("cust", "deny", "DATA EXPORTS: the owner extends their own link", (db) => setDoc(D(db, "data_exports/exp1"), { expiresAt: new Date("2099-01-01") }, { merge: true }));
fcase("cust", "deny", "DATA EXPORTS: a customer creates a link for themselves", (db) => setDoc(D(db, "data_exports/exp2"), { uid: "cust1", path: "data-exports/cust1/x.json" }));
fcase("cust2", "deny", "DATA EXPORTS: another customer reads someone else's link record", (db) => getDoc(D(db, "data_exports/exp1")));
fcase("dealerA", "deny", "DATA EXPORTS: a dealer lists all link records", (db) => getDocs(collection(db, "data_exports")));
fcase("admin", "deny", "DATA EXPORTS: even the admin cannot read a link record from the browser", (db) => getDoc(D(db, "data_exports/exp1")));
fcase("admin", "deny", "DATA EXPORTS: even the admin cannot write a link record from the browser", (db) => setDoc(D(db, "data_exports/exp3"), { uid: "cust1" }));
fcase("anon", "deny", "DATA EXPORTS: a signed-out visitor reads a link record", (db) => getDoc(D(db, "data_exports/exp1")));
fcase("cust", "deny", "NOTIFICATION PREFS: the owner reads their settings record directly", (db) => getDoc(D(db, "notification_prefs/cust1")));
fcase("cust", "deny", "NOTIFICATION PREFS: the owner changes their settings record directly", (db) => setDoc(D(db, "notification_prefs/cust1"), { customer: { quiet: { on: false } } }, { merge: true }));
fcase("cust", "deny", "NOTIFICATION PREFS: a customer creates a record for themselves", (db) => setDoc(D(db, "notification_prefs/cust2"), { customer: { quiet: { on: false } } }));
fcase("cust", "deny", "NOTIFICATION PREFS: a customer deletes their record", (db) => deleteDoc(D(db, "notification_prefs/cust1")));
fcase("cust2", "deny", "NOTIFICATION PREFS: another customer reads someone's settings", (db) => getDoc(D(db, "notification_prefs/cust1")));
fcase("cust2", "deny", "NOTIFICATION PREFS: another customer writes someone's settings", (db) => setDoc(D(db, "notification_prefs/cust1"), { customer: { quiet: { on: false } } }));
fcase("dealerA", "deny", "NOTIFICATION PREFS: a dealer lists all settings records", (db) => getDocs(collection(db, "notification_prefs")));
fcase("admin", "deny", "NOTIFICATION PREFS: even the admin cannot read a settings record from the browser", (db) => getDoc(D(db, "notification_prefs/cust1")));
fcase("admin", "deny", "NOTIFICATION PREFS: even the admin cannot write a settings record from the browser", (db) => setDoc(D(db, "notification_prefs/adm"), { admin: { quiet: { on: true } } }));
fcase("anon", "deny", "NOTIFICATION PREFS: a signed-out visitor reads a settings record", (db) => getDoc(D(db, "notification_prefs/cust1")));
fcase("anon", "deny", "NOTIFICATION PREFS: a signed-out visitor writes a settings record", (db) => setDoc(D(db, "notification_prefs/x"), { customer: {} }));
fcase("admin", "allow", "ADMIN NOTICES: admin clears (deletes) a notification", (db) => deleteDoc(D(db, "admin_notifications/an2")));

// ── server heartbeats on the System Monitor: admin reads, nobody writes from a browser ──
fcase("admin", "allow", "HEARTBEAT: admin reads the scheduler heartbeat", (db) => getDoc(D(db, "system_status/scheduler")));
fcase("admin", "deny", "HEARTBEAT: even the admin cannot write a heartbeat from the browser", (db) => setDoc(D(db, "system_status/scheduler"), { failures: 0, bookingsChecked: 999 }));
fcase("dealerA", "deny", "HEARTBEAT: a dealer reads the heartbeat", (db) => getDoc(D(db, "system_status/scheduler")));
fcase("cust", "deny", "HEARTBEAT: a customer reads the heartbeat", (db) => getDoc(D(db, "system_status/scheduler")));
fcase("anon", "deny", "HEARTBEAT: a signed-out visitor reads the heartbeat", (db) => getDoc(D(db, "system_status/scheduler")));
fcase("cust", "deny", "HEARTBEAT: a customer writes a heartbeat", (db) => setDoc(D(db, "system_status/scheduler"), { failures: 0 }));

// ── private dealer profile: only that dealer and the admin read it; only the admin writes it ──
fcase("admin", "allow", "PRIVATE PROFILE: admin reads a dealer's private profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("admin", "allow", "PRIVATE PROFILE: admin saves a dealer's commission rate there", (db) => setDoc(D(db, "dealers/dealerA/private/profile"), { commissionRate: 0.12 }, { merge: true }));
fcase("dealerA", "allow", "PRIVATE PROFILE: the dealer reads their OWN private profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("dealerA", "deny", "PRIVATE PROFILE: the dealer changes their own commission rate", (db) => setDoc(D(db, "dealers/dealerA/private/profile"), { commissionRate: 0.01 }, { merge: true }));
fcase("dealerA", "deny", "PRIVATE PROFILE: the dealer writes into another dealer's private profile", (db) => setDoc(D(db, "dealers/dealerB/private/profile"), { commissionRate: 0.01 }, { merge: true }));
fcase("dealerS", "allow", "PRIVATE PROFILE: a SUSPENDED dealer reads their own profile (sees the reason)", (db) => getDoc(D(db, "dealers/dealerS/private/profile")));
fcase("dealerP", "allow", "PRIVATE PROFILE: a PENDING dealer reads their own profile", (db) => getDoc(D(db, "dealers/dealerP/private/profile")));
fcase("dealerS", "deny", "PRIVATE PROFILE: a suspended dealer edits their own profile (e.g. removes the reason)", (db) => setDoc(D(db, "dealers/dealerS/private/profile"), { adminActionReason: "" }, { merge: true }));
fcase("dealerS", "deny", "PRIVATE PROFILE: a suspended dealer reads dealer A\'s profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("dealerB", "deny", "PRIVATE PROFILE: another dealer reads dealer A's private profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("cust", "deny", "PRIVATE PROFILE: a customer reads a dealer's private profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("cust", "deny", "PRIVATE PROFILE: a customer writes a dealer's private profile", (db) => setDoc(D(db, "dealers/dealerA/private/profile"), { ownerEmail: "x@t.com" }, { merge: true }));
fcase("anon", "deny", "PRIVATE PROFILE: a signed-out visitor reads a dealer's private profile", (db) => getDoc(D(db, "dealers/dealerA/private/profile")));
fcase("anon", "deny", "PRIVATE PROFILE: a signed-out visitor writes a dealer's private profile", (db) => setDoc(D(db, "dealers/dealerA/private/profile"), { ownerEmail: "x@t.com" }, { merge: true }));

fcase("dealerA", "deny", "SETTLEMENT: dealer marks own commission as paid by writing it directly", (db) => updateDoc(D(db, "commissions/cm1"), { settlementStatus: "settled" }));
fcase("dealerA", "deny", "SETTLEMENT: dealer confirms own commission by writing it directly", (db) => updateDoc(D(db, "commissions/cm1"), { status: "settled" }));
fcase("admin", "allow", "SETTLEMENT: admin can still update a commission entry (old screens keep working)", (db) => updateDoc(D(db, "commissions/cm1"), { note: "x" }));
fcase("dealerA", "allow", "SETTLEMENT: dealer reads own commission entry (to see what is due)", (db) => getDoc(D(db, "commissions/cm1")));
fcase("dealerB", "deny", "SETTLEMENT: other dealer reads dealer A's commission entry", (db) => getDoc(D(db, "commissions/cm1")));

const CP = "dealers/dealerA/commission-proofs/";
scase("dealerA", "allow", "COMMISSION PROOF: owner uploads a screenshot", (s) => uploadBytes(ref(s, u(CP, "jpg")), BYTES, IMG));
scase("dealerA", "allow", "COMMISSION PROOF: owner uploads a PDF", (s) => uploadBytes(ref(s, u(CP, "pdf")), BYTES, PDF));
scase("dealerA", "deny", "COMMISSION PROOF: owner overwrites an existing screenshot", (s) => uploadBytes(ref(s, CP + "cm1_proof.jpg"), BYTES, IMG));
scase("dealerA", "deny", "COMMISSION PROOF: owner uploads a non-image, non-PDF file", (s) => uploadBytes(ref(s, u(CP, "txt")), BYTES, { contentType: "text/plain" }));
scase("dealerB", "deny", "COMMISSION PROOF: other dealer uploads into dealer A's folder", (s) => uploadBytes(ref(s, u(CP, "jpg")), BYTES, IMG));
scase("cust", "deny", "COMMISSION PROOF: customer uploads into a dealer's folder", (s) => uploadBytes(ref(s, u(CP, "jpg")), BYTES, IMG));
scase("admin", "deny", "COMMISSION PROOF: admin uploads for a dealer", (s) => uploadBytes(ref(s, u(CP, "jpg")), BYTES, IMG));
scase("admin", "allow", "COMMISSION PROOF: admin reads a screenshot", (s) => getBytes(ref(s, CP + "cm1_proof.jpg")));
scase("dealerA", "allow", "COMMISSION PROOF: owner reads own screenshot", (s) => getBytes(ref(s, CP + "cm1_proof.jpg")));
scase("dealerB", "deny", "COMMISSION PROOF: other dealer reads dealer A's screenshot", (s) => getBytes(ref(s, CP + "cm1_proof.jpg")));
scase("cust", "deny", "COMMISSION PROOF: customer reads a screenshot", (s) => getBytes(ref(s, CP + "cm1_proof.jpg")));

// ── runner ──
describe("QuickWheels security rules", () => {
  before(async () => {
    env = await initializeTestEnvironment({
      projectId: PROJECT,
      firestore: { rules: fs.readFileSync(path.join(root, "firestore.rules"), "utf8") },
      storage: { rules: fs.readFileSync(path.join(root, "storage.rules"), "utf8") },
    });
  });
  beforeEach(async () => { await seed(); });
  after(async () => { if (env) await env.cleanup(); });

  for (const c of cases) {
    const label = `${c.expect === "allow" ? "ALLOWED" : "BLOCKED"} | ${c.who} | ${c.name}`;
    it(label, async () => {
      const handle = c.kind === "db" ? ctx(c.who).firestore() : ctx(c.who).storage();
      const p = c.fn(handle);
      if (c.expect === "allow") await assertSucceeds(p);
      else await assertFails(p);
    });
  }
});