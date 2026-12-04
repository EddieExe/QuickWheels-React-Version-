// src/components/emergency/SosLiveSharing.jsx
// While the customer has an active SOS, keep the position on the SOS record fresh, so the dealer and the admin see where
// the customer is NOW. Mounted once in the trip dashboard (it keeps running even when the Emergency Hub panel is closed).
// A browser can only read the position while the page is open: the dealer sees "last seen ... ago" if it stops.
import { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { subscribeUserActiveSos, pushSosLocation } from "../../utils/sosUtils";

export default function SosLiveSharing() {
  const { user } = useAuth();
  const [active, setActive] = useState(null);
  const uid = user && user.uid;

  useEffect(() => {
    if (!uid) return undefined;
    return subscribeUserActiveSos(uid, setActive, () => {});
  }, [uid]);

  const id = active && active.id;
  useEffect(() => {
    if (!id || typeof navigator === "undefined" || !navigator.geolocation) return undefined;
    let last = 0;
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        const t = Date.now();
        if (t - last < 8000) return; // at most one update every 8 seconds
        last = t;
        pushSosLocation(id, { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [id]);

  return null;
}