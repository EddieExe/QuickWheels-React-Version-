/* global module */
// functions/dealerRazorpay.js
// PART 2 of the money model: every dealer connects THEIR OWN Razorpay account, so customers' rental and deposit
// payments go straight to the dealer (QuickWheels never holds that money). The dealer's Key Secret is stored
// ENCRYPTED on the server (AES-256-GCM) and is never sent back to a browser.
//   account "dealer"   = the dealer's own Razorpay account
//   account "platform" = QuickWheels' own Razorpay account: used for commission payments, and in TEST mode as a
//                        stand-in for dealers who have not connected yet (demo). Never used for rentals in live mode.
// The encryption key is derived from the platform Razorpay secret (no extra secret to manage). If that secret is
// ever changed, dealers simply connect again.
const KEY_ID_RE = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;
const SECRET_RE = /^[A-Za-z0-9]{16,64}$/;

function makeDealerRazorpay({ db, crypto, FieldValue, HttpsError, platform, fetchFn }) {
  const doFetch = fetchFn || ((...a) => fetch(...a));
  const modeOf = (keyId) => (String(keyId).startsWith("rzp_live_") ? "live" : "test");
  const platformMode = () => modeOf(platform.keyId());
  const aesKey = () => crypto.createHash("sha256").update(`quickwheels-dealer-keys-v1|${platform.keySecret()}`).digest();

  function encrypt(plain) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", aesKey(), iv);
    const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
    return { iv: iv.toString("base64"), data: data.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
  }
  function decrypt(p) {
    const decipher = crypto.createDecipheriv("aes-256-gcm", aesKey(), Buffer.from(p.iv, "base64"));
    decipher.setAuthTag(Buffer.from(p.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(p.data, "base64")), decipher.final()]).toString("utf8");
  }

  const ref = (dealerId) => db.collection("dealers").doc(dealerId).collection("private").doc("razorpay");

  async function dealerCreds(dealerId) {
    if (!dealerId) return null;
    const s = await ref(dealerId).get();
    if (!s.exists) return null;
    const d = s.data();
    try { return { keyId: d.keyId, keySecret: decrypt(d.secret), mode: d.mode }; } catch { return null; }
  }
  const platformCreds = () => ({ keyId: platform.keyId(), keySecret: platform.keySecret(), mode: platformMode() });

  // The credentials of the account that took (or will take) a payment.
  async function credsFor(account, dealerId) {
    if (account === "dealer") {
      const c = await dealerCreds(dealerId);
      if (!c) throw new HttpsError("failed-precondition", "This dealer's online payment account is not available. Please pay at pickup.");
      return c;
    }
    return platformCreds();
  }

  // Which account takes a NEW payment for this dealer.
  async function chooseAccount(dealerId) {
    const c = await dealerCreds(dealerId);
    if (c && c.mode === platformMode()) return { account: "dealer" };
    if (platformMode() === "test") return { account: "platform" }; // demo: QuickWheels' test account stands in
    throw new HttpsError("failed-precondition", "This dealer has not set up online payments yet. Please pay at pickup.");
  }

  // Asks Razorpay itself whether these keys work (a harmless read-only call).
  async function keysWork(keyId, keySecret) {
    const token = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await doFetch("https://api.razorpay.com/v1/orders?count=1", { headers: { Authorization: `Basic ${token}` } });
    if (res.status === 401 || res.status === 403) return false;
    if (!res.ok) throw new HttpsError("unavailable", "Razorpay could not be reached to check the keys. Please try again in a moment.");
    return true;
  }

  async function connect(who, data) {
    if (!who.dealerId) throw new HttpsError("permission-denied", "Only an approved dealer can connect a Razorpay account.");
    const keyId = String((data && data.keyId) || "").trim();
    const keySecret = String((data && data.keySecret) || "").trim();
    if (!KEY_ID_RE.test(keyId)) throw new HttpsError("invalid-argument", "The Key ID should look like rzp_test_xxxxxxxx (or rzp_live_xxxxxxxx).");
    if (!SECRET_RE.test(keySecret)) throw new HttpsError("invalid-argument", "The Key Secret looks wrong. Copy it again from your Razorpay dashboard.");
    const mode = modeOf(keyId);
    if (mode !== platformMode()) {
      throw new HttpsError("failed-precondition", platformMode() === "test"
        ? "QuickWheels is in test mode. Please use your Razorpay TEST keys (they start with rzp_test_)."
        : "Please use your Razorpay LIVE keys (they start with rzp_live_).");
    }
    if (!(await keysWork(keyId, keySecret))) throw new HttpsError("invalid-argument", "Razorpay did not accept these keys. Check the Key ID and Key Secret and try again.");
    await ref(who.dealerId).set({ keyId, secret: encrypt(keySecret), mode, connectedAt: FieldValue.serverTimestamp(), connectedBy: who.email || null });
    try {
      await db.collection("admin_audit_logs").add({ action: "dealer_razorpay_connected", by: who.email || null, dealerId: who.dealerId, keyId, mode, createdAt: FieldValue.serverTimestamp() });
    } catch (e) { console.error("[dealerRazorpay] audit failed:", e.message); }
    return { connected: true, keyId, mode };
  }

  // Never returns the secret.
  async function status(who, data) {
    const dealerId = who.isAdmin ? String((data && data.dealerId) || who.dealerId || "") : who.dealerId;
    if (!dealerId) throw new HttpsError("permission-denied", "Not allowed.");
    const s = await ref(dealerId).get();
    if (!s.exists) return { connected: false, platformMode: platformMode() };
    const d = s.data();
    const at = d.connectedAt && typeof d.connectedAt.toDate === "function" ? d.connectedAt.toDate().toISOString() : null;
    return { connected: true, keyId: d.keyId, mode: d.mode, usable: d.mode === platformMode(), platformMode: platformMode(), connectedAt: at };
  }

  // ADMIN only: the connection state of EVERY dealer in one call (for the "Online payments" badge on the Dealers screen).
  // It reads each dealer's private razorpay record on the server and sends back only connected / mode / usable: never a key or a secret.
  async function statusForAll(who) {
    if (!who.isAdmin) throw new HttpsError("permission-denied", "Only the admin can do this.");
    const snap = await db.collection("dealers").get();
    const ids = snap.docs.map((x) => x.id);
    const out = {};
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      const docs = await db.getAll(...part.map(ref));
      docs.forEach((s, k) => {
        if (!s.exists) { out[part[k]] = { connected: false }; return; }
        const mode = s.data().mode;
        out[part[k]] = { connected: true, mode, usable: mode === platformMode() };
      });
    }
    return { platformMode: platformMode(), dealers: out };
  }

  return { credsFor, chooseAccount, connect, status, statusForAll, encrypt, decrypt, platformMode };
}

module.exports = { makeDealerRazorpay };