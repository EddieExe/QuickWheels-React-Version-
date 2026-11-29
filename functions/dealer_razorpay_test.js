// Tests for functions/dealerRazorpay.js (run in the functions folder: node dealer_razorpay_test.js)
const assert = require("assert");
const crypto = require("crypto");
const { makeDealerRazorpay } = require("./dealerRazorpay");

class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const FieldValue = { serverTimestamp: () => ({ __ts: "2026-10-30T10:00:00.000Z" }) };
// the fake database hands timestamps back like Firestore does (an object with toDate())
const revive = (_k, v) => (v && v.__ts ? { toDate: () => new Date(v.__ts) } : v);
function fakeDb() {
  const store = new Map(); let n = 0;
  const docRef = (p) => ({ async get() { const d = store.get(p); return { exists: !!d, data: () => JSON.parse(JSON.stringify(d), revive) }; }, async set(v) { store.set(p, JSON.parse(JSON.stringify(v))); }, collection: (c) => colRef(p + "/" + c) });
  const colRef = (p) => ({ doc: (id) => docRef(p + "/" + id), async add(v) { store.set(p + "/auto" + ++n, JSON.parse(JSON.stringify(v))); } });
  return { store, collection: colRef };
}
const mk = ({ platformKey = "rzp_test_PLATFORM1", valid = () => true, down = false } = {}) => {
  const db = fakeDb(); const calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, opts }); if (down) return { ok: false, status: 500 }; const ok = valid(opts.headers.Authorization); return { ok, status: ok ? 200 : 401 }; };
  const rz = makeDealerRazorpay({ db, crypto, FieldValue, HttpsError, fetchFn, platform: { keyId: () => platformKey, keySecret: () => "PLATFORMSECRET1234567890" } });
  return { db, rz, calls };
};
const dealer = { email: "sam@t.com", dealerId: "dA", isAdmin: false };
const admin = { email: "admin@t.com", isAdmin: true };
const code = async (p) => { try { await p; return "OK"; } catch (e) { return e.code || e.message; } };
const KEY = "rzp_test_ABCDEF123456"; const SECRET = "abcdefghij0123456789ABCD";
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

