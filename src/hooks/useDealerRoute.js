// src/hooks/useDealerRoute.js
//
// ONE place that decides which route the Trip Dashboard shows, so the map and the left
// navigation panel can never disagree or redraw an old route a few seconds later.
//
//   "dealer"  your CURRENT location -> the dealer      (before the car is picked up)
//   "trip"    the dealer's location -> the destination (the real trip starts at the dealer)
//   "custom"  your current location -> a place chosen from the search / fuel stations
//
// Nothing is drawn until the inputs are known (`ready`): the dealer's position, and your
// location when the route starts from you. A dealer with no usable address never gets a
// dealer route: the "Route to dealer" option simply does not exist for them.
import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { getUserLocation } from "../utils/locationService";

export const PRE_PICKUP_STATUSES = ["confirmed", "dealer_confirmed", "upcoming_trip", "pickup_awaited"];

const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

export default function useDealerRoute({ booking, isDemoMode = false, customTarget = null, clearCustom }) {
  const bookingId = booking?.id;
  const dealerId = booking?.dealerId;
  const live = !!bookingId && !isDemoMode;

  // undefined = still working, null = none / not usable, object = found
  const [dealerPlace, setDealerPlace] = useState(undefined);
  const [userPos, setUserPos] = useState(undefined);
  const [mode, setMode] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("route") === "dealer"
      ? "dealer"
      : "trip",
  );

  // ---- the dealer's position (saved lat/lng, else a street-level address lookup) ----
  useEffect(() => {
    if (!bookingId) return undefined;
    if (!live || !dealerId) {
      setDealerPlace(null);
      return undefined;
    }
    let cancelled = false;
    let timer = null;
    setDealerPlace(undefined);
    (async () => {
      try {
        const snap = await getDoc(doc(db, "dealers", dealerId));
        if (cancelled) return;
        if (!snap.exists()) {
          setDealerPlace(null);
          return;
        }
        const d = snap.data();
        const name = d.businessName || "Dealer";
        const addressText = [d.businessAddress, d.city, d.state, d.country].filter(Boolean).join(", ");
        const lat = num(d.lat ?? d.latitude ?? (d.location && d.location.lat));
        const lng = num(d.lng ?? d.longitude ?? (d.location && d.location.lng));
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
          setDealerPlace({ lat, lng, name, addressText });
          return;
        }
        // No coordinates saved: a street address is required. A city alone is NOT enough.
        if (!String(d.businessAddress || "").trim()) {
          setDealerPlace(null);
          return;
        }
        const attempts = [
          [d.businessName, d.businessAddress, d.city, d.state, d.country],
          [d.businessAddress, d.city, d.state, d.country],
        ]
          .map((parts) => parts.filter(Boolean).join(", "))
          .filter(Boolean);
        let tries = 0;
        timer = setInterval(() => {
          tries += 1;
          if (window.google && window.google.maps && window.google.maps.Geocoder) {
            clearInterval(timer);
            const geocoder = new window.google.maps.Geocoder();
            const next = (i) => {
              if (cancelled) return;
              if (i >= attempts.length) {
                setDealerPlace(null);
                return;
              }
              geocoder.geocode({ address: attempts[i] }, (results, status) => {
                if (cancelled) return;
                const r = status === "OK" && results && results[0];
                // A city-level guess ("APPROXIMATE") is not the dealer's location.
                if (r && r.geometry && r.geometry.location_type !== "APPROXIMATE") {
                  setDealerPlace({ lat: r.geometry.location.lat(), lng: r.geometry.location.lng(), name, addressText });
                } else {
                  next(i + 1);
                }
              });
            };
            next(0);
          } else if (tries > 40) {
            clearInterval(timer); // the map script never loaded
            if (!cancelled) setDealerPlace(null);
          }
        }, 500);
      } catch (e) {
        console.warn("Dealer position failed:", e);
        if (!cancelled) setDealerPlace(null);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [bookingId, dealerId, live]);

  // ---- where the person is, asked ONCE and shared by the map and the panel ----
  useEffect(() => {
    if (!live) {
      setUserPos(null);
      return undefined;
    }
    let cancelled = false;
    setUserPos(undefined);
    Promise.resolve()
      .then(() => getUserLocation())
      .then((l) => {
        if (cancelled) return;
        setUserPos(
          l && Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng))
            ? { lat: Number(l.lat), lng: Number(l.lng), name: "Current location" }
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) setUserPos(null);
      });
    return () => {
      cancelled = true;
    };
  }, [live]);

  const preStatus = PRE_PICKUP_STATUSES.includes(booking?.status);
  const canDealerRoute = !!dealerPlace && preStatus;
  const effectiveMode = customTarget ? "custom" : mode === "dealer" && canDealerRoute ? "dealer" : "trip";
  const fromPerson = effectiveMode !== "trip";
  const ready = dealerPlace !== undefined && (!fromPerson || userPos !== undefined);

  const routeTarget = effectiveMode === "dealer" ? dealerPlace : effectiveMode === "custom" ? customTarget : null;
  const originOverride = fromPerson ? userPos || null : dealerPlace || null;

  let toggle = null;
  if (effectiveMode === "custom") {
    toggle = {
      label: "Trip route",
      title: "Back to your trip route",
      onClick: () => {
        setMode("trip");
        if (clearCustom) clearCustom();
      },
    };
  } else if (effectiveMode === "dealer") {
    toggle = { label: "Trip route", title: "Show the trip route that starts at the dealer", onClick: () => setMode("trip") };
  } else if (canDealerRoute) {
    toggle = {
      label: "Route to dealer",
      title: "Show the route from where you are to the dealer",
      onClick: () => {
        if (clearCustom) clearCustom();
        setMode("dealer");
      },
    };
  }

  let notice = "";
  if (mode === "dealer" && !customTarget && preStatus && dealerPlace === null) {
    notice = "The dealer's address isn't available yet, so the route to the dealer can't be shown. Showing your trip route instead.";
  } else if (effectiveMode === "dealer" && userPos === null) {
    notice = "We couldn't read your location, so the route starts from your pickup city. Allow location access to see the route from where you are.";
  }

  return {
    ready,
    effectiveMode,
    routeTarget,
    originOverride,
    toggle,
    notice,
    dealerPlace: dealerPlace || null,
    tripOriginText: effectiveMode === "trip" && dealerPlace ? dealerPlace.addressText || null : null,
  };
}