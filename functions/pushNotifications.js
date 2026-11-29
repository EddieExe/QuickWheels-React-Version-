// functions/pushNotifications.js
// Browser push messages (Firebase Cloud Messaging, free). A device is registered once (registerToken); after that every
// saved notice (customer, dealer or admin) also becomes a push message, so people hear about it even when QuickWheels
// is closed. Only this server reads or writes the tokens (push_tokens is closed to browsers in firestore.rules).
//
// The message carries DATA only (title, body, link). The service worker in /public shows it, and stays silent when the
// site is already open and in front (the bell and the ding-ding do that job there).
const crypto = require("crypto");
const { KINDS, CATEGORIES, effectivePrefs, cleanKindPrefs, shouldSend } = require("./notificationCategories");

const DEAD = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);
const MAX_DEVICES_PER_PERSON = 10;

const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const tokenId = (token) => crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);

// Only a path on our own site is allowed as a link.
function safeLink(v) {
  const s = typeof v === "string" ? v : "";
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\") || /[\u0000-\u001f]/.test(s) || s.length > 300) return "/";
  return s;
}

function makePush({ db, FieldValue, getMessaging, HttpsError }) {
  async function tokenDocsFor(rec) {
    let q = db.collection("push_tokens");
    if (rec.uid) q = q.where("uid", "==", rec.uid);
    else if (rec.dealerId) q = q.where("dealerId", "==", rec.dealerId);
    else if (rec.admin) q = q.where("isAdmin", "==", true);
    else return [];
    const snap = await q.limit(100).get();
    return snap.docs;
  }

  // The saved notification preferences of the people who own these devices (one read per person). A person with no saved record
  // simply gets the defaults. If reading fails, alerts are sent anyway (a broken settings read must never hide an alert).
  async function prefsFor(uids) {
    const out = new Map();
    const list = [...uids];
    for (let i = 0; i < list.length; i += 100) {
      const snaps = await db.getAll(...list.slice(i, i + 100).map((u) => db.collection("notification_prefs").doc(u)));
      snaps.forEach((sn) => out.set(sn.id, sn.exists ? sn.data() : null));
    }
    return out;
  }

  // rec = { uid } | { dealerId } | { admin: true };  msg = { title, body, link, tag, type, cat?, must? }
  async function sendPush(rec, msg) {
    const all = await tokenDocsFor(rec);
    if (!all.length) return { sent: 0, failed: 0, removed: 0, devices: 0, muted: 0, errors: [] };
    // Each device is checked against ITS OWN owner's switches and quiet hours (a dealer alert goes to several people).
    const kind = rec.uid ? "customer" : rec.dealerId ? "dealer" : "admin";
    let docs = all;
    try {
      const prefs = await prefsFor(new Set(all.map((d) => d.data().uid).filter(Boolean)));
      const now = Date.now();
      docs = all.filter((d) => shouldSend(kind, msg, prefs.get(d.data().uid), now).send);
    } catch (e) {
      console.error("[push] preferences could not be read, sending anyway:", e.message);
      docs = all;
    }
    const muted = all.length - docs.length;
    if (!docs.length) return { sent: 0, failed: 0, removed: 0, devices: all.length, muted, errors: [] };
    const data = {
      title: clip(msg.title, 100) || "QuickWheels",
      body: clip(msg.body, 240),
      link: safeLink(msg.link),
      tag: clip(msg.tag, 60),
      type: clip(msg.type, 40),
    };
    let sent = 0, failed = 0;
    const dead = [];
    const errors = new Set();
    for (let i = 0; i < docs.length; i += 500) {
      const chunk = docs.slice(i, i + 500);
      const res = await getMessaging().sendEachForMulticast({
        tokens: chunk.map((d) => d.data().token),
        data,
        webpush: { headers: { Urgency: "high", TTL: "86400" } },
      });
      res.responses.forEach((r, k) => {
        if (r.success) sent++;
        else {
          failed++;
          errors.add((r.error && r.error.code) || "unknown");
          if (r.error && DEAD.has(r.error.code)) dead.push(chunk[k].ref); // the browser forgot this device: clean up
        }
      });
    }
    await Promise.all(dead.map((ref) => ref.delete().catch(() => {})));
    return { sent, failed, removed: dead.length, devices: all.length, muted, errors: [...errors] };
  }

  // who = { uid, email, isAdmin, dealerId } worked out on the server from the signed-in caller (never from the browser)
  async function registerToken(who, data) {
    const token = data && data.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 4096)
      throw new HttpsError("invalid-argument", "Invalid device token.");
    const ref = db.collection("push_tokens").doc(tokenId(token));
    const old = await ref.get();
    await ref.set({
      token,
      uid: who.uid,
      email: who.email || null,
      isAdmin: who.isAdmin === true,
      dealerId: who.dealerId || null,
      platform: clip(data.platform, 30),
      createdAt: old.exists && old.data().createdAt ? old.data().createdAt : FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    });
    // keep only the newest devices of one person
    const mine = await db.collection("push_tokens").where("uid", "==", who.uid).get();
    if (mine.size > MAX_DEVICES_PER_PERSON) {
      const ms = (d) => { const t = d.data().lastSeenAt; return t && t.toMillis ? t.toMillis() : 0; };
      const extra = mine.docs.filter((d) => d.id !== ref.id).sort((a, b) => ms(a) - ms(b)).slice(0, mine.size - MAX_DEVICES_PER_PERSON);
      await Promise.all(extra.map((d) => d.ref.delete().catch(() => {})));
    }
    return { success: true };
  }

  // A person can only remove their OWN device.
  async function unregisterToken(uid, data) {
    const token = data && data.token;
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) return { success: true };
    const ref = db.collection("push_tokens").doc(tokenId(token));
    const snap = await ref.get();
    if (snap.exists && snap.data().uid === uid) await ref.delete();
    return { success: true };
  }

  // ── notification preferences (notification_prefs/{uid}); the browser never touches the collection, only these two steps ──
  // who = { uid, isAdmin, dealerId } worked out on the server. Dealer and admin settings exist only for people who hold that role.
  const kindsFor = (who) => KINDS.filter((k) => k === "customer" || (k === "dealer" && !!who.dealerId) || (k === "admin" && !!who.isAdmin));

  async function getPrefs(who) {
    const snap = await db.collection("notification_prefs").doc(who.uid).get();
    const saved = snap.exists ? snap.data() : {};
    const prefs = {};
    for (const k of kindsFor(who)) prefs[k] = effectivePrefs(k, saved[k]);
    return { prefs, roles: { dealer: !!who.dealerId, admin: !!who.isAdmin } };
  }

  async function savePrefs(who, data) {
    const input = data && data.prefs;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpsError("invalid-argument", "Invalid settings.");
    const update = {};
    for (const k of kindsFor(who)) {
      if (input[k] === undefined) continue;
      const r = cleanKindPrefs(k, input[k]);
      if (!r.ok) throw new HttpsError("invalid-argument", r.message);
      update[k] = r.value;
    }
    if (!Object.keys(update).length) throw new HttpsError("invalid-argument", "Nothing to save.");
    update.updatedAt = FieldValue.serverTimestamp();
    await db.collection("notification_prefs").doc(who.uid).set(update, { merge: true });
    return getPrefs(who);
  }

  return { sendPush, registerToken, unregisterToken, safeLink, tokenId, getPrefs, savePrefs };
}

module.exports = { makePush, safeLink, tokenId, CATEGORIES };