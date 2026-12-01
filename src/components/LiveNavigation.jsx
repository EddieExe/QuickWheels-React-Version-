// src/components/LiveNavigation.jsx
/* global google */
// `google` comes from the Google Maps JS API <script> tag (loaded
// externally, not an npm import), so ESLint has no way to know it's a
// real global — this comment is the standard fix, telling ESLint it's
// intentional rather than suppressing the rule file-wide.

import { useState, useEffect, useRef } from "react";
import { getUserLocation } from "../utils/locationService";
import TollAlerts from "./TollAlerts"; // Add this import

/* ─────────────────────────────────────────────────────────────
   Icon set — feather-style inline SVGs (no emoji)
   ───────────────────────────────────────────────────────────── */

const ICONS = {
  compass: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>,
  ruler: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0z"/><line x1="7.5" y1="10.5" x2="10.5" y2="13.5"/><line x1="10.5" y1="7.5" x2="13.5" y2="10.5"/><line x1="13.5" y1="4.5" x2="16.5" y2="7.5"/><line x1="4.5" y1="13.5" x2="7.5" y2="16.5"/></svg>,
  clock: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>,
  flag: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="22" x2="4" y2="15"/><path d="M4 15V4a1 1 0 0 1 1-1c3 0 3 2 6 2s3-2 6-2a1 1 0 0 1 1 1v9c0 1-1 1-1 1-3 0-3-2-6-2s-3 2-6 2z"/></svg>,
  bolt: <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>,
  pin: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>,
  loader: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="7.76" y2="7.76"/><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/><line x1="4.93" y1="19.07" x2="7.76" y2="16.24"/><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"/></svg>,
  refresh: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>,
  list: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>,
};

/* Turn-by-turn maneuver icons, keyed off getStepIcon()'s return value */
const MANEUVER_ICONS = {
  left: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>,
  right: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>,
  "slight-left": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="6" y1="18" x2="18" y2="6"/><polyline points="8 6 18 6 18 16"/></svg>,
  "slight-right": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="6" y1="6" x2="18" y2="18"/><polyline points="18 8 18 18 8 18"/></svg>,
  straight: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>,
  merge: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 20V10a6 6 0 0 1 6-6h6"/><polyline points="14 8 18 4 14 0"/></svg>,
  "roundabout-left": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="6"/><path d="M12 2v6"/><polyline points="9 5 12 2 15 5"/></svg>,
  "roundabout-right": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="6"/><path d="M12 2v6"/><polyline points="9 5 12 2 15 5"/></svg>,
  "uturn-left": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 6v6a4 4 0 0 0 4 4h8"/><polyline points="14 20 18 16 14 12"/></svg>,
  "uturn-right": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6v6a4 4 0 0 1-4 4H6"/><polyline points="10 20 6 16 10 12"/></svg>,
  ferry: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 20a3 3 0 0 0 3 1 3 3 0 0 0 3-1 3 3 0 0 1 3-1 3 3 0 0 1 3 1 3 3 0 0 0 3 1 3 3 0 0 0 3-1"/><path d="M4 18 2 10h20l-2 8"/><path d="M12 10V4h4l2 6"/></svg>,
  "ferry-train": <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="14" rx="2"/><line x1="4" y1="11" x2="20" y2="11"/><circle cx="8" cy="17" r="0.5" fill="currentColor"/><circle cx="16" cy="17" r="0.5" fill="currentColor"/><line x1="8" y1="19" x2="6" y2="22"/><line x1="16" y1="19" x2="18" y2="22"/></svg>,
};

/**
 * Live Navigation Component
 * Uses Google Maps DirectionsService (no CORS)
 * All locations come from booking props - NO hardcoded defaults
 */
