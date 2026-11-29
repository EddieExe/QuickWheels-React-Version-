// Tests for functions/dealerPrivacy.js (run in the functions folder: node dealer_privacy_test.js)
const assert = require("assert");
const { PRIVATE_DEALER_FIELDS, SCRUB_PUBLIC_COPY, planDealerPrivacy, makeDealerPrivacy } = require("./dealerPrivacy");

const DELETE = { __delete: true };
const FieldValue = { serverTimestamp: () => "TS", delete: () => DELETE };
function fakeDb() {
  const store = new Map();
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const docRef = (p) => ({
    async get() { const d = store.get(p); return { exists: !!d, data: () => clone(d) }; },
    async set(v, o) { store.set(p, o && o.merge ? { ...(store.get(p) || {}), ...clone(v) } : clone(v)); },
    async update(patch) { const cur = { ...(store.get(p) || {}) }; for (const [k, v] of Object.entries(patch)) { if (v && v.__delete) delete cur[k]; else cur[k] = v; } store.set(p, cur); },
    collection: (c) => ({ doc: (id) => docRef(p + "/" + c + "/" + id) }),
  });
  return { store, collection: (c) => ({ doc: (id) => docRef(c + "/" + id) }) };
}
const SIGNUP = { ownerName: "Samiksha", ownerEmail: "sam@t.com", businessName: "Sam's", city: "Pune", phone: "8080", gstNumber: "27ABC", description: "d", status: "pending", rating: 0, totalBookings: 0, totalRevenue: 0, logo: "" };
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

