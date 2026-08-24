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

export default function RouteMap({ pickup, dropoff, routeTarget = null, onResetRoute, progress = 0 }) {
  const [userLocation, setUserLocation] = useState(null);
  const [carPosition, setCarPosition] = useState(null);
  const [directionsResult, setDirectionsResult] = useState(null);
  const [showTraffic, setShowTraffic] = useState(true);
  const [showInfoWindow, setShowInfoWindow] = useState(false);
  const [isTracking, setIsTracking] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [routeInfo, setRouteInfo] = useState({
    totalDistance: "-- km",
    eta: "--",
    remainingDistance: "-- km",
    currentLocation: "Getting location...",
    progressPercent: 0,
  });

  const trackingRef = useRef(null);
  const mapRef = useRef(null);
  const destinationRef = useRef(FALLBACK.dropoff); // Store resolved destination for live tracking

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

    const pickupCoords = await geocodeAddress(pickup);
    const dropoffCoords = await geocodeAddress(dropoff);

    const origin = routeTarget ? (userLocation || pickupCoords || FALLBACK.pickup) : (pickupCoords || FALLBACK.pickup);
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
        if (status === "OK") {
          setDirectionsResult(result);
          const leg = result.routes[0].legs[0];
          setRouteInfo({
            totalDistance: leg.distance.text,
            eta: leg.duration_in_traffic?.text || leg.duration.text,
            remainingDistance: leg.distance.text,
            currentLocation: leg.start_address || (routeTarget ? "Current location" : pickup) || "Pickup",
            progressPercent: 0,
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
      }
    })();

    return () => {
      if (trackingRef.current)
        navigator.geolocation?.clearWatch(trackingRef.current);
    };
  }, []);

  // ── Step 2: Map ready → geocode & fetch route ──
  useEffect(() => {
    if (mapReady && pickup && dropoff) {
      fetchRoute();
    }
    // fetchRoute is intentionally omitted: it's redefined every render
    // (not memoized), and this is only meant to re-run when these
    // specific values change — adding it here would re-fetch on every
    // render instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, pickup, dropoff, routeTarget, userLocation]);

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

    if (!navigator.geolocation) return;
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
          const totalDist = directionsResult.routes[0].legs[0].distance.value;
          const remaining =
            google.maps.geometry.spherical.computeDistanceBetween(
              new google.maps.LatLng(newPos.lat, newPos.lng),
              new google.maps.LatLng(dest.lat, dest.lng),
            );
          const pct = Math.round((1 - remaining / totalDist) * 100);

          setRouteInfo((prev) => ({
            ...prev,
            remainingDistance: `${Math.round(remaining / 100) / 10} km`,
            currentLocation: `${newPos.lat.toFixed(4)}, ${newPos.lng.toFixed(4)}`,
            progressPercent: Math.max(0, Math.min(100, pct)),
          }));
        }
      },
      (error) => console.warn("GPS error:", error.message),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  }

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
          {routeTarget && (
            <button
              onClick={onResetRoute}
              title={`Return to ${pickup?.split(",")[0] || "pickup"} → ${dropoff?.split(",")[0] || "dropoff"}`}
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
              {ICONS.undo} Trip route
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

      <div className="tdb-route-pill">
        <span className="tdb-pin tdb-pin-a">A</span>
        <span className="tdb-route-city">{routeTarget ? "Current location" : (pickup?.split(",")[0] || "Pickup")}</span>
        <span className="tdb-route-arr">{ICONS.arrowRight}</span>
        <span className="tdb-route-city">{routeTarget?.name || dropoff?.split(",")[0] || "Dropoff"}</span>
        <span className="tdb-pin tdb-pin-b">B</span>
      </div>

      <div className="route-map-container">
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
      </div>

      <div className="route-info-overlay">
        {["Distance", "ETA", "Remaining", "Progress"].map((label) => (
          <div className="route-info-item" key={label}>
            <div className="label">{label}</div>
            <div className="value">
              {label === "Distance" && routeInfo.totalDistance}
              {label === "ETA" && routeInfo.eta}
              {label === "Remaining" && routeInfo.remainingDistance}
              {/* Was routeInfo.progressPercent — that only updated when
                  THIS component's own "Track" button/GPS watch fired,
                  independent of LiveNavigation's tracking. Now reads
                  the same shared value LiveNavigation reports up via
                  TripDashboard, so both displays always agree. */}
              {label === "Progress" && `${progress}%`}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}