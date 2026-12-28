// src/utils/roadsidePrices.js
// Roadside price list of ONE dealer. Firestore: roadside_prices/{dealerId}
//   approved: prices customers see (only an admin can change this)
//   pending: new prices the dealer sent, waiting for the admin
//   pendingStatus: "pending" | "approved" | "rejected"   rejectReason: text from the admin
import { db } from '../firebase';
import { doc, onSnapshot, getDoc, setDoc, serverTimestamp, deleteField } from 'firebase/firestore';

export const ROADSIDE_SERVICE_ORDER = ['flat_tire', 'battery_jumpstart', 'fuel_delivery', 'lockout', 'mechanical', 'towing'];

// Free for customers who bought the Roadside add-on (fuel, parts and towing beyond the free km are still paid).
export const ROADSIDE_FREE_WITH_ADDON = ['flat_tire', 'battery_jumpstart', 'lockout', 'mechanical'];

export const ROADSIDE_LABELS = {
  flat_tire: 'Flat Tire',
  battery_jumpstart: 'Battery Jumpstart',
  fuel_delivery: 'Fuel Delivery',
  lockout: 'Lockout Help',
  mechanical: 'Minor Repair',
  towing: 'Towing',
};

export const ROADSIDE_NOTES = {
  fuel_delivery: 'Delivery fee only. The fuel itself is charged at its real cost.',
  mechanical: 'Call-out fee only. Spare parts are charged at their real cost.',
  towing: 'Price covers the free km. Every extra km costs the price per km.',
};

export const PRICE_LIMITS = { price: 50000, perKm: 500, freeKm: 200 };

export function subscribeRoadsidePrices(dealerId, onData, onError) {
  if (!dealerId) { onData(null); return () => {}; }
  return onSnapshot(
    doc(db, 'roadside_prices', dealerId),
    (snap) => onData(snap.exists() ? { id: snap.id, ...snap.data() } : null),
    (err) => { if (onError) onError(err); }
  );
}

function wholeNumber(text, max) {
  const s = String(text == null ? '' : text).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n <= max ? n : null;
}

// drafts = { flat_tire: { price: '800' }, towing: { price: '1500', perKm: '60', freeKm: '10' }, ... }
// A service with an empty price is "not offered". Returns { ok, prices, error }.
export function cleanPriceList(drafts) {
  const prices = {};
  for (const id of ROADSIDE_SERVICE_ORDER) {
    const d = (drafts && drafts[id]) || {};
    const raw = String(d.price == null ? '' : d.price).trim();
    if (raw === '') continue;
    const label = ROADSIDE_LABELS[id];
    const price = wholeNumber(raw, PRICE_LIMITS.price);
    if (price === null) return { ok: false, prices: null, error: `${label}: price must be a whole number from 0 to ${PRICE_LIMITS.price}.` };
    const item = { price };
    if (id === 'towing') {
      const perKm = wholeNumber(d.perKm === '' || d.perKm == null ? '0' : d.perKm, PRICE_LIMITS.perKm);
      const freeKm = wholeNumber(d.freeKm === '' || d.freeKm == null ? '0' : d.freeKm, PRICE_LIMITS.freeKm);
      if (perKm === null) return { ok: false, prices: null, error: `Towing: price per km must be a whole number from 0 to ${PRICE_LIMITS.perKm}.` };
      if (freeKm === null) return { ok: false, prices: null, error: `Towing: free km must be a whole number from 0 to ${PRICE_LIMITS.freeKm}.` };
      item.perKm = perKm;
      item.freeKm = freeKm;
    }
    prices[id] = item;
  }
  if (Object.keys(prices).length === 0) return { ok: false, prices: null, error: 'Fill at least one price.' };
  return { ok: true, prices, error: '' };
}

// The dealer only ever writes "pending". The admin moves it to "approved".
export async function saveRoadsidePrices(dealerId, prices) {
  try {
    await setDoc(
      doc(db, 'roadside_prices', dealerId),
      {
        dealerId,
        pending: prices,
        pendingStatus: 'pending',
        pendingAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        rejectReason: deleteField(),
      },
      { mergeFields: ['dealerId', 'pending', 'pendingStatus', 'pendingAt', 'updatedAt', 'rejectReason'] }
    );
    return { success: true };
  } catch (error) {
    console.error('Failed to save roadside prices:', error);
    return { success: false, error: error.message };
  }
}

// Approved prices of one dealer (what customers may see). Returns null when there are none.
export async function getApprovedRoadsidePrices(dealerId) {
  if (!dealerId) return null;
  try {
    const snap = await getDoc(doc(db, 'roadside_prices', dealerId));
    return snap.exists() && snap.data().approved ? snap.data().approved : null;
  } catch (error) {
    console.error('Failed to read roadside prices:', error);
    return null;
  }
}

// What the customer is told (and agrees to) before help is requested.
//   kind "included"     -> free with the Roadside add-on
//   kind "paid"         -> the dealer's approved price
//   kind "dealer_quote" -> the dealer has no approved price for this service: the dealer sends a price later
export function buildQuote(serviceId, hasAddon, approved) {
  const label = ROADSIDE_LABELS[serviceId] || serviceId;
  const item = approved && approved[serviceId];
  if (hasAddon && ROADSIDE_FREE_WITH_ADDON.includes(serviceId)) {
    return {
      kind: 'included',
      total: 0,
      items: [{ label, amount: 0, kind: 'included' }],
      note: 'Included in your Roadside add-on. If spare parts or fuel are needed, they are charged at their real cost.',
    };
  }
  if (!item) {
    return {
      kind: 'dealer_quote',
      total: null,
      items: [],
      note: 'Your dealer will tell you the exact price before any help is sent. You can accept or decline it.',
    };
  }
  let note = ROADSIDE_NOTES[serviceId] || '';
  if (serviceId === 'towing') {
    note = `Covers the first ${item.freeKm || 0} km. Every extra km costs \u20b9${item.perKm || 0} and is added after the tow.`;
  }
  return {
    kind: 'paid',
    total: item.price,
    items: [{ label, amount: item.price, kind: 'service' }],
    note,
  };
}