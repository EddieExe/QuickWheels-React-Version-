// src/utils/roadsideFlow.js
// The dealer's side of a roadside request: who helps, what price the customer must accept, and the final charges.
// Money rules:
//  - a price the customer saw before asking (priceQuote) needs no second "yes";
//  - a price the dealer sends later (local provider, or a service with no listed price) is an "offer": the customer must accept it;
//  - the final charges are sent to the customer after the help is done; the customer accepts or disputes them.
import { db } from '../firebase';
import { doc, updateDoc, arrayUnion, serverTimestamp, collection, onSnapshot, query, where, orderBy, limit } from 'firebase/firestore';

const MAX_LINES = 12;
const MAX_AMOUNT = 100000;

// Status of a service provider (team member or partner) of the dealer.
export const AVAILABILITY = {
  available: { label: 'Available', color: '#22c55e' },
  on_duty: { label: 'On duty', color: '#f59e0b' },
  off_duty: { label: 'Off duty', color: '#9ca3af' },
};

// Arrival time the dealer typed: whole minutes from 1 to 600. Returns the number or null.
export function validEta(v) {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 600 ? n : null;
}

function toDate(v) {
  if (!v) return null;
  if (typeof v.toDate === 'function') return v.toDate();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

// What is left of the arrival time the dealer set: { minutes, arrivalAt } or null when no time was set.
export function etaLeft(eta, now = Date.now()) {
  if (!eta || !eta.minutes) return null;
  const set = toDate(eta.setAt);
  if (!set) return null;
  const arrivalAt = new Date(set.getTime() + Number(eta.minutes) * 60000);
  return { minutes: Math.max(0, Math.ceil((arrivalAt.getTime() - now) / 60000)), arrivalAt };
}

function wholeAmount(v) {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n <= MAX_AMOUNT ? n : null;
}

// The lines the customer already agreed to (used as the starting point of the final charges).
export function agreedLines(req) {
  const src = (req && req.agreed && req.agreed.items) || (req && req.priceQuote && req.priceQuote.items) || [];
  return src
    .filter((i) => i && Number(i.amount) > 0)
    .map((i) => ({ label: String(i.label || 'Service'), amount: Number(i.amount), reason: '' }));
}

// lines = [{label, amount, reason}] typed by the dealer. Returns { ok, lines, total, error }.
export function cleanChargeLines(lines) {
  const out = [];
  let total = 0;
  const list = Array.isArray(lines) ? lines : [];
  if (list.length > MAX_LINES) return { ok: false, lines: [], total: 0, error: `Use at most ${MAX_LINES} charge lines.` };
  for (const l of list) {
    const label = String((l && l.label) || '').trim();
    const rawAmount = String(l && l.amount != null ? l.amount : '').trim();
    if (label === '' && rawAmount === '') continue; // an empty row is ignored
    if (label === '') return { ok: false, lines: [], total: 0, error: 'Every charge needs a name (for example "Spare tube").' };
    const amount = wholeAmount(rawAmount);
    if (amount === null) return { ok: false, lines: [], total: 0, error: `"${label}": the amount must be a whole number from 0 to ${MAX_AMOUNT}.` };
    out.push({ label: label.slice(0, 60), amount, reason: String((l && l.reason) || '').trim().slice(0, 140) });
    total += amount;
  }
  return { ok: true, lines: out, total, error: '' };
}

// Price offer from the dealer (local provider, or own team when no price was listed).
export function buildOffer({ mode, providerId, providerName, providerPhone, serviceCharge, travelCharge, note, etaMinutes }) {
  const name = String(providerName || '').trim();
  if (!name) return { ok: false, error: 'Type the name of who will help.' };
  const service = wholeAmount(serviceCharge);
  if (service === null) return { ok: false, error: 'The service charge must be a whole number.' };
  const travelRaw = String(travelCharge == null ? '' : travelCharge).trim();
  const travel = travelRaw === '' ? 0 : wholeAmount(travelRaw);
  if (travel === null) return { ok: false, error: 'The travel charge must be a whole number.' };
  const eta = validEta(etaMinutes);
  if (eta === null) return { ok: false, error: 'Type how many minutes you need to reach the customer (1 to 600).' };
  const local = mode === 'local_provider';
  return {
    ok: true,
    offer: {
      status: 'waiting_customer',
      mode: local ? 'local_provider' : 'own_team',
      provider: { id: providerId || null, name: name.slice(0, 80), phone: String(providerPhone || '').trim().slice(0, 20), kind: local ? 'local_provider' : 'own_team' },
      etaMinutes: eta,
      serviceCharge: service,
      travelCharge: travel,
      total: service + travel,
      note: String(note || '').trim().slice(0, 200),
      sentAt: new Date().toISOString(),
    },
  };
}

async function patch(requestId, fields, status, note) {
  try {
    const nowIso = new Date().toISOString();
    const updates = { ...fields, updatedAt: serverTimestamp() };
    if (status) updates.status = status;
    updates.statusHistory = arrayUnion({ status: status || 'pending', timestamp: nowIso, note });
    await updateDoc(doc(db, 'assistance_requests', requestId), updates);
    return { success: true };
  } catch (error) {
    console.error('Roadside update failed:', error);
    return { success: false, error: error.message };
  }
}

// Mark a provider of the dealer as available / on duty / off duty.
export async function setProviderAvailability(dealerId, providerId, availability, requestId = null) {
  if (!dealerId || !providerId || !AVAILABILITY[availability]) return { success: false, error: 'Missing provider.' };
  try {
    await updateDoc(doc(db, 'dealers', dealerId, 'serviceProviders', providerId), {
      availability,
      currentRequestId: availability === 'on_duty' ? requestId : null,
      availabilityUpdatedAt: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    console.error('Provider status update failed:', error);
    return { success: false, error: error.message };
  }
}

// The provider is free again (help finished or the request was cancelled).
export function releaseProvider(req) {
  const p = req && req.assignedProvider;
  if (p && p.id && req.dealerId) return setProviderAvailability(req.dealerId, p.id, 'available');
  return Promise.resolve({ success: true });
}

// Live list of the dealer's service providers.
export function subscribeProviders(dealerId, onData) {
  if (!dealerId) { onData([]); return () => {}; }
  return onSnapshot(
    collection(db, 'dealers', dealerId, 'serviceProviders'),
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))),
    () => onData([])
  );
}

