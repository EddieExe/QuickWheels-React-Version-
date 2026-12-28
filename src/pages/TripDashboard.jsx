// src/pages/TripDashboard.jsx

import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { db } from "../firebase";
import { doc, getDoc, collection, query, where, getDocs, onSnapshot } from "firebase/firestore";
import ErrorBoundary from "../components/Errorboundary";
import RouteMap from "../components/RouteMap";
import WeatherWidget from "../components/WeatherWidget";
import TripTimeline from "../components/TripTimeline";
import TollCalculator from "../components/TollCalculator";
import AttractionsNearby from "../components/AttractionsNearby";
import LiveNavigation from "../components/LiveNavigation";
import useDealerRoute, { PRE_PICKUP_STATUSES } from "../hooks/useDealerRoute";
import EmergencyHub from "../components/emergency/emergencyHub";
import SosLiveSharing from "../components/emergency/SosLiveSharing";
import AssistanceRequest from "../components/assistance/AssistanceRequest";
import TripExtensionModal from "../components/TripExtensionModal";
import NotificationCenter from "../components/notifications/NotificationCenter";
import ThemeToggle from "../components/ThemeToggle";
import FuelStationsList from "../components/FuelStationsList";
import ServiceCentersList from "../components/ServiceCentersList";
import ColorSpots from "../components/ColorSpots";
import "../styles/home.css";
import "../styles/header.css";
import "../styles/tripDashboard.css";

// ─── Fancy button (same as DealerDashboard.jsx) ────────────
function FancyButtonFx() {
  return (
    <>
      <span className="qw_fancy_btn_fold"></span>
      <div className="qw_fancy_btn_points">
        {Array.from({ length: 10 }).map((_, i) => (
          <i key={i} className="qw_fancy_btn_point"></i>
        ))}
      </div>
    </>
  );
}

/* ─────────────────────────────────────────────────────────────
   Icon set — feather-style inline SVGs (no emoji, matches the
   admin dashboard's icon convention)
   ───────────────────────────────────────────────────────────── */

const ICONS = {
  timeline: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>,
  weather: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/><circle cx="12" cy="12" r="4"/></svg>,
  fuel: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="22" x2="15" y2="22"/><line x1="4" y1="9" x2="14" y2="9"/><path d="M4 22V4a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v18"/><path d="M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V7l-3-3"/></svg>,
  service: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>,
  extension: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="14" x2="12" y2="18"/><line x1="10" y1="16" x2="14" y2="16"/></svg>,
  toll: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20 9 4h1l-2 16"/><path d="M20 20 15 4h-1l2 16"/><line x1="6.5" y1="12" x2="9.5" y2="12"/><line x1="14.5" y1="12" x2="17.5" y2="12"/></svg>,
  documents: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>,
  assistance: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="4.93" y1="4.93" x2="9.17" y2="9.17"/><line x1="14.83" y1="14.83" x2="19.07" y2="19.07"/><line x1="14.83" y1="9.17" x2="19.07" y2="4.93"/><line x1="14.83" y1="9.17" x2="18.36" y2="5.64"/><line x1="4.93" y1="19.07" x2="9.17" y2="14.83"/></svg>,
  emergency: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>,
  attractions: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>,
  car: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 17h14M5 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm14 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM3 17V9.5a2 2 0 0 1 .6-1.43l1.9-1.86A3 3 0 0 1 7.6 5.3h8.8a3 3 0 0 1 2.1.9l1.9 1.87A2 2 0 0 1 21 9.5V17"/><path d="M3 12h18"/></svg>,
  shield: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
  file: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  checkCircle: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>,
  star: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>,
  clipboard: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>,
  play: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>,
  close: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  back: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>,
  home: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>,
  bell: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>,
  user: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>,
  chevronRight: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>,
  arrowRight: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>,
  carBig: <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 17h14M5 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm14 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM3 17V9.5a2 2 0 0 1 .6-1.43l1.9-1.86A3 3 0 0 1 7.6 5.3h8.8a3 3 0 0 1 2.1.9l1.9 1.87A2 2 0 0 1 21 9.5V17"/><path d="M3 12h18"/></svg>,
  navigation: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>,
  map: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>,
};

/* ─────────────────────────────────────────────────────────────
   Section registry
   ───────────────────────────────────────────────────────────── */