(async () => {
  await t("encryption round-trips and the ciphertext never contains the secret; tampering is detected", async () => {
    const { rz } = mk();
    const e = rz.encrypt(SECRET);
    assert.ok(!JSON.stringify(e).includes(SECRET));
    assert.equal(rz.decrypt(e), SECRET);
    assert.notEqual(rz.encrypt(SECRET).data, rz.encrypt(SECRET).data); // fresh random IV every time
    assert.throws(() => rz.decrypt({ ...e, data: Buffer.from("x" + Buffer.from(e.data, "base64").toString("latin1").slice(1), "latin1").toString("base64") }));
  });
  await t("connect: only a dealer; checks both formats; mode must match the platform; Razorpay must accept the keys", async () => {
    const { rz, db } = mk({ valid: (auth) => auth === "Basic " + Buffer.from(`${KEY}:${SECRET}`).toString("base64") });
    assert.equal(await code(rz.connect({ email: "c@t.com", isAdmin: false }, { keyId: KEY, keySecret: SECRET })), "permission-denied");
    assert.equal(await code(rz.connect(admin, { keyId: KEY, keySecret: SECRET })), "permission-denied"); // admin has no dealer record
    assert.equal(await code(rz.connect(dealer, { keyId: "abc", keySecret: SECRET })), "invalid-argument");
    assert.equal(await code(rz.connect(dealer, { keyId: KEY, keySecret: "short" })), "invalid-argument");
    assert.equal(await code(rz.connect(dealer, { keyId: "rzp_live_ABCDEF123456", keySecret: SECRET })), "failed-precondition"); // live keys while the platform is in test mode
    assert.equal(await code(rz.connect(dealer, { keyId: KEY, keySecret: "wrongwrongwrong1234" })), "invalid-argument"); // Razorpay says 401
    assert.equal(db.store.size, 0); // nothing saved by any failed attempt
    const r = await rz.connect(dealer, { keyId: KEY, keySecret: SECRET });
    assert.deepEqual(r, { connected: true, keyId: KEY, mode: "test" });
    const saved = db.store.get("dealers/dA/private/razorpay");
    assert.equal(saved.keyId, KEY); assert.equal(saved.mode, "test");
    assert.ok(!JSON.stringify(saved).includes(SECRET)); // the secret is NOT stored in plain text
    assert.ok([...db.store.entries()].some(([p, v]) => p.startsWith("admin_audit_logs/") && v.action === "dealer_razorpay_connected" && !JSON.stringify(v).includes(SECRET)));
  });
  await t("connect: Razorpay down gives a clear 'try again' error and saves nothing", async () => {
    const { rz, db } = mk({ down: true });
    assert.equal(await code(rz.connect(dealer, { keyId: KEY, keySecret: SECRET })), "unavailable");
    assert.equal(db.store.size, 0);
  });
  await t("status never returns the secret; a dealer reads only their own; admin reads any", async () => {
    const { rz } = mk();
    assert.deepEqual(await rz.status(dealer, {}), { connected: false, platformMode: "test" });
    await rz.connect(dealer, { keyId: KEY, keySecret: SECRET });
    const s = await rz.status(dealer, { dealerId: "dB" }); // asking for another dealer is ignored
    assert.equal(s.connected, true); assert.equal(s.keyId, KEY); assert.equal(s.usable, true); assert.equal(s.connectedAt, "2026-10-30T10:00:00.000Z");
    assert.ok(!JSON.stringify(s).includes(SECRET));
    assert.equal((await rz.status({ email: "b@t.com", dealerId: "dB", isAdmin: false }, {})).connected, false);
    assert.equal((await rz.status(admin, { dealerId: "dA" })).connected, true);
    assert.equal(await code(rz.status({ email: "c@t.com", isAdmin: false }, {})), "permission-denied");
  });
  await t("which account takes a new payment: dealer when connected; platform only in TEST mode; error in LIVE mode", async () => {
    const test = mk();
    assert.deepEqual(await test.rz.chooseAccount("dA"), { account: "platform" }); // demo stand-in
    await test.rz.connect(dealer, { keyId: KEY, keySecret: SECRET });
    assert.deepEqual(await test.rz.chooseAccount("dA"), { account: "dealer" });
    assert.deepEqual(await test.rz.chooseAccount("dB"), { account: "platform" }); // another dealer, not connected
    const live = mk({ platformKey: "rzp_live_PLATFORM1" });
    assert.equal(await code(live.rz.chooseAccount("dA")), "failed-precondition"); // never silently collect for a dealer in live mode
    await live.rz.connect(dealer, { keyId: "rzp_live_ABCDEF123456", keySecret: SECRET });
    assert.deepEqual(await live.rz.chooseAccount("dA"), { account: "dealer" });
    // a test-mode connection left over when the platform goes live must not be used
    live.db.store.set("dealers/dX/private/razorpay", { ...live.db.store.get("dealers/dA/private/razorpay"), mode: "test", keyId: KEY });
    assert.equal(await code(live.rz.chooseAccount("dX")), "failed-precondition");
  });
  await t("credentials for a payment: the dealer's own keys come back decrypted; platform keys for platform payments; a missing/broken record fails safely", async () => {
    const { rz, db } = mk();
    await rz.connect(dealer, { keyId: KEY, keySecret: SECRET });
    const c = await rz.credsFor("dealer", "dA");
    assert.equal(c.keyId, KEY); assert.equal(c.keySecret, SECRET);
    assert.equal((await rz.credsFor("platform", "dA")).keyId, "rzp_test_PLATFORM1");
    assert.equal((await rz.credsFor(undefined, "dA")).keyId, "rzp_test_PLATFORM1"); // old bookings have no account field: platform
    assert.equal(await code(rz.credsFor("dealer", "dNone")), "failed-precondition");
    const rec = db.store.get("dealers/dA/private/razorpay"); rec.secret.tag = Buffer.from("0123456789abcdef").toString("base64"); db.store.set("dealers/dA/private/razorpay", rec);
    assert.equal(await code(rz.credsFor("dealer", "dA")), "failed-precondition"); // tampered record
  });
  console.log(`\nALL ${n} DEALER-RAZORPAY TESTS PASSED`);
})().catch((e) => { console.error("FAILED:", e); process.exit(1); });