// Option 1 with a price the customer already agreed to: no second question for the customer.
export async function dealerSendOwnTeam(req, { providerId, name, phone, etaMinutes }) {
  const n = String(name || '').trim();
  if (!n) return { success: false, error: 'Choose or type who will help.' };
  const eta = validEta(etaMinutes);
  if (eta === null) return { success: false, error: 'Type how many minutes you need to reach the customer (1 to 600).' };
  const q = req.priceQuote || {};
  const items = Array.isArray(q.items) ? q.items : [];
  const res = await patch(
    req.id,
    {
      assignedProvider: { id: providerId || null, name: n.slice(0, 80), phone: String(phone || '').trim().slice(0, 20), kind: 'own_team' },
      agreed: { total: Number(q.total) || 0, items, source: q.kind === 'included' ? 'addon' : 'price_list' },
      eta: { minutes: eta, setAt: new Date().toISOString() },
    },
    'confirmed',
    `Dealer's own team will help: ${n}. Arrival in about ${eta} min.`
  );
  if (res.success && providerId) await setProviderAvailability(req.dealerId, providerId, 'on_duty', req.id);
  return res;
}

// The dealer changes the arrival time: the customer sees the new time right away.
export function dealerUpdateEta(req, minutes) {
  const eta = validEta(minutes);
  if (eta === null) return Promise.resolve({ success: false, error: 'Type the minutes from now (1 to 600).' });
  return patch(req.id, { eta: { minutes: eta, setAt: new Date().toISOString() } }, null, `Dealer updated the arrival time: about ${eta} min from now.`);
}

// Option 2 (nearby provider) or Option 1 without a listed price: the customer must accept the offer.
export function dealerSendOffer(req, form) {
  const built = buildOffer(form);
  if (!built.ok) return Promise.resolve({ success: false, error: built.error });
  const who = built.offer.mode === 'local_provider' ? `Nearby provider ${built.offer.provider.name}` : `Dealer's team ${built.offer.provider.name}`;
  return patch(req.id, { offer: built.offer }, null, `${who} offered to help for ₹${built.offer.total} (arrival in about ${built.offer.etaMinutes} min). Waiting for the customer to accept.`);
}

// The help is done: save what was provided and the final charges, then send them to the customer.
export async function dealerComplete(req, { helpProvided, performedBy, lines, workPhotos }) {
  const help = String(helpProvided || '').trim();
  if (help.length < 5) return { success: false, error: 'Write what help was provided (at least a few words).' };
  const cleaned = cleanChargeLines(lines);
  if (!cleaned.ok) return { success: false, error: cleaned.error };
  const nowIso = new Date().toISOString();
  const onlyPaths = (a) => (Array.isArray(a) ? a.filter((p) => typeof p === 'string' && p.startsWith('private/')).slice(0, 6) : []);
  const before = onlyPaths(workPhotos && workPhotos.before);
  const after = onlyPaths(workPhotos && workPhotos.after);
  const res = await patch(
    req.id,
    {
      completedAt: serverTimestamp(),
      ...(before.length || after.length ? { workPhotos: { before, after } } : {}),
      completion: {
        helpProvided: help.slice(0, 500),
        performedBy: String(performedBy || (req.assignedProvider && req.assignedProvider.name) || '').trim().slice(0, 80),
        completedAt: nowIso,
      },
      charges: {
        lines: cleaned.lines,
        total: cleaned.total,
        status: cleaned.total > 0 ? 'waiting_customer' : 'none',
        sentAt: nowIso,
      },
    },
    'completed',
    cleaned.total > 0 ? `Help completed. Charges of ₹${cleaned.total} sent to the customer.` : 'Help completed. No charges.'
  );
  if (res.success) await releaseProvider(req);
  return res;
}

