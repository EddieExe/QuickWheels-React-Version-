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
    // A browser only reports a position when it CHANGES (a phone standing still, or a laptop, reports once). So the last known
    // position is re-sent every 10 seconds as a "still here" signal: the dealer then sees "Live now", not "last seen 5 min ago".
    let lastPos = null;
    let sentAt = 0;
    const send = () => {
      if (!lastPos) return;
      sentAt = Date.now();
      pushSosLocation(id, lastPos);
    };
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        lastPos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
        if (Date.now() - sentAt >= 8000) send();
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    const beat = setInterval(send, 10000);
    return () => {
      navigator.geolocation.clearWatch(watch);
      clearInterval(beat);
    };
  }, [id]);

  return null;
}