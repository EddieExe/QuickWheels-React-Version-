// Tests: document details become private while the verification logic keeps working exactly as before.
// Run in the functions folder: node dealer_documents_privacy_test.js
const assert = require("assert");
const V = require("./dealerVerification");
const { makeDealerPrivacy } = require("./dealerPrivacy");

const DELETE = { __delete: true };
const FieldValue = { serverTimestamp: () => "TS", delete: () => DELETE };
function fakeDb() {
  const store = new Map(); const clone = (v) => JSON.parse(JSON.stringify(v));
  const deepMerge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" ? deepMerge(a[k], v) : v; return o; };
  const setPath = (o, path, v) => { const k = path.split("."); let c = o; k.slice(0, -1).forEach((x) => { c[x] = c[x] || {}; c = c[x]; }); if (v && v.__delete) delete c[k[k.length - 1]]; else c[k[k.length - 1]] = v; };
  const docRef = (p) => ({
    async get() { const d = store.get(p); return { exists: !!d, data: () => clone(d) }; },
    async set(v, o) { store.set(p, o && o.merge ? deepMerge(store.get(p) || {}, clone(v)) : clone(v)); },
    async update(patch) { const cur = clone(store.get(p) || {}); for (const [k, v] of Object.entries(patch)) setPath(cur, k, v); store.set(p, cur); },
    collection: (c) => ({ doc: (id) => docRef(p + "/" + c + "/" + id) }),
  });
  return { store, collection: (c) => ({ doc: (id) => docRef(c + "/" + id) }) };
}
const T = (s) => ({ seconds: s });
const SAM = () => ({
  businessName: "Sam's", status: "approved",
  documents: {
    gst_certificate: { storagePath: "dealers/dA/documents/gst_1.jpg", fileName: "gst scan.jpg", fileType: "image/jpeg", fileSize: 100, status: "verified", uploadedAt: T(1), uploadedBy: "sam@t.com", verifiedAt: T(2), verifiedBy: "admin@secret.com", rejectedAt: null, rejectedBy: null, rejectionNote: "", adminNotes: "looks fine" },
    business_registration: { storagePath: "dealers/dA/documents/br_1.pdf", fileName: "reg.pdf", fileType: "application/pdf", fileSize: 200, status: "verified", uploadedAt: T(1), uploadedBy: "sam@t.com", verifiedAt: T(2), verifiedBy: "admin@secret.com", rejectedAt: null, rejectedBy: null, rejectionNote: "", adminNotes: "" },
    owner_id: { storagePath: "dealers/dA/documents/id_1.jpg", fileName: "id.jpg", fileType: "image/jpeg", fileSize: 300, status: "rejected", uploadedAt: T(1), uploadedBy: "sam@t.com", rejectedAt: T(3), rejectedBy: "admin@secret.com", rejectionNote: "photo is blurry", adminNotes: "" },
  },
});
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

