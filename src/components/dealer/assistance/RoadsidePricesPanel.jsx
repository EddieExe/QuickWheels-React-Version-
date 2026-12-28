// src/components/dealer/assistance/RoadsidePricesPanel.jsx
// "Roadside Prices" screen of the dealer. The dealer sets the price of each help service here.
// New prices wait for the admin: customers keep seeing the last approved prices until the admin says yes.
import { useState, useEffect, useRef } from "react";
import {
  subscribeRoadsidePrices, saveRoadsidePrices, cleanPriceList,
  ROADSIDE_SERVICE_ORDER, ROADSIDE_LABELS, ROADSIDE_NOTES, ROADSIDE_FREE_WITH_ADDON,
} from "../../../utils/roadsidePrices";
import { ASSISTANCE_SERVICES } from "../../../utils/assistanceService";
import { renderIcon } from "../../../utils/iconRenderer";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  purple: "#a855f7",
  text: "#f8fafc",
  textSec: "rgba(255,255,255,0.5)",
  textDim: "rgba(255,255,255,0.35)",
  glass: "rgba(255,255,255,0.04)",
  border: "rgba(255,255,255,0.09)",
};

const SUGGESTED = {
  flat_tire: "800",
  battery_jumpstart: "700",
  fuel_delivery: "500",
  lockout: "900",
  mechanical: "1200",
  towing: "1500",
};

const STATUS_LOOK = {
  none: { label: "Not set up yet", color: T.textSec, bg: "rgba(255,255,255,0.06)" },
  pending: { label: "Waiting for admin", color: T.orange, bg: "rgba(245,158,11,0.14)" },
  rejected: { label: "Not approved", color: T.red, bg: "rgba(239,68,68,0.14)" },
  approved: { label: "Live for customers", color: T.green, bg: "rgba(34,197,94,0.14)" },
};

function serviceLook(id) {
  const found = Object.values(ASSISTANCE_SERVICES).find((s) => s.id === id);
  return found || { color: T.cyan, icon: "🛠️" };
}

function draftFromDoc(data) {
  const source = data && data.pendingStatus !== "approved" && data.pending
    ? data.pending
    : (data && data.approved) || (data && data.pending) || {};
  const hasAny = Object.keys(source).length > 0;
  const draft = {};
  for (const id of ROADSIDE_SERVICE_ORDER) {
    const item = source[id];
    draft[id] = {
      on: hasAny ? !!item : true,
      price: item && item.price != null ? String(item.price) : SUGGESTED[id],
      perKm: id === "towing" ? (item && item.perKm != null ? String(item.perKm) : "60") : "",
      freeKm: id === "towing" ? (item && item.freeKm != null ? String(item.freeKm) : "10") : "",
    };
  }
  return draft;
}

function liveChips(approved) {
  if (!approved) return [];
  return ROADSIDE_SERVICE_ORDER.filter((id) => approved[id]).map((id) => {
    const it = approved[id];
    let text = `${ROADSIDE_LABELS[id]} ₹${it.price}`;
    if (id === "towing" && it.perKm) text += ` (+₹${it.perKm}/km after ${it.freeKm || 0} km)`;
    return { id, text };
  });
}

const CSS = `
  .rp-wrap { font-family: Quicksand, sans-serif; color: ${T.text}; }
  .rp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 14px; }
  .rp-card { position: relative; background: ${T.glass}; border: 1px solid ${T.border}; border-radius: 16px; padding: 16px; overflow: hidden; transition: opacity .2s, border-color .2s, transform .2s; }
  .rp-card.on:hover { transform: translateY(-2px); }
  .rp-card.off { opacity: .5; }
  .rp-input { width: 100%; box-sizing: border-box; background: rgba(0,0,0,0.3); border: 1px solid ${T.border}; border-radius: 12px; color: #fff; font-size: 18px; font-weight: 700; padding: 11px 12px 11px 34px; outline: none; font-family: inherit; transition: border-color .2s, box-shadow .2s; }
  .rp-input.small { font-size: 14px; padding: 9px 10px; font-weight: 600; }
  .rp-input:focus { border-color: ${T.cyan}; box-shadow: 0 0 0 3px rgba(76,227,247,0.15); }
  .rp-input:disabled { cursor: not-allowed; }
  .rp-switch { width: 42px; height: 24px; border-radius: 999px; border: none; padding: 0; cursor: pointer; position: relative; flex: none; transition: background .2s; }
  .rp-switch span { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: transform .2s; }
  .rp-switch.on span { transform: translateX(18px); }
  .rp-send { border: none; border-radius: 12px; padding: 12px 22px; font-weight: 700; font-size: 14px; color: #fff; cursor: pointer; font-family: inherit; background: linear-gradient(135deg, #7c3aed, #a855f7); box-shadow: 0 8px 22px rgba(124,58,237,0.35); transition: transform .15s, opacity .2s; }
  .rp-send:hover:not(:disabled) { transform: translateY(-1px); }
  .rp-send:disabled { opacity: .5; cursor: default; box-shadow: none; }
  @media (max-width: 640px) {
    .rp-bar { flex-direction: column !important; align-items: stretch !important; }
    .rp-send { width: 100%; }
  }
`;

