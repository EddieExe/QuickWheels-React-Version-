// src/components/NavigationMode.jsx
//
// Live turn-by-turn navigation INSIDE the Live Route Map box (RouteMap.jsx puts it on top of the map).
// Follows the live GPS position, shows the next turn in a banner, speaks it, finds a new route by itself
// when the driver leaves the route. The numbers (time left, speed, ...) and the buttons (voice, re-centre,
// back) are shown by RouteMap in its bottom bar: this component reports them through `onData` and receives
// the commands through `apiRef`.
//
// destination: { lat, lng, name }  OR  { address, name } (the address is looked up here).
import { useEffect, useRef, useState, useCallback } from "react";
import { buildRoute, project, stepAt, bearing, haversine, formatDistance, stripHtml } from "../utils/navMath";

const DARK_STYLE = [
  { elementType: "geometry", stylers: [{ color: "#1d1f2b" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9aa0b5" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1d1f2b" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#3a3f55" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0e1a2b" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
];

// How much to turn the arrow for each Google "maneuver" word (0 = straight on).
const TURN = {
  "turn-left": -90, "turn-slight-left": -45, "turn-sharp-left": -135,
  "turn-right": 90, "turn-slight-right": 45, "turn-sharp-right": 135,
  "uturn-left": 180, "uturn-right": 180, "ramp-left": -45, "ramp-right": 45,
  "fork-left": -30, "fork-right": 30, "keep-left": -20, "keep-right": 20,
  "roundabout-left": -90, "roundabout-right": 90,
};

const FONT = "Quicksand, sans-serif";

function Arrow({ deg = 0, size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" style={{ transform: `rotate(${deg}deg)`, flexShrink: 0 }}>
      <line x1="12" y1="21" x2="12" y2="4" />
      <polyline points="5 11 12 4 19 11" />
    </svg>
  );
}

export default function NavigationMode({ destination, onClose, onData, apiRef }) {
  const mapDiv = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const lineRef = useRef(null);
  const destMarkerRef = useRef(null);
  const routeRef = useRef(null); // { route, steps, duration }
  const destRef = useRef(null); // { lat, lng } once known
  const destinationRef = useRef(destination);
  destinationRef.current = destination;
  const onDataRef = useRef(onData);
  onDataRef.current = onData;
  const posRef = useRef(null);
  const headingRef = useRef(0);
  const followRef = useRef(true);
  const spokenRef = useRef({});
  const offCount = useRef(0);
  const lastReroute = useRef(0);
  const routingRef = useRef(false);
  const arrivedRef = useRef(false);
  const mutedRef = useRef(false);
  const firstFixRef = useRef(true);
  const aliveRef = useRef(true);

  const [phase, setPhase] = useState("locating"); // locating | routing | navigating | arrived | error
  const [error, setError] = useState("");
  const [nav, setNav] = useState(null);
  const [speed, setSpeed] = useState(null);
  const [muted, setMuted] = useState(false);
  const [following, setFollowing] = useState(true);
  const [rerouting, setRerouting] = useState(false);

  const speak = useCallback((text) => {
    if (mutedRef.current || !text) return;
    try {
      const s = window.speechSynthesis;
      if (!s) return;
      s.cancel();
      const u = new window.SpeechSynthesisUtterance(text);
      u.lang = "en-IN";
      s.speak(u);
    } catch (e) {
      /* voice is optional */
    }
  }, []);

  // The destination's coordinates (looks the address up when only an address was given).
  const resolveDestination = useCallback(
    () =>
      new Promise((resolve) => {
        const d = destinationRef.current || {};
        if (Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng)) && d.lat !== null && d.lng !== null) {
          resolve({ lat: Number(d.lat), lng: Number(d.lng) });
          return;
        }
        const g = window.google;
        if (!d.address || !g || !g.maps || !g.maps.Geocoder) {
          resolve(null);
          return;
        }
        new g.maps.Geocoder().geocode({ address: d.address }, (res, status) => {
          const loc = status === "OK" && res && res[0] && res[0].geometry && res[0].geometry.location;
          resolve(loc ? { lat: loc.lat(), lng: loc.lng() } : null);
        });
      }),
    [],
  );

  const requestRoute = useCallback(
    (from) =>
      new Promise((resolve) => {
        const g = window.google;
        const dest = destRef.current;
        if (!g || !g.maps || !g.maps.DirectionsService || !dest) {
          resolve({ error: "Google Maps is not ready yet. Please go back and try again in a moment." });
          return;
        }
        new g.maps.DirectionsService().route(
          {
            origin: new g.maps.LatLng(from.lat, from.lng),
            destination: new g.maps.LatLng(dest.lat, dest.lng),
            travelMode: g.maps.TravelMode.DRIVING,
            drivingOptions: { departureTime: new Date(), trafficModel: "bestguess" },
          },
          (result, status) => {
            if (status !== "OK" || !result || !result.routes || !result.routes[0]) {
              resolve({ error: `We could not find a route (${status}).` });
              return;
            }
            const leg = result.routes[0].legs[0];
            const steps = leg.steps.map((s) => ({
              instruction: stripHtml(s.instructions),
              maneuver: s.maneuver || "",
              path: (s.path || s.lat_lngs || []).map((p) => ({ lat: p.lat(), lng: p.lng() })),
            }));
            const route = buildRoute(steps);
            if (!route) {
              resolve({ error: "This route has no steps." });
              return;
            }
            resolve({ route, steps, duration: (leg.duration_in_traffic || leg.duration || {}).value || 0 });
          },
        );
      }),
    [],
  );

  const drawRoute = useCallback((r) => {
    if (lineRef.current) lineRef.current.setPath(r.route.points);
  }, []);

  const update = useCallback(
    (cur) => {
      const r = routeRef.current;
      if (!r || arrivedRef.current) return;
      const pr = project(r.route, cur);
      offCount.current = pr.dist > 60 ? offCount.current + 1 : 0;
      if (offCount.current >= 3 && Date.now() - lastReroute.current > 20000 && !routingRef.current) {
        routingRef.current = true;
        lastReroute.current = Date.now();
        setRerouting(true);
        speak("Rerouting");
        requestRoute(cur).then((res) => {
          routingRef.current = false;
          if (!aliveRef.current) return;
          setRerouting(false);
          offCount.current = 0;
          if (res.error) return;
          routeRef.current = res;
          spokenRef.current = {};
          drawRoute(res);
        });
        return;
      }
      const total = r.route.total;
      const remaining = Math.max(0, total - pr.along);
      if (remaining < 30) {
        arrivedRef.current = true;
        setPhase("arrived");
        setNav((n) => ({ ...(n || {}), toTurn: 0, remaining: 0, remainingSec: 0 }));
        speak("You have arrived at your destination.");
        return;
      }
      const si = stepAt(r.route, pr.along);
      const last = si + 1 >= r.steps.length;
      const next = last ? null : r.steps[si + 1];
      const toTurn = (last ? total : r.route.stepStart[si + 1]) - pr.along;
      const text = next ? next.instruction : "Arrive at your destination";
      if (si === 0 && !spokenRef.current.start) {
        spokenRef.current.start = true;
        speak(r.steps[0].instruction);
      }
      if (toTurn <= 150 && !spokenRef.current[`${si}n`]) {
        spokenRef.current[`${si}n`] = true;
        spokenRef.current[`${si}f`] = true;
        speak(text);
      } else if (toTurn <= 450 && toTurn > 150 && !spokenRef.current[`${si}f`]) {
        spokenRef.current[`${si}f`] = true;
        speak(`In ${formatDistance(toTurn)}, ${text}`);
      }
      setNav({
        text,
        deg: next ? TURN[next.maneuver] || 0 : 0,
        toTurn,
        remaining,
        remainingSec: r.duration ? r.duration * (remaining / total) : (remaining / 1000 / 35) * 3600,
      });
    },
    [drawRoute, requestRoute, speak],
  );

  // ---- start: map, then live location ----
  useEffect(() => {
    aliveRef.current = true;
    const g = window.google;
    if (!g || !g.maps || !mapDiv.current) {
      setError("Google Maps is not ready yet. Please go back and try again in a moment.");
      setPhase("error");
      return undefined;
    }
    const d0 = destinationRef.current || {};
    const hasCoords = Number.isFinite(Number(d0.lat)) && Number.isFinite(Number(d0.lng)) && d0.lat !== null && d0.lng !== null;
    const map = new g.maps.Map(mapDiv.current, {
      center: hasCoords ? { lat: Number(d0.lat), lng: Number(d0.lng) } : { lat: 20.59, lng: 78.96 },
      zoom: hasCoords ? 15 : 5,
      disableDefaultUI: true,
      gestureHandling: "greedy",
      clickableIcons: false,
      styles: DARK_STYLE,
    });
    mapRef.current = map;
    lineRef.current = new g.maps.Polyline({ map, strokeColor: "#3b82f6", strokeOpacity: 0.95, strokeWeight: 7 });
    destMarkerRef.current = new g.maps.Marker({ map, position: hasCoords ? { lat: Number(d0.lat), lng: Number(d0.lng) } : undefined });
    markerRef.current = new g.maps.Marker({
      map,
      zIndex: 10,
      icon: { path: g.maps.SymbolPath.FORWARD_CLOSED_ARROW, scale: 7, fillColor: "#8b5cf6", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2, rotation: 0 },
    });
    const dragListener = map.addListener("dragstart", () => {
      followRef.current = false;
      setFollowing(false);
    });

    let wake = null;
    try {
      if (navigator.wakeLock) navigator.wakeLock.request("screen").then((w) => { wake = w; }).catch(() => {});
    } catch (e) {
      /* optional */
    }

    if (!navigator.geolocation) {
      setError("This device cannot share its location.");
      setPhase("error");
      return undefined;
    }
    const watchId = navigator.geolocation.watchPosition(
      (p) => {
        if (!aliveRef.current) return;
        const cur = { lat: p.coords.latitude, lng: p.coords.longitude };
        const prev = posRef.current;
        if (Number.isFinite(p.coords.heading) && p.coords.speed > 1) headingRef.current = p.coords.heading;
        else if (prev && haversine(prev, cur) > 8) headingRef.current = bearing(prev, cur);
        if (!prev || haversine(prev, cur) > 3) posRef.current = cur;
        setSpeed(Number.isFinite(p.coords.speed) && p.coords.speed !== null ? Math.round(p.coords.speed * 3.6) : null);
        if (markerRef.current) {
          markerRef.current.setPosition(cur);
          const icon = markerRef.current.getIcon();
          markerRef.current.setIcon({ ...icon, rotation: headingRef.current });
        }
        if (followRef.current && mapRef.current) mapRef.current.panTo(cur);
        if (firstFixRef.current) {
          firstFixRef.current = false;
          setPhase("routing");
          mapRef.current.setZoom(17);
          resolveDestination()
            .then((dest) => {
              if (!aliveRef.current) return null;
              if (!dest) {
                setError("We could not find the destination on the map.");
                setPhase("error");
                return null;
              }
              destRef.current = dest;
              if (destMarkerRef.current) destMarkerRef.current.setPosition(dest);
              return requestRoute(cur);
            })
            .then((res) => {
              if (!res || !aliveRef.current) return;
              if (res.error) {
                setError(res.error);
                setPhase("error");
                return;
              }
              routeRef.current = res;
              drawRoute(res);
              setPhase("navigating");
              update(posRef.current || cur);
            });
        } else {
          update(cur);
        }
      },
      (err) => {
        if (!aliveRef.current) return;
        setError(err && err.code === 1 ? "Location is blocked. Allow location for this site in the browser address bar, then try again." : "We could not read your location. Check that GPS / location is on.");
        setPhase("error");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );

    return () => {
      aliveRef.current = false;
      navigator.geolocation.clearWatch(watchId);
      try {
        window.speechSynthesis && window.speechSynthesis.cancel();
      } catch (e) {
        /* optional */
      }
      if (wake && wake.release) wake.release().catch(() => {});
      g.maps.event.removeListener(dragListener);
      if (lineRef.current) lineRef.current.setMap(null);
      if (markerRef.current) markerRef.current.setMap(null);
      if (destMarkerRef.current) destMarkerRef.current.setMap(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recenter = () => {
    followRef.current = true;
    setFollowing(true);
    if (mapRef.current && posRef.current) {
      mapRef.current.panTo(posRef.current);
      mapRef.current.setZoom(17);
    }
  };
  const toggleMute = () => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    if (mutedRef.current) {
      try {
        window.speechSynthesis && window.speechSynthesis.cancel();
      } catch (e) {
        /* optional */
      }
    }
  };

  // Commands for the buttons in RouteMap's bottom bar.
  useEffect(() => {
    if (apiRef) apiRef.current = { recenter, toggleMute };
    return () => {
      if (apiRef) apiRef.current = null;
    };
  });

  // Numbers for RouteMap's bottom bar.
  useEffect(() => {
    if (onDataRef.current) {
      onDataRef.current({
        phase,
        error,
        speed,
        muted,
        following,
        rerouting,
        toTurn: nav ? nav.toTurn : null,
        remaining: nav ? nav.remaining : null,
        remainingSec: nav ? nav.remainingSec : null,
      });
    }
  }, [phase, error, speed, muted, following, rerouting, nav]);

  const bannerBg =
    phase === "arrived"
      ? "linear-gradient(135deg, rgba(22,163,74,0.97), rgba(21,128,61,0.97))"
      : phase === "error"
        ? "linear-gradient(135deg, rgba(185,28,28,0.97), rgba(153,27,27,0.97))"
        : "linear-gradient(135deg, rgba(99,102,241,0.97), rgba(37,99,235,0.97))";
  const tile = { width: "48px", height: "48px", borderRadius: "14px", background: "rgba(255,255,255,0.16)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 20, borderRadius: "14px", overflow: "hidden", background: "#0a0a14", fontFamily: FONT, color: "#fff" }}>
      <div ref={mapDiv} style={{ position: "absolute", inset: 0 }} />

      {/* Next turn */}
      <div style={{ position: "absolute", top: "10px", left: "10px", right: "10px", zIndex: 5, background: bannerBg, borderRadius: "16px", padding: "10px 14px", display: "flex", alignItems: "center", gap: "14px", minHeight: "68px", boxShadow: "0 8px 24px rgba(0,0,0,0.45)", border: "1px solid rgba(255,255,255,0.16)" }}>
        {phase === "navigating" && nav ? (
          <>
            <div style={tile}><Arrow deg={nav.deg} size={32} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: "26px", fontWeight: 800, lineHeight: 1.05, letterSpacing: "-0.3px" }}>{formatDistance(nav.toTurn)}</div>
              <div style={{ fontSize: "13px", fontWeight: 600, opacity: 0.92, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nav.text}</div>
            </div>
          </>
        ) : (
          <div style={{ flex: 1, fontSize: "15px", fontWeight: 700, paddingLeft: "4px" }}>
            {phase === "arrived" ? "You have arrived" : phase === "error" ? "Navigation problem" : phase === "routing" ? "Finding the best route..." : "Finding your location..."}
          </div>
        )}
      </div>

      {rerouting && (
        <div style={{ position: "absolute", top: "90px", left: "50%", transform: "translateX(-50%)", zIndex: 5, background: "rgba(10,10,20,0.85)", border: "1px solid rgba(255,255,255,0.14)", padding: "6px 14px", borderRadius: "20px", fontSize: "12px", fontWeight: 700 }}>Rerouting...</div>
      )}
      {phase === "error" && (
        <div style={{ position: "absolute", left: "10px", right: "10px", top: "90px", zIndex: 5, background: "rgba(10,10,20,0.92)", border: "1px solid rgba(255,255,255,0.14)", padding: "12px 14px", borderRadius: "14px", fontSize: "13px", fontWeight: 600 }}>{error}</div>
      )}
      {!following && phase !== "error" && (
        <button type="button" onClick={recenter} aria-label="Re-centre map" style={{ position: "absolute", right: "12px", bottom: "12px", zIndex: 5, border: "1px solid rgba(255,255,255,0.2)", cursor: "pointer", fontFamily: FONT, fontWeight: 700, background: "linear-gradient(135deg, #8b5cf6, #6366f1)", color: "#fff", borderRadius: "22px", padding: "10px 16px", fontSize: "12px", boxShadow: "0 6px 18px rgba(0,0,0,0.5)" }}>
          Re-centre
        </button>
      )}
    </div>
  );
}