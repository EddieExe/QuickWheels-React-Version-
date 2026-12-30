// src/components/assistance/RoadsideRequestDetails.jsx
// Read-only "everything about this roadside request": used by the customer (past requests) and the admin.
import { ASSISTANCE_SERVICES } from "../../utils/assistanceService";
import PhotoStrip from "./PhotoStrip";
import RoadsideChat from "./RoadsideChat";

const C = {
  green: "#22c55e", red: "#ef4444", orange: "#f59e0b", cyan: "#4ce3f7",
  text: "#f8fafc", sec: "rgba(255,255,255,0.5)", dim: "rgba(255,255,255,0.35)",
  glass: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.09)",
};

export function toDate(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

export function when(v) {
  const d = toDate(v);
  return d ? d.toLocaleString([], { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
}

const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

const CHARGE_STATUS = {
  waiting_customer: ["Waiting for the customer", C.orange],
  accepted: ["Accepted by the customer", C.green],
  disputed: ["Disputed by the customer", C.red],
  waived: ["Waived by QuickWheels", C.green],
  none: ["No charges", C.sec],
};

function Box({ title, color, children }) {
  return (
    <div style={{ background: C.glass, border: `1px solid ${C.border}`, borderRadius: "14px", padding: "14px", marginBottom: "12px" }}>
      <div style={{ color: color || C.cyan, fontSize: "11px", fontWeight: 800, letterSpacing: "1px", marginBottom: "8px" }}>{title}</div>
      {children}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", fontSize: "13px", padding: "3px 0", color: C.text }}>
      <span style={{ color: C.sec }}>{label}</span>
      <span style={{ textAlign: "right" }}>{value}</span>
    </div>
  );
}

export default function RoadsideRequestDetails({ request, dealerName }) {
  const r = request || {};
  const service = Object.values(ASSISTANCE_SERVICES).find((s) => s.id === r.serviceType) || ASSISTANCE_SERVICES[r.serviceType];
  const name = (service && service.name) || r.serviceName || r.serviceType || "Roadside help";
  const q = r.priceQuote || null;
  const offer = r.offer || null;
  const agreed = r.agreed || null;
  const charges = r.charges || null;
  const cs = charges && CHARGE_STATUS[charges.status];
  const history = Array.isArray(r.statusHistory)
    ? r.statusHistory.slice().sort((a, b) => (toDate(a.timestamp)?.getTime() || 0) - (toDate(b.timestamp)?.getTime() || 0))
    : [];

  return (
    <div style={{ fontFamily: "Quicksand, sans-serif", color: C.text }}>
      <RoadsideChat requestId={r.id} />
      <Box title="REQUEST">
        <Row label="Service" value={name} />
        <Row label="Status" value={String(r.status || "").replace("_", " ")} />
        <Row label="Requested" value={when(r.createdAt)} />
        {r.completedAt || (r.completion && r.completion.completedAt) ? <Row label="Resolved" value={when(r.completedAt || r.completion.completedAt)} /> : null}
        {dealerName ? <Row label="Dealer" value={dealerName} /> : null}
        <Row label="Roadside add-on" value={r.hasAddon === true ? "Yes" : r.hasAddon === false ? "No (pay per use)" : "—"} />
      </Box>

      <Box title="CUSTOMER">
        <Row label="Name" value={r.customerName || "—"} />
        {r.customerPhone ? <Row label="Phone" value={r.customerPhone} /> : null}
        {r.bookingInfo && r.bookingInfo.bookingId ? <Row label="Booking" value={r.bookingInfo.bookingId} /> : null}
        {r.bookingInfo && r.bookingInfo.carModel ? <Row label="Vehicle" value={`${r.bookingInfo.carModel}${r.bookingInfo.carNumberPlate ? ` (${r.bookingInfo.carNumberPlate})` : ""}`} /> : null}
        <Row label="Location" value={(r.location && (r.location.address || (r.location.lat != null ? `${Number(r.location.lat).toFixed(4)}, ${Number(r.location.lng).toFixed(4)}` : ""))) || "—"} />
        {r.customerNote ? (
          <div style={{ marginTop: "8px", padding: "10px 12px", borderRadius: "10px", background: "rgba(76,227,247,0.07)", fontSize: "13px", lineHeight: 1.5 }}>
            <span style={{ color: C.cyan, fontWeight: 700 }}>Customer's note: </span>{r.customerNote}
          </div>
        ) : null}
        <PhotoStrip title="Photos from the customer" paths={r.customerPhotos} />
      </Box>

      <Box title="HELP" color={C.green}>
        {r.assignedProvider ? (
          <>
            <Row label={r.assignedProvider.kind === "local_provider" ? "Nearby provider" : "Own team"} value={r.assignedProvider.name} />
            {r.assignedProvider.phone ? <Row label="Phone" value={r.assignedProvider.phone} /> : null}
          </>
        ) : <Row label="Provider" value="Not assigned" />}
        {r.eta && r.eta.minutes ? <Row label="Arrival time set" value={`${r.eta.minutes} min (at ${when(r.eta.setAt)})`} /> : null}
        {r.completion ? (
          <div style={{ marginTop: "8px", fontSize: "13px", lineHeight: 1.5 }}>
            <span style={{ color: C.green, fontWeight: 700 }}>Help provided: </span>{r.completion.helpProvided}
            {r.completion.performedBy ? <div style={{ color: C.sec, fontSize: "12px", marginTop: "4px" }}>Done by: {r.completion.performedBy}</div> : null}
          </div>
        ) : null}
        <PhotoStrip title="Before" paths={r.workPhotos && r.workPhotos.before} />
        <PhotoStrip title="After" paths={r.workPhotos && r.workPhotos.after} />
      </Box>

      <Box title="PRICE AND CHARGES" color={C.orange}>
        {q ? <Row label="Price the customer saw" value={q.kind === "included" ? "Free (add-on)" : q.kind === "paid" ? money(q.total) : "Dealer to quote"} /> : null}
        {offer ? (
          <>
            <Row label={offer.mode === "local_provider" ? "Offer (nearby provider)" : "Offer (dealer's team)"} value={`${money(offer.total)} = service ${money(offer.serviceCharge)} + travel ${money(offer.travelCharge)}`} />
            <Row label="Offer status" value={String(offer.status || "").replace("_", " ")} />
            {offer.note ? <div style={{ color: C.sec, fontSize: "12px", marginTop: "4px" }}>Dealer's note: {offer.note}</div> : null}
          </>
        ) : null}
        {agreed ? <Row label="Agreed price" value={agreed.total > 0 ? money(agreed.total) : "Free"} /> : null}
        {charges ? (
          <div style={{ marginTop: "8px", paddingTop: "8px", borderTop: `1px solid ${C.border}` }}>
            {(charges.lines || []).map((l, i) => (
              <Row key={i} label={`${l.label}${l.reason ? ` (${l.reason})` : ""}`} value={money(l.amount)} />
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: "14px", paddingTop: "6px" }}>
              <span>Final total</span><span>{charges.total > 0 ? money(charges.total) : "Free"}</span>
            </div>
            {cs ? <div style={{ marginTop: "6px", color: cs[1], fontSize: "12px", fontWeight: 700 }}>{cs[0]}</div> : null}
            {charges.disputeReason ? <div style={{ marginTop: "4px", color: C.sec, fontSize: "12px" }}>Customer's reason: {charges.disputeReason}</div> : null}
          </div>
        ) : null}
        {!q && !offer && !charges ? <span style={{ color: C.dim, fontSize: "12px" }}>No price information.</span> : null}
      </Box>

      {history.length > 0 && (
        <Box title="HISTORY" color={C.sec}>
          {history.map((h, i) => (
            <div key={i} style={{ display: "flex", gap: "10px", fontSize: "12px", padding: "4px 0", color: C.text }}>
              <span style={{ color: C.dim, minWidth: "118px" }}>{when(h.timestamp)}</span>
              <span>{h.note || String(h.status || "").replace("_", " ")}</span>
            </div>
          ))}
        </Box>
      )}
    </div>
  );
}