const SECTIONS = [
  {
    id: "timeline",
    icon: ICONS.timeline,
    label: "Trip Timeline",
    accent: "#6366f1",
    render: ({ b }) => <TripTimeline booking={b} />,
  },
  {
    id: "weather",
    icon: ICONS.weather,
    label: "Weather",
    accent: "#f59e0b",
    render: ({ b }) => <WeatherWidget location={b.pickup?.split(",")[0] || "Mumbai"} />,
  },
  {
    id: "fuel",
    icon: ICONS.fuel,
    label: "Fuel Stations En Route",
    accent: "#f97316",
    render: ({ rb, onRouteSelect }) => <FuelStationsList pickup={rb.pickup} dropoff={rb.dropoff} onSelectStation={onRouteSelect} />,
  },
  {
    id: "service",
    icon: ICONS.service,
    label: "Service Centers",
    accent: "#3b82f6",
    render: ({ rb, onRouteSelect }) => <ServiceCentersList pickup={rb.pickup} dropoff={rb.dropoff} onSelectCenter={onRouteSelect} />,
  },
  {
    id: "extension",
    icon: ICONS.extension,
    label: "Extend Trip",
    accent: "#a855f7",
    // A request, not an instant change: the dealer approves or rejects (or it is
    // confirmed automatically after 60 minutes). The booking updates LIVE below when
    // that happens, so there is nothing to patch locally here. (The old handler bumped
    // `days` and `total` itself, which made a second extension quote the wrong rate.)
    render: ({ b, close }) => <TripExtensionModal booking={b} onClose={close} />,
  },
  {
    id: "toll",
    icon: ICONS.toll,
    label: "Toll Calculator",
    accent: "#eab308",
    render: ({ rb }) => <TollCalculator pickup={rb.pickup} dropoff={rb.dropoff} />,
  },
  {
    id: "documents",
    icon: ICONS.documents,
    label: "Car Documents",
    accent: "#64748b",
    render: ({ b }) => <CarDocumentsPanel booking={b} />,
  },
  {
    id: "assistance",
    icon: ICONS.assistance,
    label: "On-Road Assistance",
    accent: "#f59e0b",
    render: ({ b }) => <AssistanceRequest booking={b} />,
  },
  {
    id: "emergency",
    icon: ICONS.emergency,
    label: "Emergency Hub",
    accent: "#ef4444",
    render: ({ b, onRouteSelect }) => <EmergencyHub booking={b} onRouteSelect={onRouteSelect} />,
  },
  {
    id: "attractions",
    icon: ICONS.attractions,
    label: "Explore Destination",
    accent: "#06b6d4",
    render: ({ b, rb, onRouteSelect }) => <AttractionsNearby dropoff={b.dropoff} pickup={rb.pickup} onRouteSelect={onRouteSelect} />,
  },
];


/* ─────────────────────────────────────────────────────────────
   Car Documents Panel
   ───────────────────────────────────────────────────────────── */

function CarDocumentsPanel({ booking: b }) {
  const rows = [
    {
      icon: ICONS.car,
      label: "Number Plate",
      value: b.carNumberPlate,
      mono: true,
      color: "#a78bfa",
    },
    {
      icon: ICONS.shield,
      label: "Insurance",
      value: b.carInsuranceInfo?.split(" - ")[0],
      color: "rgba(255,255,255,0.65)",
    },
    {
      icon: ICONS.file,
      label: "RC Book",
      value: b.carRcBook,
      mono: true,
      color: "rgba(255,255,255,0.65)",
    },
    {
      icon: ICONS.checkCircle,
      label: "PUC Valid Until",
      value: b.carPucCertificate,
      color: "#4ade80",
    },
    {
      icon: ICONS.service,
      label: "Last Service",
      value: b.carLastServiceDate,
      color: "rgba(255,255,255,0.65)",
    },
    {
      icon: ICONS.star,
      label: "Safety Rating",
      value: b.carSafetyRating ? `${b.carSafetyRating} / 5` : null,
      color: "#fbbf24",
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {rows.map(({ icon, label, value, mono, color }) => (
        <div
          key={label}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "10px 13px",
            background: "rgba(255,255,255,0.025)",
            border: "1px solid rgba(255,255,255,0.055)",
            borderRadius: 11,
            transition: "background 0.15s, border-color 0.15s",
          }}
          onMouseEnter={e => {
            e.currentTarget.style.background = "rgba(99,102,241,0.06)";
            e.currentTarget.style.borderColor = "rgba(99,102,241,0.14)";
          }}
          onMouseLeave={e => {
            e.currentTarget.style.background = "rgba(255,255,255,0.025)";
            e.currentTarget.style.borderColor = "rgba(255,255,255,0.055)";
          }}
        >
          <span
            style={{
              color: "rgba(255,255,255,0.38)",
              fontSize: 11,
              fontFamily: "Quicksand, sans-serif",
              fontWeight: 600,
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
            }}
          >
            <span style={{ display: "inline-flex", color: "rgba(255,255,255,0.3)" }}>{icon}</span>
            {label}
          </span>
          <span
            style={{
              color: color || "#fff",
              fontSize: 11,
              fontWeight: 800,
              fontFamily: mono ? "'Courier New', monospace" : "Quicksand, sans-serif",
              letterSpacing: mono ? "0.06em" : "normal",
            }}
          >
            {value || "N/A"}
          </span>
        </div>
      ))}
    </div>
  );
}


