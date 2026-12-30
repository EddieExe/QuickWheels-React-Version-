import { useState, useEffect, useRef } from 'react';
import RoadsideChat from './RoadsideChat';
import { STATUS_META } from '../../utils/assistanceService';
import { etaLeft } from '../../utils/roadsideFlow';
import { renderIcon } from '../../utils/iconRenderer';

/**
 * Service Status Component
 * Shows real-time status of an active assistance request
 *
 * FIXES:
 * - ETA interval stale closure: interval now stores request in a ref so it
 *   always reads the latest prop value without needing re-registration
 * - Cancel button hidden immediately when status is 'completed' or 'cancelled'
 *   (was showing briefly due to async state lag)
 * - "Stuck on pending" nudge: if status stays pending for > 5 min,
 *   a support contact link appears
 * - Progress bar fills smoothly to 100 on completed without visual glitch
 * - calculateETADisplay return value guarded (can return null)
 */
// Text for the arrival time the dealer set ('' when none was set).
function etaText(req) {
  const left = etaLeft(req && req.eta);
  if (!left) return '';
  const clock = left.arrivalAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return left.minutes > 0 ? `about ${left.minutes} min (around ${clock})` : 'any moment now';
}

export default function ServiceStatus({ request, onCancel, onDone, onAnswerOffer, onAnswerCharges, answering, loading }) {
  const [eta, setEta] = useState(() => etaText(request));
  const [progress, setProgress] = useState(0);
  const [stuckPending, setStuckPending] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const requestRef = useRef(request);

  // Keep ref current so interval always sees latest props
  useEffect(() => {
    requestRef.current = request;
  }, [request]);

  useEffect(() => {
    computeDisplayValues(request);

    const interval = setInterval(() => {
      computeDisplayValues(requestRef.current);
    }, 30000);

    return () => clearInterval(interval);
  }, [request?.status, request?.createdAt, request?.eta?.minutes, request?.eta?.setAt]);

  // Check if stuck on pending > 5 minutes
  useEffect(() => {
    if (request?.status !== 'pending' || !request?.createdAt) {
      setStuckPending(false);
      return;
    }

    function check() {
      const created = resolveDate(requestRef.current?.createdAt);
      if (!created) return;
      const elapsed = Date.now() - created.getTime();
      setStuckPending(elapsed > 5 * 60 * 1000); // 5 min
    }

    check();
    const t = setInterval(check, 30000);
    return () => clearInterval(t);
  }, [request?.status, request?.createdAt]);

  function resolveDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    if (value instanceof Date) return value;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function computeDisplayValues(req) {
    if (!req) return;

    // ETA: only the time the DEALER set (it changes live when the dealer updates it)
    setEta(etaText(req));

    // Progress (0–100)
    const statusOrder = ['pending', 'confirmed', 'dispatched', 'en_route', 'arrived', 'in_progress', 'completed'];
    const idx = statusOrder.indexOf(req.status);
    if (idx >= 0) {
      setProgress(Math.round((idx / (statusOrder.length - 1)) * 100));
    }
  }

  const statusMeta = STATUS_META[request?.status] || STATUS_META.pending;

  const timelineSteps = [
    { status: 'pending',     label: 'Requested'  },
    { status: 'confirmed',   label: 'Confirmed'  },
    { status: 'dispatched',  label: 'Dispatched' },
    { status: 'en_route',    label: 'On the way' },
    { status: 'arrived',     label: 'Arrived'    },
    { status: 'in_progress', label: 'Fixing'     },
    { status: 'completed',   label: 'Done'       },
  ];

  const currentStepIndex = timelineSteps.findIndex(s => s.status === request?.status);

  // FIX: derive cancel visibility from request prop directly,
  // not from internal state — avoids async lag
  const canCancel = request?.status !== 'completed' && request?.status !== 'cancelled';

  return (
    <div>
      <RoadsideChat requestId={request?.id} />
      {/* Status header */}
      <div style={{
        padding: '20px',
        background: `${statusMeta.color}08`,
        border: `1px solid ${statusMeta.color}28`,
        borderRadius: '16px',
        textAlign: 'center',
        marginBottom: '14px',
      }}>
        <div style={{ fontSize: '44px', marginBottom: '8px', lineHeight: 1 }}>
          {/* serviceIcon is saved as an icon object (not text) for roadside requests: printing it directly crashed this screen */}
          {typeof request?.serviceIcon === 'string' ? request.serviceIcon : request?.serviceIcon ? renderIcon(request.serviceIcon, 44, statusMeta.color) : '🔧'}
        </div>
        <h3 style={{ color: '#fff', margin: '0 0 6px', fontSize: '16px', fontWeight: '700' }}>
          {request?.serviceName || 'Assistance'}
        </h3>
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          padding: '4px 12px',
          background: `${statusMeta.color}14`,
          border: `1px solid ${statusMeta.color}28`,
          borderRadius: '20px',
        }}>
          <span style={{ fontSize: '13px', display: 'inline-flex' }}>{typeof statusMeta.icon === 'string' ? statusMeta.icon : renderIcon(statusMeta.icon, 14, statusMeta.color)}</span>
          <span style={{ color: statusMeta.color, fontSize: '12px', fontWeight: '700' }}>
            {statusMeta.label}
          </span>
        </div>

        {/* ETA (set by the dealer) */}
        {eta && request?.status !== 'completed' && request?.status !== 'cancelled' && (
          <p style={{ color: 'rgba(255,255,255,0.45)', fontSize: '12px', margin: '10px 0 0' }}>
            ⏱ Arriving in:{' '}
            <strong style={{ color: '#fff' }}>{eta}</strong>
          </p>
        )}
        {!eta && ['pending', 'confirmed'].includes(request?.status) && (
          <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: '12px', margin: '10px 0 0' }}>
            ⏱ The dealer will tell you the arrival time soon.
          </p>
        )}

        {/* Completed confirmation */}
        {request?.status === 'completed' && (
          <p style={{ color: '#22c55e', fontSize: '13px', fontWeight: '600', margin: '10px 0 0' }}>
            🎉 Service completed successfully!
          </p>
        )}
      </div>

      {/* Progress bar */}
      <div style={{ marginBottom: '16px' }}>
        <div style={{
          height: '5px', borderRadius: '3px',
          background: 'rgba(255,255,255,0.07)', overflow: 'hidden',
        }}>
          <div style={{
            height: '100%',
            width: `${progress}%`,
            background: `linear-gradient(90deg, ${statusMeta.color}, ${statusMeta.color}88)`,
            borderRadius: '3px',
            transition: 'width 0.8s ease',
          }} />
        </div>
      </div>

      {/* Who is coming */}
      {request?.assignedProvider && request?.status !== 'cancelled' && (
        <div style={{
          padding: '12px 14px', marginBottom: '14px', borderRadius: '12px',
          background: 'rgba(34,197,94,0.07)', border: '1px solid rgba(34,197,94,0.2)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px',
        }}>
          <div>
            <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: '10px', fontWeight: '700', letterSpacing: '1px' }}>
              {request.assignedProvider.kind === 'local_provider' ? 'NEARBY PROVIDER' : 'HELPING YOU'}
            </div>
            <div style={{ color: '#fff', fontWeight: '700', fontSize: '14px', marginTop: '2px' }}>{request.assignedProvider.name}</div>
          </div>
          {request.assignedProvider.phone ? (
            <a href={`tel:${request.assignedProvider.phone}`} style={{
              padding: '8px 14px', borderRadius: '10px', background: 'rgba(34,197,94,0.14)',
              border: '1px solid rgba(34,197,94,0.35)', color: '#22c55e', fontSize: '12px', fontWeight: '700', textDecoration: 'none',
            }}>📞 Call</a>
          ) : null}
        </div>
      )}

      {/* Price offer from the dealer (the answer buttons come in the next update) */}
      {request?.offer && request.offer.status === 'waiting_customer' && request?.status === 'pending' && (
        <div style={{
          padding: '14px', marginBottom: '14px', borderRadius: '14px',
          background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.25)',
        }}>
          <div style={{ color: '#f59e0b', fontSize: '11px', fontWeight: '800', letterSpacing: '1px', marginBottom: '6px' }}>PRICE FROM YOUR DEALER</div>
          <div style={{ color: '#fff', fontSize: '13px', fontWeight: '700' }}>
            {request.offer.provider?.name}{request.offer.mode === 'local_provider' ? ' (nearby provider)' : ''}
          </div>
          <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: '12px', marginTop: '4px' }}>
            Service ₹{request.offer.serviceCharge} + travel ₹{request.offer.travelCharge} = <strong style={{ color: '#fff' }}>₹{request.offer.total}</strong>
            {request.offer.etaMinutes ? ` · arrives in about ${request.offer.etaMinutes} min` : ''}
          </div>
          {request.offer.note ? <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: '11px', marginTop: '4px' }}>{request.offer.note}</div> : null}
          {request.offerResponse ? (
            <div style={{ color: '#f59e0b', fontSize: '12px', fontWeight: '700', marginTop: '10px' }}>⏳ Sending your answer...</div>
          ) : (
            <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
              <button
                disabled={answering}
                onClick={() => onAnswerOffer && onAnswerOffer('accepted')}
                style={{ flex: 2, padding: '11px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg,#16a34a,#15803d)', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: answering ? 'not-allowed' : 'pointer', opacity: answering ? 0.6 : 1, fontFamily: 'inherit' }}
              >
                Accept ₹{request.offer.total}
              </button>
              <button
                disabled={answering}
                onClick={() => onAnswerOffer && onAnswerOffer('declined')}
                style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#ef4444', fontWeight: '700', fontSize: '13px', cursor: answering ? 'not-allowed' : 'pointer', opacity: answering ? 0.6 : 1, fontFamily: 'inherit' }}
              >
                Decline
              </button>
            </div>
          )}
        </div>
      )}

      {/* Help provided and final charges */}
      {request?.status === 'completed' && request?.completion && (
        <div style={{
          padding: '14px', marginBottom: '14px', borderRadius: '14px',
          background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(34,197,94,0.22)',
        }}>
          <div style={{ color: '#22c55e', fontSize: '11px', fontWeight: '800', letterSpacing: '1px', marginBottom: '6px' }}>HELP PROVIDED</div>
          <p style={{ color: '#fff', fontSize: '13px', margin: '0 0 10px', lineHeight: 1.5 }}>{request.completion.helpProvided}</p>
          {(request.charges?.lines || []).map((l, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', color: '#fff', fontSize: '13px', padding: '3px 0' }}>
              <span>{l.label}{l.reason ? <span style={{ color: 'rgba(255,255,255,0.4)' }}> ({l.reason})</span> : null}</span>
              <span>₹{l.amount}</span>
            </div>
          ))}
          {request.charges && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fff', fontWeight: '700', fontSize: '14px', borderTop: '1px solid rgba(255,255,255,0.08)', marginTop: '8px', paddingTop: '8px' }}>
              <span>Total</span><span>{request.charges.total > 0 ? `₹${request.charges.total}` : 'Free'}</span>
            </div>
          )}

          {request.charges?.status === 'waiting_customer' && !request.chargesResponse && (
            disputing ? (
              <div style={{ marginTop: '12px' }}>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value.slice(0, 300))}
                  rows={3}
                  placeholder="Tell us briefly what is wrong with the charges"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)', color: '#fff', fontSize: '13px', fontFamily: 'inherit', resize: 'vertical' }}
                />
                <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                  <button onClick={() => setDisputing(false)} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: '#fff', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' }}>Back</button>
                  <button
                    disabled={answering || reason.trim().length < 5}
                    onClick={() => onAnswerCharges && onAnswerCharges('disputed', reason)}
                    style={{ flex: 2, padding: '10px', borderRadius: '10px', border: 'none', background: reason.trim().length < 5 ? 'rgba(255,255,255,0.1)' : 'linear-gradient(135deg,#dc2626,#b91c1c)', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: reason.trim().length < 5 ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}
                  >
                    Send dispute
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                <button
                  disabled={answering}
                  onClick={() => onAnswerCharges && onAnswerCharges('accepted')}
                  style={{ flex: 2, padding: '11px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg,#16a34a,#15803d)', color: '#fff', fontWeight: '700', fontSize: '13px', cursor: answering ? 'not-allowed' : 'pointer', opacity: answering ? 0.6 : 1, fontFamily: 'inherit' }}
                >
                  Accept ₹{request.charges.total}
                </button>
                <button
                  disabled={answering}
                  onClick={() => setDisputing(true)}
                  style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.08)', color: '#ef4444', fontWeight: '700', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Dispute
                </button>
              </div>
            )
          )}
          {request.charges?.status === 'waiting_customer' && request.chargesResponse && (
            <div style={{ color: '#f59e0b', fontSize: '12px', fontWeight: '700', marginTop: '10px' }}>⏳ Sending your answer...</div>
          )}
          {request.charges?.status === 'accepted' && (
            <div style={{ color: '#22c55e', fontSize: '12px', fontWeight: '700', marginTop: '10px' }}>✅ You accepted. The charges are added to your booking.</div>
          )}
          {request.charges?.status === 'disputed' && (
            <div style={{ color: '#f59e0b', fontSize: '12px', fontWeight: '700', marginTop: '10px' }}>⚠️ You disputed the charges. QuickWheels will review them.</div>
          )}
          {request.charges?.status === 'waived' && (
            <div style={{ color: '#22c55e', fontSize: '12px', fontWeight: '700', marginTop: '10px' }}>✅ The charges were waived. You pay nothing.</div>
          )}
        </div>
      )}

      {/* Timeline */}
      <div style={{ marginBottom: '14px' }}>
        {timelineSteps.map((step, index) => {
          const isCompleted = index < currentStepIndex;
          const isCurrent = index === currentStepIndex;

          return (
            <div
              key={step.status}
              style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                padding: '5px 0', position: 'relative',
              }}
            >
              {/* Connector line */}
              {index < timelineSteps.length - 1 && (
                <div style={{
                  position: 'absolute', left: '10px', top: '24px', bottom: '-5px',
                  width: '2px',
                  background: isCompleted ? statusMeta.color : 'rgba(255,255,255,0.07)',
                  transition: 'background 0.5s ease',
                }} />
              )}

              {/* Dot */}
              <div style={{
                width: '22px', height: '22px', borderRadius: '50%', flexShrink: 0, zIndex: 1,
                background: isCompleted
                  ? statusMeta.color
                  : isCurrent
                    ? `${statusMeta.color}28`
                    : 'rgba(255,255,255,0.04)',
                border: `2px solid ${isCompleted || isCurrent ? statusMeta.color : 'rgba(255,255,255,0.1)'}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '10px', fontWeight: '700',
                color: isCompleted ? '#fff' : statusMeta.color,
                transition: 'background 0.4s ease, border-color 0.4s ease',
              }}>
                {isCompleted ? '✓' : isCurrent ? '●' : ''}
              </div>

              <span style={{
                color: isCompleted
                  ? statusMeta.color
                  : isCurrent
                    ? '#fff'
                    : 'rgba(255,255,255,0.25)',
                fontSize: '12px',
                fontWeight: isCurrent ? '700' : '400',
                transition: 'color 0.3s ease',
              }}>
                {step.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Stuck-pending nudge */}
      {stuckPending && (
        <div style={{
          padding: '10px 14px', marginBottom: '12px', borderRadius: '10px',
          background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.2)',
          fontSize: '12px', color: 'rgba(245,158,11,0.9)', lineHeight: '1.5',
        }}>
          ⏳ Taking longer than expected.{' '}
          <a
            href="tel:1800-123-9999"
            style={{ color: '#f59e0b', fontWeight: '700', textDecoration: 'none' }}
          >
            Call QuickWheels Support ↗
          </a>
        </div>
      )}

      {/* Back to the service list once the request is over */}
      {!canCancel && onDone && (
        <button
          onClick={onDone}
          style={{
            width: '100%', padding: '12px', borderRadius: '10px', marginBottom: '10px',
            border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)',
            color: '#fff', fontWeight: '600', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Request another service
        </button>
      )}

      {/* Cancel button */}
      {canCancel && (
        <button
          onClick={onCancel}
          disabled={loading}
          style={{
            width: '100%', padding: '12px', borderRadius: '10px',
            border: '1px solid rgba(239,68,68,0.2)',
            background: 'rgba(239,68,68,0.06)',
            color: '#ef4444', fontWeight: '600', fontSize: '13px',
            cursor: loading ? 'not-allowed' : 'pointer',
            fontFamily: 'inherit',
            opacity: loading ? 0.5 : 1,
            transition: 'background 0.15s, opacity 0.15s',
          }}
          onMouseEnter={(e) => { if (!loading) e.currentTarget.style.background = 'rgba(239,68,68,0.1)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.06)'; }}
        >
          {loading ? '⏳ Cancelling...' : '❌ Cancel Request'}
        </button>
      )}
    </div>
  );
}
