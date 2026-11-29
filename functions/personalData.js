/* global module */
// functions/personalData.js
// "Download my data" and "Delete my account" (a person's own privacy rights). Both run on the SERVER, because the data lives in many
// collections and some of it must be kept by law:
//   * personal-only data is DELETED (notifications, alert settings, device tokens, emergency contact, profile record, unsent emails,
//     profile picture, ID/licence/selfie/signature photos)
//   * records the business must keep (bookings, payments, penalties, receipts, reviews ...) are ANONYMISED: the money and booking facts
//     stay, but the name, email, phone, address and similar fields are removed
//   * the sign-in account is deleted last
// Deleting is refused while the person has a trip in progress, an upcoming booking, unpaid charges or penalties, a refund still being sorted
// out, or is a dealer or the admin. A "dry run" shows exactly what would happen, without changing anything.
// "Download my data" is never a direct download: the file is saved privately on the server and a link is EMAILED to the account's own
// address (valid 7 days, and it only works while signed in to that same account). After a deletion a confirmation email is sent.
const crypto = require("crypto");
const PERSONAL_KEY = /(name|email|phone|mobile|contact|address|licen[cs]e|passport|aadhaar|aadhar|selfie|signature|photo|dob|birth|idproof|idnumber|kyc)/i;
const KEEP_KEY = /^(car|vehicle|dealer|business|plate|numberplate|model|brand|pickup|dropoff|route)/i; // about the car / dealer / place, not about the person
const NAME_KEY = /name/i;
const EMAIL_KEY = /email/i;
const ACTIVE_STATUSES = ["pending_approval", "confirmed", "picked_up", "ongoing_trip", "return_pending", "on_hold"];
const TRIP_STATUSES = ["picked_up", "ongoing_trip", "return_pending"]; // the car is out
const WAITING_STATUSES = ["pending_approval", "confirmed", "on_hold"]; // booked but not started
const EXPORT_DAYS = 7;
const PERSONAL_FILE = /(^|[^a-z])(id|licen[cs]e|selfie|signature|passport|aadhaar|aadhar|kyc|proof)/i; // names of private photos inside a booking folder

// collections that hold records about the person, and the fields that link a record to them ("mail" fields hold the email, the others the uid)
const ANONYMISE = [
  { col: "bookings", by: ["userId", "userEmail"], subcols: ["inspections", "statusHistory"] },
  { col: "payments", by: ["userId", "userEmail"] },
  { col: "penalties", by: ["userId", "userEmail"] },
  { col: "reviews", by: ["userId", "userEmail"] },
  { col: "receipts", by: ["userId", "userEmail"] },
  { col: "extensionRequests", by: ["userId", "userEmail"] },
  { col: "assistance_requests", by: ["userId", "userEmail"] },
  { col: "emergency_events", by: ["userId", "userEmail"] },
];
// exportBy = which records are shown in "Download my data". An email QUEUE record carries the content of the email (for an SOS alert that is
// another person's name, email and location), so it is shown only when it is ABOUT this person (userEmail), never just because it was sent TO them.
const DELETE_COLLECTIONS = [
  { col: "notifications", by: ["userId"] },
  { col: "push_tokens", by: ["uid"] },
  { col: "email_queue", by: ["userEmail", "to"], exportBy: ["userEmail"] },
  { col: "email_logs", by: ["userEmail", "to"] }, // the history of emails sent to this person (subject and status only; not needed for accounting)
  { col: "data_exports", by: ["uid"], exportBy: [] }, // the private download links of this person (never shown inside an export itself)
  { col: "dealerCustomers", by: ["userId", "customerId", "customerEmail", "userEmail"] }, // the link "this dealer served this customer"; its id contains the email, so it is removed, not kept
];

const isPlain = (v) => v && typeof v === "object" && !Array.isArray(v) && typeof v.toDate !== "function" && typeof v.toMillis !== "function" && !(v instanceof Date);
const isPersonalKey = (k) => (PERSONAL_KEY.test(k) || k === "to") && !KEEP_KEY.test(k);