(async () => {
  await t("only private details are listed as private; what customers see stays public", () => {
    for (const k of ["ownerEmail", "ownerName", "commissionRate", "totalRevenue", "adminActionReason", "suspendedBy"]) assert.ok(PRIVATE_DEALER_FIELDS.includes(k), k);
    for (const k of ["businessName", "businessAddress", "city", "state", "phone", "gstNumber", "description", "logo", "status", "rating", "securityDeposit", "lat", "lng", "verificationStatus", "documents", "email"]) assert.ok(!PRIVATE_DEALER_FIELDS.includes(k), k + " must stay public");
    assert.equal(SCRUB_PUBLIC_COPY, true); // step 2 is on: the real default removes the public copy
  });
  await t("plan: copies only fields the private record lacks; never overwrites; scrub only when asked", () => {
    const p = planDealerPrivacy({ ...SIGNUP, commissionRate: 0.1 }, { commissionRate: 0.15 }, false);
    assert.equal(p.toPrivate.ownerEmail, "sam@t.com"); assert.equal(p.toPrivate.totalRevenue, 0);
    assert.ok(!("commissionRate" in p.toPrivate)); // the newer private rate wins
    assert.ok(!("businessName" in p.toPrivate) && !("phone" in p.toPrivate));
    assert.deepEqual(p.removeFromPublic, []);
    const s = planDealerPrivacy({ ...SIGNUP, commissionRate: 0.1 }, { commissionRate: 0.15 }, true);
    assert.ok(s.removeFromPublic.includes("commissionRate") && s.removeFromPublic.includes("ownerEmail"));
    assert.ok(!s.removeFromPublic.includes("businessName"));
    assert.deepEqual(planDealerPrivacy({ businessName: "x" }, {}, true), { toPrivate: {}, removeFromPublic: [] });
    assert.deepEqual(planDealerPrivacy(null, null, true), { toPrivate: {}, removeFromPublic: [] });
  });
  await t("with the shipped default (step 2), a plain apply() removes private fields from the public record", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", { ...SIGNUP, commissionRate: 0.1 });
    const dp = makeDealerPrivacy({ db, FieldValue }); // no scrub argument: uses the file's setting
    await dp.apply("dA", db.store.get("dealers/dA"));
    assert.ok(!("ownerEmail" in db.store.get("dealers/dA")) && !("commissionRate" in db.store.get("dealers/dA")));
    assert.equal(db.store.get("dealers/dA/private/profile").ownerEmail, "sam@t.com");
    assert.equal(db.store.get("dealers/dA").businessName, "Sam's");
  });
  await t("step 1 (no scrub): private copy is made, public record untouched, running again changes nothing", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", { ...SIGNUP });
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: false });
    assert.deepEqual(await dp.apply("dA", db.store.get("dealers/dA")), { copied: 4, removed: 0, docsCopied: 0, docFieldsRemoved: 0 });
    const priv = db.store.get("dealers/dA/private/profile");
    assert.equal(priv.ownerEmail, "sam@t.com"); assert.equal(priv.ownerName, "Samiksha"); assert.equal(priv.totalBookings, 0);
    assert.equal(db.store.get("dealers/dA").ownerEmail, "sam@t.com"); // still public in step 1
    assert.deepEqual(await dp.apply("dA", db.store.get("dealers/dA")), { copied: 0, removed: 0, docsCopied: 0, docFieldsRemoved: 0 });
  });
  await t("a rate the admin saved privately is never overwritten by an older public value", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", { ...SIGNUP, commissionRate: 0.1 }); db.store.set("dealers/dA/private/profile", { commissionRate: 0.18 });
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: false });
    await dp.apply("dA", db.store.get("dealers/dA"));
    assert.equal(db.store.get("dealers/dA/private/profile").commissionRate, 0.18);
    assert.equal(await dp.commissionRateOf("dA"), 0.18);
  });
  await t("step 2 (scrub): private copy first, then the public fields are removed; business details stay; a new signup is cleaned", async () => {
    const db = fakeDb(); db.store.set("dealers/dA", { ...SIGNUP, commissionRate: 0.1, adminActionReason: "late payments" });
    const dp = makeDealerPrivacy({ db, FieldValue, scrub: true });
    const r = await dp.apply("dA", db.store.get("dealers/dA"));
    assert.equal(r.removed, 6); // ownerName, ownerEmail, totalBookings, totalRevenue, commissionRate, adminActionReason
    const pub = db.store.get("dealers/dA");
    for (const k of PRIVATE_DEALER_FIELDS) assert.ok(!(k in pub), k + " should be gone from the public record");
    assert.equal(pub.businessName, "Sam's"); assert.equal(pub.phone, "8080"); assert.equal(pub.gstNumber, "27ABC"); assert.equal(pub.status, "pending");
    const priv = db.store.get("dealers/dA/private/profile");
    assert.equal(priv.ownerEmail, "sam@t.com"); assert.equal(priv.commissionRate, 0.1); assert.equal(priv.adminActionReason, "late payments");
    assert.deepEqual(await dp.apply("dA", db.store.get("dealers/dA")), { copied: 0, removed: 0, docsCopied: 0, docFieldsRemoved: 0 }); // second run: nothing to do (no loop)
    db.store.set("dealers/dB", { ...SIGNUP, ownerEmail: "new@t.com" }); // a brand-new signup writes them publicly again
    await dp.apply("dB", db.store.get("dealers/dB"));
    assert.ok(!("ownerEmail" in db.store.get("dealers/dB"))); assert.equal(db.store.get("dealers/dB/private/profile").ownerEmail, "new@t.com");
  });
  await t("commission rate lookup: private first, old public value next, nothing otherwise", async () => {
    const db = fakeDb(); const dp = makeDealerPrivacy({ db, FieldValue });
    db.store.set("dealers/a", { businessName: "a", commissionRate: 0.12 });
    db.store.set("dealers/b", { businessName: "b" }); db.store.set("dealers/b/private/profile", { commissionRate: 0.2 });
    db.store.set("dealers/c", { businessName: "c" });
    assert.equal(await dp.commissionRateOf("a"), 0.12); assert.equal(await dp.commissionRateOf("b"), 0.2);
    assert.equal(await dp.commissionRateOf("c"), undefined); assert.equal(await dp.commissionRateOf("missing"), undefined);
  });
  console.log(`\nALL ${n} DEALER-PRIVACY TESTS PASSED`);
})().catch((e) => { console.error("FAILED:", e); process.exit(1); });