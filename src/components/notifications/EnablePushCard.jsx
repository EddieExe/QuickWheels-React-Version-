// src/components/notifications/EnablePushCard.jsx
// The "Notifications" tab in Profile (used by customers, dealers and the admin): turn browser alerts on or off for THIS device.
import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { pushEnvironment, isPushOnForThisDevice, enablePush, disablePush, sendTestPush, runPushCheck } from "../../utils/pushClient";

const box = {
  background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px",
  padding: "18px", color: "#fff", fontFamily: "Quicksand, sans-serif", maxWidth: "560px",
};
const btn = (primary) => ({
  padding: "10px 16px", borderRadius: "10px", cursor: "pointer", fontWeight: 700, fontSize: "13px", fontFamily: "Quicksand, sans-serif",
  border: primary ? "none" : "1px solid rgba(255,255,255,0.18)",
  background: primary ? "linear-gradient(135deg,#6366f1,#a855f7)" : "transparent", color: "#fff",
});

export default function EnablePushCard() {
  const { user } = useAuth();
  const [env, setEnv] = useState(() => pushEnvironment());
  const [on, setOn] = useState(() => isPushOnForThisDevice(user && user.uid));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [steps, setSteps] = useState(null);

  const run = async (fn) => {
    setBusy(true);
    setMsg("");
    try { await fn(); } catch (e) { setMsg(e && e.message ? e.message : "Something went wrong. Try again."); }
    setBusy(false);
  };

  const turnOn = () => run(async () => {
    const result = await enablePush(user.uid);
    setEnv(pushEnvironment());
    setOn(result === "granted");
    if (result === "denied") setMsg("Alerts are blocked in this browser. Follow the steps below to allow them.");
  });
  const turnOff = () => run(async () => { await disablePush(user.uid); setOn(false); setEnv(pushEnvironment()); });
  const test = () => run(async () => {
    const r = await sendTestPush();
    setMsg(r && r.sent > 0 ? "Test sent. If this tab is in front you will not see a pop-up: switch to another tab and send it again." : "No device is registered yet. Turn alerts on first.");
  });

  const check = () => run(async () => {
    setSteps(null);
    const result = await runPushCheck(user.uid);
    setSteps(result);
    setEnv(pushEnvironment());
    setOn(isPushOnForThisDevice(user.uid));
  });

  return (
    <div style={box}>
      <div style={{ fontWeight: 800, marginBottom: "6px" }}>{"\uD83D\uDD14"} Alerts on this device</div>
      <p style={{ margin: "0 0 12px", fontSize: "13px", color: "rgba(255,255,255,0.65)", lineHeight: 1.5 }}>
        Get a pop-up for new bookings, approvals, reminders and payments, even when QuickWheels is closed.
      </p>

      {env.iosNeedsInstall ? (
        <p style={{ fontSize: "13px", lineHeight: 1.6 }}>
          On iPhone, alerts work only after you add QuickWheels to your Home Screen: tap the Share button in Safari, choose
          "Add to Home Screen", open QuickWheels from that icon, then come back to this page.
        </p>
      ) : !env.supported ? (
        <p style={{ fontSize: "13px" }}>This browser cannot show alerts. Try Chrome, Edge, Firefox or Safari (latest version).</p>
      ) : env.permission === "denied" ? (
        <p style={{ fontSize: "13px", lineHeight: 1.6 }}>
          Alerts are blocked for this site. To allow them: click the lock icon next to the web address, open "Site settings"
          (or "Permissions"), set Notifications to "Allow", then reload this page.
        </p>
      ) : on ? (
        <div>
          <p style={{ fontSize: "13px", color: "#22c55e", fontWeight: 700, margin: "0 0 12px" }}>{"\u2705"} Alerts are ON for this device.</p>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button style={btn(true)} disabled={busy} onClick={test}>Send me a test</button>
            <button style={btn(false)} disabled={busy} onClick={turnOff}>Turn off</button>
          </div>
        </div>
      ) : (
        <button style={btn(true)} disabled={busy} onClick={turnOn}>{busy ? "Please wait..." : "Turn on alerts"}</button>
      )}

      {!env.iosNeedsInstall && env.supported && (
        <div style={{ marginTop: "14px" }}>
          <button style={{ ...btn(false), padding: "7px 12px", fontSize: "12px" }} disabled={busy} onClick={check}>Check this device</button>
        </div>
      )}
      {steps && (
        <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0", fontSize: "12.5px", lineHeight: 1.5 }}>
          {steps.map((s) => (
            <li key={s.label} style={{ marginBottom: "6px", color: s.ok ? "#86efac" : "#fca5a5" }}>
              {s.ok ? "\u2705" : "\u274C"} {s.label}
              {s.detail ? <div style={{ color: "rgba(255,255,255,0.6)", wordBreak: "break-word", whiteSpace: "pre-line" }}>{s.detail}</div> : null}
            </li>
          ))}
        </ul>
      )}

      {msg && <p role="status" style={{ marginTop: "12px", fontSize: "12.5px", color: "#fbbf24", lineHeight: 1.5 }}>{msg}</p>}
    </div>
  );
}