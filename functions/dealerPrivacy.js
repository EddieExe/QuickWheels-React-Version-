/* global module */
// functions/dealerPrivacy.js
// Dealer records (dealers/{id}) can be read by anyone, even signed-out visitors, because customers browse the fleet.
// The private part of a dealer (owner name and email, commission rate, revenue totals, admin notes and decisions)
// therefore lives in dealers/{id}/private/profile, readable only by that dealer and the admin.
//
// ROLLOUT in two steps, so no screen ever loses a value:
//   step 1 (SCRUB_PUBLIC_COPY = false, done): the private copy is made (only fields the private doc does not have yet,
//          so a newer private value is never overwritten). The public record is left as it is.
//   step 2 (SCRUB_PUBLIC_COPY = true, this version): after every screen reads the private copy, the fields are also removed from
//          the public record, now and whenever a new dealer signs up.
const PRIVATE_DEALER_FIELDS = [
  "ownerName", "ownerEmail", "totalRevenue", "totalBookings",
  "commissionRate", "commissionUpdatedAt", "commissionUpdatedBy",
  "approvedAt", "approvedBy", "rejectedAt", "rejectedBy", "rejectionReason",
  "suspendedAt", "suspendedBy", "adminActionSubject", "adminActionReason", "adminNotes",
];
const { planDocumentPrivacy } = require("./dealerVerification");
const SCRUB_PUBLIC_COPY = true; // STEP 2 is on: the private details are removed from the public record

// publicData / privateData = the two records as they are now.
function planDealerPrivacy(publicData, privateData, scrub = SCRUB_PUBLIC_COPY) {
  const pub = publicData || {};
  const priv = privateData || {};
  const toPrivate = {};
  const removeFromPublic = [];
  for (const k of PRIVATE_DEALER_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(pub, k)) continue;
    if (!Object.prototype.hasOwnProperty.call(priv, k)) toPrivate[k] = pub[k]; // never overwrite a private value
    if (scrub) removeFromPublic.push(k);
  }
  return { toPrivate, removeFromPublic };
}

function makeDealerPrivacy({ db, FieldValue, scrub = SCRUB_PUBLIC_COPY }) {
  const privateRef = (dealerId) => db.collection("dealers").doc(dealerId).collection("private").doc("profile");

  const documentsRef = (dealerId) => db.collection("dealers").doc(dealerId).collection("private").doc("documents");

  // Makes the private copies (profile details and document details) and, with scrub on, removes the public copies.
  async function apply(dealerId, publicData) {
    const pub = publicData || {};
    const [priv, docsPriv] = await Promise.all([privateRef(dealerId).get(), pub.documents ? documentsRef(dealerId).get() : Promise.resolve(null)]);
    const plan = planDealerPrivacy(pub, priv.exists ? priv.data() : {}, scrub);
    const docPlan = pub.documents ? planDocumentPrivacy(pub.documents, docsPriv && docsPriv.exists ? docsPriv.data() : {}, scrub) : { toPrivate: {}, removePaths: [] };
    if (Object.keys(plan.toPrivate).length) {
      await privateRef(dealerId).set({ ...plan.toPrivate, privateCopiedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    if (Object.keys(docPlan.toPrivate).length) {
      await documentsRef(dealerId).set(docPlan.toPrivate, { merge: true });
    }
    // The public copies are removed only after the private copies exist.
    const patch = {};
    plan.removeFromPublic.forEach((k) => { patch[k] = FieldValue.delete(); });
    docPlan.removePaths.forEach((p) => { patch[p] = FieldValue.delete(); });
    if (Object.keys(patch).length) await db.collection("dealers").doc(dealerId).update(patch);
    return { copied: Object.keys(plan.toPrivate).length, removed: plan.removeFromPublic.length, docsCopied: Object.keys(docPlan.toPrivate).length, docFieldsRemoved: docPlan.removePaths.length };
  }

  // The private document details of one dealer (used when working out a notice such as the rejection reason).
  async function documentDetails(dealerId) {
    const s = await documentsRef(dealerId).get();
    return s.exists ? s.data() : {};
  }

  // The commission rate used when a booking's ledger entry is created: private first, then the old public value.
  async function commissionRateOf(dealerId) {
    const [pub, priv] = await Promise.all([db.collection("dealers").doc(dealerId).get(), privateRef(dealerId).get()]);
    const p = priv.exists ? priv.data().commissionRate : undefined;
    if (typeof p === "number") return p;
    const q = pub.exists ? pub.data().commissionRate : undefined;
    return typeof q === "number" ? q : undefined;
  }

  return { apply, commissionRateOf, documentDetails };
}

module.exports = { PRIVATE_DEALER_FIELDS, SCRUB_PUBLIC_COPY, planDealerPrivacy, makeDealerPrivacy };