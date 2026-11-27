// src/utils/mapsApi.js
//
// Base paths for the Google Maps web APIs. The browser never calls Google directly: it calls these
// same-site paths, and the proxy turns them into Google calls (the dev server in vite.config.js while you
// work locally, the rewrites in vercel.json on the live site). That is the setup that already works, so it
// stays as it is.
export const PLACES_BASE = "/maps-api";
export const ROUTES_BASE = "/routes-api";