/** Which fields of one document hold personal data, and what each becomes. Returns [{ path, action: "set"|"delete", value }]. */
function planScrub(data, prefix = "", depth = 0) {
  const out = [];
  for (const [k, v] of Object.entries(data || {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPersonalKey(k)) {
      if (isPlain(v)) { out.push(...(depth < 3 ? planScrub(v, path, depth + 1) : [{ path, action: "delete" }])); continue; } // e.g. emergencyContact: { name, phone }
      if (v === undefined || v === null || v === "" || v === "Deleted user" || v === "deleted-user@deleted.invalid") continue;
      if (NAME_KEY.test(k) && typeof v === "string") out.push({ path, action: "set", value: "Deleted user" });
      else if ((EMAIL_KEY.test(k) || k === "to") && typeof v === "string") out.push({ path, action: "set", value: "deleted-user@deleted.invalid" });
      else out.push({ path, action: "delete" });
    } else if (isPlain(v) && depth < 3) {
      out.push(...planScrub(v, path, depth + 1));
    }
  }
  return out;
}

const iso = (v) => {
  if (v && typeof v.toDate === "function") return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(iso);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, iso(x)]));
  return v;
};

// [one, many] names; two collections may share a name and are then added together
const REMOVED_LABELS = {
  notifications: ["notification", "notifications"], push_tokens: ["alert device", "alert devices"], notification_prefs: ["alert setting", "alert settings"],
  emergency_contacts: ["emergency contact", "emergency contacts"], users: ["profile record", "profile records"],
  email_queue: ["email history record", "email history records"], email_logs: ["email history record", "email history records"],
  dealerCustomers: ["dealer connection", "dealer connections"], data_exports: ["download link", "download links"],
};
const KEPT_LABELS = {
  bookings: ["booking", "bookings"], payments: ["payment", "payments"], penalties: ["penalty", "penalties"], receipts: ["receipt", "receipts"],
  reviews: ["review", "reviews"], extensionRequests: ["extension request", "extension requests"], assistance_requests: ["assistance request", "assistance requests"],
  emergency_events: ["emergency event", "emergency events"],
};
// "3 notifications, 1 profile record"
const listText = (obj, labels) => {
  const sums = new Map();
  for (const [k, n] of Object.entries(obj || {})) {
    if (k.includes("/")) continue; // sub-records (like inspections) belong to their booking
    const [one, many] = labels[k] || [k, k];
    const cur = sums.get(one) || { many, n: 0 };
    cur.n += n;
    sums.set(one, cur);
  }
  return [...sums.entries()].map(([one, v]) => `${v.n} ${v.n === 1 ? one : v.many}`).join(", ");
};
const plural = (n, one, many) => (n === 1 ? one : many);

// Everything that stops a deletion, in plain words (an empty list = the account may be deleted)
function blockers(bookingDocs, penalties) {
  const out = [];
  const status = (d) => d.data().status;
  const trips = bookingDocs.filter((d) => TRIP_STATUSES.includes(status(d))).length;
  const waiting = bookingDocs.filter((d) => WAITING_STATUSES.includes(status(d))).length;
  const unpaid = bookingDocs.filter((d) => Number(d.data().remainingBalanceDue) > 0 && !["cancelled", "rejected"].includes(status(d))).length;
  const refunds = bookingDocs.filter((d) => { const op = d.data().onlinePayment; const r = op && op.refund; return r && ["failed", "pending"].includes(r.status); }).length;
  const pen = penalties.filter((d) => d.data().status === "pending").length;
  if (trips) out.push(`${trips === 1 ? "A trip is" : `${trips} trips are`} still in progress. Finish the trip and return the car first.`);
  if (waiting) out.push(`You have ${waiting} upcoming booking${plural(waiting, "", "s")} that ${plural(waiting, "is", "are")} not finished. Cancel ${plural(waiting, "it", "them")} or finish ${plural(waiting, "it", "them")} first.`);
  if (unpaid) out.push(`You still have unpaid charges on ${unpaid} booking${plural(unpaid, "", "s")}. Please pay ${plural(unpaid, "it", "them")} first.`);
  if (refunds) out.push(`A refund of yours is still being sorted out (${refunds} booking${plural(refunds, "", "s")}). Please wait until it is completed.`);
  if (pen) out.push(`You have ${pen} unpaid penalt${plural(pen, "y", "ies")}. Please settle ${plural(pen, "it", "them")} first.`);
  return out;
}

