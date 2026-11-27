// src/components/notifications/InstallAppCard.jsx
// Profile > Notifications: put QuickWheels on the phone or computer like an app. On iPhone this is also what makes alerts possible.
import { useEffect, useState } from "react";
import { installInfo, subscribeInstall, promptInstall } from "../../utils/installApp";

const box = {
  background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px",
  padding: "18px", color: "#fff", fontFamily: "Quicksand, sans-serif", maxWidth: "560px",
};
const btn = {
  padding: "10px 16px", borderRadius: "10px", cursor: "pointer", fontWeight: 700, fontSize: "13px", fontFamily: "Quicksand, sans-serif",
  border: "none", background: "linear-gradient(135deg,#6366f1,#a855f7)", color: "#fff",
};
const text = { margin: "0 0 12px", fontSize: "13px", lineHeight: 1.6, color: "rgba(255,255,255,0.75)" };

export default function InstallAppCard() {
  const [info, setInfo] = useState(() => installInfo());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => subscribeInstall(() => setInfo(installInfo())), []);

  const install = async () => {
    setBusy(true);
    setMsg("");
    const r = await promptInstall();
    setInfo(installInfo());
    if (r === "accepted") setMsg("Installing... look for the QuickWheels icon on your Home Screen, desktop or app list.");
    else if (r === "dismissed") setMsg("No problem. You can install it any time from here.");
    else setMsg("The browser did not open the install window. Use the steps below instead.");
    setBusy(false);
  };

  let body;
  if (info.installed) {
    body = <p style={{ ...text, color: "#22c55e", fontWeight: 700 }}>{"\u2705"} QuickWheels is installed on this device.</p>;
  } else if (info.canPrompt) {
    body = <button style={btn} disabled={busy} onClick={install}>{busy ? "Please wait..." : "Install QuickWheels"}</button>;
  } else if (info.isIOS) {
    body = (
      <ol style={{ ...text, paddingLeft: "20px" }}>
        <li>Open QuickWheels in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button (the square with an arrow).</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        <li>Open QuickWheels from the new icon on your Home Screen and sign in.</li>
        <li>Come back to Profile &gt; Notifications and press <b>Turn on alerts</b>.</li>
      </ol>
    );
  } else if (info.browser === "chrome" || info.browser === "edge") {
    body = (
      <p style={text}>
        Click the install icon at the right end of the address bar, or open the <b>{"\u22EE"}</b> menu (top right) and choose
        <b> Install QuickWheels</b> (on a phone: <b>Add to Home screen</b> or <b>Install app</b>). If you do not see it, the app may already be
        installed on this device.
      </p>
    );
  } else if (info.browser === "safari") {
    body = <p style={text}>In Safari on a Mac, open the <b>File</b> menu and choose <b>Add to Dock</b>.</p>;
  } else {
    body = <p style={text}>This browser cannot install QuickWheels. Chrome, Edge or Safari can.</p>;
  }

  return (
    <div style={box}>
      <div style={{ fontWeight: 800, marginBottom: "6px" }}>{"\uD83D\uDCF2"} Install QuickWheels</div>
      {!info.installed && (
        <p style={{ ...text, marginBottom: "10px" }}>
          Put QuickWheels on your phone or computer like an app: it opens in its own window and gets its own icon.
          {info.isIOS ? " On iPhone this is also needed before alerts can work." : ""}
        </p>
      )}
      {body}
      {msg && !info.installed && <p role="status" style={{ margin: "12px 0 0", fontSize: "12.5px", color: "#fbbf24", lineHeight: 1.5 }}>{msg}</p>}
    </div>
  );
}