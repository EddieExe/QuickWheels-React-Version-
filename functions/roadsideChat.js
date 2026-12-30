/* global module */
// functions/roadsideChat.js
// Chat on a roadside request (customer <-> dealer / QuickWheels). The SERVER writes every message, so nobody can
// pretend to be someone else. Messages live in assistance_requests/{id}.messages, like the SOS chat.
const CLOSED = ["completed", "resolved", "cancelled"];
const MAX_MESSAGES = 200;

async function sendRoadsideMessageCore({ db, FieldValue, uid, who, requestId, text, now = () => new Date() }) {
  const t = String(text == null ? "" : text).trim().slice(0, 500);
  const id = String(requestId || "");
  if (!t) return { ok: false, code: "invalid-argument", message: "Write a message first." };
  if (!id || id.includes("/")) return { ok: false, code: "invalid-argument", message: "Unknown request." };
  const ref = db.collection("assistance_requests").doc(id);
  const snap = await ref.get();
  const r = snap.exists ? snap.data() : null;
  if (!r || r.isSos) return { ok: false, code: "not-found", message: "Request not found." };

  let from = null;
  if (r.userId === uid) from = "customer";
  else if (who.isAdmin) from = "admin";
  else if (who.dealerId && who.dealerId === r.dealerId) from = "dealer";
  if (!from) return { ok: false, code: "permission-denied", message: "This is not your request." };
  if (CLOSED.includes(r.status)) return { ok: false, code: "failed-precondition", message: "This request is closed." };
  const old = Array.isArray(r.messages) ? r.messages : [];
  if (old.length >= MAX_MESSAGES) return { ok: false, code: "resource-exhausted", message: "This chat is full. Please call instead." };

  const name = from === "admin" ? "QuickWheels" : from === "dealer" ? "Your dealer" : String(r.userName || "Customer").slice(0, 60);
  await ref.update({ messages: FieldValue.arrayUnion({ from, by: uid, name, text: t, timestamp: now().toISOString() }) });

  // Tell the other side. The bell notice also sends the phone alert.
  const bookingId = r.bookingDocId || r.bookingId || null;
  const base = { origin: "roadside", bookingId, read: false, title: "Roadside message", message: `${name}: ${t}`.slice(0, 240), createdAt: FieldValue.serverTimestamp() };
  const out = [];
  if (from !== "customer" && r.userId) {
    out.push(db.collection("notifications").add({ ...base, userId: r.userId, type: "assistance_update", icon: "💬", color: "#f59e0b", priority: "high", link: null, metadata: { requestId: id } }));
  }
  if (from !== "dealer" && r.dealerId) {
    out.push(db.collection("dealer_notifications").add({ ...base, dealerId: r.dealerId, type: "breakdown_request", icon: "💬", accent: "#f59e0b", metadata: { requestId: id } }));
  }
  // QuickWheels hears customers, and dealers only once it has joined the chat.
  if (from === "customer" || (from === "dealer" && old.some((m) => m.from === "admin"))) {
    out.push(db.collection("admin_notifications").add({ ...base, type: "breakdown_request", icon: "💬", accent: "#f59e0b", metadata: { requestId: id, dealerId: r.dealerId || null } }));
  }
  await Promise.all(out).catch((e) => console.error("roadside chat notice failed:", e.message)); // the message is already saved
  return { ok: true };
}

module.exports = { sendRoadsideMessageCore, CLOSED };