// ---- Live lists of finished (resolved) roadside requests (an SOS is not included: it has its own screens) ----
function newestFirst(list) {
  return list
    .filter((r) => !r.isSos)
    .sort((a, b) => (toDate(b.completedAt || b.createdAt)?.getTime() || 0) - (toDate(a.completedAt || a.createdAt)?.getTime() || 0));
}

export function subscribeResolvedRequests(dealerId, onData) {
  if (!dealerId) { onData([]); return () => {}; }
  const q = query(collection(db, 'assistance_requests'), where('dealerId', '==', dealerId), where('status', '==', 'completed'));
  return onSnapshot(q, (snap) => onData(newestFirst(snap.docs.map((d) => ({ id: d.id, ...d.data() })))), () => onData([]));
}

export function subscribeMyResolvedRequests(userId, onData) {
  if (!userId) { onData([]); return () => {}; }
  const q = query(collection(db, 'assistance_requests'), where('userId', '==', userId), where('status', '==', 'completed'));
  return onSnapshot(q, (snap) => onData(newestFirst(snap.docs.map((d) => ({ id: d.id, ...d.data() })))), () => onData([]));
}

// Admin: every roadside request of every dealer (newest 300).
export function subscribeAllRoadsideRequests(onData, onError) {
  const q = query(collection(db, 'assistance_requests'), orderBy('createdAt', 'desc'), limit(300));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => !r.isSos)),
    (e) => { if (onError) onError(e); }
  );
}

// ---- The customer's answers. The customer can only write these two small fields; the SERVER applies the answer
// (see functions/roadsideRequests.js), because prices, status and charges belong to the dealer, the admin and the server. ----
async function answer(requestId, fields) {
  try {
    await updateDoc(doc(db, 'assistance_requests', requestId), { ...fields, updatedAt: serverTimestamp() });
    return { success: true };
  } catch (error) {
    console.error('Answer failed:', error);
    return { success: false, error: error.message };
  }
}

export function respondToOffer(requestId, decision) {
  if (decision !== 'accepted' && decision !== 'declined') return Promise.resolve({ success: false, error: 'Unknown answer.' });
  return answer(requestId, { offerResponse: { decision, at: new Date().toISOString() } });
}

export function respondToCharges(requestId, decision, reason) {
  if (decision !== 'accepted' && decision !== 'disputed') return Promise.resolve({ success: false, error: 'Unknown answer.' });
  const why = String(reason || '').trim().slice(0, 300);
  if (decision === 'disputed' && why.length < 5) return Promise.resolve({ success: false, error: 'Tell us briefly why the charges are wrong (a few words).' });
  return answer(requestId, { chargesResponse: { decision, reason: decision === 'disputed' ? why : null, at: new Date().toISOString() } });
}

// Admin: decide a disputed charge. "accepted" = the customer pays it (the server adds it to the booking), "waived" = nothing to pay.
export async function adminResolveCharges(requestId, status) {
  if (status !== 'accepted' && status !== 'waived') return { success: false, error: 'Unknown decision.' };
  try {
    await updateDoc(doc(db, 'assistance_requests', requestId), {
      'charges.status': status,
      'charges.resolvedAt': new Date().toISOString(),
      statusHistory: arrayUnion({ status: 'completed', timestamp: new Date().toISOString(), note: status === 'waived' ? 'Admin waived the disputed charges' : 'Admin confirmed the disputed charges', by: 'admin' }),
      updatedAt: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    console.error('Resolve failed:', error);
    return { success: false, error: error.message };
  }
}

// Admin: close an old or stuck request that nobody handles any more. "resolved" = counts as finished (no charges),
// "dismissed" = cancelled. Nobody is notified (the server sees "adminClosed" and only frees the provider).
export async function adminCloseRequest(requestId, mode, reason) {
  if (mode !== 'resolved' && mode !== 'dismissed') return { success: false, error: 'Unknown action.' };
  const why = String(reason || '').trim().slice(0, 200) || 'Closed by admin';
  const nowIso = new Date().toISOString();
  const fields = {
    adminClosed: { at: nowIso, mode, reason: why },
    updatedAt: serverTimestamp(),
    statusHistory: arrayUnion({ status: mode === 'resolved' ? 'completed' : 'cancelled', timestamp: nowIso, note: `Closed by admin: ${why}`, by: 'admin' }),
  };
  if (mode === 'resolved') {
    fields.status = 'completed';
    fields.completedAt = serverTimestamp();
    fields.completion = { helpProvided: `Closed by admin: ${why}`, performedBy: '', completedAt: nowIso };
    fields.charges = { lines: [], total: 0, status: 'none', sentAt: nowIso };
  } else {
    fields.status = 'cancelled';
  }
  try {
    await updateDoc(doc(db, 'assistance_requests', requestId), fields);
    return { success: true };
  } catch (error) {
    console.error('Close failed:', error);
    return { success: false, error: error.message };
  }
}

export async function adminCloseMany(requestIds, mode, reason) {
  let done = 0;
  let failed = 0;
  for (const id of requestIds) {
    const res = await adminCloseRequest(id, mode, reason);
    if (res.success) done += 1; else failed += 1;
  }
  return { done, failed };
}