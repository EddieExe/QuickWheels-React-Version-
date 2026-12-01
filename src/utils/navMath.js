// src/utils/navMath.js
// Small, pure helpers for the in-app turn-by-turn navigation (no React, no Google code here).
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// Distance in metres between two {lat, lng} points.
export function haversine(a, b) {
  const R = 6371000;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Compass direction (0-360) when moving from a to b.
export function bearing(a, b) {
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLng);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

export function stripHtml(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return "";
  if (m < 1000) {
    const r = m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50;
    return `${r} m`;
  }
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

export function formatDuration(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// steps: [{ instruction, maneuver, path: [{lat, lng}, ...] }]. Joins all step paths into one line
// and remembers how far along the line (in metres) each step begins.
export function buildRoute(steps) {
  const points = [];
  const startIdx = [];
  (steps || []).forEach((s) => {
    const pts = s.path || [];
    startIdx.push(Math.max(0, points.length - 1));
    pts.forEach((p, k) => {
      const last = points[points.length - 1];
      if (k === 0 && last && last.lat === p.lat && last.lng === p.lng) return;
      points.push(p);
    });
  });
  if (points.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < points.length; i += 1) cum.push(cum[i - 1] + haversine(points[i - 1], points[i]));
  return { points, cum, stepStart: startIdx.map((i) => cum[Math.min(i, cum.length - 1)]), total: cum[cum.length - 1] };
}

// Where is `pos` on the route? -> { along (metres from the start), dist (metres away from the line) }
export function project(route, pos) {
  const kx = 111320 * Math.cos(rad(pos.lat));
  const ky = 110540;
  let best = { along: 0, dist: Infinity };
  for (let i = 0; i < route.points.length - 1; i += 1) {
    const A = route.points[i];
    const B = route.points[i + 1];
    const ax = (A.lng - pos.lng) * kx;
    const ay = (A.lat - pos.lat) * ky;
    const dx = (B.lng - A.lng) * kx;
    const dy = (B.lat - A.lat) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.dist) best = { along: route.cum[i] + t * (route.cum[i + 1] - route.cum[i]), dist: d };
  }
  return best;
}

// Which step are we in, `along` metres from the start?
export function stepAt(route, along) {
  let idx = 0;
  for (let i = 0; i < route.stepStart.length; i += 1) if (route.stepStart[i] <= along + 1) idx = i;
  return idx;
}