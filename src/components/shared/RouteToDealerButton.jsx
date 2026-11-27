// src/components/shared/RouteToDealerButton.jsx
//
// Shown on an approved booking, before the car has been picked up. It opens the Trip
// Dashboard's own map and navigation with the route from the customer's current location
// to the dealer (TripDashboard handles ?route=dealer). If the dealer has no usable address
// saved, there is nothing to route to, so the button is not shown at all.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../firebase";

export default function RouteToDealerButton({ bookingId, dealerId, compact = false }) {
  const navigate = useNavigate();
  const [hasAddress, setHasAddress] = useState(false);

  useEffect(() => {
    if (!dealerId) return undefined;
    let cancelled = false;
    getDoc(doc(db, "dealers", dealerId))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const d = snap.data();
        const lat = Number(d.lat ?? d.latitude ?? (d.location && d.location.lat));
        const lng = Number(d.lng ?? d.longitude ?? (d.location && d.location.lng));
        const coords = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
        setHasAddress(coords || String(d.businessAddress || "").trim().length > 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [dealerId]);

  if (!hasAddress) return null;

  return (
    <button
      onClick={() => navigate(`/trip-dashboard/${bookingId}?route=dealer`)}
      style={{
        padding: compact ? "6px 12px" : "8px 16px",
        borderRadius: "8px",
        background: "rgba(76,227,247,0.08)",
        border: "1px solid rgba(76,227,247,0.3)",
        color: "#4ce3f7",
        fontSize: "11px",
        fontWeight: "700",
        fontFamily: "inherit",
        cursor: "pointer",
      }}
    >
      📍 Route to dealer
    </button>
  );
}