/* ─────────────────────────────────────────────────────────────
   Status colour map
   ───────────────────────────────────────────────────────────── */

const STATUS_META = {
  ongoing_trip:   { color: "#4ade80",  dotColor: "rgba(74,222,128,0.5)"  },
  return_pending: { color: "#fbbf24",  dotColor: "rgba(251,191,36,0.5)"  },
  pickup_awaited: { color: "#a5b4fc",  dotColor: "rgba(165,180,252,0.5)" },
  default:        { color: "#94a3b8",  dotColor: "rgba(148,163,184,0.5)" },
};


/* ─────────────────────────────────────────────────────────────
   DEMO BOOKING
   ───────────────────────────────────────────────────────────── */

const DEMO_BOOKING = {
  id: "demo-" + Date.now(),
  bookingId: "QW-DEMO-123456",
  carModel: "Toyota Fortuner 2024",
  carImage: "https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=400",
  pickup: "Mumbai, Maharashtra, India",
  dropoff: "Pune, Maharashtra, India",
  pickupDate: new Date().toISOString().split("T")[0],
  dropoffDate: new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0],
  days: 3,
  status: "ongoing_trip",
  total: 4500,
  currencySymbol: "₹",
  currency: "INR",
  carNumberPlate: "MH12 AB 1234",
  carInsuranceInfo: "ICICI Lombard - POL123456789",
  carRcBook: "RC-MH12-2024-789012",
  carPucCertificate: "2025-06-15",
  carLastServiceDate: "2024-12-01",
  carSafetyRating: 4,
  carTransmission: "Automatic",
  carFuel: "Diesel",
  carSeats: 7,
  carEmergencyKit: true,
  carGpsAvailable: true,
  createdAt: new Date(Date.now() - 86400000),
  addons: [{ id: 3, name: "Roadside Assistance" }],
};


/* ─────────────────────────────────────────────────────────────
   TripDashboard — main component
   ───────────────────────────────────────────────────────────── */

const MOBILE_VIEWS = ["nav", "map", "menu"];

export default function TripDashboard() {
  return (
    <ErrorBoundary label="Trip Dashboard">
      <TripDashboardInner />
    </ErrorBoundary>
  );
}

