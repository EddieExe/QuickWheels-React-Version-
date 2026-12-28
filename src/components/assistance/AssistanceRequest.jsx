import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  ASSISTANCE_SERVICES,
  createAssistanceRequest,
  getCurrentLocation,
  getActiveAssistance,
  cancelAssistanceRequest,
} from '../../utils/assistanceService';
import ServiceStatus from './ServiceStatus';
import { renderIcon } from '../../utils/iconRenderer';
import { getApprovedRoadsidePrices, buildQuote } from '../../utils/roadsidePrices';
import { subscribeMyResolvedRequests, respondToOffer, respondToCharges } from '../../utils/roadsideFlow';
import { db } from '../../firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import RoadsideRequestDetails from './RoadsideRequestDetails';
import PhotoUpload from '../dealer/inspection/PhotoUpload';
import { uploadAssistancePhotos } from '../../utils/roadsidePhotos';

/**
 * AssistanceRequest.jsx — Production Grade
 *
 * Changes vs previous version:
 * - Roadside v2: everyone can ask for help. Customers WITH the add-on get the
 *   included services free; everyone else pays the dealer's approved price.
 *   The price is shown before confirming and saved on the request.
 * - Demo mode bypass: demo bookings (id starts with "demo-") skip the gate
 *   so the feature is fully testable in demo mode.
 * - Gate check is a pure function — no extra state needed.
 * - All original logic (steps, notices, tracking, cancel) unchanged.
 */

// ── Addon gate check ──────────────────────────────────────
function hasRoadsideAddon(booking) {
  // Demo mode: always allow
  if (!booking || booking?.id?.startsWith('demo-')) return true;

  // No addons array at all — not purchased
  if (!Array.isArray(booking.addons) || booking.addons.length === 0) return false;

  return booking.addons.some(
    (a) =>
      a.id === 3 ||
      a.name?.toLowerCase().includes('roadside') ||
      a.name?.toLowerCase().includes('assistance')
  );
}

// ── Past (resolved) requests of this booking: kept here with all details ───────
function PastRequests({ userId, bookingDocId }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    const unsub = subscribeMyResolvedRequests(userId, setList);
    return () => unsub();
  }, [userId]);

  const mine = list.filter((r) => !bookingDocId || (r.bookingInfo && r.bookingInfo.bookingDocId === bookingDocId));
  if (mine.length === 0) return null;

  return (
    <div style={{ marginTop: '20px', fontFamily: 'Quicksand, sans-serif' }}>
      <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: '11px', fontWeight: '800', letterSpacing: '1px', marginBottom: '8px' }}>
        PAST REQUESTS ({mine.length})
      </div>
      {mine.map((r) => (
        <div key={r.id} style={{ marginBottom: '8px' }}>
          <button
            onClick={() => setOpen(open === r.id ? null : r.id)}
            style={{
              width: '100%', textAlign: 'left', padding: '12px 14px', borderRadius: '12px', cursor: 'pointer',
              background: 'rgba(34,197,94,0.06)', border: '1px solid rgba(34,197,94,0.2)', color: '#fff', fontFamily: 'inherit',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px',
            }}
          >
            <span style={{ fontWeight: '700', fontSize: '13px' }}>{r.serviceName || r.serviceType}</span>
            <span style={{ fontSize: '11px', color: '#22c55e' }}>
              ✅ {r.charges ? (r.charges.total > 0 ? `₹${r.charges.total}` : 'Free') : 'Resolved'} {open === r.id ? '▲' : '▼'}
            </span>
          </button>
          {open === r.id && <div style={{ marginTop: '8px' }}><RoadsideRequestDetails request={r} /></div>}
        </div>
      ))}
    </div>
  );
}

// ── Price helpers (what the customer sees before asking for help) ──────────
const FONT = 'Quicksand, sans-serif';

