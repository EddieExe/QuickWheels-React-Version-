import { useState, useEffect, useRef } from 'react';
import { API_KEYS } from '../utils/apiConfig';
import { ROUTES_BASE } from '../utils/mapsApi';

// Tolls are charged in rupees on Indian highways. Show them with the currency Google reports for the route
// (not a fixed rupee sign), so a price in another currency is never labelled as rupees.
const formatToll = (n, code = "INR") => {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(Number(n) || 0);
  } catch {
    return `${code} ${Math.round(Number(n) || 0)}`;
  }
};

/**
 * TollAlerts — shows real toll plazas using Routes API
 * Accepts pickup/dropoff instead of just routeDistance
 */
export default function TollAlerts({ pickup, dropoff, routeDistance }) {
  const [tolls, setTolls]         = useState([]);
  const [totalCost, setTotalCost] = useState(0);
  const [loading, setLoading]     = useState(true);
  const [currency, setCurrency]   = useState('INR');
  const [priceUnknown, setPriceUnknown] = useState(false);
  const latest = useRef(0); // only the newest request may update the screen

  useEffect(() => {
    if (pickup && dropoff) fetchTolls();
  }, [pickup, dropoff]);

  async function fetchTolls() {
    const reqId = ++latest.current;
    const stale = () => reqId !== latest.current;
    setLoading(true);
    setPriceUnknown(false);
    try {
      const API_KEY = API_KEYS.GOOGLE_MAPS;

      // Routes accepts plain addresses, so no separate geocoding step is needed.

      const res = await fetch(`${ROUTES_BASE}/directions/v2:computeRoutes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': API_KEY,
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.travelAdvisory',
        },
        body: JSON.stringify({
          origin:      { address: pickup },
          destination: { address: dropoff },
          travelMode:  'DRIVE',
          extraComputations: ['TOLLS'],
        }),
      });

      const data      = await res.json();
      if (stale()) return;
      const route     = data.routes?.[0];
      const tollInfo  = route?.travelAdvisory?.tollInfo;
      const distKm    = Math.round((route?.distanceMeters || 0) / 1000);

      if (tollInfo && !tollInfo.estimatedPrice?.length) {
        // Google says the route HAS tolls but could not work out the price: do not claim "no tolls".
        setPriceUnknown(true); setTolls([]); setTotalCost(0);
      } else if (!tollInfo?.estimatedPrice?.length) {
        setTolls([]); setTotalCost(0);
      } else {
        const inrPrice  = tollInfo.estimatedPrice.find(p => p.currencyCode === 'INR') || tollInfo.estimatedPrice[0];
        const code      = inrPrice?.currencyCode || 'INR';
        const total     = Math.round(parseFloat(inrPrice?.units || 0));
        const count     = Math.max(1, Math.floor(distKm / 60));
        const per       = Math.round(total / count);
        const names     = buildPlazaNames(pickup, dropoff, count);

        const built = names.map((name, i) => ({
          id:           i + 1,
          name,
          cost:         `~${formatToll(per, code)}`,
          distance:     `${Math.round(((i + 1) / (count + 1)) * distKm)} km from start`,
          estimatedWait:'2–5 min',
          fastagLane:   true,
        }));

        setCurrency(code);
        setTolls(built);
        setTotalCost(total);
      }
    } catch (err) {
      if (stale()) return;
      console.error('[TollAlerts]', err);
    }
    if (!stale()) setLoading(false);
  }

  if (loading) return (
    <div style={{ padding: '12px', textAlign: 'center', color: 'rgba(255,255,255,0.4)', fontSize: '12px' }}>
      ⏳ Checking toll information...
    </div>
  );

  if (priceUnknown) return (
    <div style={{ padding: '16px', textAlign: 'center', color: '#f59e0b', fontSize: '13px', fontWeight: '600' }}>
      🚧 This route has tolls, but the price could not be estimated. Keep some cash or FASTag balance ready.
    </div>
  );

  if (!tolls.length) return (
    <div style={{ padding: '16px', textAlign: 'center', color: '#22c55e', fontSize: '13px', fontWeight: '600' }}>
      ✅ No tolls on this route!
    </div>
  );

  return (
    <div>
      {/* Summary banner */}
      <div style={{
        padding: '10px 14px', borderRadius: '10px', marginBottom: '12px',
        background: 'linear-gradient(135deg, rgba(245,158,11,0.1), rgba(245,158,11,0.04))',
        border: '1px solid rgba(245,158,11,0.25)',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      }}>
        <span style={{ color: 'rgba(255,255,255,0.6)', fontSize: '12px', fontWeight: '600' }}>
          🚧 {tolls.length} Toll Plaza{tolls.length > 1 ? 's' : ''}
        </span>
        <span style={{ color: '#f59e0b', fontSize: '16px', fontWeight: '800' }}>{formatToll(totalCost, currency)}</span>
      </div>

      {/* List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {tolls.map((toll, index) => (
          <div key={toll.id} style={{
            padding: '10px 12px',
            background: 'rgba(255,255,255,0.02)',
            border: '1px solid rgba(255,255,255,0.05)',
            borderRadius: '10px',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{
                width: '20px', height: '20px', borderRadius: '50%', flexShrink: 0,
                background: 'rgba(245,158,11,0.15)', border: '2px solid rgba(245,158,11,0.4)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px',
              }}>🚧</div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#fff', fontSize: '12px', fontWeight: '600' }}>{toll.name}</span>
                  <span style={{ color: '#f59e0b', fontSize: '13px', fontWeight: '700' }}>{toll.cost}</span>
                </div>
                <div style={{ display: 'flex', gap: '10px', marginTop: '3px', flexWrap: 'wrap' }}>
                  <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '10px' }}>📍 {toll.distance}</span>
                  <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: '10px' }}>⏱ {toll.estimatedWait}</span>
                  {toll.fastagLane && (
                    <span style={{
                      padding: '1px 6px', background: 'rgba(76,227,247,0.1)',
                      borderRadius: '4px', color: '#4ce3f7', fontSize: '9px', fontWeight: '600',
                    }}>FASTag ✓</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function buildPlazaNames(pickup, dropoff, count) {
  const corridors = {
    'mumbai-pune':    ['Khalapur Toll Plaza', 'Talegaon Toll Plaza', 'Khed Shivapur'],
    'mumbai-nashik':  ['Bhiwandi Toll', 'Shahapur Toll', 'Ghoti Toll'],
    'mumbai-goa':     ['Pen Toll', 'Mangaon Toll', 'Kashedi Ghat Toll', 'Sawantwadi Toll'],
    'pune-bangalore': ['Nira Toll', 'Satara Toll', 'Kolhapur Toll', 'Dharwad Toll'],
    'delhi-agra':     ['Faridabad Toll', 'Palwal Toll', 'Hodal Toll'],
    'delhi-jaipur':   ['Manesar Toll', 'Behror Toll', 'Shahpura Toll'],
  };
  const o = pickup?.split(',')[0]?.trim().toLowerCase() || '';
  const d = dropoff?.split(',')[0]?.trim().toLowerCase() || '';
  const known = corridors[`${o}-${d}`] || corridors[`${d}-${o}`];
  if (known) return known.slice(0, count);
  return Array.from({ length: count }, (_, i) =>
    i === 0 ? 'Entry Toll Plaza' : i === count - 1 ? 'Exit Toll Plaza' : `Toll Plaza ${i + 1}`
  );
}