function TripDashboardInner() {
  const { user }                         = useAuth();
  const navigate                         = useNavigate();
  const { bookingId }                    = useParams();
  const [booking,       setBooking]      = useState(null);
  const [loading,       setLoading]      = useState(true);
  const [isDemoMode,    setIsDemoMode]   = useState(false);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [activeSection, setActiveSection] = useState(null);
  const [routeTarget,   setRouteTarget]  = useState(null);
  const rightPanelRef                    = useRef(null);

  // ── Shared trip-progress percentage ──────────────────────────
  // LiveNavigation runs the real GPS watch and computes this correctly;
  // RouteMap previously computed its own separate copy that only updated
  // if ITS OWN "Track" button was pressed, so the two displays could
  // show different numbers (e.g. 91% vs 0%) even though they're meant
  // to represent the same thing. RouteMap already had an unused
  // `progress` prop for exactly this — this just wires it up.
  const [tripProgress, setTripProgress] = useState(0);

  // Live turn-by-turn navigation inside the Live Route Map box (on / off).
  const [navOn, setNavOn] = useState(false);

  // ── Mobile view switcher (Live Navigation / Live Route Map / Trip Menu) ──
  // Defaults to "nav" per spec. Desktop (>900px) ignores this entirely —
  // the three-column layout stays untouched, this only drives the
  // slide track on mobile via CSS (see tripDashboard.css @900px).
  const [mobileView, setMobileView] = useState("nav"); // 'nav' | 'map' | 'menu'

  // The roadside card (shown on every page, see App.jsx) links here with ?panel=assistance: open On-Road Assistance.
  const tripLocation = useLocation();
  useEffect(() => {
    if (new URLSearchParams(tripLocation.search).get("panel") === "assistance") {
      setMobileView("menu");
      setActiveSection("assistance");
    }
  }, [tripLocation.search]);
  const touchStartXRef = useRef(null);

  const handleBodyTouchStart = useCallback((e) => {
    touchStartXRef.current = e.touches[0].clientX;
  }, []);

  const handleBodyTouchEnd = useCallback((e) => {
    if (touchStartXRef.current == null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;

    if (navOn) return; // do not flip panels while the map is being dragged during navigation
    const SWIPE_THRESHOLD = 50;
    if (Math.abs(deltaX) < SWIPE_THRESHOLD) return;

    const currentIndex = MOBILE_VIEWS.indexOf(mobileView);
    if (deltaX < 0 && currentIndex < MOBILE_VIEWS.length - 1) {
      setMobileView(MOBILE_VIEWS[currentIndex + 1]); // swipe left → next panel
    } else if (deltaX > 0 && currentIndex > 0) {
      setMobileView(MOBILE_VIEWS[currentIndex - 1]); // swipe right → previous panel
    }
  }, [mobileView, navOn]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  /* Scroll right panel to top when switching sections */
  useEffect(() => {
    if (rightPanelRef.current) {
      rightPanelRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeSection]);

  // Keep the open booking LIVE. The page used to read it once, so when the dealer
  // approved an extension (or the 60-minute timer confirmed it) the customer kept
  // seeing the old return date until they reloaded.
  const liveId = booking?.id;
  useEffect(() => {
    if (!liveId || isDemoMode || String(liveId).startsWith("demo")) return;
    return onSnapshot(
      doc(db, "bookings", liveId),
      (snap) => {
        if (snap.exists() && snap.data().userId === user?.uid) {
          setBooking((prev) => (prev && prev.id === snap.id ? { ...prev, ...snap.data(), id: snap.id } : prev));
        }
      },
      (err) => console.error("[TripDashboard] live booking listener:", err),
    );
  }, [liveId, isDemoMode, user?.uid]);

  const loadBooking = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDoc(doc(db, "bookings", bookingId));
      if (snap.exists() && snap.data().userId === user?.uid) {
        setBooking({ id: snap.id, ...snap.data() });
      } else {
        // Not found, or belongs to someone else — never show it, and
        // don't leave a previously-loaded booking stale on screen.
        setBooking(null);
      }
    } catch (e) {
      console.error(e);
      setBooking(null);
    } finally {
      setLoading(false);
    }
  }, [bookingId, user]);

  const loadActiveBooking = useCallback(async () => {
    setLoading(true);
    setBooking(null);
    setAwaitingApproval(false);
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      // No specific bookingId in the URL — find whichever of this user's
      // bookings is most "in progress" right now. Ordered by urgency: a
      // trip already underway outranks one still waiting on pickup, which
      // outranks one that's merely confirmed for a future date.
      const priorityOrder = [
        "ongoing_trip",
        "return_pending",
        "pickup_awaited",
        "upcoming_trip",
        "confirmed",
      ];
      // Single-field query (no composite index needed) — status filtering
      // and priority sort both happen client-side below.
      const snap = await getDocs(
        query(
          collection(db, "bookings"),
          where("userId", "==", user.uid),
        ),
      );
      if (snap.empty) {
        setBooking(null);
        return;
      }
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      // A brand-new booking is "pending_approval" until the dealer confirms it (or the
      // 60-minute auto-confirm). It isn't a live trip yet, so it isn't listed — but
      // say why instead of leaving a bare "No Active Trip".
      setAwaitingApproval(all.some((b) => b.status === "pending_approval"));
      const candidates = all.filter((b) => priorityOrder.includes(b.status));
      if (candidates.length === 0) {
        setBooking(null);
        return;
      }
      candidates.sort(
        (a, b) => priorityOrder.indexOf(a.status) - priorityOrder.indexOf(b.status),
      );
      setBooking(candidates[0]);
    } catch (e) {
      console.error("Failed to load active booking:", e);
      setBooking(null);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const enableDemoMode = useCallback(() => {
    setIsDemoMode(true);
    setBooking({ ...DEMO_BOOKING, id: "demo-" + Date.now() });
    setLoading(false);
  }, []);

  /* ── Data loading ── */

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("demo") === "true") enableDemoMode();
    else if (bookingId)           loadBooking();
    else                          loadActiveBooking();
  }, [bookingId, enableDemoMode, loadActiveBooking, loadBooking]);

  const exitDemoMode = useCallback(() => {
    setIsDemoMode(false);
    setBooking(null);
    setActiveSection(null);
    loadActiveBooking();
  }, [loadActiveBooking]);

  const closeSection = useCallback(() => setActiveSection(null), []);

  /* ── Which route is shown (see hooks/useDealerRoute.js) ──
     `routeTarget` (state above) is only a place picked from search / fuel stations. The
     hook combines it with the dealer's position and the person's location, and tells the
     map and the left panel what to draw (`hold` = not known yet, draw nothing). */
  const dr = useDealerRoute({
    booking,
    isDemoMode,
    customTarget: routeTarget,
    clearCustom: () => setRouteTarget(null),
  });

  /* ── Live navigation: where does "Start" lead? ──
     a place picked from search / fuel stations -> that place; before pickup -> the dealer;
     after pickup -> the trip's destination. null = not possible (no usable address yet). */
  let navCfg = null;
  if (dr.effectiveMode === "custom" && dr.routeTarget) navCfg = { target: dr.routeTarget, label: "Navigate" };
  else if (dr.effectiveMode === "dealer" && dr.routeTarget) navCfg = { target: dr.routeTarget, label: "Head to dealer" };
  else if (booking && PRE_PICKUP_STATUSES.includes(booking.status)) navCfg = dr.dealerPlace ? { target: dr.dealerPlace, label: "Head to dealer" } : null;
  else if (booking && booking.dropoff) navCfg = { target: { address: booking.dropoff, name: String(booking.dropoff).split(",")[0] }, label: "Start trip" };
  const navAvailable = !!navCfg;
  useEffect(() => {
    if (!navAvailable && navOn) setNavOn(false);
  }, [navAvailable, navOn]);
  const handleNavToggle = (on) => {
    setNavOn(!!on);
    if (on) setMobileView("map"); // phone: show the map panel
  };



  /* ── Loading state ── */

  if (loading) {
    return (
      <div className="tdb-loading-root">
        <div className="tdb-stars" aria-hidden="true">
          <span className="tdb-star-layer tdb-star-layer-a"></span>
          <span className="tdb-star-layer tdb-star-layer-b"></span>
          <span className="tdb-star-layer tdb-star-layer-c"></span>
        </div>
        <div className="tdb-loading-inner">
          <div className="tdb-spinner" />
          <p className="tdb-spinner-text">Loading trip dashboard…</p>
        </div>
      </div>
    );
  }


  /* ── Empty state ── */

  if (!booking) {
    return (
      <div className="tdb-empty-root">
        <div className="tdb-stars" aria-hidden="true">
          <span className="tdb-star-layer tdb-star-layer-a"></span>
          <span className="tdb-star-layer tdb-star-layer-b"></span>
          <span className="tdb-star-layer tdb-star-layer-c"></span>
        </div>
        <ColorSpots density="sparse" />
        <div className="tdb-empty-icon">{ICONS.carBig}</div>
        <h2 className="tdb-empty-title">No Active Trip</h2>
        <p className="tdb-empty-sub">
          No ongoing trips found. Start a booking from your profile, or preview
          all features in demo mode.
        </p>
        {awaitingApproval && (
          <p className="tdb-empty-sub" style={{ color: "#fbbf24", marginTop: "8px" }}>
            You have a booking waiting for the dealer's approval. It shows up here as soon as it is
            confirmed — trip tools like Extend Trip only work on confirmed trips. Demo Mode is just a
            preview: nothing you do in it is saved or sent to anyone.
          </p>
        )}
        <div className="tdb-empty-actions">
          <button
            className="btn-primary"
            onClick={() => navigate("/profile", { state: { tab: "bookings" } })}
          >
            {ICONS.clipboard} My Bookings
          </button>
          <button className="btn-demo" onClick={enableDemoMode}>
            {ICONS.play} Demo Mode
          </button>
        </div>
      </div>
    );
  }


  /* ── Derived values ── */

  const activeSec = SECTIONS.find(s => s.id === activeSection);
  const destCity  = booking.dropoff?.split(",")[0] || "Destination";

  function handleRouteSelect(place) {
    if (!place?.lat || !place?.lng) return;
    setRouteTarget({ lat: place.lat, lng: place.lng, name: place.name || place.address || "Selected destination" });
  }

  function handleResetRoute() {
    setRouteTarget(null);
  }


  /* ── Main render ── */

  return (
    <div className="tdb-root">
      {/* While the customer has an open SOS, keep their position fresh for the dealer and the admin (renders nothing). */}
      <SosLiveSharing />

      {/* ══ Ambient starfield + glow backdrop (matches admin) ══ */}
      <div className="tdb-stars" aria-hidden="true">
        <span className="tdb-star-layer tdb-star-layer-a"></span>
        <span className="tdb-star-layer tdb-star-layer-b"></span>
        <span className="tdb-star-layer tdb-star-layer-c"></span>
      </div>
      <div className="tdb-ambient-a" aria-hidden="true"></div>
      <div className="tdb-ambient-b" aria-hidden="true"></div>
      <div className="tdb-ambient-c" aria-hidden="true"></div>
      <ColorSpots density="normal" />

      {/* ══════════════════════════════════════════
          HEADER
      ══════════════════════════════════════════ */}
      <header className="dnav-header">
        <nav className="dnav-shell">

          {/* — Back + Brand + View Booking — grouped in one flex container
              (dnav-brand) so they hug the left edge, matching how the
              dealer header's shell only has 2 top-level children
              (brand cluster + actions) under justify-content: space-between — */}
          <div className="dnav-brand">
            <button className="tnh-back-btn" onClick={() => navigate(-1)} aria-label="Go back">
              {ICONS.back}
            </button>

            <img className="dnav-logo" src="/Images/logo2.png" alt="QuickWheels" />

            {isDemoMode && (
              <div className="tdb-demo-pill">
                <span className="pulse-dot" />
                SIMULATION MODE
                <button className="tdb-demo-x" onClick={exitDemoMode} aria-label="Exit demo">
                  {ICONS.close}
                </button>
              </div>
            )}

            <div className={`tdb-status-badge ${booking.status || "unknown"}`}>
              <div className="status-glow" />
              {booking.status ? booking.status.replace(/_/g, " ") : "Unknown"}
            </div>
          </div>

          {/* — Actions — */}
          <div className="dnav-actions">
            {/* Title block — identical treatment to DealerDashboard's
                "DEALER DASHBOARD" heading */}
            <div
              className="dnav-title-block"
              style={{ fontSize: "16px", marginRight: "20px" }}
            >
              <p
                className="qw_shine_heading"
                style={{
                  margin: 0,
                  fontSize: "15px",
                  fontWeight: "700",
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                }}
              >
                TRIP{" "}
                <span style={{ color: "rgba(255,255,255,0.4)", fontWeight: "500" }}>
                  DASHBOARD
                </span>
              </p>
            </div>

            {/* SOS — most useful single-tap action during a live trip.
                Reuses the dealer header's "Pending" pill styling (dnav-pending-btn)
                since it's the same red urgent-alert pattern already defined
                in header.css — no new CSS introduced. */}
            <button
              className="dnav-pending-btn"
              onClick={() => setActiveSection("emergency")}
              title="Emergency assistance"
            >
              <span className="dnav-pending-dot" />
              SOS
            </button>

            {/* Home + Notifications — exact same classes as DealerDashboard */}
            <button
              className="dnav-home-btn"
              onClick={() => navigate("/")}
              title="Go to Home"
            >
              {ICONS.home}
            </button>

            <NotificationCenter />

            <button
              className="dnav-home-btn"
              onClick={() => navigate("/profile", { state: { tab: "bookings" } })}
              title="View Booking"
            >
              {ICONS.clipboard}
            </button>

            {/* <ThemeToggle /> */}

            {/* Profile button — exact same markup/classes as DealerDashboard */}
            <button
              className="qw_fancy_btn dnav-profile-btn"
              onClick={() => navigate("/profile")}
            >
              <FancyButtonFx />
              <span className="qw_fancy_btn_inner">
                <svg className="qw_fancy_btn_icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
                {(user?.displayName || user?.email || "Account").trim().split(/[\s@]+/)[0]}
              </span>
            </button>

          </div>
        </nav>
      </header>


      {/* ══════════════════════════════════════════
          MOBILE VIEW SWITCHER — Live Navigation / Live Route Map /
          Trip Menu. Hidden on desktop (>900px); the 3-column layout
          there is untouched. Defaults to Live Navigation.
      ══════════════════════════════════════════ */}
      <div className="tdb-mobile-tabs" role="tablist" aria-label="Trip dashboard view">
        <button
          className={`tdb-mtab ${mobileView === "nav" ? "active" : ""}`}
          onClick={() => setMobileView("nav")}
          role="tab"
          aria-selected={mobileView === "nav"}
        >
          {ICONS.navigation}
          <span>Live Navigation</span>
        </button>
        <button
          className={`tdb-mtab ${mobileView === "map" ? "active" : ""}`}
          onClick={() => setMobileView("map")}
          role="tab"
          aria-selected={mobileView === "map"}
        >
          {ICONS.map}
          <span>Live Route Map</span>
        </button>
        <button
          className={`tdb-mtab ${mobileView === "menu" ? "active" : ""}`}
          onClick={() => setMobileView("menu")}
          role="tab"
          aria-selected={mobileView === "menu"}
        >
          {ICONS.timeline}
          <span>Trip Menu</span>
        </button>
      </div>

      {/* ══════════════════════════════════════════
          THREE-COLUMN BODY
      ══════════════════════════════════════════ */}
      <div
        className="tdb-body"
        data-mobile-view={mobileView}
        onTouchStart={handleBodyTouchStart}
        onTouchEnd={handleBodyTouchEnd}
      >

        {/* ──────────────────────────────────────
            COL LEFT 25%: Live Navigation
        ────────────────────────────────────── */}
        <aside className="tdb-col-left">
          <div className="tdb-left-inner">
            <ErrorBoundary label="Live Navigation">
              <LiveNavigation
                key={`nav-${booking.pickup}-${booking.dropoff}`}
                pickupAddress={dr.tripOriginText || booking.pickup}
                dropoffAddress={booking.dropoff}
                routeTarget={dr.routeTarget}
                originOverride={dr.originOverride}
                hold={!dr.ready}
                onProgressChange={setTripProgress}
                navAvailable={navAvailable}
                navOn={navOn}
                navLabel={navCfg ? navCfg.label : ""}
                onNavToggle={handleNavToggle}
              />
            </ErrorBoundary>
          </div>
        </aside>


        {/* ──────────────────────────────────────
            COL MIDDLE 50%: Map
        ────────────────────────────────────── */}
        <main className="tdb-col-mid">
          {dr.notice && (
            <div style={{ margin: "0 0 10px", padding: "9px 14px", borderRadius: "10px", background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", color: "#f59e0b", fontSize: "12px", lineHeight: 1.45 }}>
              {dr.notice}
            </div>
          )}
          <div className="tdb-map-fill">
            <ErrorBoundary label="Live Route Map">
              <RouteMap
                pickup={booking.pickup}
                dropoff={booking.dropoff}
                routeTarget={dr.routeTarget}
                originOverride={dr.originOverride}
                hold={!dr.ready}
                routeToggle={dr.toggle}
                navOn={navOn}
                navConfig={navCfg}
                onNavToggle={handleNavToggle}
                onResetRoute={handleResetRoute}
                progress={tripProgress}
              />
            </ErrorBoundary>
          </div>
        </main>


        {/* ──────────────────────────────────────
            COL RIGHT 25%: Nav / section detail
        ────────────────────────────────────── */}
        <aside className="tdb-col-right" ref={rightPanelRef}>

          {/* ── Section detail view ── */}
          {activeSection && activeSec && (
            <div className="tdb-sec-view">

              {/* Header */}
              <div className="tdb-sec-hd">
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ display: "inline-flex", color: "rgba(255,255,255,0.55)" }}>{activeSec.icon}</span>
                  <span
                    style={{
                      color: "#fff",
                      fontWeight: 800,
                      fontSize: 12,
                      fontFamily: "Quicksand, sans-serif",
                      letterSpacing: "-0.01em",
                    }}
                  >
                    {activeSec.id === "attractions"
                      ? `Explore ${destCity}`
                      : activeSec.label}
                  </span>
                </span>
                <button
                  className="tdb-sec-close"
                  onClick={closeSection}
                  aria-label="Close section"
                >
                  {ICONS.close}
                </button>
              </div>

              {/* Body */}
              <div className="tdb-sec-body">
                <ErrorBoundary label={activeSec.label} resetKey={activeSec.id}>
                  {activeSec.render({
                    b: booking,
                    // booking with the trip START set to the dealer (where the car is collected)
                    rb: dr.tripOriginText ? { ...booking, pickup: dr.tripOriginText } : booking,
                    close: closeSection,
                    onBookingUpdate: setBooking,
                    onRouteSelect: handleRouteSelect,
                  })}
                </ErrorBoundary>
              </div>

            </div>
          )}


          {/* ── Navigation button list ── */}
          {!activeSection && (
            <div className="tdb-right-nav">

              <div className="tdb-right-nav-sticky">
                {/* Car strip */}
                <div className="tdb-car-strip">
                  <img
                    src={booking.carImage}
                    alt={booking.carModel}
                    className="tdb-car-img"
                    onError={e => (e.target.style.display = "none")}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="tdb-car-name">{booking.carModel}</div>
                    <div className="tdb-car-plate">{booking.carNumberPlate || "—"}</div>
                  </div>
                  <div style={{ marginLeft: "auto", textAlign: "right", flexShrink: 0 }}>
                    <div className="tdb-car-days">{booking.days}d</div>
                    <div className="tdb-car-total">
                      {booking.currencySymbol}
                      {(booking.totalDisplayed ?? booking.total)?.toLocaleString("en-IN")}
                    </div>
                  </div>
                </div>
                <div className="tdb-sep" />
              </div>

              <div className="tdb-right-scroll">
                {/* Section buttons */}
                {SECTIONS.map((s, i) => (
                  <button
                    key={s.id}
                    className="tdb-nav-btn"
                    onClick={() => setActiveSection(s.id)}
                    style={{
                      animationDelay: `${i * 20}ms`,
                      "--btn-accent": s.accent,
                    }}
                    aria-label={`Open ${s.label}`}
                  >
                    <span
                      className="tdb-nav-ic"
                      style={{
                        background: `${s.accent}14`,
                        border: `1px solid ${s.accent}28`,
                      }}
                    >
                      {s.icon}
                    </span>
                    <span className="tdb-nav-lbl">
                      {s.id === "attractions" ? `Explore ${destCity}` : s.label}
                    </span>
                    <span className="tdb-nav-chev" style={{ color: `${s.accent}55` }}>
                      {ICONS.chevronRight}
                    </span>
                  </button>
                ))}

                <div className="tdb-sep" />

                {/* Trip dates */}
                <div className="tdb-dates-row">
                  <div className="tdb-date-block">
                    <div className="tdb-date-lbl">Pickup</div>
                    <div className="tdb-date-val">
                      {booking.pickupDate
                        ? new Date(booking.pickupDate).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })
                        : "—"}
                    </div>
                  </div>
                  <div className="tdb-dates-arr">{ICONS.arrowRight}</div>
                  <div className="tdb-date-block right">
                    <div className="tdb-date-lbl">Dropoff</div>
                    <div className="tdb-date-val">
                      {booking.dropoffDate
                        ? new Date(booking.dropoffDate).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}