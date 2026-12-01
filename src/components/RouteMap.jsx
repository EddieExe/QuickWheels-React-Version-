// src/components/RouteMap.jsx
/* global google */
// `google` comes from the Google Maps JS API <script> tag (loaded
// externally, not an npm import) — same as LiveNavigation.jsx.

import { useState, useEffect, useRef, useCallback } from "react";
import {
  GoogleMap,
  DirectionsRenderer,
  TrafficLayer,
  Marker,
  InfoWindow,
} from "@react-google-maps/api";
import { getUserLocation } from "../utils/locationService";
import { API_KEYS } from "../utils/apiConfig";
import GoogleMapWrapper from "./GoogleMapWrapper";
import NavigationMode from "./NavigationMode";
import { formatDistance, formatDuration } from "../utils/navMath";

/* ─────────────────────────────────────────────────────────────
   Icon set — feather-style inline SVGs (no emoji)
   ───────────────────────────────────────────────────────────── */

const ICONS = {
  map: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>,
  mapBig: <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>,
  traffic: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2" width="10" height="20" rx="3"/><circle cx="12" cy="7" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1.4" fill="currentColor" stroke="none"/></svg>,
  undo: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>,
  liveDot: <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="9"/></svg>,
  pin: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>,
  car: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 17h14M5 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm14 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM3 17V9.5a2 2 0 0 1 .6-1.43l1.9-1.86A3 3 0 0 1 7.6 5.3h8.8a3 3 0 0 1 2.1.9l1.9 1.87A2 2 0 0 1 21 9.5V17"/><path d="M3 12h18"/></svg>,
  arrowRight: <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>,
};

const mapContainerStyle = {
  width: "100%",
  height: "350px",
  borderRadius: "14px",
};

const defaultCenter = { lat: 19.076, lng: 72.8777 };

// Fallback coords used ONLY when geocoding fails
const FALLBACK = {
  pickup: { lat: 19.076, lng: 72.8777 }, // Mumbai
  dropoff: { lat: 18.5204, lng: 73.8567 }, // Pune
};

