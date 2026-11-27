import { useState, useEffect, useRef } from "react";
import { API_KEYS } from "../utils/apiConfig";
import { ROUTES_BASE } from "../utils/mapsApi";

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
 * TollCalculator — uses Google Routes API for real toll data
 */
export default function TollCalculator({ pickup, dropoff }) {
  const [tollData, setTollData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const latest = useRef(0); // only the newest request may update the screen (a slow old answer must not overwrite it)

  useEffect(() => {
    if (pickup && dropoff) calculateTolls();
  }, [pickup, dropoff]);

  async function calculateTolls() {
    const reqId = ++latest.current;
    const stale = () => reqId !== latest.current;
    setLoading(true);
    setError(null);
    try {
      // Routes accepts plain addresses, so no separate geocoding step is needed.
      const res = await fetch(`${ROUTES_BASE}/directions/v2:computeRoutes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": API_KEYS.GOOGLE_MAPS,
          "X-Goog-FieldMask": [
            "routes.distanceMeters",
            "routes.duration",
            "routes.travelAdvisory",
            "routes.legs.travelAdvisory",
          ].join(","),
        },
        body: JSON.stringify({
          origin: { address: pickup },
          destination: { address: dropoff },
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_AWARE",
          extraComputations: ["TOLLS"],
          units: "METRIC",
        }),
      });

      const data = await res.json();
      if (stale()) return;

      const route = data.routes?.[0];
      const tollInfo = route?.travelAdvisory?.tollInfo;
      const legTolls = route?.legs?.[0]?.travelAdvisory?.tollInfo;
      const active = tollInfo || legTolls;

      if (active && !active.estimatedPrice?.length) {
        // Google says the route HAS tolls but could not work out the price. Do not claim "no tolls".
        setTollData({ hasTolls: true, priceUnknown: true, totalCost: 0, currency: "INR", tolls: [] });
      } else if (!active?.estimatedPrice?.length) {
        // No toll information at all: no tolls expected on this route
        setTollData({
          hasTolls: false,
          totalCost: 0,
          currency: "INR",
          tolls: [],
        });
      } else {
        const prices = active.estimatedPrice;
        const inrPrice =
          prices.find((p) => p.currencyCode === "INR") || prices[0];
        const totalCost = Math.round(parseFloat(inrPrice?.units || 0));

        // Routes API gives total toll cost but not individual plazas in v2
        // We split it proportionally across estimated plaza count
        const distKm = Math.round((route.distanceMeters || 0) / 1000);
        const plazaCount = Math.max(1, Math.floor(distKm / 60)); // ~1 plaza per 60km
        const perPlaza = Math.round(totalCost / plazaCount);

        // Generate named plazas based on the route corridor
        const plazaNames = generatePlazaNames(pickup, dropoff, plazaCount);

        setTollData({
          hasTolls: true,
          totalCost,
          currency: inrPrice?.currencyCode || "INR",
          distanceKm: distKm,
          tolls: plazaNames.map((name, i) => ({
            name,
            cost: perPlaza,
            km: Math.round(((i + 1) / (plazaCount + 1)) * distKm),
          })),
        });
      }
    } catch (err) {
      if (stale()) return;
      console.error("[TollCalculator]", err);
      setError("Could not fetch toll data.");
    }
    if (!stale()) setLoading(false);
  }

  // ── Renders ───────────────────────────────────────────────
  if (loading)
    return (
      <div className="dashboard-card">
        <CardHeader total={null} />
        <p style={dimText}>Calculating tolls via Routes API...</p>
      </div>
    );

  if (error)
    return (
      <div className="dashboard-card">
        <CardHeader total={null} />
        <p style={{ ...dimText, color: "#ef4444" }}>{error}</p>
      </div>
    );

  if (tollData?.priceUnknown)
    return (
      <div className="dashboard-card">
        <CardHeader total={null} />
        <div style={{ padding: "16px", textAlign: "center", color: "#f59e0b", fontSize: "13px", fontWeight: "600" }}>
          🚧 This route has tolls, but the price could not be estimated. Keep some cash or FASTag balance ready.
        </div>
      </div>
    );

  if (!tollData?.hasTolls)
    return (
      <div className="dashboard-card">
        <CardHeader total={0} />
        <div
          style={{
            padding: "16px",
            textAlign: "center",
            color: "#22c55e",
            fontSize: "13px",
            fontWeight: "600",
          }}
        >
          ✅ No tolls on this route!
        </div>
      </div>
    );

  return (
    <div className="dashboard-card">
      <CardHeader total={tollData.totalCost} currency={tollData.currency} />

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "8px",
          marginBottom: "12px",
        }}
      >
        {tollData.tolls.map((toll, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "10px 12px",
              background: "rgba(255,255,255,0.02)",
              border: "1px solid rgba(255,255,255,0.05)",
              borderRadius: "10px",
            }}
          >
            <div>
              <div
                style={{ color: "#fff", fontSize: "13px", fontWeight: "600" }}
              >
                {toll.name}
              </div>
              <div
                style={{
                  color: "rgba(255,255,255,0.4)",
                  fontSize: "11px",
                  marginTop: "2px",
                }}
              >
                ~{toll.km} km from start
              </div>
            </div>
            <div
              style={{ color: "#f59e0b", fontSize: "14px", fontWeight: "700" }}
            >
              ~{formatToll(toll.cost, tollData.currency)}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          padding: "10px",
          background: "rgba(245,158,11,0.06)",
          border: "1px solid rgba(245,158,11,0.2)",
          borderRadius: "10px",
          fontSize: "12px",
          color: "rgba(255,255,255,0.5)",
          textAlign: "center",
        }}
      >
        🚗 {tollData.tolls.length} toll plaza
        {tollData.tolls.length !== 1 ? "s" : ""} · Total:{" "}
        <strong style={{ color: "#f59e0b" }}>{formatToll(tollData.totalCost, tollData.currency)}</strong>
        {tollData.distanceKm && (
          <span style={{ marginLeft: "8px", opacity: 0.6 }}>
            · {tollData.distanceKm} km
          </span>
        )}
        <div style={{ marginTop: "4px", fontSize: "10px", opacity: 0.6 }}>
          The total is Google Maps&apos; estimate. The split per plaza is approximate.
        </div>
      </div>
    </div>
  );
}

function CardHeader({ total, currency }) {
  return (
    <div className="dashboard-card-header">
      <span className="icon">💰</span>
      <h3>Toll Calculator</h3>
      {total !== null && (
        <span
          style={{
            marginLeft: "auto",
            fontSize: "16px",
            fontWeight: "800",
            color: "#f59e0b",
          }}
        >
          {total > 0 ? formatToll(total, currency) : "No Tolls"}
        </span>
      )}
    </div>
  );
}

// ── Generate likely plaza names from route corridor ───────────
function generatePlazaNames(pickup, dropoff, count) {
  const origin = pickup?.split(",")[0]?.trim() || "Start";
  const dest = dropoff?.split(",")[0]?.trim() || "End";

  // Known Indian highway toll corridors
  const knownCorridors = {
    "mumbai-pune": [
      "Khalapur Toll Plaza",
      "Talegaon Toll Plaza",
      "Khed Shivapur",
    ],
    "mumbai-nashik": ["Bhiwandi Toll", "Shahapur Toll", "Ghoti Toll"],
    "mumbai-goa": [
      "Pen Toll",
      "Mangaon Toll",
      "Kashedi Ghat Toll",
      "Sawantwadi Toll",
    ],
    "pune-bangalore": [
      "Nira Toll",
      "Satara Toll",
      "Kolhapur Toll",
      "Dharwad Toll",
    ],
    "delhi-agra": ["Faridabad Toll", "Palwal Toll", "Hodal Toll"],
    "delhi-jaipur": ["Manesar Toll", "Behror Toll", "Shahpura Toll"],
  };

  const key = `${origin.toLowerCase()}-${dest.toLowerCase()}`;
  const reverseKey = `${dest.toLowerCase()}-${origin.toLowerCase()}`;
  const known = knownCorridors[key] || knownCorridors[reverseKey];

  if (known) return known.slice(0, count);

  // Generic fallback
  return Array.from({ length: count }, (_, i) =>
    i === 0
      ? `${origin} Exit Toll`
      : i === count - 1
        ? `${dest} Entry Toll`
        : `Toll Plaza ${i + 1}`,
  );
}

const dimText = {
  color: "rgba(255,255,255,0.4)",
  fontSize: "13px",
  textAlign: "center",
  padding: "20px",
};