function PlanBanner({ hasAddon }) {
  const c = hasAddon ? '34,197,94' : '245,158,11';
  return (
    <div style={{
      padding: '10px 14px', marginBottom: '14px', borderRadius: '12px', fontFamily: FONT,
      background: `rgba(${c},0.07)`, border: `1px solid rgba(${c},0.2)`,
      color: `rgb(${c})`, fontSize: '12px', lineHeight: 1.5,
    }}>
      {hasAddon
        ? '✅ You have the Roadside add-on. Flat tyre, battery jumpstart, lockout and minor repair are free. Fuel and towing are paid.'
        : '💳 Pay-per-use help. You see the price before you confirm. The amount is added to your booking after the help is done.'}
    </div>
  );
}

function PriceChip({ quote }) {
  let text = 'Price on request';
  let color = 'rgba(255,255,255,0.5)';
  if (quote.kind === 'included') { text = 'FREE'; color = '#22c55e'; }
  if (quote.kind === 'paid') { text = `₹${quote.total}`; color = '#f59e0b'; }
  return (
    <div style={{ color, fontSize: '13px', fontWeight: '800', fontFamily: FONT }}>{text}</div>
  );
}

function PriceBox({ quote, color }) {
  const free = quote.kind === 'included';
  const ask = quote.kind === 'dealer_quote';
  return (
    <div style={{
      padding: '14px 16px', marginBottom: '14px', borderRadius: '14px', fontFamily: FONT,
      background: 'rgba(255,255,255,0.03)', border: `1px solid ${color}33`,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: '12px', fontWeight: '700' }}>PRICE</span>
        <span style={{ color: free ? '#22c55e' : ask ? '#fff' : '#f59e0b', fontSize: ask ? '14px' : '22px', fontWeight: '800' }}>
          {free ? 'FREE' : ask ? 'Dealer will quote' : `₹${quote.total}`}
        </span>
      </div>
      {quote.note && (
        <p style={{ margin: '8px 0 0', color: 'rgba(255,255,255,0.45)', fontSize: '11px', lineHeight: 1.5 }}>{quote.note}</p>
      )}
    </div>
  );
}

function confirmLabel(name, quote) {
  if (quote.kind === 'included') return `✅ Request ${name} (free)`;
  if (quote.kind === 'paid') return `✅ Request ${name} and pay ₹${quote.total}`;
  return `✅ Request ${name} and get a price`;
}