export default function LiveNavigation({
  pickupAddress = "",
  dropoffAddress = "",
  onProgressChange,
  // Optional {lat, lng, name}: when set (e.g. "Route to dealer") the route runs from the
  // person's CURRENT location to this place instead of pickup -> dropoff.
  routeTarget = null,
  // Where the route starts instead of the pickup address: the person's location (route to
  // the dealer) or the dealer's location (the real trip route).
  originOverride = null,
  // true = the parent is still working out the route inputs; compute nothing yet.
  hold = false,
  // Live navigation, owned by TripDashboard (it runs inside the Live Route Map box).
  navAvailable = false,
  navOn = false,
  navLabel = "",
  onNavToggle = null,
}) {
  const [, setUserLocation] = useState(null);
  const [directionsData, setDirectionsData] = useState(null);
  const [distance, setDistance] = useState(null);
  const [eta, setEta] = useState(null);
  const [traffic, setTraffic] = useState(null);
  const [progress, setProgress] = useState(0);
  const [activeTab, setActiveTab] = useState("navigation");
  const [isTracking, setIsTracking] = useState(false);
  const [trackingError, setTrackingError] = useState(null);
  const [loadingDirections, setLoadingDirections] = useState(true);
  const [routeOrigin, setRouteOrigin] = useState({
    lat: 0,
    lng: 0,
    name: "Loading...",
  });
  const [routeDest, setRouteDest] = useState({
    lat: 0,
    lng: 0,
    name: "Loading...",
  });
  const watchRef = useRef(null);
  // Counts route set-ups, so a slow OUT-OF-DATE answer can never overwrite a newer route.
  const initReq = useRef(0);
  // Identifies WHICH route is wanted right now; an answer for a different one is dropped.
  const navKey = `${routeTarget ? `t:${routeTarget.lat},${routeTarget.lng}` : "trip"}|${originOverride ? `o:${originOverride.lat},${originOverride.lng}` : "-"}`;
  const navKeyRef = useRef(navKey);
  navKeyRef.current = navKey;

  useEffect(() => {
    if (hold) return undefined; // the parent is still working out where the route starts
    let mounted = true;
    let attempts = 0;
    const maxAttempts = 30; // 15 seconds total

    function tryInit() {
      if (!mounted) return;

      if (
        window.google &&
        window.google.maps &&
        window.google.maps.DirectionsService
      ) {
        console.log("LiveNavigation: Google Maps ready, initializing...");
        initNavigation();
        return;
      }

      attempts++;
      if (attempts < maxAttempts) {
        setTimeout(tryInit, 500);
      } else {
        console.warn(
          "Google Maps not available after " + maxAttempts + " attempts",
        );
        handleDirectionsFallback(
          { lat: 0, lng: 0, name: pickupAddress?.split(",")[0] || "Pickup" },
          { lat: 0, lng: 0, name: dropoffAddress?.split(",")[0] || "Dropoff" },
        );
        setLoadingDirections(false);
      }
    }

    // Start checking immediately
    tryInit();

    return () => {
      mounted = false;
      if (watchRef.current) navigator.geolocation.clearWatch(watchRef.current);
    };
    // initNavigation is intentionally omitted: it's redefined every render
    // (not memoized), and this poll is only meant to (re)start when the
    // booking's pickup/dropoff addresses actually change — adding it here
    // would restart the Maps-readiness poll on every render instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupAddress, dropoffAddress, routeTarget?.lat, routeTarget?.lng, hold, originOverride?.lat, originOverride?.lng]);

  // Geocode an address string to coordinates
  async function geocodeAddress(address) {
    if (!address || !window.google || !window.google.maps) return null;

    return new Promise((resolve) => {
      const geocoder = new google.maps.Geocoder();
      geocoder.geocode({ address }, (results, status) => {
        if (status === "OK" && results[0]) {
          resolve({
            lat: results[0].geometry.location.lat(),
            lng: results[0].geometry.location.lng(),
            name: results[0].formatted_address,
          });
        } else {
          console.warn("Geocoding failed for:", address, status);
          resolve(null);
        }
      });
    });
  }

  async function initNavigation() {
    const reqId = ++initReq.current;
    const myKey = navKey;
    setLoadingDirections(true);

    try {
      // Get user's GPS location (for nearby places, not route)
      let location = null;
      try {
        location = await getUserLocation();
        setUserLocation(location);
      } catch {
        console.warn("GPS not available");
      }
      if (reqId !== initReq.current || myKey !== navKeyRef.current) return; // out of date

      // Geocode pickup and dropoff addresses from booking
      let originCoords = {
        lat: 0,
        lng: 0,
        name: pickupAddress?.split(",")[0] || "Pickup",
      };
      let destCoords = {
        lat: 0,
        lng: 0,
        name: dropoffAddress?.split(",")[0] || "Dropoff",
      };

      if (routeTarget) {
        // "Route to ...": start from where the person is right now (fall back to the
        // booking's pickup address only if the location is not available).
        if (originOverride) {
          originCoords = { lat: originOverride.lat, lng: originOverride.lng, name: originOverride.name || "Current location" };
        } else if (location && Number.isFinite(location.lat) && Number.isFinite(location.lng)) {
          originCoords = { lat: location.lat, lng: location.lng, name: "Current location" };
        } else if (pickupAddress) {
          const geocoded = await geocodeAddress(pickupAddress);
          if (geocoded) originCoords = geocoded;
        }
        destCoords = {
          lat: routeTarget.lat,
          lng: routeTarget.lng,
          name: routeTarget.name || "Destination",
        };
      } else {
      if (pickupAddress) {
        const geocoded = await geocodeAddress(pickupAddress);
        if (geocoded) {
          originCoords = geocoded;
          console.log("Pickup geocoded:", originCoords);
        } else {
          console.warn("Could not geocode pickup, using name only");
        }
      }

      if (dropoffAddress) {
        const geocoded = await geocodeAddress(dropoffAddress);
        if (geocoded) {
          destCoords = geocoded;
          console.log("Dropoff geocoded:", destCoords);
        } else {
          console.warn("Could not geocode dropoff, using name only");
        }
      }

        // The real trip starts where the car is collected: the dealer, not the booking's city.
        if (originOverride) {
          originCoords = { lat: originOverride.lat, lng: originOverride.lng, name: originOverride.name || "Dealer" };
        }
      }
      if (reqId !== initReq.current || myKey !== navKeyRef.current) return; // out of date

      setRouteOrigin(originCoords);
      setRouteDest(destCoords);

      // If we have valid coordinates, fetch directions
      if (
        originCoords.lat !== 0 &&
        destCoords.lat !== 0 &&
        window.google &&
        window.google.maps
      ) {
        const service = new google.maps.DirectionsService();

        service.route(
          {
            origin: new google.maps.LatLng(originCoords.lat, originCoords.lng),
            destination: new google.maps.LatLng(destCoords.lat, destCoords.lng),
            travelMode: google.maps.TravelMode.DRIVING,
            drivingOptions: {
              departureTime: new Date(),
              trafficModel: "bestguess",
            },
          },
          (result, status) => {
            if (reqId !== initReq.current || myKey !== navKeyRef.current) return; // out of date: ignore
            if (status === "OK") {
              console.log(
                "LiveNavigation: Directions fetched successfully!",
              );
              const route = result.routes[0];
              const leg = route.legs[0];

              const normalDuration = leg.duration.value;
              const trafficDuration =
                leg.duration_in_traffic?.value || normalDuration;
              const delaySeconds = trafficDuration - normalDuration;
              const delayPercent =
                normalDuration > 0
                  ? Math.round((delaySeconds / normalDuration) * 100)
                  : 0;

              // Traffic condition
              let trafficData = {
                label: "Light",
                color: "#22c55e",
                delay: 0,
                icon: "low",
              };
              if (delayPercent > 50)
                trafficData = {
                  label: "Very Heavy",
                  color: "#ef4444",
                  delay: delayPercent,
                  icon: "severe",
                };
              else if (delayPercent > 25)
                trafficData = {
                  label: "Heavy",
                  color: "#f97316",
                  delay: delayPercent,
                  icon: "high",
                };
              else if (delayPercent > 10)
                trafficData = {
                  label: "Moderate",
                  color: "#f59e0b",
                  delay: delayPercent,
                  icon: "moderate",
                };

              setTraffic(trafficData);

              // Turn-by-turn steps
              const steps = leg.steps.map((step, index) => ({
                instruction: stripHtml(step.html_instructions),
                distance: step.distance.text,
                duration: step.duration.text,
                icon: getStepIcon(step.maneuver),
                index: index + 1,
              }));

              const parsedData = {
                distance: {
                  km: Math.round(leg.distance.value / 100) / 10,
                  meters: leg.distance.value,
                  text: leg.distance.text,
                },
                duration: {
                  normal: formatDuration(normalDuration),
                  traffic: formatDuration(trafficDuration),
                  normalSeconds: normalDuration,
                  trafficSeconds: trafficDuration,
                },
                eta: {
                  arrivalTime: new Date(
                    Date.now() + trafficDuration * 1000,
                  ).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                  display: formatDuration(trafficDuration),
                },
                traffic: trafficData,
                steps,
                isReal: true,
              };

              setDirectionsData(parsedData);
              setDistance({
                km: parsedData.distance.km,
                miles: Math.round(parsedData.distance.km * 0.62 * 10) / 10,
                meters: parsedData.distance.meters,
              });
              setEta({
                display: parsedData.duration.traffic,
                arrivalTime: parsedData.eta.arrivalTime,
                totalMinutes: Math.round(trafficDuration / 60),
                hours: Math.floor(trafficDuration / 3600),
                minutes: Math.round((trafficDuration % 3600) / 60),
              });
            } else {
              console.error("Directions request failed:", status);
              handleDirectionsFallback(originCoords, destCoords);
            }
            // service.route() is callback-based, not awaited — this has to
            // live inside the callback so the refresh button stays disabled
            // until the request actually resolves, instead of clearing the
            // moment service.route() is *called*.
            setLoadingDirections(false);
          },
        );
      } else {
        console.warn(
          "Cannot fetch directions - missing coordinates or Google Maps",
        );
        handleDirectionsFallback(originCoords, destCoords);
        setLoadingDirections(false);
      }
    } catch (error) {
      console.error("Navigation init error:", error);
      handleDirectionsFallback(
        { lat: 0, lng: 0, name: pickupAddress || "Pickup" },
        { lat: 0, lng: 0, name: dropoffAddress || "Dropoff" },
      );
      setLoadingDirections(false);
    }
  }

  // Fallback when directions API fails
  function handleDirectionsFallback(origin, dest) {
    // Calculate straight-line distance as fallback
    if (origin.lat !== 0 && dest.lat !== 0) {
      const R = 6371;
      const dLat = ((dest.lat - origin.lat) * Math.PI) / 180;
      const dLng = ((dest.lng - origin.lng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((origin.lat * Math.PI) / 180) *
          Math.cos((dest.lat * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      const distKm =
        Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) /
        10;
      const estMinutes = Math.round((distKm / 60) * 60);

      setDistance({
        km: distKm,
        miles: Math.round(distKm * 0.62 * 10) / 10,
        meters: distKm * 1000,
      });
      setEta({
        display:
          estMinutes >= 60
            ? `${Math.floor(estMinutes / 60)}h ${estMinutes % 60}m`
            : `${estMinutes} min`,
        arrivalTime: new Date(
          Date.now() + estMinutes * 60000,
        ).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        totalMinutes: estMinutes,
      });
    } else {
      setDistance({ km: 0, miles: 0, meters: 0 });
      setEta({ display: "--", arrivalTime: "--", totalMinutes: 0 });
    }

    setTraffic({
      label: "Unavailable",
      color: "#94a3b8",
      delay: 0,
      icon: "unavailable",
    });
    setDirectionsData({
      distance: { km: 0, meters: 0, text: "--" },
      duration: {
        normal: "--",
        traffic: "--",
        normalSeconds: 0,
        trafficSeconds: 0,
      },
      eta: { arrivalTime: "--", display: "--" },
      traffic: { label: "Unavailable", color: "#94a3b8", delay: 0, icon: "unavailable" },
      steps: [],
      isReal: false,
    });
  }

  function startLiveTracking() {
    if (isTracking) {
      if (watchRef.current) navigator.geolocation.clearWatch(watchRef.current);
      setIsTracking(false);
      return;
    }

    if (!navigator.geolocation) {
      console.warn("Geolocation not supported by this browser.");
      setTrackingError("GPS isn't supported on this device/browser.");
      return;
    }

    // Real GPS tracking — was previously Math.random()-based simulation.
    // Mirrors the working approach already in RouteMap.jsx: watch real
    // position, compute real remaining distance against the geocoded
    // destination, derive progress % and a recalculated ETA from that.
    setTrackingError(null);
    setIsTracking(true);
    watchRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const newPos = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setUserLocation(newPos);

        if (
          window.google?.maps?.geometry &&
          routeDest?.lat &&
          directionsData?.distance?.meters > 0
        ) {
          const totalMeters = directionsData.distance.meters;
          const remainingMeters =
            google.maps.geometry.spherical.computeDistanceBetween(
              new google.maps.LatLng(newPos.lat, newPos.lng),
              new google.maps.LatLng(routeDest.lat, routeDest.lng),
            );
          const pct = Math.max(
            0,
            Math.min(100, Math.round((1 - remainingMeters / totalMeters) * 100)),
          );
          setProgress(pct);
          onProgressChange?.(pct);

          if (directionsData?.duration?.trafficSeconds) {
            const remainingSeconds = Math.round(
              directionsData.duration.trafficSeconds *
                (remainingMeters / totalMeters),
            );
            setEta((prevEta) => ({
              ...prevEta,
              display: formatDuration(remainingSeconds),
              arrivalTime: new Date(
                Date.now() + remainingSeconds * 1000,
              ).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              }),
              totalMinutes: Math.round(remainingSeconds / 60),
            }));
          }
        }
      },
      (error) => {
        console.warn("GPS tracking error:", error.message);
        if (watchRef.current) navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
        setIsTracking(false);
        setTrackingError(
          error.code === 1
            ? "Location access denied. Enable GPS permission in your browser settings to track live."
            : error.code === 3
              ? "GPS signal timed out. Try again in an open area."
              : "Couldn't get your location. Please try again.",
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  }

  function refreshDirections() {
    setLoadingDirections(true);
    setProgress(0);
    onProgressChange?.(0);
    initNavigation();
  }

  // Only navigation tab — fuel/service/tolls are standalone cards in TripDashboard
  const tabs = [{ id: "navigation", icon: ICONS.compass, label: "Live Navigation" }];

  return (
    <div>
      {/* Navigation Tabs */}
      <div
        style={{
          display: "flex",
          gap: "4px",
          marginBottom: "14px",
          background: "rgba(255,255,255,0.03)",
          borderRadius: "12px",
          padding: "4px",
        }}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              flex: 1,
              padding: "8px 6px",
              borderRadius: "10px",
              border: "none",
              background:
                activeTab === tab.id ? "rgba(139,92,246,0.12)" : "transparent",
              color: activeTab === tab.id ? "#8b5cf6" : "rgba(255,255,255,0.4)",
              fontSize: "11px",
              fontWeight: "600",
              cursor: "pointer",
              fontFamily: "Quicksand, sans-serif",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "6px",
              transition: "all 0.2s",
            }}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      {/* Navigation Tab Content */}
      {activeTab === "navigation" && (
        <div>
          {/* Demo badge */}
          {directionsData && !directionsData.isReal && (
            <div
              style={{
                textAlign: "center",
                fontSize: "10px",
                color: "#f59e0b",
                marginBottom: "8px",
                padding: "4px",
                background: "rgba(245,158,11,0.08)",
                borderRadius: "6px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "5px",
              }}
            >
              <span style={{ display: "inline-flex" }}>{ICONS.bolt}</span>
              Estimated data - Live directions unavailable
            </div>
          )}

          {/* Distance, ETA, Arrival cards */}
          <div
            className="tdb-stat-grid"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "8px",
              marginBottom: "14px",
            }}
          >
            {[
              {
                label: "Distance",
                value: directionsData
                  ? directionsData.distance.text
                  : distance
                    ? `${distance.km} km`
                    : "--",
                icon: ICONS.ruler,
              },
              { label: "ETA", value: eta ? eta.display : "--", icon: ICONS.clock },
              {
                label: "Arrival",
                value: eta ? eta.arrivalTime : "--",
                icon: ICONS.flag,
              },
            ].map(({ label, value, icon }) => (
              <div
                key={label}
                className="tdb-stat-tile"
                style={{
                  padding: "10px",
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.06)",
                  borderRadius: "10px",
                  textAlign: "center",
                }}
              >
                <div
                  style={{
                    fontSize: "10px",
                    color: "rgba(255,255,255,0.4)",
                    textTransform: "uppercase",
                    fontWeight: "600",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "4px",
                  }}
                >
                  <span style={{ display: "inline-flex" }}>{icon}</span> {label}
                </div>
                <div
                  style={{
                    fontSize: "14px",
                    color: "#8b5cf6",
                    fontWeight: "700",
                    marginTop: "3px",
                  }}
                >
                  {value}
                </div>
              </div>
            ))}
          </div>

          {/* Traffic */}
          {traffic && (
            <div
              style={{
                padding: "10px 15px",
                background: `${traffic.color}15`,
                border: `1px solid ${traffic.color}30`,
                borderRadius: "10px",
                marginBottom: "14px",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  width: "10px",
                  height: "10px",
                  borderRadius: "50%",
                  background: traffic.color,
                  boxShadow: `0 0 8px ${traffic.color}80`,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  color: traffic.color,
                  fontWeight: "700",
                  fontSize: "13px",
                }}
              >
                {traffic.label} Traffic
              </span>
              {traffic.delay > 0 && (
                <span
                  style={{
                    marginLeft: "auto",
                    color: "rgba(255,255,255,0.5)",
                    fontSize: "11px",
                  }}
                >
                  +{traffic.delay}% delay
                </span>
              )}
            </div>
          )}

          {/* Controls */}
          <div className="tdb-controls-row" style={{ display: "flex", gap: "8px", marginBottom: "14px" }}>
            <button
              onClick={startLiveTracking}
              style={{
                flex: 1,
                padding: "12px",
                borderRadius: "10px",
                border: `1px solid ${isTracking ? "rgba(34,197,94,0.4)" : "rgba(139,92,246,0.3)"}`,
                background: isTracking
                  ? "rgba(34,197,94,0.1)"
                  : "rgba(139,92,246,0.06)",
                color: isTracking ? "#22c55e" : "#8b5cf6",
                fontWeight: "700",
                fontSize: "12px",
                cursor: "pointer",
                fontFamily: "Quicksand, sans-serif",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
              }}
            >
              {isTracking ? (
                <>
                  <span
                    className="pulse-dot"
                    style={{
                      background: "#22c55e",
                      width: "8px",
                      height: "8px",
                    }}
                  />
                  Live Tracking
                </>
              ) : (
                <>
                  <span style={{ display: "inline-flex" }}>{ICONS.pin}</span>
                  Start Tracking
                </>
              )}
            </button>
            <button
              onClick={refreshDirections}
              disabled={loadingDirections}
              style={{
                padding: "12px 16px",
                borderRadius: "10px",
                border: "1px solid rgba(255,255,255,0.1)",
                background: "rgba(255,255,255,0.04)",
                color: "rgba(255,255,255,0.6)",
                fontWeight: "600",
                fontSize: "12px",
                cursor: loadingDirections ? "not-allowed" : "pointer",
                fontFamily: "Quicksand, sans-serif",
                opacity: loadingDirections ? 0.5 : 1,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {loadingDirections ? (
                <span style={{ display: "inline-flex", animation: "spin 0.8s linear infinite" }}>{ICONS.loader}</span>
              ) : (
                ICONS.refresh
              )}
            </button>
          </div>

          {/* Live navigation (turn by turn) opens inside the Live Route Map box: see RouteMap.jsx / NavigationMode.jsx */}
          {navAvailable && (
            <button
              type="button"
              onClick={() => onNavToggle && onNavToggle(!navOn)}
              style={{
                width: "100%",
                padding: "13px",
                marginBottom: "14px",
                borderRadius: "10px",
                border: "none",
                background: navOn ? "linear-gradient(135deg, #ef4444, #dc2626)" : "linear-gradient(135deg, #22c55e, #16a34a)",
                color: "#fff",
                fontWeight: "700",
                fontSize: "13px",
                cursor: "pointer",
                fontFamily: "Quicksand, sans-serif",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
              }}
            >
              <span style={{ display: "inline-flex" }}>{ICONS.compass}</span>
              {navOn ? "Stop navigation" : navLabel || "Start navigation"}
            </button>
          )}

          {trackingError && (
            <div
              style={{
                padding: "8px 12px",
                marginBottom: "14px",
                borderRadius: "8px",
                background: "rgba(239,68,68,0.08)",
                border: "1px solid rgba(239,68,68,0.2)",
                color: "#ef4444",
                fontSize: "11px",
                fontFamily: "Quicksand, sans-serif",
              }}
            >
              ⚠️ {trackingError}
            </div>
          )}

          {/* Progress Bar */}
          <div style={{ marginBottom: "14px" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "10px",
                color: "rgba(255,255,255,0.35)",
                marginBottom: "4px",
              }}
            >
              <span>{routeOrigin.name || "Pickup"}</span>
              <span>{Math.round(progress)}%</span>
              <span>{routeDest.name || "Dropoff"}</span>
            </div>
            <div
              style={{
                height: "6px",
                borderRadius: "3px",
                background: "rgba(255,255,255,0.08)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${progress}%`,
                  background: "linear-gradient(90deg, #6366f1, #a855f7)",
                  borderRadius: "3px",
                  transition: "width 0.5s ease",
                }}
              />
            </div>
          </div>

          {/* Toll Alerts Component - FIXED: Pass pickup/dropoff as strings */}
          {pickupAddress && dropoffAddress && !routeTarget && (
            <div style={{ marginBottom: "14px" }}>
              <TollAlerts pickup={pickupAddress} dropoff={dropoffAddress} />
            </div>
          )}

          {/* Turn-by-Turn Directions */}
          {directionsData && directionsData.steps?.length > 0 && (
            <div style={{ maxHeight: "180px", overflowY: "auto" }}>
              <div
                style={{
                  fontSize: "11px",
                  color: "rgba(255,255,255,0.4)",
                  fontWeight: "600",
                  marginBottom: "8px",
                  textTransform: "uppercase",
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <span style={{ display: "inline-flex" }}>{ICONS.list}</span>
                Turn-by-Turn ({directionsData.steps.length} steps)
              </div>
              {directionsData.steps.map((step, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                    padding: "6px 0",
                    borderBottom:
                      i < directionsData.steps.length - 1
                        ? "1px solid rgba(255,255,255,0.04)"
                        : "none",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      color: "#8b5cf6",
                      flexShrink: 0,
                      marginTop: "1px",
                    }}
                  >
                    {MANEUVER_ICONS[step.icon] || MANEUVER_ICONS.straight}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        color: "rgba(255,255,255,0.8)",
                        fontSize: "11px",
                        lineHeight: "1.4",
                      }}
                    >
                      {step.instruction}
                    </div>
                    <div
                      style={{
                        color: "rgba(255,255,255,0.3)",
                        fontSize: "10px",
                        marginTop: "2px",
                      }}
                    >
                      {step.distance} · {step.duration}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Loading State */}
          {loadingDirections && (
            <div
              style={{
                textAlign: "center",
                padding: "30px",
                color: "rgba(255,255,255,0.4)",
              }}
            >
              <div
                style={{
                  width: "24px",
                  height: "24px",
                  borderRadius: "50%",
                  border: "2px solid rgba(139,92,246,0.2)",
                  borderTopColor: "#8b5cf6",
                  animation: "spin 0.8s linear infinite",
                  margin: "0 auto 10px",
                }}
              />
              Loading directions...
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Helper Functions ──
function stripHtml(html) {
  if (!html) return "";
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.textContent || div.innerText || "";
}

function getStepIcon(maneuver) {
  const icons = {
    "turn-slight-left": "slight-left",
    "turn-sharp-left": "left",
    "turn-left": "left",
    "turn-slight-right": "slight-right",
    "turn-sharp-right": "right",
    "turn-right": "right",
    straight: "straight",
    "keep-left": "slight-left",
    "keep-right": "slight-right",
    merge: "merge",
    "roundabout-left": "roundabout-left",
    "roundabout-right": "roundabout-right",
    "uturn-left": "uturn-left",
    "uturn-right": "uturn-right",
    ferry: "ferry",
    "ferry-train": "ferry-train",
  };
  return icons[maneuver] || "straight";
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return "--";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes} min`;
}