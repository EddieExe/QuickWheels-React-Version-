// src/components/notifications/NotificationPrefsCard.jsx
// Profile > Notifications: which alerts you want (switches) and quiet hours. The settings are kept on the server
// (callable getNotificationPrefs / saveNotificationPrefs) and apply to ALL your devices. Quiet hours use India time.
import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "../../firebase";
import { PREF_SECTIONS, EMAIL_SECTIONS, MUST_TEXT } from "../../utils/notificationCategories";

const box = {
  background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "14px",
  padding: "18px", color: "#fff", fontFamily: "Quicksand, sans-serif", maxWidth: "560px",
};
const btn = (primary) => ({
  padding: "10px 16px", borderRadius: "10px", cursor: "pointer", fontWeight: 700, fontSize: "13px", fontFamily: "Quicksand, sans-serif",
  border: primary ? "none" : "1px solid rgba(255,255,255,0.18)",
  background: primary ? "linear-gradient(135deg,#6366f1,#a855f7)" : "transparent", color: "#fff",
});
const timeInput = {
  background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.18)", borderRadius: "8px",
  color: "#fff", padding: "6px 8px", fontSize: "13px", fontFamily: "Quicksand, sans-serif", colorScheme: "dark",
};

function Switch({ on, onChange, label }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      style={{
        width: "42px", height: "24px", borderRadius: "12px", border: "none", cursor: "pointer", position: "relative", flexShrink: 0,
        background: on ? "linear-gradient(135deg,#6366f1,#a855f7)" : "rgba(255,255,255,0.18)",
      }}
    >
      <span style={{ position: "absolute", top: "3px", left: on ? "21px" : "3px", width: "18px", height: "18px", borderRadius: "50%", background: "#fff", transition: "left .15s" }} />
    </button>
  );
}

export default function NotificationPrefsCard() {
  const [prefs, setPrefs] = useState(null); // { customer: {cats, quiet}, dealer?, admin? }
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let alive = true;
    httpsCallable(functions, "getNotificationPrefs")()
      .then((res) => { if (alive) setPrefs(res.data.prefs); })
      .catch((e) => { if (alive) setLoadError(e && e.message ? e.message : "Could not load your settings."); });
    return () => { alive = false; };
  }, []);

  const change = (kind, fn) => {
    setPrefs((p) => ({ ...p, [kind]: fn(p[kind]) }));
    setDirty(true);
    setMsg("");
  };
  const setCat = (kind, cat, v) => change(kind, (k) => ({ ...k, cats: { ...k.cats, [cat]: v } }));
  const setEmailCat = (kind, cat, v) => change(kind, (k) => ({ ...k, emailCats: { ...(k.emailCats || {}), [cat]: v } }));
  const setQuiet = (kind, patch) => change(kind, (k) => ({ ...k, quiet: { ...k.quiet, ...patch } }));

  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      const res = await httpsCallable(functions, "saveNotificationPrefs")({ prefs });
      setPrefs(res.data.prefs);
      setDirty(false);
      setMsg("Saved. This applies to all your devices.");
    } catch (e) {
      setMsg(e && e.message ? e.message : "Could not save. Try again.");
    }
    setBusy(false);
  };

  if (loadError) return <div style={box}><p role="status" style={{ margin: 0, fontSize: "13px", color: "#fbbf24" }}>{loadError}</p></div>;
  if (!prefs) return <div style={box}><p style={{ margin: 0, fontSize: "13px", color: "rgba(255,255,255,0.65)" }}>Loading your alert settings...</p></div>;

  return (
    <div style={box}>
      <div style={{ fontWeight: 800, marginBottom: "6px" }}>{"\uD83C\uDF19"} Alert types, emails and quiet hours</div>
      <p style={{ margin: "0 0 14px", fontSize: "13px", color: "rgba(255,255,255,0.65)", lineHeight: 1.5 }}>
        Choose which pop-up alerts and which emails you want. Quiet hours (India time) stop the pop-ups only: you still see every notice in the bell.
      </p>

      {["customer", "dealer", "admin"].filter((k) => prefs[k]).map((kind) => {
        const section = PREF_SECTIONS[kind];
        const p = prefs[kind];
        return (
          <div key={kind} style={{ marginBottom: "18px" }}>
            <div style={{ fontWeight: 700, fontSize: "13px", color: "#c084fc", marginBottom: "8px" }}>{section.title}</div>
            {section.cats.map(([cat, label, hint]) => (
              <div key={cat} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "7px 0", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <div>
                  <div style={{ fontSize: "13px", fontWeight: 600 }}>{label}</div>
                  <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>{hint}</div>
                </div>
                <Switch on={p.cats[cat] !== false} label={`${section.title}: ${label}`} onChange={(v) => setCat(kind, cat, v)} />
              </div>
            ))}
            {p.emailCats && EMAIL_SECTIONS[kind] && (
              <div style={{ marginTop: "14px" }}>
                <div style={{ fontWeight: 700, fontSize: "13px", color: "#c084fc", marginBottom: "4px" }}>{EMAIL_SECTIONS[kind].title}</div>
                <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)", marginBottom: "6px" }}>Switch an email off if you do not want it in your inbox. The alerts above are separate.</div>
                {EMAIL_SECTIONS[kind].cats.map(([cat, label]) => (
                  <div key={cat} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "7px 0", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <div style={{ fontSize: "13px", fontWeight: 600 }}>{label}</div>
                    <Switch on={p.emailCats[cat] !== false} label={`${EMAIL_SECTIONS[kind].title}: ${label}`} onChange={(v) => setEmailCat(kind, cat, v)} />
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "10px 0 4px" }}>
              <div>
                <div style={{ fontSize: "13px", fontWeight: 600 }}>Quiet hours</div>
                <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.55)" }}>No pop-ups between these times</div>
              </div>
              <Switch on={p.quiet.on} label={`${section.title}: quiet hours`} onChange={(v) => setQuiet(kind, { on: v })} />
            </div>
            {p.quiet.on && (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "13px", padding: "4px 0" }}>
                From
                <input type="time" value={p.quiet.from} onChange={(e) => e.target.value && setQuiet(kind, { from: e.target.value })} style={timeInput} aria-label={`${section.title}: quiet hours start`} />
                to
                <input type="time" value={p.quiet.to} onChange={(e) => e.target.value && setQuiet(kind, { to: e.target.value })} style={timeInput} aria-label={`${section.title}: quiet hours end`} />
              </div>
            )}
          </div>
        );
      })}

      <p style={{ margin: "0 0 12px", fontSize: "12px", color: "rgba(255,255,255,0.5)", lineHeight: 1.5 }}>{MUST_TEXT}</p>
      <button style={{ ...btn(true), opacity: dirty ? 1 : 0.6 }} disabled={busy || !dirty} onClick={save}>{busy ? "Saving..." : "Save settings"}</button>
      {msg && <p role="status" style={{ marginTop: "12px", fontSize: "12.5px", color: msg.startsWith("Saved") ? "#86efac" : "#fbbf24", lineHeight: 1.5 }}>{msg}</p>}
    </div>
  );
}