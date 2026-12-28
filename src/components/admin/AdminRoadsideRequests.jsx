// src/components/admin/AdminRoadsideRequests.jsx
// Admin: every roadside request of every dealer, with all details (active, resolved and cancelled).
import { useState, useEffect } from "react";
import { db } from "../../firebase";
import { collection, getDocs } from "firebase/firestore";
import { subscribeAllRoadsideRequests, adminResolveCharges, adminCloseRequest, adminCloseMany } from "../../utils/roadsideFlow";
import RoadsideRequestDetails, { when } from "../assistance/RoadsideRequestDetails";

const C = {
  green: "#22c55e", red: "#ef4444", orange: "#f59e0b", cyan: "#4ce3f7",
  text: "#f8fafc", sec: "rgba(255,255,255,0.5)", glass: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.09)",
};

const groupOf = (r) => (r.status === "completed" ? "resolved" : r.status === "cancelled" ? "cancelled" : "active");
const LOOK = { active: [C.orange, "Active"], resolved: [C.green, "Resolved"], cancelled: [C.red, "Cancelled"] };

export default function AdminRoadsideRequests() {
  const [items, setItems] = useState([]);
  const [names, setNames] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [closeReason, setCloseReason] = useState({});

  const close = async (r, mode) => {
    setBusy(r.id); setMsg("");
    const res = await adminCloseRequest(r.id, mode, closeReason[r.id] || (mode === "resolved" ? "Handled outside the app" : "Old request, nobody is handling it"));
    setBusy("");
    setMsg(res.success ? (mode === "resolved" ? "Request marked as resolved." : "Request dismissed.") : `Could not save: ${res.error}`);
  };

  // active requests older than a day: nobody is handling them any more
  const stale = items.filter((r) => groupOf(r) === "active" && (when(r.createdAt) && r.createdAt) && (Date.now() - (typeof r.createdAt.toMillis === "function" ? r.createdAt.toMillis() : new Date(r.createdAt).getTime())) > 24 * 3600000);

  const dismissStale = async () => {
    if (!window.confirm(`Dismiss ${stale.length} roadside request(s) older than 24 hours? Nobody will be notified.`)) return;
    setBusy("bulk"); setMsg("");
    const res = await adminCloseMany(stale.map((r) => r.id), "dismissed", "Old request, closed in bulk by the admin");
    setBusy("");
    setMsg(res.failed ? `Dismissed ${res.done}. Could not dismiss ${res.failed}.` : `Dismissed ${res.done} old request(s).`);
  };

  const resolve = async (r, status) => {
    setBusy(r.id); setMsg("");
    const res = await adminResolveCharges(r.id, status);
    setBusy("");
    setMsg(res.success ? (status === "waived" ? "Charges waived. The customer pays nothing." : "Charges confirmed. They are added to the customer's booking.") : `Could not save: ${res.error}`);
  };

  useEffect(() => {
    const unsub = subscribeAllRoadsideRequests(
      (list) => { setItems(list); setLoaded(true); },
      (e) => { setError(e && e.message ? e.message : "Could not load requests."); setLoaded(true); }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    getDocs(collection(db, "dealers"))
      .then((snap) => {
        const m = {};
        snap.forEach((d) => { m[d.id] = d.data().businessName || d.data().name || d.id; });
        setNames(m);
      })
      .catch(() => {});
  }, []);

  const count = (g) => items.filter((r) => groupOf(r) === g).length;
  const q = search.trim().toLowerCase();
  const shown = items
    .filter((r) => filter === "all" || groupOf(r) === filter)
    .filter((r) => {
      if (!q) return true;
      const hay = [r.customerName, r.customerPhone, r.serviceName, r.serviceType, names[r.dealerId], r.bookingInfo && r.bookingInfo.bookingId, r.assignedProvider && r.assignedProvider.name]
        .filter(Boolean).join(" ").toLowerCase();
      return hay.includes(q);
    });

  if (!loaded) return <p style={{ color: C.sec, textAlign: "center", padding: "30px 0" }}>Loading requests...</p>;
  if (error) return <p style={{ color: C.red, textAlign: "center", padding: "30px 0" }}>{error}</p>;

  return (
    <div style={{ fontFamily: "Quicksand, sans-serif", color: C.text }}>
      <h2 style={{ margin: 0, fontSize: "22px", fontWeight: 700 }}>Roadside Requests</h2>
      <p style={{ margin: "4px 0 14px", color: C.sec, fontSize: "13px" }}>
        Every roadside help request of every dealer, with all its details. Resolved requests are kept here for good.
      </p>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
        {[["all", `All (${items.length})`], ["active", `Active (${count("active")})`], ["resolved", `Resolved (${count("resolved")})`], ["cancelled", `Cancelled (${count("cancelled")})`]].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setFilter(id)}
            style={{ border: `1px solid ${filter === id ? C.cyan : C.border}`, background: filter === id ? "rgba(76,227,247,0.12)" : "transparent", color: filter === id ? C.cyan : C.sec, borderRadius: "999px", padding: "7px 16px", fontSize: "12px", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
            {label}
          </button>
        ))}
      </div>

      {stale.length > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: "12px", padding: "10px 14px", marginBottom: "12px", fontSize: "13px", color: C.orange }}>
          <span>{stale.length} active request{stale.length !== 1 ? "s are" : " is"} older than 24 hours and probably forgotten.</span>
          <button disabled={busy === "bulk"} onClick={dismissStale} style={{ padding: "8px 14px", borderRadius: "10px", border: "none", background: "rgba(245,158,11,0.9)", color: "#000", fontWeight: 700, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>
            Dismiss all {stale.length}
          </button>
        </div>
      )}

      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by customer, dealer, booking id or provider"
        style={{ width: "100%", boxSizing: "border-box", padding: "11px 14px", borderRadius: "12px", background: "rgba(0,0,0,0.3)", border: `1px solid ${C.border}`, color: "#fff", fontSize: "13px", fontFamily: "inherit", marginBottom: "14px" }}
      />

      {msg && <p style={{ margin: "0 0 12px", fontSize: "13px", color: msg.startsWith("Could not") ? C.red : C.green }}>{msg}</p>}

      {shown.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 10px", color: C.sec, fontSize: "14px" }}>No requests found.</div>
      ) : (
        shown.map((r) => {
          const [color, label] = LOOK[groupOf(r)];
          const isOpen = open === r.id;
          return (
            <div key={r.id} style={{ background: C.glass, border: `1px solid ${C.border}`, borderRadius: "14px", marginBottom: "10px", overflow: "hidden" }}>
              <button type="button" onClick={() => setOpen(isOpen ? null : r.id)}
                style={{ width: "100%", textAlign: "left", background: "none", border: "none", color: "#fff", padding: "14px 16px", cursor: "pointer", fontFamily: "inherit", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: "14px" }}>{r.serviceName || r.serviceType} <span style={{ color: C.sec, fontWeight: 400 }}>· {r.customerName || "Customer"}</span></div>
                  <div style={{ color: C.sec, fontSize: "12px", marginTop: "2px" }}>{names[r.dealerId] || r.dealerId || "—"} · {when(r.createdAt)}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  {r.charges ? <span style={{ fontSize: "13px", fontWeight: 700 }}>{r.charges.total > 0 ? `₹${r.charges.total}` : "Free"}</span> : null}
                  <span style={{ color, background: `${color}22`, border: `1px solid ${color}44`, borderRadius: "999px", padding: "3px 12px", fontSize: "11px", fontWeight: 700 }}>{label}</span>
                  <span style={{ color: C.sec, fontSize: "11px" }}>{isOpen ? "▲" : "▼"}</span>
                </div>
              </button>
              {isOpen && (
                <div style={{ padding: "0 16px 16px" }}>
                  {r.charges && (r.charges.status === "disputed" || r.charges.status === "waiting_customer") && (
                    <div style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: "12px", padding: "12px 14px", marginBottom: "12px" }}>
                      <div style={{ color: r.charges.status === "disputed" ? C.red : C.orange, fontWeight: 700, fontSize: "13px", marginBottom: "4px" }}>
                        {r.charges.status === "disputed" ? "The customer disputed these charges" : "The customer has not answered these charges yet"}
                      </div>
                      <div style={{ color: C.sec, fontSize: "12px", marginBottom: "10px" }}>
                        {r.charges.status === "disputed" ? (r.charges.disputeReason || "No reason given") : "You can settle them now: the customer is told by alert and email."}
                      </div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button disabled={busy === r.id} onClick={() => resolve(r, "accepted")} style={{ padding: "9px 16px", borderRadius: "10px", border: "none", background: "linear-gradient(135deg,#16a34a,#15803d)", color: "#fff", fontWeight: 700, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>
                          Charges are fair: customer pays ₹{r.charges.total}
                        </button>
                        <button disabled={busy === r.id} onClick={() => resolve(r, "waived")} style={{ padding: "9px 16px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "#fff", fontWeight: 700, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>
                          Waive: customer pays nothing
                        </button>
                      </div>
                    </div>
                  )}
                  {groupOf(r) === "active" && (
                    <div style={{ background: "rgba(255,255,255,0.04)", border: `1px solid ${C.border}`, borderRadius: "12px", padding: "12px 14px", marginBottom: "12px" }}>
                      <div style={{ color: C.sec, fontSize: "12px", marginBottom: "8px" }}>Nobody is handling this request any more? Close it here. The customer and the dealer are not notified.</div>
                      <input
                        value={closeReason[r.id] || ""}
                        onChange={(e) => setCloseReason((p) => ({ ...p, [r.id]: e.target.value }))}
                        placeholder="Reason (optional)"
                        style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px", borderRadius: "10px", background: "rgba(0,0,0,0.3)", border: `1px solid ${C.border}`, color: "#fff", fontSize: "13px", fontFamily: "inherit", marginBottom: "8px" }}
                      />
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button disabled={busy === r.id} onClick={() => close(r, "resolved")} style={{ padding: "8px 14px", borderRadius: "10px", border: "none", background: "linear-gradient(135deg,#16a34a,#15803d)", color: "#fff", fontWeight: 700, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>Mark as resolved</button>
                        <button disabled={busy === r.id} onClick={() => close(r, "dismissed")} style={{ padding: "8px 14px", borderRadius: "10px", border: "1px solid rgba(239,68,68,0.4)", background: "rgba(239,68,68,0.1)", color: "#ef4444", fontWeight: 700, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>Dismiss</button>
                      </div>
                    </div>
                  )}
                  <RoadsideRequestDetails request={r} dealerName={names[r.dealerId]} />
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}