// Marker icon config - created ONCE outside render
const CAR_MARKER_ICON = {
  url:
    "data:image/svg+xml;charset=UTF-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
      <circle cx="20" cy="20" r="18" fill="#8b5cf6" opacity="0.2"/>
      <circle cx="20" cy="20" r="8" fill="#8b5cf6" stroke="#fff" stroke-width="2"/>
      <circle cx="20" cy="20" r="3" fill="#4c1d95"/>
    </svg>`,
    ),
  scaledSize: { width: 40, height: 40 },
  anchor: { x: 20, y: 20 },
};

export default function RouteMap({
  pickup,
  dropoff,
  routeTarget = null,
  onResetRoute,
  progress = 0,
  // Where the route starts when it is NOT the booking's pickup city: the person's location
  // ("route to dealer") or the dealer's location (the real trip route).
  originOverride = null,
  // true = the parent is still working out the route inputs; draw nothing yet.
  hold = false,
  // { label, title, onClick }: the toggle button (Trip route <-> Route to dealer).
  routeToggle = null,
  // Live navigation (turn by turn) inside this box. navConfig = { target, label } or null when it
  // is not possible; navOn / onNavToggle(true|false) are owned by TripDashboard.
  navOn = false,
  navConfig = null,
  onNavToggle = null,
}) {
  const [userLocation, setUserLocation] = useState(null);
  const [carPosition, setCarPosition] = useState(null);
  const [directionsResult, setDirectionsResult] = useState(null);
  const [showTraffic, setShowTraffic] = useState(true);
  const [showInfoWindow, setShowInfoWindow] = useState(false);
  const [isTracking, setIsTracking] = useState(false);
  const [trackingError, setTrackingError] = useState(null);
  const [mapReady, setMapReady] = useState(false);
  const [navData, setNavData] = useState(null); // numbers reported by NavigationMode
  const navApi = useRef(null); // { recenter, toggleMute } from NavigationMode
  useEffect(() => {
    if (!navOn) setNavData(null);
  }, [navOn]);
  // Has the browser answered the "where are you?" question yet (found it OR failed)?
  const [locationReady, setLocationReady] = useState(false);
  // Counts route requests so a slow, OUT-OF-DATE answer can never overwrite a newer route.
  const routeReq = useRef(0);
  // Identifies WHICH route is wanted right now; an answer for a different one is dropped.
  const routeKey = `${routeTarget ? `t:${routeTarget.lat},${routeTarget.lng}` : "trip"}|${originOverride ? `o:${originOverride.lat},${originOverride.lng}` : "-"}`;
  const routeKeyRef = useRef(routeKey);
  routeKeyRef.current = routeKey;
  // The button that switches between the trip route and the route to the dealer.
  const toggle =
    routeToggle ||
    (routeTarget
      ? { label: "Trip route", title: `Return to ${pickup?.split(",")[0] || "pickup"} to ${dropoff?.split(",")[0] || "dropoff"}`, onClick: onResetRoute }
      : null);
  const [routeInfo, setRouteInfo] = useState({
    totalDistance: "-- km",
    eta: "--",
    remainingDistance: "-- km",
    currentLocation: "Getting location...",
  });

  const trackingRef = useRef(null);
  const mapRef = useRef(null);
  const destinationRef = useRef(FALLBACK.dropoff); // Store resolved destination for live tracking
  // Original route's distance/duration (meters / seconds), captured once
  // when directions are fetched — used to derive an average speed so ETA
  // can be re-estimated from the shrinking remaining distance during live
  // tracking, instead of staying frozen at the full-route estimate.
  const routeStatsRef = useRef(null);

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.round(totalSeconds));
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    if (h > 0) return `${h} hr ${m} min`;
    return `${m} min`;
  }

  // ── Geocode address to coordinates ──
  async function geocodeAddress(address) {
    if (!address || !window.google?.maps) return null;
    return new Promise((resolve) => {
      new google.maps.Geocoder().geocode({ address }, (results, status) => {
        if (status === "OK" && results[0]) {
          resolve({
            lat: results[0].geometry.location.lat(),
            lng: results[0].geometry.location.lng(),
            formatted: results[0].formatted_address,
          });
        } else {
          console.warn("Geocoding failed for:", address);
          resolve(null);
        }
      });
    });
  }

  async function fetchRoute() {
    if (!window.google?.maps) return;
    const reqId = ++routeReq.current;
    const myKey = routeKey;

    const pickupCoords = await geocodeAddress(pickup);
    const dropoffCoords = await geocodeAddress(dropoff);
    if (reqId !== routeReq.current || myKey !== routeKeyRef.current) return; // out of date

    const origin =
      originOverride ||
      (routeTarget ? (userLocation || pickupCoords || FALLBACK.pickup) : (pickupCoords || FALLBACK.pickup));
    const destination = routeTarget || dropoffCoords || FALLBACK.dropoff;

    destinationRef.current = destination; // Store for live tracking
    console.log(
      "Route:",
      origin.formatted || origin,
      "->",
      destination.formatted || destination,
    );

    const service = new google.maps.DirectionsService();
    service.route(
      {
        origin: new google.maps.LatLng(origin.lat, origin.lng),
        destination: new google.maps.LatLng(destination.lat, destination.lng),
        travelMode: google.maps.TravelMode.DRIVING,
        drivingOptions: {
          departureTime: new Date(),
          trafficModel: "bestguess",
        },
      },
      (result, status) => {
        if (reqId !== routeReq.current || myKey !== routeKeyRef.current) return; // out of date: ignore
        if (status === "OK") {
          setDirectionsResult(result);
          const leg = result.routes[0].legs[0];
          const durationSeconds = leg.duration_in_traffic?.value || leg.duration.value;
          routeStatsRef.current = {
            distanceMeters: leg.distance.value,
            durationSeconds,
          };
          setRouteInfo({
            totalDistance: leg.distance.text,
            eta: leg.duration_in_traffic?.text || leg.duration.text,
            remainingDistance: leg.distance.text,
            currentLocation: (originOverride && originOverride.name) || leg.start_address || (routeTarget ? "Current location" : pickup) || "Pickup",
          });
        } else {
          console.error("Directions failed:", status);
        }
      },
    );
  }

  // ── Step 1: Get user GPS location ──
  useEffect(() => {
    (async () => {
      try {
        const location = await getUserLocation();
        setUserLocation(location);
        setCarPosition(location);
      } catch (error) {
        console.error("Location error:", error);
      } finally {
        setLocationReady(true);
      }
    })();

    return () => {
      if (trackingRef.current)
        navigator.geolocation?.clearWatch(trackingRef.current);
    };
  }, []);

  // ── Step 2: Map ready → geocode & fetch route ──
  useEffect(() => {
    // A route to a chosen destination starts from the person's CURRENT location, so wait
    // until we know it (or know we cannot get it) instead of starting from the pickup city.
    if (mapReady && pickup && dropoff && !hold && (originOverride || !routeTarget || locationReady)) {
      fetchRoute();
    }
    // fetchRoute is intentionally omitted: it's redefined every render
    // (not memoized), and this is only meant to re-run when these
    // specific values change — adding it here would re-fetch on every
    // render instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, pickup, dropoff, routeTarget, userLocation, locationReady, hold, originOverride?.lat, originOverride?.lng]);

  // ── Map callbacks ──
  const onMapLoad = useCallback((map) => {
    mapRef.current = map;
    setMapReady(true);
  }, []);

  const onMapUnmount = useCallback(() => {
    mapRef.current = null;
    setMapReady(false);
  }, []);

  // ── Live GPS tracking ──
  function toggleLiveTracking() {
    if (isTracking) {
      navigator.geolocation?.clearWatch(trackingRef.current);
      trackingRef.current = null;
      setIsTracking(false);
      return;
    }

    if (!navigator.geolocation) {
      setTrackingError("GPS isn't supported on this device/browser.");
      return;
    }
    setTrackingError(null);
    setIsTracking(true);

    trackingRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const newPos = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setCarPosition(newPos);

        if (directionsResult && window.google?.maps?.geometry) {
          const dest = destinationRef.current;
          const remaining =
            google.maps.geometry.spherical.computeDistanceBetween(
              new google.maps.LatLng(newPos.lat, newPos.lng),
              new google.maps.LatLng(dest.lat, dest.lng),
            );

          // Re-estimate ETA from the shrinking remaining distance using the
          // original route's average speed (distance/duration). Avoids
          // firing a new DirectionsService request on every GPS tick while
          // keeping ETA in sync with the left panel instead of staying
          // frozen at the initial full-route estimate.
          const stats = routeStatsRef.current;
          const etaText =
            stats && stats.distanceMeters > 0
              ? formatDuration((remaining / stats.distanceMeters) * stats.durationSeconds)
              : undefined;

          setRouteInfo((prev) => ({
            ...prev,
            remainingDistance: `${Math.round(remaining / 100) / 10} km`,
            currentLocation: `${newPos.lat.toFixed(4)}, ${newPos.lng.toFixed(4)}`,
            eta: etaText || prev.eta,
          }));
        }
      },
      (error) => {
        console.warn("GPS error:", error.message);
        navigator.geolocation?.clearWatch(trackingRef.current);
        trackingRef.current = null;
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

  // ---- bottom bar: route numbers, or live navigation numbers while navigating ----
  const nd = navData || {};
  const navBusy = !nd.phase || nd.phase === "locating" || nd.phase === "routing";
  const navEta = Number.isFinite(nd.remainingSec) ? new Date(Date.now() + nd.remainingSec * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--";
  const infoItems = navOn
    ? [
        ["Time left", navBusy || !Number.isFinite(nd.remainingSec) ? "--" : formatDuration(nd.remainingSec)],
        ["Distance left", navBusy || !Number.isFinite(nd.remaining) ? "--" : formatDistance(nd.remaining)],
        ["Arrival", navBusy ? "--" : navEta],
        ["Speed", Number.isFinite(nd.speed) ? `${nd.speed} km/h` : "-- km/h"],
      ]
    : [
        ["Distance", routeInfo.totalDistance],
        ["ETA", routeInfo.eta],
        ["Remaining", routeInfo.remainingDistance],
        ["Progress", `${progress}%`],
      ];
  const seg = (active, disabled) => ({
    padding: "5px 12px", border: "none", fontWeight: 700, fontSize: "11px", fontFamily: "Quicksand, sans-serif", whiteSpace: "nowrap",
    cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1,
    background: active ? "linear-gradient(135deg, #8b5cf6, #6366f1)" : "transparent", color: active ? "#fff" : "#8b5cf6",
  });
  const iconBtn = (tone, disabled) => ({
    width: "40px", height: "40px", borderRadius: "12px", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: disabled ? "default" : "pointer",
    border: `1px solid ${tone === "green" ? "rgba(34,197,94,0.55)" : "rgba(139,92,246,0.4)"}`,
    background: tone === "green" ? "rgba(34,197,94,0.16)" : "rgba(139,92,246,0.1)",
    color: tone === "green" ? "#16a34a" : "#8b5cf6", opacity: disabled ? 0.45 : 1, padding: 0,
  });
  const svgProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" };
  const navKey = navConfig && navConfig.target ? `${navConfig.target.lat ?? navConfig.target.address}|${navConfig.target.lng ?? ""}` : "none";

  return (
    <div className="dashboard-card trip-dashboard-full">
      <div className="dashboard-card-header" style={{ display: "flex", alignItems: "center", gap: "12px", padding: "0px 16px" }}>
        <span className="icon" style={{ display: "inline-flex", color: "#8b5cf6" }}>{ICONS.map}</span>
        <h3 className="qw_shine_heading">Live Route Map</h3>
        <div
          style={{
            marginLeft: "auto",
            display: "flex",
            gap: "8px",
            alignItems: "center",
          }}
        >
          <div style={{ display: "inline-flex", borderRadius: "8px", border: "1px solid rgba(139,92,246,0.4)", overflow: "hidden" }}>
            <button type="button" onClick={() => onNavToggle && onNavToggle(false)} style={seg(!navOn, false)}>Show route</button>
            <button
              type="button"
              disabled={!navConfig || !onNavToggle}
              title={navConfig ? "Live turn-by-turn navigation with your location" : "Navigation is not available for this booking yet"}
              onClick={() => onNavToggle && onNavToggle(true)}
              style={seg(navOn, !navConfig || !onNavToggle)}
            >
              {navConfig ? navConfig.label : "Navigation unavailable"}
            </button>
          </div>
          <button
            onClick={() => setShowTraffic(!showTraffic)}
            style={{
              padding: "4px 10px",
              borderRadius: "6px",
              border: `1px solid ${showTraffic ? "rgba(139,92,246,0.3)" : "rgba(255,255,255,0.1)"}`,
              background: showTraffic
                ? "rgba(139,92,246,0.1)"
                : "rgba(255,255,255,0.03)",
              color: showTraffic ? "#8b5cf6" : "rgba(255,255,255,0.4)",
              fontSize: "10px",
              fontWeight: "600",
              cursor: "pointer",
              fontFamily: "Quicksand, sans-serif",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            {ICONS.traffic} Traffic
          </button>
          {toggle && (
            <button
              onClick={toggle.onClick}
              title={toggle.title}
              style={{
                padding: "4px 10px",
                borderRadius: "6px",
                border: "1px solid rgba(168,85,247,0.35)",
                background: "rgba(168,85,247,0.1)",
                color: "#c084fc",
                fontSize: "10px",
                fontWeight: "600",
                cursor: "pointer",
                fontFamily: "Quicksand, sans-serif",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              {ICONS.undo} {toggle.label}
            </button>
          )}
          <button
            onClick={toggleLiveTracking}
            style={{
              padding: "4px 10px",
              borderRadius: "6px",
              border: `1px solid ${isTracking ? "rgba(34,197,94,0.3)" : "rgba(139,92,246,0.2)"}`,
              background: isTracking
                ? "rgba(34,197,94,0.1)"
                : "rgba(139,92,246,0.06)",
              color: isTracking ? "#22c55e" : "#8b5cf6",
              fontSize: "10px",
              fontWeight: "600",
              cursor: "pointer",
              fontFamily: "Quicksand, sans-serif",
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            {isTracking ? <>{ICONS.liveDot} Live</> : <>{ICONS.pin} Track</>}
          </button>
        </div>
      </div>

      {trackingError && (
        <div
          style={{
            margin: "0 16px 8px",
            padding: "6px 10px",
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

      <div className="tdb-route-pill">
        <span className="tdb-pin tdb-pin-a">A</span>
        <span className="tdb-route-city">{routeTarget ? "Current location" : (pickup?.split(",")[0] || "Pickup")}</span>
        <span className="tdb-route-arr">{ICONS.arrowRight}</span>
        <span className="tdb-route-city">{routeTarget?.name || dropoff?.split(",")[0] || "Dropoff"}</span>
        <span className="tdb-pin tdb-pin-b">B</span>
      </div>

      <div className="route-map-container">
        <div style={{ position: "relative" }}>
        {API_KEYS?.GOOGLE_MAPS ? (
          <GoogleMapWrapper>
            <GoogleMap
              mapContainerStyle={mapContainerStyle}
              center={carPosition || userLocation || defaultCenter}
              zoom={10}
              onLoad={onMapLoad}
              onUnmount={onMapUnmount}
              options={{
                styles: [
                  { elementType: "geometry", stylers: [{ color: "#242f3e" }] },
                  {
                    elementType: "labels.text.stroke",
                    stylers: [{ color: "#242f3e" }],
                  },
                  {
                    elementType: "labels.text.fill",
                    stylers: [{ color: "#746855" }],
                  },
                  {
                    featureType: "road",
                    elementType: "geometry",
                    stylers: [{ color: "#38414e" }],
                  },
                  {
                    featureType: "road",
                    elementType: "geometry.stroke",
                    stylers: [{ color: "#212a37" }],
                  },
                  {
                    featureType: "water",
                    elementType: "geometry",
                    stylers: [{ color: "#17263c" }],
                  },
                ],
                zoomControl: true,
                mapTypeControl: false,
                streetViewControl: false,
                fullscreenControl: false,
              }}
            >
              {showTraffic && <TrafficLayer />}
              {directionsResult && (
                <DirectionsRenderer
                  directions={directionsResult}
                  options={{
                    polylineOptions: {
                      strokeColor: "#8b5cf6",
                      strokeWeight: 5,
                      strokeOpacity: 0.8,
                    },
                    suppressMarkers: false,
                  }}
                />
              )}
              {carPosition && (
                <Marker
                  position={carPosition}
                  icon={CAR_MARKER_ICON}
                  onClick={() => setShowInfoWindow(true)}
                >
                  {showInfoWindow && (
                    <InfoWindow onCloseClick={() => setShowInfoWindow(false)}>
                      <div
                        style={{
                          color: "#000",
                          fontSize: "12px",
                          fontFamily: "Quicksand, sans-serif",
                          padding: "4px",
                        }}
                      >
                        <strong style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                          <span style={{ display: "inline-flex", color: "#4c1d95" }}>{ICONS.car}</span>
                          Your Location
                        </strong>
                        <br />
                        {routeInfo.currentLocation}
                      </div>
                    </InfoWindow>
                  )}
                </Marker>
              )}
            </GoogleMap>
          </GoogleMapWrapper>
        ) : (
          <div className="route-map-placeholder">
            <div className="map-icon" style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "#8b5cf6", marginBottom: "10px" }}>
              {ICONS.mapBig}
            </div>
            <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "14px", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", flexWrap: "wrap" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>{ICONS.pin} {pickup || "Pickup"}</span>
              {ICONS.arrowRight}
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>{ICONS.pin} {dropoff || "Dropoff"}</span>
            </p>
          </div>
        )}
        {navOn && navConfig && (
          <NavigationMode
            key={navKey}
            destination={navConfig.target}
            onClose={() => onNavToggle && onNavToggle(false)}
            onData={setNavData}
            apiRef={navApi}
          />
        )}
        </div>
      </div>

      <div className="route-info-overlay">
        {infoItems.map(([label, value]) => (
          <div className="route-info-item" key={label}>
            <div className="label">{label}</div>
            <div className="value">{value}</div>
          </div>
        ))}

        {navOn && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginLeft: "4px" }}>
            <button type="button" onClick={() => navApi.current && navApi.current.toggleMute()} aria-label={nd.muted ? "Turn voice on" : "Turn voice off"} title={nd.muted ? "Voice is off" : "Voice is on"} style={iconBtn("purple", false)}>
              {nd.muted ? (
                <svg {...svgProps}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="22" y1="9" x2="16" y2="15" /><line x1="16" y1="9" x2="22" y2="15" /></svg>
              ) : (
                <svg {...svgProps}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></svg>
              )}
            </button>
            <button type="button" onClick={() => navApi.current && navApi.current.recenter()} disabled={nd.following !== false} aria-label="Re-centre map" title="Re-centre on my location" style={iconBtn("purple", nd.following !== false)}>
              <svg {...svgProps}><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="8" /><line x1="12" y1="2" x2="12" y2="5" /><line x1="12" y1="19" x2="12" y2="22" /><line x1="2" y1="12" x2="5" y2="12" /><line x1="19" y1="12" x2="22" y2="12" /></svg>
            </button>
            {nd.phase === "arrived" && (
              <button type="button" onClick={() => onNavToggle && onNavToggle(false)} aria-label="Done" title="Done" style={iconBtn("green", false)}>
                <svg {...svgProps}><polyline points="20 6 9 17 4 12" /></svg>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}