/* global module */
// functions/dealerVerification.js
// The rules that decide if a dealer is "verified" or "under verification". Pure logic (no Firebase),
// so it can be tested on its own. Used by the dealer-record trigger and the hourly sync in index.js.

// A dealer is visible to customers only when ALL of these are verified by the admin.
const REQUIRED_DEALER_DOCS = ["gst_certificate", "business_registration", "owner_id"];
// Every document id the app knows (the last two are optional and never hide a dealer).
const ALL_DEALER_DOCS = [...REQUIRED_DEALER_DOCS, "insurance", "bank_details"];

const DOC_LABELS = {
  gst_certificate: "GST Certificate",
  business_registration: "Business Registration",
  owner_id: "Owner ID Proof",
  insurance: "Vehicle Insurance Policy",
  bank_details: "Bank Account Proof",
};

// Details of each document that must NOT be public (the dealer record can be read by anyone). They live in
// dealers/{id}/private/documents as { <docId>: { fileName, uploadedBy, ... } }; only the admin and that dealer read them.
// The public record keeps only what customers' screens and the verification logic need (status, dates, file location).
const DOC_PRIVATE_FIELDS = ["fileName", "uploadedBy", "verifiedBy", "rejectedBy", "adminNotes", "rejectionNote"];

// Puts the private details back on top of the public documents (private wins), so screens and the notice text see all fields.
function mergeDocumentDetails(documents, details) {
  const out = {};
  const docs = documents || {};
  const priv = details || {};
  for (const id of Object.keys(docs)) out[id] = { ...docs[id], ...(priv[id] || {}) };
  return out;
}

// Which document details still sit in the public record. toPrivate: copied only where the private record lacks the field
// (a newer private value is never overwritten). removePaths: public fields to delete once the copy exists (when scrub is on).
function planDocumentPrivacy(documents, details, scrub) {
  const toPrivate = {};
  const removePaths = [];
  const docs = documents || {};
  const priv = details || {};
  for (const id of ALL_DEALER_DOCS) {
    const d = docs[id];
    if (!d) continue;
    for (const f of DOC_PRIVATE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(d, f)) continue;
      if (!(priv[id] && Object.prototype.hasOwnProperty.call(priv[id], f))) {
        toPrivate[id] = toPrivate[id] || {};
        toPrivate[id][f] = d[f];
      }
      if (scrub) removePaths.push(`documents.${id}.${f}`);
    }
  }
  return { toPrivate, removePaths };
}

function computeDealerVerification(documents) {
  const docs = documents || {};
  const missing = [];
  const pending = [];
  const rejected = [];
  for (const id of REQUIRED_DEALER_DOCS) {
    const d = docs[id];
    if (d && d.status === "verified") continue;
    if (!d) missing.push(id);
    else if (d.status === "rejected") rejected.push(id);
    else pending.push(id); // "pending", or the old "uploaded"
  }
  return { verified: missing.length + pending.length + rejected.length === 0, missing, pending, rejected };
}

// Works out what the server must change on a dealer record, and which notices to send.
//   before = the record before the change (null when new or when running the hourly sync)
//   after  = the record now
// "__NOW__" means "use the server time". Paths in `remove` are deleted.
function planDealerVerification(before, after) {
  const docs = (after && after.documents) || {};
  const c = computeDealerVerification(docs);
  const status = c.verified ? "verified" : "under_verification";
  const plan = { set: {}, remove: [], notices: [] };

  if (after.verificationStatus !== status) plan.set.verificationStatus = status;
  if (after.documentsVerified !== c.verified) {
    plan.set.documentsVerified = c.verified;
    plan.set.documentsVerifiedAt = c.verified ? "__NOW__" : null;
  }

  // Old uploads kept a public download link inside the (publicly readable) dealer record.
  // Files are now opened through the signed-in viewer, so the saved link is removed.
  for (const id of ALL_DEALER_DOCS) {
    if (docs[id] && docs[id].url !== undefined && docs[id].storagePath) plan.remove.push(`documents.${id}.url`);
  }

  if (before) {
    const prev = before.verificationStatus;
    // The server saves the new status itself (applyDealerPlan), and that save triggers this check once more. On that second pass the record
    // already holds the new status, so there is nothing left to announce: without this guard the dealer got every "verified" notice twice.
    const changing = after.verificationStatus !== status;
    if (changing && prev && prev !== status) {
      if (status === "verified") {
        plan.notices.push({
          type: "documents_verified", title: "Documents verified", color: "#22c55e", priority: "high",
          message: "All your required documents are verified. Your cars are now visible to customers.",
        });
      } else if (c.rejected.length === 0) {
        plan.notices.push({
          type: "documents_under_verification", title: "Under verification", color: "#f59e0b", priority: "high",
          message: "Your documents are being checked by QuickWheels. Your cars stay hidden from customers until they are verified.",
        });
      }
    }
    const beforeDocs = before.documents || {};
    // When the last required document is verified, the "Documents verified: your cars are visible" notice above already
    // says it, so that one document gets no separate notice.
    const completedNow = changing && status === "verified" && !!prev && prev !== "verified";
    const stillNeeded = c.missing.length + c.pending.length + c.rejected.length;
    for (const id of ALL_DEALER_DOCS) {
      const was = beforeDocs[id] && beforeDocs[id].status;
      const now = docs[id] && docs[id].status;
      if (now === "verified" && was !== "verified" && !(completedNow && REQUIRED_DEALER_DOCS.includes(id))) {
        plan.notices.push({
          type: "document_verified", title: "Document verified", color: "#22c55e", priority: "high",
          message: `${DOC_LABELS[id]} was verified by QuickWheels.` +
            (REQUIRED_DEALER_DOCS.includes(id) && stillNeeded > 0 ? ` ${stillNeeded} required document${stillNeeded === 1 ? "" : "s"} still to verify.` : ""),
        });
      }
      if (now === "rejected" && was !== "rejected") {
        const note = (docs[id].rejectionNote || "").toString().slice(0, 200) || "please upload a new file";
        plan.notices.push({
          type: "document_rejected", title: "Document rejected", color: "#ef4444", priority: "high",
          message: `${DOC_LABELS[id]} was rejected: ${note}. Upload a new file from the Documents tab.`,
        });
      }
    }
  }
  return plan;
}

module.exports = { REQUIRED_DEALER_DOCS, ALL_DEALER_DOCS, DOC_LABELS, DOC_PRIVATE_FIELDS, mergeDocumentDetails, planDocumentPrivacy, computeDealerVerification, planDealerVerification };