// ══════════════════════════════════════════════════════════
// MAIN COMPONENT
// ══════════════════════════════════════════════════════════
export default function AssistanceRequest({ booking }) {
  const { user } = useAuth();
  const [selectedService, setSelectedService] = useState(null);
  const [activeRequest, setActiveRequest] = useState(null);
  const [loading, setLoading] = useState(false);
  const [checkingActive, setCheckingActive] = useState(true);
  const [notice, setNotice] = useState(null); // { type: 'success'|'error'|'warn', message }
  const [step, setStep] = useState('select'); // select | confirm | tracking
  const successTimerRef = useRef(null);
  const [prices, setPrices] = useState(null); // the dealer's approved roadside prices
  const [pricesLoaded, setPricesLoaded] = useState(false);
  const [customerNote, setCustomerNote] = useState('');
  const [answering, setAnswering] = useState(false);
  const [photos, setPhotos] = useState([]); // photos of the problem (files)

  // ── Gate check ────────────────────────────────────────
  const addonUnlocked = hasRoadsideAddon(booking);

  useEffect(() => {
    let alive = true;
    setPricesLoaded(false);
    getApprovedRoadsidePrices(booking && booking.dealerId).then((p) => {
      if (alive) { setPrices(p); setPricesLoaded(true); }
    });
    return () => { alive = false; };
  }, [booking && booking.dealerId]);

  // Live copy of the active request: the dealer's answer, arrival time and charges show up without a refresh.
  useEffect(() => {
    const id = activeRequest && activeRequest.id;
    if (!id) return undefined;
    const unsub = onSnapshot(
      doc(db, 'assistance_requests', id),
      (snap) => { if (snap.exists()) setActiveRequest((prev) => ({ ...(prev || {}), id: snap.id, ...snap.data() })); },
      () => {}
    );
    return () => unsub();
  }, [activeRequest && activeRequest.id]);

  // The customer answers the dealer's price or the final charges. The server applies the answer.
  async function answerOffer(decision) {
    if (!activeRequest) return;
    setAnswering(true);
    const res = await respondToOffer(activeRequest.id, decision);
    setAnswering(false);
    if (!res.success) setNotice({ type: 'error', message: `Could not send your answer: ${res.error}` });
  }

  async function answerCharges(decision, reason) {
    if (!activeRequest) return;
    setAnswering(true);
    const res = await respondToCharges(activeRequest.id, decision, reason);
    setAnswering(false);
    if (!res.success) setNotice({ type: 'error', message: `Could not send your answer: ${res.error}` });
  }

  function quoteFor(serviceKey) {
    const svc = ASSISTANCE_SERVICES[serviceKey];
    return buildQuote(svc ? svc.id : serviceKey, addonUnlocked, prices);
  }

  useEffect(() => {
    checkActiveRequest();
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, [user]);

  async function checkActiveRequest() {
    if (!user) { setCheckingActive(false); return; }
    setCheckingActive(true);
    try {
      const active = await getActiveAssistance(user.uid);
      if (active) {
        setActiveRequest(active);
        setStep('tracking');
      }
    } finally {
      setCheckingActive(false);
    }
  }

  function goToSelect() {
    setActiveRequest(null);
    setSelectedService(null);
    setStep('select');
    setNotice(null);
  }

  function handleSelectService(serviceKey) {
    setSelectedService(serviceKey);
    setStep('confirm');
    setNotice(null);
  }

  async function handleConfirmRequest() {
    if (!selectedService || !user || loading) return;
    setLoading(true);
    setNotice(null);

    let location;
    try {
      location = await getCurrentLocation();
    } catch (locErr) {
      setNotice({ type: 'error', message: `📍 ${locErr.message}` });
      setLoading(false);
      return;
    }

    // Photos of the problem go first (private storage); only their paths are saved on the request.
    let customerPhotos = [];
    if (photos.length > 0) {
      try {
        customerPhotos = await uploadAssistancePhotos(booking && booking.id, photos, 'customer');
      } catch (photoErr) {
        console.error('Photo upload failed:', photoErr);
        setNotice({ type: 'error', message: `📷 Photos could not be uploaded: ${photoErr.message}. Remove them or try again.` });
        setLoading(false);
        return;
      }
    }

    try {
      const quote = quoteFor(selectedService);
      const result = await createAssistanceRequest(user.uid, selectedService, location, booking, {
        hasAddon: addonUnlocked,
        customerName: (booking && booking.userName) || (user && user.displayName) || null,
        customerPhone: (booking && booking.userPhone) || null,
        customerNote: customerNote.trim().slice(0, 300) || null,
        customerPhotos,
        priceQuote: {
          ...quote,
          currency: 'INR',
          agreed: quote.kind !== 'dealer_quote',
          agreedAt: quote.kind !== 'dealer_quote' ? new Date().toISOString() : null,
        },
      });
      if (result.success) {
        setPhotos([]);
        setCustomerNote('');
        setActiveRequest(result);
        setStep('tracking');
        setNotice({ type: 'success', message: '✅ Assistance is on the way!' });
        successTimerRef.current = setTimeout(() => setNotice(null), 4000);
      } else {
        setNotice({ type: 'error', message: result.error || 'Failed to request assistance. Please try again.' });
      }
    } catch (err) {
      console.error('Request error:', err);
      setNotice({ type: 'error', message: 'Something went wrong. Please try again.' });
    } finally {
      setLoading(false);
    }
  }

  async function handleCancelRequest() {
    if (!activeRequest?.id || loading) return;
    setLoading(true);
    setNotice(null);
    try {
      const result = await cancelAssistanceRequest(activeRequest.id, 'Cancelled by user');
      if (result.success) {
        setActiveRequest(null);
        setSelectedService(null);
        setStep('select');
        setNotice({ type: 'success', message: 'Request cancelled.' });
        successTimerRef.current = setTimeout(() => setNotice(null), 3000);
      } else {
        setNotice({ type: 'error', message: 'Failed to cancel. Please try again or call support.' });
      }
    } finally {
      setLoading(false);
    }
  }

  function NoticeBar() {
    if (!notice) return null;
    const colors = {
      success: { bg: 'rgba(34,197,94,0.08)',  border: 'rgba(34,197,94,0.22)',  text: '#22c55e' },
      error:   { bg: 'rgba(239,68,68,0.08)',  border: 'rgba(239,68,68,0.22)',  text: '#ef4444' },
      warn:    { bg: 'rgba(245,158,11,0.08)', border: 'rgba(245,158,11,0.22)', text: '#f59e0b' },
    };
    const c = colors[notice.type] || colors.error;
    return (
      <div style={{
        padding: '10px 14px', borderRadius: '10px', marginBottom: '12px',
        background: c.bg, border: `1px solid ${c.border}`,
        color: c.text, fontSize: '12px', fontWeight: '500', lineHeight: '1.45',
        fontFamily: 'Quicksand, sans-serif',
      }}>
        {notice.message}
      </div>
    );
  }

  // ── Initial load ──────────────────────────────────────
  if (checkingActive) {
    return (
      <div style={{ padding: '30px', textAlign: 'center', color: 'rgba(255,255,255,0.3)' }}>
        <style>{`@keyframes ar-spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{
          width: '26px', height: '26px', borderRadius: '50%',
          border: '2px solid rgba(255,255,255,0.08)', borderTopColor: '#f59e0b',
          animation: 'ar-spin 0.8s linear infinite', margin: '0 auto 10px',
        }} />
        <span style={{ fontSize: '12px', fontFamily: 'Quicksand, sans-serif' }}>
          Checking for active requests...
        </span>
      </div>
    );
  }

  // ── Tracking View ─────────────────────────────────────
  if (step === 'tracking' && activeRequest) {
    return (
      <div>
        <NoticeBar />
        <ServiceStatus request={activeRequest} onCancel={handleCancelRequest} onDone={goToSelect} onAnswerOffer={answerOffer} onAnswerCharges={answerCharges} answering={answering} loading={loading} />
      </div>
    );
  }

  // ── Confirmation View ─────────────────────────────────
  if (step === 'confirm' && selectedService) {
    const service = ASSISTANCE_SERVICES[selectedService];
    return (
      <div>
        <button
          onClick={goToSelect}
          style={{
            background: 'none', border: 'none',
            color: 'rgba(255,255,255,0.45)', cursor: 'pointer',
            fontSize: '12px', fontWeight: '600',
            fontFamily: 'Quicksand, sans-serif', padding: 0, marginBottom: '14px',
            transition: 'color 0.15s',
          }}
          onMouseEnter={e => e.currentTarget.style.color = 'rgba(255,255,255,0.75)'}
          onMouseLeave={e => e.currentTarget.style.color = 'rgba(255,255,255,0.45)'}
        >
          ← Back to services
        </button>

        <NoticeBar />

        <div style={{
          padding: '20px',
          background: `${service.color}08`,
          border: `1px solid ${service.color}28`,
          borderRadius: '16px',
          textAlign: 'center',
          marginBottom: '14px',
        }}>
          <div style={{ marginBottom: '8px', lineHeight: 1 }}>
            {renderIcon(service.icon, 46, service.color)}
          </div>
          <h3 style={{ color: '#fff', margin: '0 0 4px', fontSize: '17px', fontWeight: '800', fontFamily: 'Quicksand, sans-serif' }}>
            {service.name}
          </h3>
          <p style={{ color: 'rgba(255,255,255,0.45)', fontSize: '12px', margin: '0 0 12px', fontFamily: 'Quicksand, sans-serif' }}>
            {service.description}
          </p>
          <div style={{ display: 'inline-block', padding: '6px 14px', background: 'rgba(0,0,0,0.2)', borderRadius: '8px' }}>
            <span style={{ color: 'rgba(255,255,255,0.45)', fontSize: '11px', fontFamily: 'Quicksand, sans-serif' }}>
              ⏱ Your dealer will confirm the arrival time after accepting
            </span>
          </div>
        </div>

        <PriceBox quote={quoteFor(selectedService)} color={service.color} />

        <label style={{ display: 'block', color: 'rgba(255,255,255,0.5)', fontSize: '12px', fontWeight: '700', marginBottom: '6px', fontFamily: FONT }}>
          Note for the dealer (optional)
        </label>
        <textarea
          value={customerNote}
          onChange={(e) => setCustomerNote(e.target.value.slice(0, 300))}
          rows={3}
          placeholder="Example: Rear left tyre is flat, I am next to a petrol pump."
          style={{
            width: '100%', boxSizing: 'border-box', marginBottom: '14px', padding: '12px', borderRadius: '12px',
            background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff',
            fontSize: '13px', fontFamily: FONT, resize: 'vertical',
          }}
        />

        <PhotoUpload section="Incident" photos={photos} onPhotosChange={setPhotos} maxPhotos={4} />


        {booking && (
          <div style={{
            padding: '12px 14px', background: 'rgba(255,255,255,0.02)',
            border: '1px solid rgba(255,255,255,0.06)', borderRadius: '10px',
            marginBottom: '14px', fontSize: '12px',
            color: 'rgba(255,255,255,0.45)',
            display: 'flex', flexDirection: 'column', gap: '4px',
            fontFamily: 'Quicksand, sans-serif',
          }}>
            <div>🚗 {booking.carModel}</div>
            <div>🔢 {booking.carNumberPlate || 'N/A'}</div>
            <div>🆔 Booking: {booking.bookingId}</div>
          </div>
        )}

        <button
          onClick={handleConfirmRequest}
          disabled={loading}
          style={{
            width: '100%', padding: '14px', borderRadius: '12px', border: 'none',
            background: loading ? 'rgba(255,255,255,0.08)' : `linear-gradient(135deg, ${service.color}, ${service.color}cc)`,
            color: loading ? 'rgba(255,255,255,0.35)' : '#fff',
            fontWeight: '800', fontSize: '14px',
            cursor: loading ? 'not-allowed' : 'pointer',
            fontFamily: 'Quicksand, sans-serif',
            transition: 'opacity 0.2s',
          }}
        >
          {loading ? '⏳ Requesting...' : confirmLabel(service.name, quoteFor(selectedService))}
        </button>
      </div>
    );
  }

  // ── Service Selection View ────────────────────────────
  return (
    <div>
      <NoticeBar />

      <p style={{
        color: 'rgba(255,255,255,0.35)', fontSize: '12px',
        marginBottom: '14px', textAlign: 'center',
        fontFamily: 'Quicksand, sans-serif',
      }}>
        Select the type of assistance you need
      </p>

      <PlanBanner hasAddon={addonUnlocked} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {Object.entries(ASSISTANCE_SERVICES).map(([key, service]) => (
          <button
            key={key}
            onClick={() => handleSelectService(key)}
            style={{
              display: 'flex', alignItems: 'center', gap: '12px',
              padding: '14px 16px',
              background: 'rgba(255,255,255,0.02)',
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '12px',
              cursor: 'pointer',
              transition: 'background 0.15s, border-color 0.15s, transform 0.15s',
              textAlign: 'left', fontFamily: 'Quicksand, sans-serif', width: '100%',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = `${service.color}08`;
              e.currentTarget.style.borderColor = `${service.color}28`;
              e.currentTarget.style.transform = 'translateX(4px)';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = 'rgba(255,255,255,0.02)';
              e.currentTarget.style.borderColor = 'rgba(255,255,255,0.06)';
              e.currentTarget.style.transform = 'translateX(0)';
            }}
          >
            <div style={{
              width: '44px', height: '44px', borderRadius: '12px', flexShrink: 0,
              background: `${service.color}14`, border: `1px solid ${service.color}28`,
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px',
            }}>
              {renderIcon(service.icon, 22, service.color)}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: '#fff', fontSize: '13px', fontWeight: '700', fontFamily: 'Quicksand, sans-serif' }}>
                {service.name}
              </div>
              <div style={{ color: 'rgba(255,255,255,0.38)', fontSize: '11px', marginTop: '2px', fontFamily: 'Quicksand, sans-serif' }}>
                {service.description}
              </div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              {pricesLoaded && <PriceChip quote={quoteFor(key)} />}
            </div>
          </button>
        ))}
      </div>

      <PastRequests userId={user && user.uid} bookingDocId={booking && booking.id} />
    </div>
  );
}