export function PricesForm({ data, dealerId }) {
  const [draft, setDraft] = useState(draftFromDoc(data));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [changed, setChanged] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current) setDraft(draftFromDoc(data));
  }, [data]);

  const edit = (id, field, value) => {
    dirty.current = true;
    setChanged(true);
    setMsg({ type: "", text: "" });
    setDraft((old) => ({ ...old, [id]: { ...old[id], [field]: value } }));
  };

  const send = async () => {
    const drafts = {};
    for (const id of ROADSIDE_SERVICE_ORDER) {
      const d = draft[id];
      if (!d.on) { drafts[id] = { price: "" }; continue; }
      if (String(d.price).trim() === "") {
        setMsg({ type: "error", text: `${ROADSIDE_LABELS[id]}: type a price, or switch it off.` });
        return;
      }
      drafts[id] = d;
    }
    const res = cleanPriceList(drafts);
    if (!res.ok) { setMsg({ type: "error", text: res.error }); return; }
    setSaving(true);
    const out = await saveRoadsidePrices(dealerId, res.prices);
    setSaving(false);
    if (out.success) {
      dirty.current = false;
      setChanged(false);
      setMsg({ type: "ok", text: "Sent to the admin. Customers keep seeing the old approved prices until the admin approves." });
    } else {
      setMsg({ type: "error", text: out.error || "Could not save. Try again." });
    }
  };

  const status = data && data.pendingStatus ? data.pendingStatus : "none";
  const look = STATUS_LOOK[status] || STATUS_LOOK.none;
  const chips = liveChips(data && data.approved);

  return (
    <div className="rp-wrap">
      <style>{CSS}</style>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "22px", fontWeight: 700 }}>Roadside Prices</h2>
          <p style={{ margin: "4px 0 0", color: T.textSec, fontSize: "13px" }}>
            Set what you charge for each help service. Customers see a price only after the admin approves it.
          </p>
        </div>
        <span style={{ background: look.bg, color: look.color, border: `1px solid ${look.color}33`, borderRadius: "999px", padding: "6px 14px", fontSize: "12px", fontWeight: 700, whiteSpace: "nowrap" }}>
          ● {look.label}
        </span>
      </div>

      {status === "rejected" && (
        <div style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: "12px", padding: "12px 14px", marginBottom: "14px", fontSize: "13px" }}>
          <strong style={{ color: T.red }}>The admin did not approve these prices.</strong>
          {data && data.rejectReason ? <span style={{ color: T.textSec }}> Reason: {data.rejectReason}</span> : null}
          <div style={{ color: T.textSec, marginTop: "4px" }}>Change the prices below and send them again.</div>
        </div>
      )}

      <div style={{ background: T.glass, border: `1px solid ${T.border}`, borderRadius: "14px", padding: "12px 14px", marginBottom: "14px" }}>
        <div style={{ fontSize: "11px", letterSpacing: "1.5px", color: T.textDim, fontWeight: 700, marginBottom: "8px" }}>LIVE FOR CUSTOMERS NOW</div>
        {chips.length === 0 ? (
          <span style={{ color: T.textSec, fontSize: "13px" }}>Nothing yet. Customers cannot see any roadside price until the admin approves your list.</span>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            {chips.map((c) => (
              <span key={c.id} style={{ background: "rgba(34,197,94,0.12)", color: T.green, border: "1px solid rgba(34,197,94,0.25)", borderRadius: "999px", padding: "5px 12px", fontSize: "12px", fontWeight: 600 }}>
                {c.text}
              </span>
            ))}
          </div>
        )}
      </div>

      <div style={{ background: "rgba(76,227,247,0.07)", border: "1px solid rgba(76,227,247,0.2)", borderRadius: "14px", padding: "12px 14px", marginBottom: "18px", fontSize: "13px", color: T.textSec, lineHeight: 1.5 }}>
        <strong style={{ color: T.cyan }}>Roadside add-on customers</strong> get{" "}
        {ROADSIDE_FREE_WITH_ADDON.map((id) => ROADSIDE_LABELS[id]).join(", ")} for free. Everyone else pays your price.
        Fuel, spare parts and extra towing km are always paid.
      </div>

      <div className="rp-grid">
        {ROADSIDE_SERVICE_ORDER.map((id) => {
          const look2 = serviceLook(id);
          const d = draft[id];
          const free = ROADSIDE_FREE_WITH_ADDON.includes(id);
          return (
            <div key={id} className={`rp-card ${d.on ? "on" : "off"}`} style={{ borderColor: d.on ? `${look2.color}55` : T.border }}>
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: "3px", background: look2.color, opacity: d.on ? 1 : 0.3 }} />
              <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
                <div style={{ width: "42px", height: "42px", borderRadius: "12px", background: `${look2.color}22`, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" }}>
                  <span style={{ display: "inline-flex" }}>
                    {typeof look2.icon === "string" ? look2.icon : renderIcon(look2.icon, 22, look2.color)}
                  </span>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: "15px" }}>{ROADSIDE_LABELS[id]}</div>
                  <span style={{ display: "inline-block", marginTop: "3px", fontSize: "10px", fontWeight: 700, borderRadius: "999px", padding: "2px 8px", color: free ? T.green : T.orange, background: free ? "rgba(34,197,94,0.12)" : "rgba(245,158,11,0.12)" }}>
                    {free ? "Free with add-on" : "Always paid"}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={d.on}
                  aria-label={`Offer ${ROADSIDE_LABELS[id]}`}
                  className={`rp-switch ${d.on ? "on" : ""}`}
                  style={{ background: d.on ? T.green : "rgba(255,255,255,0.18)" }}
                  onClick={() => edit(id, "on", !d.on)}
                >
                  <span />
                </button>
              </div>

              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: "13px", top: "50%", transform: "translateY(-50%)", color: T.textSec, fontWeight: 700, fontSize: "16px" }}>₹</span>
                <input
                  className="rp-input"
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  disabled={!d.on}
                  value={d.price}
                  onChange={(e) => edit(id, "price", e.target.value)}
                  aria-label={`${ROADSIDE_LABELS[id]} price`}
                />
              </div>

              {id === "towing" && (
                <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: "block", fontSize: "11px", color: T.textSec, marginBottom: "4px" }}>Free km</label>
                    <input className="rp-input small" style={{ paddingLeft: "10px" }} type="text" inputMode="numeric" disabled={!d.on} value={d.freeKm} onChange={(e) => edit("towing", "freeKm", e.target.value)} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: "block", fontSize: "11px", color: T.textSec, marginBottom: "4px" }}>₹ per extra km</label>
                    <input className="rp-input small" style={{ paddingLeft: "10px" }} type="text" inputMode="numeric" disabled={!d.on} value={d.perKm} onChange={(e) => edit("towing", "perKm", e.target.value)} />
                  </div>
                </div>
              )}

              {ROADSIDE_NOTES[id] && <p style={{ margin: "10px 0 0", color: T.textDim, fontSize: "11px", lineHeight: 1.4 }}>{ROADSIDE_NOTES[id]}</p>}
            </div>
          );
        })}
      </div>

      <div className="rp-bar" style={{ position: "sticky", bottom: 0, marginTop: "18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "14px", background: "rgba(15,10,30,0.92)", backdropFilter: "blur(10px)", border: `1px solid ${T.border}`, borderRadius: "14px", padding: "12px 16px" }}>
        <div style={{ fontSize: "13px", color: msg.type === "ok" ? T.green : msg.type === "error" ? T.red : T.textSec }}>
          {msg.text || (changed ? "You have changes that are not sent yet." : "Change a price, then send it to the admin.")}
        </div>
        <button type="button" className="rp-send" disabled={saving || !changed} onClick={send}>
          {saving ? "Sending..." : "Send for approval"}
        </button>
      </div>
    </div>
  );
}

export default function RoadsidePricesPanel({ dealerId }) {
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dealerId) return undefined;
    const unsub = subscribeRoadsidePrices(
      dealerId,
      (d) => { setData(d); setLoaded(true); setError(""); },
      (e) => { setLoaded(true); setError(e && e.message ? e.message : "Could not load prices."); }
    );
    return () => unsub();
  }, [dealerId]);

  if (!loaded) {
    return <p style={{ color: T.textSec, fontSize: "13px", textAlign: "center", padding: "30px 0" }}>Loading prices...</p>;
  }
  if (error) {
    return <p style={{ color: T.red, fontSize: "13px", textAlign: "center", padding: "30px 0" }}>{error}</p>;
  }
  return <PricesForm data={data} dealerId={dealerId} />;
}