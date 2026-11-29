// src/components/shared/OnlinePaymentsBadge.jsx
// A small chip for a dealer card (Admin > Dealers): is the dealer's own Razorpay account connected, so customers can pay online?
//   connected + working      -> green
//   connected, wrong mode    -> amber  (test keys while QuickWheels is live, or the other way round)
//   not connected, LIVE mode -> red    (customers cannot pay this dealer online)
//   not connected, TEST mode -> grey   (QuickWheels' test account stands in, so online payment still works for the demo)
export default function OnlinePaymentsBadge({ info, platformMode }) {
  if (!info) return null; // not loaded yet
  let tone;
  let text;
  let tip;
  if (info.connected && info.usable) {
    tone = ["rgba(34,197,94,0.12)", "#22c55e", "rgba(34,197,94,0.3)"];
    text = "Online payments: connected";
    tip = `The dealer's own Razorpay account is connected (${info.mode} mode). Customers' payments go straight to it.`;
  } else if (info.connected) {
    tone = ["rgba(245,158,11,0.12)", "#f59e0b", "rgba(245,158,11,0.3)"];
    text = "Online payments: wrong keys";
    tip = `The dealer connected ${info.mode} keys, but QuickWheels is in ${platformMode} mode. They must connect ${String(platformMode).toUpperCase()} keys.`;
  } else if (platformMode === "live") {
    tone = ["rgba(239,68,68,0.12)", "#ef4444", "rgba(239,68,68,0.3)"];
    text = "Online payments: not connected";
    tip = "This dealer has not connected a Razorpay account, so customers cannot pay them online.";
  } else {
    tone = ["rgba(148,163,184,0.12)", "#94a3b8", "rgba(148,163,184,0.3)"];
    text = "Online payments: not connected";
    tip = "Not connected. While QuickWheels is in test mode, QuickWheels' test account stands in for this dealer.";
  }
  return (
    <span
      title={tip}
      style={{ padding: "2px 10px", borderRadius: "5px", fontSize: "9px", fontWeight: "800", textTransform: "uppercase", background: tone[0], color: tone[1], border: `1px solid ${tone[2]}` }}
    >
      {text}
    </span>
  );
}