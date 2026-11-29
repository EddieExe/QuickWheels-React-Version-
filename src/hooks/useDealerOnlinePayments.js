// src/hooks/useDealerOnlinePayments.js
// ADMIN: which dealers have connected their own Razorpay account (for the "Online payments" badge on the Dealers screen).
// Asks the server once each time the Dealers screen is opened. It gets only connected / mode / usable, never a key or a secret.
import { useEffect, useState } from "react";
import { callFunction } from "../utils/callFunction";

export default function useDealerOnlinePayments(enabled) {
  const [state, setState] = useState({ map: {}, platformMode: "test", loaded: false });
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    callFunction("getDealersOnlinePayments")
      .then((r) => { if (alive) setState({ map: (r && r.dealers) || {}, platformMode: (r && r.platformMode) || "test", loaded: true }); })
      .catch((e) => console.warn("[admin] online payments status failed:", e)); // the badge simply stays hidden
    return () => { alive = false; };
  }, [enabled]);
  return state;
}