// Tests: the dealer is told about EVERY verified document, without a duplicate when the last required one completes verification.
// Run in the functions folder: node dealer_verification_notices_test.js
const assert = require("assert");
const V = require("./dealerVerification");
const doc = (status, extra = {}) => ({ status, storagePath: "p", ...extra });
const rec = (docs, verificationStatus) => ({ verificationStatus, documents: docs });
const types = (plan) => plan.notices.map((n) => n.type);
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("optional document verified while the dealer is already verified: one 'Document verified' notice (the case from the test)", () => {
  const before = rec({ gst_certificate: doc("verified"), business_registration: doc("verified"), owner_id: doc("verified"), bank_details: doc("pending") }, "verified");
  const after = rec({ ...before.documents, bank_details: doc("verified") }, "verified");
  const plan = V.planDealerVerification(before, after);
  assert.deepEqual(types(plan), ["document_verified"]);
  assert.equal(plan.notices[0].message, "Bank Account Proof was verified by QuickWheels.");
  assert.equal(plan.notices[0].color, "#22c55e");
});
t("a required document verified while others are still missing: tells how many are left", () => {
  const before = rec({ gst_certificate: doc("pending"), business_registration: doc("pending") }, "under_verification");
  const after = rec({ gst_certificate: doc("verified"), business_registration: doc("pending") }, "under_verification");
  const plan = V.planDealerVerification(before, after);
  assert.deepEqual(types(plan), ["document_verified"]);
  assert.match(plan.notices[0].message, /^GST Certificate was verified by QuickWheels\. 2 required documents still to verify\.$/); // business reg + owner id
});
t("the LAST required document: only the 'Documents verified' notice, no duplicate", () => {
  const before = rec({ gst_certificate: doc("verified"), business_registration: doc("verified"), owner_id: doc("pending") }, "under_verification");
  const after = rec({ ...before.documents, owner_id: doc("verified") }, "verified");
  assert.deepEqual(types(V.planDealerVerification(before, after)), ["documents_verified"]);
});
t("no notice when nothing was newly verified (re-saves, hourly sync, uploads)", () => {
  const same = rec({ gst_certificate: doc("verified"), business_registration: doc("verified"), owner_id: doc("verified") }, "verified");
  assert.deepEqual(types(V.planDealerVerification(same, JSON.parse(JSON.stringify(same)))), []);
  assert.deepEqual(types(V.planDealerVerification(null, same)), []); // before = null: hourly sync / new record
  const up = rec({ gst_certificate: doc("pending") }, "under_verification");
  assert.deepEqual(types(V.planDealerVerification(rec({}, "under_verification"), up)), []);
});
t("rejection still works and carries the reason; a verified one in the same save is separate", () => {
  const before = rec({ gst_certificate: doc("pending"), owner_id: doc("pending") }, "under_verification");
  const after = rec({ gst_certificate: doc("verified"), owner_id: doc("rejected", { rejectionNote: "blurry" }) }, "under_verification");
  const plan = V.planDealerVerification(before, after);
  assert.deepEqual(types(plan).sort(), ["document_rejected", "document_verified"]);
  assert.match(plan.notices.find((x) => x.type === "document_rejected").message, /Owner ID Proof was rejected: blurry\./);
});
t("a verified dealer replaces a required document: 'under verification' notice, then a normal notice when it is verified again", () => {
  const verified = { gst_certificate: doc("verified"), business_registration: doc("verified"), owner_id: doc("verified") };
  const replaced = rec({ ...verified, owner_id: doc("pending") }, "verified");
  const p1 = V.planDealerVerification(rec(verified, "verified"), replaced);
  assert.deepEqual(types(p1), ["documents_under_verification"]);
  const p2 = V.planDealerVerification(rec({ ...verified, owner_id: doc("pending") }, "under_verification"), rec(verified, "verified"));
  assert.deepEqual(types(p2), ["documents_verified"]);
});
console.log(`\nALL ${n} VERIFICATION-NOTICE TESTS PASSED`);