(async () => {
  await t("which fields are private; storage location and status stay public", () => {
    for (const f of ["fileName", "uploadedBy", "verifiedBy", "rejectedBy", "adminNotes", "rejectionNote"]) assert.ok(V.DOC_PRIVATE_FIELDS.includes(f), f);
    for (const f of ["status", "storagePath", "uploadedAt", "verifiedAt", "rejectedAt", "fileType", "fileSize"]) assert.ok(!V.DOC_PRIVATE_FIELDS.includes(f), f + " must stay public");
  });
  await t("plan: copy only what the private record lacks; scrub removes the public fields", () => {
    const p = V.planDocumentPrivacy(SAM().documents, { gst_certificate: { verifiedBy: "newer@admin.com" } }, true);
    assert.equal(p.toPrivate.gst_certificate.fileName, "gst scan.jpg");
    assert.ok(!("verifiedBy" in p.toPrivate.gst_certificate)); // newer private value wins
    assert.equal(p.toPrivate.owner_id.rejectionNote, "photo is blurry");
    assert.ok(p.removePaths.includes("documents.gst_certificate.verifiedBy") && p.removePaths.includes("documents.owner_id.rejectedBy"));
    assert.ok(!p.removePaths.some((x) => x.endsWith(".status") || x.endsWith(".storagePath")));
    assert.deepEqual(V.planDocumentPrivacy(SAM().documents, {}, false).removePaths, []); // no scrub: nothing removed
    assert.deepEqual(V.planDocumentPrivacy(null, null, true), { toPrivate: {}, removePaths: [] });
  });
  await t("merge puts private details back on top of the public documents", () => {
    const m = V.mergeDocumentDetails({ owner_id: { status: "rejected", storagePath: "p" } }, { owner_id: { rejectionNote: "blurry", fileName: "id.jpg" }, gone: { fileName: "x" } });
    assert.deepEqual(m, { owner_id: { status: "rejected", storagePath: "p", rejectionNote: "blurry", fileName: "id.jpg" } });
    assert.deepEqual(V.mergeDocumentDetails(undefined, undefined), {});
  });
  await t("VERIFICATION DECISIONS ARE UNCHANGED when the private details are gone from the public record", async () => {
    const full = SAM();
    const db = fakeDb(); db.store.set("dealers/dA", full);
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: true });
    const before = V.computeDealerVerification(full.documents);
    await dp.apply("dA", db.store.get("dealers/dA"));
    const pub = db.store.get("dealers/dA");
    assert.deepEqual(V.computeDealerVerification(pub.documents), before); // same verified / pending / rejected lists
    assert.deepEqual(before.rejected, ["owner_id"]); assert.equal(before.verified, false);
    for (const id of Object.keys(pub.documents)) for (const f of V.DOC_PRIVATE_FIELDS) assert.ok(!(f in pub.documents[id]), `${id}.${f} still public`);
    assert.equal(pub.documents.gst_certificate.status, "verified"); assert.equal(pub.documents.gst_certificate.storagePath, "dealers/dA/documents/gst_1.jpg");
    const priv = db.store.get("dealers/dA/private/documents");
    assert.equal(priv.gst_certificate.verifiedBy, "admin@secret.com"); assert.equal(priv.owner_id.rejectionNote, "photo is blurry"); assert.equal(priv.gst_certificate.uploadedBy, "sam@t.com");
  });
  await t("a rejection notice still carries the reason (read from the private record)", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", SAM());
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: true });
    await dp.apply("dA", db.store.get("dealers/dA")); // details now private only
    const pub = db.store.get("dealers/dA");
    const merged = { ...pub, documents: V.mergeDocumentDetails(pub.documents, await dp.documentDetails("dA")) };
    const before = JSON.parse(JSON.stringify(merged)); before.documents.owner_id.status = "pending";
    const plan = V.planDealerVerification(before, merged);
    const rej = plan.notices.find((x) => x.type === "document_rejected");
    assert.ok(rej && /Owner ID Proof was rejected: photo is blurry\./.test(rej.message), rej && rej.message);
  });
  await t("running it again changes nothing (no loops); a dealer with no documents is untouched", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", SAM()); db.store.set("dealers/dB", { businessName: "B" });
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: true });
    await dp.apply("dA", db.store.get("dealers/dA"));
    const again = await dp.apply("dA", db.store.get("dealers/dA"));
    assert.equal(again.docsCopied, 0); assert.equal(again.docFieldsRemoved, 0);
    assert.deepEqual(await dp.apply("dB", db.store.get("dealers/dB")), { copied: 0, removed: 0, docsCopied: 0, docFieldsRemoved: 0 });
  });
  await t("without scrub (step 1 style) only the private copy is made", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", SAM());
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: false });
    const r = await dp.apply("dA", db.store.get("dealers/dA"));
    assert.ok(r.docsCopied === 3 && r.docFieldsRemoved === 0);
    assert.equal(db.store.get("dealers/dA").documents.gst_certificate.verifiedBy, "admin@secret.com"); // still there
  });
  console.log(`\nALL ${n} DOCUMENT-PRIVACY TESTS PASSED`);
})().catch((e) => { console.error("FAILED:", e); process.exit(1); });