const istDate = (d) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

function makePersonalData({ db, FieldValue, HttpsError, bucket, deleteAuthUser, queueEmail }) {
  const bad = (m) => new HttpsError("failed-precondition", m);

  // all documents of a collection that belong to this person (union over the linking fields; a missing field or collection is simply empty)
  async function findDocs(col, by, uid, email) {
    const seen = new Map();
    for (const field of by) {
      const value = /mail|^to$/i.test(field) ? email : uid;
      if (!value) continue;
      try {
        const snap = await db.collection(col).where(field, "==", value).limit(2000).get();
        snap.docs.forEach((d) => seen.set(d.id, d));
      } catch (e) {
        console.error(`[personalData] ${col}.${field} lookup failed:`, e.message);
      }
    }
    return [...seen.values()];
  }

  async function singleDocs(uid, email) {
    const refs = [`notification_prefs/${uid}`, `emergency_contacts/${uid}`, `users/${uid}`];
    if (email) refs.push(`users/${email}`);
    const out = [];
    for (const path of refs) {
      const [col, id] = path.split("/");
      try {
        const s = await db.collection(col).doc(id).get();
        if (s.exists) out.push({ path, ref: s.ref, data: s.data() });
      } catch (e) { console.error(`[personalData] ${path} read failed:`, e.message); }
    }
    return out;
  }

  async function listFiles(prefix) {
    try { const [files] = await bucket().getFiles({ prefix }); return files; } catch (e) { console.error(`[personalData] files ${prefix} failed:`, e.message); return []; }
  }

  async function storageTargets(uid, bookingIds) {
    const targets = [];
    for (const f of await listFiles(`profile-images/${uid}`)) targets.push(f);
    for (const f of await listFiles(`data-exports/${uid}/`)) targets.push(f); // copies of their own data made for the download link
    for (const id of bookingIds) {
      for (const f of await listFiles(`private/bookings/${id}/`)) {
        const name = String(f.name || "").split("/").pop();
        if (PERSONAL_FILE.test(name)) targets.push(f);
      }
    }
    return targets;
  }

  // ── Download my data ──
  async function exportData(who) {
    const { uid, email } = who;
    const sections = {};
    const counts = {};
    for (const spec of ANONYMISE) {
      const docs = await findDocs(spec.col, spec.by, uid, email);
      if (docs.length) { sections[spec.col] = docs.map((d) => ({ id: d.id, ...iso(d.data()) })); counts[spec.col] = docs.length; }
    }
    for (const spec of DELETE_COLLECTIONS) {
      const docs = await findDocs(spec.col, spec.exportBy || spec.by, uid, email);
      if (!docs.length) continue;
      counts[spec.col] = docs.length;
      if (spec.col === "push_tokens") sections.devices = [{ count: docs.length }]; // the tokens themselves are secrets: only the number is shown
      else sections[spec.col] = docs.map((d) => ({ id: d.id, ...iso(d.data()) }));
    }
    for (const s of await singleDocs(uid, email)) sections[s.path] = [iso(s.data)];
    return { exportedAt: new Date().toISOString(), account: { uid, email: email || null }, note: "Everything QuickWheels holds about you that is linked to your account.", sections, counts };
  }

  // ── Delete my account ──
  // data = { confirm: "DELETE", dryRun?: true }
  async function deleteAccount(who, data, { recentLogin = true } = {}) {
    const { uid, email } = who;
    const dryRun = !!(data && data.dryRun);
    if (who.isAdmin) throw bad("The admin account cannot be deleted here.");
    if (who.dealerId) throw bad("A dealer account cannot be deleted here. Please contact QuickWheels support.");
    if (!dryRun) {
      if (!data || data.confirm !== "DELETE") throw new HttpsError("invalid-argument", "Type DELETE to confirm.");
      if (!recentLogin) throw new HttpsError("unauthenticated", "Please sign out and sign in again, then delete your account.");
    }

    const bookingDocs = await findDocs("bookings", ["userId", "userEmail"], uid, email);
    const penalties = await findDocs("penalties", ["userId", "userEmail"], uid, email);
    const reasons = blockers(bookingDocs, penalties);
    if (reasons.length) throw bad(`You cannot delete your account yet:\n${reasons.map((r) => `\u2022 ${r}`).join("\n")}`);
    const displayName = (bookingDocs.map((d) => d.data().userName).find((n) => typeof n === "string" && n.trim()) || "").trim(); // for the confirmation email, taken before the name is removed

    // plan
    const toDelete = [];
    const toScrub = []; // { ref, update, fields }
    const report = { deleted: {}, anonymised: {}, filesDeleted: 0, fieldsRemoved: [] };
    const fieldSet = new Set();
    const addDelete = (label, ref) => { toDelete.push(ref); report.deleted[label] = (report.deleted[label] || 0) + 1; };
    const addScrub = (label, d) => {
      const plan = planScrub(d.data());
      if (!plan.length) return;
      const update = {};
      plan.forEach((p) => { update[p.path] = p.action === "delete" ? FieldValue.delete() : p.value; fieldSet.add(p.path.split(".").pop()); });
      toScrub.push({ ref: d.ref, update });
      report.anonymised[label] = (report.anonymised[label] || 0) + 1;
    };
    for (const spec of DELETE_COLLECTIONS) for (const d of await findDocs(spec.col, spec.by, uid, email)) addDelete(spec.col, d.ref);
    for (const s of await singleDocs(uid, email)) addDelete(s.path.split("/")[0], s.ref);
    for (const spec of ANONYMISE) {
      const docs = spec.col === "bookings" ? bookingDocs : await findDocs(spec.col, spec.by, uid, email);
      for (const d of docs) {
        addScrub(spec.col, d);
        for (const sub of spec.subcols || []) {
          try { const s = await d.ref.collection(sub).get(); s.docs.forEach((x) => addScrub(`${spec.col}/${sub}`, x)); } catch (e) { console.error(`[personalData] ${spec.col}/${sub} failed:`, e.message); }
        }
      }
    }
    const files = await storageTargets(uid, bookingDocs.map((d) => d.id));
    report.filesDeleted = files.length;
    report.fieldsRemoved = [...fieldSet].sort();
    report.kept = "Bookings, payments, penalties, receipts and reviews are kept without your name, email, phone or address, because accounting and tax rules require the records.";
    // the words shown on the confirmation screen and in the confirmation email (one place, so both always agree)
    report.summary = {
      removed: [listText(report.deleted, REMOVED_LABELS), files.length ? `${files.length} private photo${plural(files.length, "", "s")}` : ""].filter(Boolean).join(", ") || "nothing else",
      kept: listText(report.anonymised, KEPT_LABELS) || "nothing",
    };
    if (dryRun) return { dryRun: true, ...report };

    // execute: personal data first, the sign-in account last (so a failure leaves the account in place and the request can be repeated)
    for (let i = 0; i < toScrub.length; i += 400) {
      const batch = db.batch();
      toScrub.slice(i, i + 400).forEach((x) => batch.update(x.ref, x.update));
      await batch.commit();
    }
    for (let i = 0; i < toDelete.length; i += 400) {
      const batch = db.batch();
      toDelete.slice(i, i + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    for (const f of files) { try { await f.delete(); } catch (e) { console.error("[personalData] file delete failed:", e.message); } }
    await deleteAuthUser(uid);
    if (email && typeof queueEmail === "function") {
      try {
        const { removed, kept } = report.summary;
        await queueEmail({
          to: email, type: "account_deleted", userName: displayName || "there", bookingId: "",
          note: "Your QuickWheels account has been deleted and you have been signed out. Your personal details were removed. Bookings, payments and receipts are kept without your name, email or phone, because accounting and tax rules require the records. If you ever want to use QuickWheels again, you can create a new account at any time.",
          details: [{ label: "Account", value: email }, { label: "Deleted on", value: istDate(Date.now()) }, { label: "Removed", value: removed }, { label: "Kept without your name", value: kept }],
        });
      } catch (e) { console.error("[personalData] confirmation email failed:", e.message); }
    }
    return { dryRun: false, ...report };
  }

  // ── Download my data: the file is saved privately and a link is EMAILED (nothing is downloaded straight to the browser) ──
  async function requestExport(who) {
    const { uid, email } = who;
    if (!email) throw bad("Your account has no email address to send the file to.");
    if (typeof queueEmail !== "function") throw bad("Email is not available right now.");
    const data = await exportData(who);
    const id = crypto.randomBytes(18).toString("base64url");
    const path = `data-exports/${uid}/${id}.json`;
    await bucket().file(path).save(JSON.stringify(data), { contentType: "application/json", resumable: false });
    const expiresAt = new Date(Date.now() + EXPORT_DAYS * 86400000);
    await db.collection("data_exports").doc(id).set({ uid, email, path, createdAt: FieldValue.serverTimestamp(), expiresAt, downloadedAt: null });
    const name = ((data.sections.bookings || []).map((b) => b.userName).find((n) => typeof n === "string" && n.trim()) || "").trim();
    await queueEmail({
      to: email, type: "data_export_ready", userName: name || "there", bookingId: "",
      note: `We received your request for a copy of your QuickWheels data. Press the button below while you are signed in to this account. The link works for ${EXPORT_DAYS} days.`,
      details: [{ label: "Account", value: email }, { label: "Link valid until", value: istDate(expiresAt) }],
      buttonPath: `/profile?tab=danger&export=${id}`,
    });
    return { sent: true, to: email, expiresAt: expiresAt.toISOString() };
  }

  // The page opened from the email asks for the file: only the SAME signed-in account, only until the link expires.
  async function fetchExport(who, data) {
    const id = data && data.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{16,40}$/.test(id)) throw new HttpsError("invalid-argument", "This download link is not valid.");
    const snap = await db.collection("data_exports").doc(id).get();
    const d = snap.exists ? snap.data() : null;
    if (!d || d.uid !== who.uid) throw new HttpsError("permission-denied", "This download link does not belong to the account you are signed in with.");
    const exp = d.expiresAt && typeof d.expiresAt.toMillis === "function" ? d.expiresAt.toMillis() : new Date(d.expiresAt).getTime();
    if (!(exp > Date.now())) throw new HttpsError("failed-precondition", "This download link has expired. Please request your data again.");
    const [buf] = await bucket().file(d.path).download();
    try { await snap.ref.update({ downloadedAt: FieldValue.serverTimestamp() }); } catch (e) { console.error("[personalData] downloadedAt failed:", e.message); }
    return JSON.parse(buf.toString("utf8"));
  }

  // run once a day: removes expired download links and their files
  async function purgeExpiredExports() {
    const snap = await db.collection("data_exports").where("expiresAt", "<", new Date()).limit(200).get();
    for (const d of snap.docs) {
      try { await bucket().file(d.data().path).delete(); } catch (e) { /* the file may already be gone */ }
      await d.ref.delete();
    }
    return snap.size;
  }

  return { exportData, deleteAccount, requestExport, fetchExport, purgeExpiredExports };
}

module.exports = { makePersonalData, planScrub, isPersonalKey, blockers, ACTIVE_STATUSES };