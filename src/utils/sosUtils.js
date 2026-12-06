// src/utils/sosUtils.js
// Everything the screens need to handle an SOS: helpers (phone / map links, timers, labels) and the Firestore actions.
// An SOS is a request in "assistance_requests" with isSos: true. The server creates it when the customer presses SOS
// (functions/sosAlerts.js); the customer, the dealer and the admin then work on that one record, live.
import {
  collection, doc, onSnapshot, query, where, limit, updateDoc, arrayUnion, serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

export const SOS_ACTIVE = ["pending", "confirmed", "dispatched", "en_route", "arrived", "in_progress"];
export const isSosActive = (r) => !!r && SOS_ACTIVE.includes(r.status);

export const SOS_STATUS = {
  pending:     { label: "Waiting for response", short: "NEW",         color: "#ef4444" },
  confirmed:   { label: "Responding",           short: "RESPONDING",  color: "#f59e0b" },
  dispatched:  { label: "Help dispatched",      short: "DISPATCHED",  color: "#3b82f6" },
  en_route:    { label: "Help on the way",      short: "EN ROUTE",    color: "#4ce3f7" },
  arrived:     { label: "Help arrived",         short: "ARRIVED",     color: "#a855f7" },
  in_progress: { label: "Assisting",            short: "ASSISTING",   color: "#f97316" },
  completed:   { label: "Resolved",             short: "RESOLVED",    color: "#22c55e" },
  cancelled:   { label: "Cancelled",            short: "CANCELLED",   color: "#94a3b8" },
};

// The customer's progress bar (what the customer sees).
export const SOS_STEPS = [
  { status: "pending", label: "Alert sent" },
  { status: "confirmed", label: "Dealer has seen it" },
  { status: "dispatched", label: "Help dispatched" },
  { status: "en_route", label: "Help on the way" },
  { status: "arrived", label: "Help arrived" },
  { status: "completed", label: "Resolved" },
];

// The one button a responder needs next.
export const NEXT_ACTION = {
  pending:     { to: "confirmed",  label: "I'm responding",    note: "Responder acknowledged the SOS" },
  confirmed:   { to: "dispatched", label: "Dispatch help",     note: "Help dispatched", needsProvider: true },
  dispatched:  { to: "en_route",   label: "Help is on the way", note: "Help is on the way" },
  en_route:    { to: "arrived",    label: "Help has arrived",  note: "Help arrived at the location" },
  arrived:     { to: "completed",  label: "Resolve SOS",       note: "SOS resolved" },
  in_progress: { to: "completed",  label: "Resolve SOS",       note: "SOS resolved" },
};

// ---------- small helpers ----------
export function toDate(v) {
  if (!v) return null;
  try {
    if (typeof v.toDate === "function") return v.toDate();
    if (typeof v.seconds === "number") return new Date(v.seconds * 1000);
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch (e) {
    return null;
  }
}

export function elapsedSeconds(v, now = Date.now()) {
  const d = toDate(v);
  return d ? Math.max(0, Math.floor((now - d.getTime()) / 1000)) : null;
}

export function formatElapsed(sec) {
  if (sec === null || sec === undefined) return "";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${String(sec % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatAgo(v, now = Date.now()) {
  const s = elapsedSeconds(v, now);
  if (s === null) return "";
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m ago` : `${Math.floor(h / 24)}d ago`;
}

const digits = (p) => String(p || "").replace(/[^\d+]/g, "");
export function telHref(phone) {
  const d = digits(phone);
  return d.replace(/\+/g, "").length >= 3 ? `tel:${d}` : "";
}
export function smsHref(phone, text = "") {
  const d = digits(phone);
  return d.replace(/\+/g, "").length >= 3 ? `sms:${d}${text ? `?body=${encodeURIComponent(text)}` : ""}` : "";
}
export function whatsappHref(phone, text = "") {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length === 10) d = `91${d}`; // a bare 10-digit number is an Indian mobile
  return d.length >= 8 ? `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ""}` : "";
}

export function hasLocation(loc) {
  return !!loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng)) && loc.lat !== null && loc.lng !== null;
}
export const mapsHref = (loc) => (hasLocation(loc) ? `https://maps.google.com/?q=${loc.lat},${loc.lng}` : "");
export const directionsHref = (loc) => (hasLocation(loc) ? `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}&travelmode=driving` : "");
// The classic embed needs no API key and shows a pin that follows the position.
export const embedSrc = (loc) => (hasLocation(loc) ? `https://maps.google.com/maps?q=${Number(loc.lat)},${Number(loc.lng)}&z=16&output=embed` : "");

// How fresh is the customer's position?
export function locationFreshness(r, now = Date.now()) {
  const s = elapsedSeconds(r && r.locationUpdatedAt, now);
  if (!hasLocation(r && r.location)) return { label: "No location received", stale: true, level: "none" };
  if (s === null) return { label: "Location received", stale: false, level: "ok" };
  if (s <= 45) return { label: "Live now", stale: false, level: "live" };
  if (s <= 180) return { label: `Updated ${formatAgo(r.locationUpdatedAt, now)}`, stale: false, level: "ok" };
  return { label: `Last seen ${formatAgo(r.locationUpdatedAt, now)}: may have moved`, stale: true, level: "stale" };
}

export const sortSos = (list) =>
  [...list].sort((a, b) => {
    const A = isSosActive(a) ? 0 : 1;
    const B = isSosActive(b) ? 0 : 1;
    if (A !== B) return A - B;
    return (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0);
  });

// ---------- Firestore: reading (live) ----------
const withId = (d) => ({ id: d.id, ...d.data() });

export function subscribeSosRequest(id, onData, onError) {
  return onSnapshot(doc(db, "assistance_requests", id), (s) => onData(s.exists() ? withId(s) : null), (e) => onError && onError(e));
}

// Every SOS (admin). Sorted here, so no database index is needed.
export function subscribeAllSos(onData, onError) {
  return onSnapshot(
    query(collection(db, "assistance_requests"), where("isSos", "==", true), limit(300)),
    (snap) => onData(sortSos(snap.docs.map(withId))),
    (e) => onError && onError(e),
  );
}

// The customer's own active SOS (usually none or one).
export function subscribeUserActiveSos(uid, onData, onError) {
  return onSnapshot(
    query(collection(db, "assistance_requests"), where("userId", "==", uid), where("isSos", "==", true), where("status", "in", SOS_ACTIVE)),
    (snap) => onData(sortSos(snap.docs.map(withId))[0] || null),
    (e) => onError && onError(e),
  );
}

// ---------- Firestore: acting ----------
const entry = (status, note, by, extra = {}) => ({ status, timestamp: new Date().toISOString(), note: String(note || "").slice(0, 300), by, ...extra });

// actor = { role: "dealer" | "admin" | "customer", name }
export async function updateSosStatus(requestId, newStatus, { note = "", actor, provider = null, from = null } = {}) {
  try {
    const upd = {
      status: newStatus,
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(entry(newStatus, note, actor)),
    };
    if (actor && actor.role !== "customer") upd.respondedBy = actor;
    if (from === "pending") upd.acknowledgedAt = serverTimestamp();
    if (provider && provider.name) upd.assignedProvider = { name: String(provider.name).slice(0, 80), phone: String(provider.phone || "").slice(0, 30) };
    if (newStatus === "completed") upd.completedAt = serverTimestamp();
    if (newStatus === "cancelled") upd.cancelledBy = (actor && actor.role) || "staff";
    await updateDoc(doc(db, "assistance_requests", requestId), upd);
    return { success: true };
  } catch (err) {
    console.error("[sos] status update failed:", err);
    return { success: false, error: err.message };
  }
}

export async function addSosNote(requestId, status, note, actor) {
  try {
    await updateDoc(doc(db, "assistance_requests", requestId), {
      updatedAt: serverTimestamp(),
      statusHistory: arrayUnion(entry(status, note, actor, { type: "note" })),
    });
    return { success: true };
  } catch (err) {
    console.error("[sos] note failed:", err);
    return { success: false, error: err.message };
  }
}

// The customer keeps the position fresh while the SOS is active. A position update does not change the status.
export async function pushSosLocation(requestId, loc) {
  if (!hasLocation(loc)) return { success: false };
  try {
    await updateDoc(doc(db, "assistance_requests", requestId), {
      location: {
        lat: Number(loc.lat), lng: Number(loc.lng), accuracy: Number.isFinite(Number(loc.accuracy)) ? Number(loc.accuracy) : null,
        address: "Live location", googleMapsUrl: `https://maps.google.com/?q=${loc.lat},${loc.lng}`,
      },
      locationUpdatedAt: serverTimestamp(),
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export function cancelSosByCustomer(requestId, customerName) {
  return updateSosStatus(requestId, "cancelled", { note: "Cancelled by the customer (false alarm)", actor: { role: "customer", name: customerName || "Customer" } });
}

// ---------- problem type, messages, phone ----------
export const PROBLEM_TYPES = [
  { id: "accident", label: "Accident", icon: "\u{1F4A5}" },
  { id: "medical", label: "Medical emergency", icon: "\u{1FA7A}" },
  { id: "breakdown", label: "Car broke down", icon: "\u{1F527}" },
  { id: "unsafe", label: "I feel unsafe", icon: "\u26A0\uFE0F" },
  { id: "fire", label: "Fire / smoke", icon: "\u{1F525}" },
  { id: "other", label: "Something else", icon: "\u{1F4AC}" },
];
export const problemLabel = (id) => (PROBLEM_TYPES.find((p) => p.id === id) || {}).label || "";

// Ready-made messages for the responder (tap, edit if needed, send).
export const QUICK_REPLIES = [
  "We received your SOS. Help is being arranged. Please stay where you are.",
  "Are you safe? Please reply or call us.",
  "Please share a nearby landmark or your exact situation.",
  "Help is on the way. Please stay in a safe place away from traffic.",
  "Our team will call you in a minute. Please keep your phone with you.",
];

export const messagesOf = (r) => (r && Array.isArray(r.messages) ? [...r.messages].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp))) : []);

// A message everybody on the SOS can read. from = "customer" | "dealer" | "admin"
export async function sendSosMessage(requestId, text, actor) {
  const t = String(text || "").trim().slice(0, 500);
  if (t.length < 1) return { success: false, error: "Write a message first." };
  try {
    await updateDoc(doc(db, "assistance_requests", requestId), {
      updatedAt: serverTimestamp(),
      messages: arrayUnion({ from: actor.role, name: String(actor.name || "").slice(0, 60), text: t, timestamp: new Date().toISOString() }),
    });
    return { success: true };
  } catch (err) {
    console.error("[sos] message failed:", err);
    return { success: false, error: err.message };
  }
}

// The customer says what the problem is (shown on the dealer's and the admin's card).
export async function setSosProblem(requestId, problemType) {
  try {
    await updateDoc(doc(db, "assistance_requests", requestId), { problemType, updatedAt: serverTimestamp() });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// No phone number on the account: the customer can add it while the SOS is open, so help can call them.
export async function saveCustomerPhone(requestId, email, phone) {
  const p = String(phone || "").trim();
  if (p.replace(/\D/g, "").length < 8) return { success: false, error: "Enter a valid phone number." };
  try {
    await updateDoc(doc(db, "assistance_requests", requestId), { "customer.phone": p.slice(0, 30), updatedAt: serverTimestamp() });
  } catch (err) {
    return { success: false, error: err.message };
  }
  if (email) { try { await updateDoc(doc(db, "users", email), { phone: p.slice(0, 30) }); } catch (e) { /* the SOS record already has it */ } }
  return { success: true };
}

// ---------- more live lists ----------
// Every SOS of one dealer (open and closed): the dealer's "needs attention" tray.
export function subscribeDealerSos(dealerId, onData, onError) {
  return onSnapshot(
    query(collection(db, "assistance_requests"), where("dealerId", "==", dealerId), where("isSos", "==", true), limit(100)),
    (snap) => onData(sortSos(snap.docs.map(withId))),
    (e) => onError && onError(e),
  );
}

// All SOS of one customer (open and closed): "My SOS" history.
export function subscribeUserSos(uid, onData, onError) {
  return onSnapshot(
    query(collection(db, "assistance_requests"), where("userId", "==", uid), where("isSos", "==", true), limit(100)),
    (snap) => onData(sortSos(snap.docs.map(withId))),
    (e) => onError && onError(e),
  );
}