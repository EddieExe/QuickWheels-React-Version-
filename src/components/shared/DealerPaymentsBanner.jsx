// src/components/shared/DealerPaymentsBanner.jsx
// Mounted once in App.jsx. On the dealer's pages, a dealer who has NOT connected a working Razorpay account is told that customers
// cannot pay them online, with a button to Profile > Payment Details. While QuickWheels is in TEST mode the test account stands in
// for every dealer, so the banner stays hidden (set SHOW_IN_TEST_MODE to true to see it while testing). "Later" hides it for this visit.
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { callFunction } from "../../utils/callFunction";

export const SHOW_IN_TEST_MODE = false;
const HIDE_KEY = "qw_rzp_banner_hidden";

export default function DealerPaymentsBanner() {
  const { user, isDealer } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const uid = user && user.uid;
  const [problem, setProblem] = useState(null); // null = fine or unknown
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem(HIDE_KEY) === "1"; } catch { return false; } });

  useEffect(() => {
    if (!uid || !isDealer) return undefined;
    let alive = true;
    callFunction("getDealerRazorpayStatus")
      .then((r) => {
        if (!alive || !r) return;
        const bad = !r.connected || r.usable === false;
        const relevant = r.platformMode === "live" || SHOW_IN_TEST_MODE;
        setProblem(bad && relevant ? { connected: !!r.connected, mode: r.platformMode } : null);
      })
      .catch(() => { if (alive) setProblem(null); }); // not an approved dealer yet, or offline: say nothing
    return () => { alive = false; };
  }, [uid, isDealer]);

  const onDealerPage = location.pathname === "/dealer" || location.pathname.startsWith("/dealer/");
  if (!uid || !isDealer || !problem || hidden || !onDealerPage) return null;

  const later = () => { try { sessionStorage.setItem(HIDE_KEY, "1"); } catch { /* storage blocked */ } setHidden(true); };
  return (
    <div
      role="alert"
      style={{
        position: "fixed", left: "50%", bottom: "16px", transform: "translateX(-50%)", zIndex: 9000, width: "min(560px, calc(100vw - 32px))",
        padding: "12px 14px", borderRadius: "14px", background: "rgba(60,40,10,.97)", border: "1px solid rgba(245,158,11,.7)", color: "#fff",
        fontFamily: "Quicksand, sans-serif", fontSize: "13px", lineHeight: 1.45, boxShadow: "0 8px 30px rgba(0,0,0,.45)",
      }}
    >
      <div style={{ fontWeight: 800, marginBottom: "4px" }}>{"\u26A0\uFE0F"} Online payments are not set up</div>
      <div style={{ color: "rgba(255,255,255,.8)", marginBottom: "10px" }}>
        {problem.connected
          ? `Your Razorpay keys do not match QuickWheels' ${problem.mode} mode, so customers cannot pay you online. Connect your ${String(problem.mode).toUpperCase()} keys.`
          : "You have not connected your Razorpay account, so customers cannot pay you online. They can still pay at pickup."}
      </div>
      <div style={{ display: "flex", gap: "8px" }}>
        <button onClick={() => navigate("/profile?tab=payment")} style={{ padding: "8px 14px", borderRadius: "9px", border: "none", cursor: "pointer", fontWeight: 700, color: "#fff", background: "linear-gradient(135deg,#6366f1,#a855f7)" }}>
          Connect now
        </button>
        <button onClick={later} style={{ padding: "8px 14px", borderRadius: "9px", cursor: "pointer", fontWeight: 600, color: "rgba(255,255,255,.8)", background: "transparent", border: "1px solid rgba(255,255,255,.25)" }}>
          Later
        </button>
      </div>
    </div>
  );
}