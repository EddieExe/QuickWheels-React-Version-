// src/components/dealer/assistance/AssistanceDetailModal.jsx
import { useState, useEffect } from "react";
import { db } from "../../../firebase";
import { doc, onSnapshot, getDoc } from "firebase/firestore";
import { updateAssistanceStatus, cancelAssistanceRequest } from "../../../utils/assistanceUtils";
import { ASSISTANCE_SERVICES, REQUEST_STATUS, STATUS_META } from "../../../utils/assistanceService";
import SosDetailModal from "../../sos/SosDetailModal";
import RoadsideRequestDetails from "../../assistance/RoadsideRequestDetails";
import RoadsideChat from "../../assistance/RoadsideChat";
import PhotoStrip from "../../assistance/PhotoStrip";
import PhotoUpload from "../inspection/PhotoUpload";
import { uploadAssistancePhotos } from "../../../utils/roadsidePhotos";
import {
  dealerSendOwnTeam, dealerSendOffer, dealerComplete, dealerUpdateEta, releaseProvider,
  subscribeProviders, agreedLines, cleanChargeLines, validEta, etaLeft, AVAILABILITY,
} from "../../../utils/roadsideFlow";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  textSec: "rgba(255,255,255,0.4)",
};

const SERVICE_EMOJI = {
  flat_tire: "🔧",
  battery_jumpstart: "🔋",
  fuel_delivery: "⛽",
  lockout: "🔓",
  mechanical: "⚙️",
  towing: "🚛",
};

const SERVICE_LABELS = {
  flat_tire: "Flat Tire",
  battery_jumpstart: "Battery Jumpstart",
  fuel_delivery: "Fuel Delivery",
  lockout: "Lockout Help",
  mechanical: "Mechanical Assistance",
  towing: "Vehicle Towing",
};


const inputStyle = {
  width: "100%", boxSizing: "border-box", padding: "12px",
  background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)",
  borderRadius: "10px", color: "#fff", marginBottom: "10px", fontSize: "13px", fontFamily: "inherit",
};

const boxStyle = { background: "rgba(255,255,255,.03)", borderRadius: "16px", padding: "16px", marginBottom: "20px" };

function Money({ n }) {
  return <span>{"\u20b9"}{Number(n || 0).toLocaleString("en-IN")}</span>;
}

// Pick one of the dealer's saved providers (one click). "Someone else" opens the typing fields.
function ProviderPicker({ list, pick, onPick, manual, onManual, emptyText }) {
  return (
    <div style={{ marginBottom: "12px" }}>
      {list.length === 0 && (
        <p style={{ margin: "0 0 10px", color: T.textSec, fontSize: "12px" }}>{emptyText}</p>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {list.map((p) => {
          const av = AVAILABILITY[p.availability || "available"] || AVAILABILITY.available;
          const free = (p.availability || "available") === "available";
          const picked = pick === p.id && !manual;
          return (
            <button
              key={p.id}
              type="button"
              disabled={!free}
              onClick={() => onPick(p)}
              style={{
                textAlign: "left", padding: "12px 14px", borderRadius: "12px", fontFamily: "inherit",
                background: picked ? "rgba(76,227,247,.1)" : "rgba(255,255,255,.04)",
                border: `1px solid ${picked ? T.cyan : "rgba(255,255,255,.1)"}`,
                color: "#fff", cursor: free ? "pointer" : "not-allowed", opacity: free ? 1 : 0.5,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span style={{ fontWeight: "700", fontSize: "14px" }}>{p.name}</span>
                <span style={{ fontSize: "10px", fontWeight: "800", color: av.color, background: `${av.color}22`, borderRadius: "999px", padding: "2px 8px" }}>
                  ● {av.label}
                </span>
              </div>
              <div style={{ color: T.textSec, fontSize: "11px", marginTop: "4px" }}>
                {p.phone ? `📞 ${p.phone}` : ""}
                {p.avgArrivalMinutes ? ` · ⏱ usually ${p.avgArrivalMinutes} min` : ""}
                {p.serviceArea ? ` · 📍 ${p.serviceArea}` : ""}
              </div>
              {!free && <div style={{ color: av.color, fontSize: "11px", marginTop: "4px" }}>Not available right now</div>}
            </button>
          );
        })}
        {list.length > 0 && (
          <button
            type="button"
            onClick={onManual}
            style={{
              textAlign: "left", padding: "10px 14px", borderRadius: "12px", fontFamily: "inherit", fontSize: "12px",
              background: manual ? "rgba(76,227,247,.1)" : "transparent",
              border: `1px dashed ${manual ? T.cyan : "rgba(255,255,255,.2)"}`, color: T.cyan, cursor: "pointer",
            }}
          >
            + Someone else (type the details)
          </button>
        )}
      </div>
    </div>
  );
}

function StandardAssistanceDetailModal({ request: first, dealerId, onClose, onUpdated }) {
  // Live copy of the request, so the dealer sees the customer's answer without closing the window.
  const [live, setLive] = useState(null);
  useEffect(() => {
    if (!first || !first.id) return undefined;
    const unsub = onSnapshot(doc(db, "assistance_requests", first.id), (snap) => {
      if (snap.exists()) setLive({ id: snap.id, ...snap.data() });
    }, () => {});
    return () => unsub();
  }, [first && first.id]);
  const request = live ? { ...first, ...live } : first;

  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState(null); // "reject" | "own" | "local" | "complete"
  const [error, setError] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [providerName, setProviderName] = useState("");
  const [providerPhone, setProviderPhone] = useState("");
  const [serviceCharge, setServiceCharge] = useState("");
  const [travelCharge, setTravelCharge] = useState("");
  const [offerNote, setOfferNote] = useState("");
  const [helpProvided, setHelpProvided] = useState("");
  const [lines, setLines] = useState([]);
  const [providers, setProviders] = useState([]);
  const [pick, setPick] = useState(null);
  const [manual, setManual] = useState(false);
  const [etaInput, setEtaInput] = useState("");
  const [newEta, setNewEta] = useState("");
  const [customer, setCustomer] = useState(null);
  const [beforeFiles, setBeforeFiles] = useState([]);
  const [afterFiles, setAfterFiles] = useState([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  // The dealer's saved providers (live).
  const dId = (live && live.dealerId) || first.dealerId || dealerId;
  useEffect(() => {
    const unsub = subscribeProviders(dId, setProviders);
    return () => unsub();
  }, [dId]);

  // Customer name and phone come from the booking (older requests did not save them).
  useEffect(() => {
    const docId = first && first.bookingInfo && first.bookingInfo.bookingDocId;
    if (!docId) return;
    let alive = true;
    getDoc(doc(db, "bookings", docId))
      .then((snap) => { if (alive && snap.exists()) setCustomer(snap.data()); })
      .catch(() => {});
    return () => { alive = false; };
  }, [first && first.bookingInfo && first.bookingInfo.bookingDocId]);

  const serviceType = request.serviceType;
  const serviceEmoji = SERVICE_EMOJI[serviceType] || "🆘";
  const serviceName = SERVICE_LABELS[serviceType] || request.serviceName || "Assistance";
  const left = etaLeft(request.eta);
  const customerName = request.customerName || (customer && (customer.userName || customer.customerName)) || "—";
  const customerPhone = request.customerPhone || (customer && customer.userPhone) || "";
  const customerEmail = (customer && customer.userEmail) || "";
  const statusMeta = STATUS_META[request.status] || STATUS_META.pending;

  const quote = request.priceQuote || null;
  const needsPrice = !quote || quote.kind === "dealer_quote"; // no listed price: the dealer must send one
  const offer = request.offer || null;
  const waitingOffer = !!offer && offer.status === "waiting_customer";
  const offerDeclined = !!offer && offer.status === "declined";
  const active = !["completed", "cancelled"].includes(request.status);

  const done = (ok, err) => {
    setLoading(false);
    if (ok) { setAction(null); setError(""); onUpdated?.(); } else { setError(err || "Something went wrong. Try again."); }
  };

  const sendOwnTeam = async () => {
    setLoading(true);
    const r = await dealerSendOwnTeam(request, { providerId: pick, name: providerName, phone: providerPhone, etaMinutes: etaInput });
    done(r.success, r.error);
  };

  const sendOffer = async (mode) => {
    setLoading(true);
    const r = await dealerSendOffer(request, { mode, providerId: pick, providerName, providerPhone, serviceCharge, travelCharge, note: offerNote, etaMinutes: etaInput });
    done(r.success, r.error);
  };

  const handleReject = async () => {
    if (!rejectReason.trim()) { setError("Please provide a reason for rejection"); return; }
    setLoading(true);
    const result = await cancelAssistanceRequest(request.id, rejectReason);
    if (result.success) await releaseProvider(request);
    setLoading(false);
    if (result.success) { onUpdated?.(); onClose(); } else { setError("Failed to reject request: " + result.error); }
  };

  const handleUpdateStatus = async (newStatus, note) => {
    setLoading(true);
    const result = await updateAssistanceStatus(request.id, newStatus, note);
    setLoading(false);
    if (result.success) { setError(""); onUpdated?.(); } else { setError("Failed to update status: " + result.error); }
  };

  const openOption = (which) => {
    setError(""); setPick(null); setManual(false); setProviderName(""); setProviderPhone("");
    setEtaInput(""); setServiceCharge(""); setTravelCharge(""); setOfferNote("");
    setAction(which);
  };

  const pickProvider = (p) => {
    setManual(false);
    setPick(p.id);
    setProviderName(p.name || "");
    setProviderPhone(p.phone || "");
    if (p.avgArrivalMinutes) setEtaInput(String(p.avgArrivalMinutes));
  };

  const goManual = () => { setManual(true); setPick(null); setProviderName(""); setProviderPhone(""); };

  const changeEta = async (minutes) => {
    setLoading(true);
    const r = await dealerUpdateEta(request, minutes);
    setLoading(false);
    if (r.success) { setError(""); setNewEta(""); onUpdated?.(); } else { setError(r.error || "Could not update the time."); }
  };

  const openComplete = () => {
    setError("");
    setLines(agreedLines(request).concat([{ label: "", amount: "", reason: "" }]));
    setHelpProvided("");
    setBeforeFiles([]);
    setAfterFiles([]);
    setAction("complete");
  };

  const editLine = (i, field, value) => setLines((old) => old.map((l, k) => (k === i ? { ...l, [field]: value } : l)));
  const removeLine = (i) => setLines((old) => old.filter((_, k) => k !== i));
  const cleaned = cleanChargeLines(lines);

  const isLocalJob = !!(request.assignedProvider && request.assignedProvider.kind === "local_provider");

  const finish = async () => {
    setLoading(true);
    setError("");
    let workPhotos = null;
    // Work photos: only when the dealer's own team did the job (not for a nearby local provider).
    if (!isLocalJob && (beforeFiles.length > 0 || afterFiles.length > 0)) {
      try {
        setUploadingPhotos(true);
        const bookingDocId = request.bookingInfo && request.bookingInfo.bookingDocId;
        const before = await uploadAssistancePhotos(bookingDocId, beforeFiles, "work");
        const after = await uploadAssistancePhotos(bookingDocId, afterFiles, "work");
        workPhotos = { before, after };
      } catch (e) {
        setUploadingPhotos(false);
        setLoading(false);
        setError("Photos could not be uploaded: " + e.message + ". Remove them or try again.");
        return;
      }
      setUploadingPhotos(false);
    }
    const r = await dealerComplete(request, { helpProvided, performedBy: request.assignedProvider && request.assignedProvider.name, lines, workPhotos });
    setLoading(false);
    if (r.success) { setAction(null); setError(""); onUpdated?.(); } else { setError(r.error || "Could not finish. Try again."); }
  };

  const bigBtn = (bg) => ({
    flex: 1, minWidth: "180px", padding: "14px", background: bg, border: "none", borderRadius: "12px",
    color: "#fff", cursor: "pointer", fontWeight: "700", fontSize: "13px", textAlign: "left", fontFamily: "inherit",
  });
  const backBtn = { flex: 1, padding: "10px", background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)", borderRadius: "8px", color: "#fff", cursor: "pointer", fontFamily: "inherit" };
  const goBtn = (off) => ({
    flex: 2, padding: "10px", background: off ? "rgba(255,255,255,.1)" : `linear-gradient(135deg, ${T.green}, #16a34a)`,
    border: "none", borderRadius: "8px", color: "#fff", cursor: off ? "not-allowed" : "pointer", fontWeight: "700", fontFamily: "inherit",
  });

  const chargesStatusLabel = {
    waiting_customer: ["Waiting for the customer to accept", T.orange],
    accepted: ["Accepted by the customer", T.green],
    disputed: ["Disputed by the customer", T.red],
    none: ["No charges", T.textSec],
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,.92)",
        backdropFilter: "blur(12px)", zIndex: 1000,
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: "20px", overflowY: "auto",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#0c0c16", borderRadius: "24px",
          maxWidth: "700px", width: "100%",
          maxHeight: "90vh", overflowY: "auto",
          border: "1px solid rgba(239,68,68,0.2)",
        }}
      >
        {/* Header */}
        <div style={{
          padding: "24px", borderBottom: "1px solid rgba(255,255,255,.1)",
          background: "rgba(0,0,0,.3)", position: "sticky", top: 0, zIndex: 1,
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <div>
              <span style={{ fontSize: "28px", marginRight: "10px" }}>{serviceEmoji}</span>
              <span style={{ fontSize: "20px", fontWeight: "800", color: "#fff" }}>{serviceName}</span>
            </div>
            <button onClick={onClose} style={{ background: "none", border: "none", color: T.textSec, fontSize: "24px", cursor: "pointer" }}>×</button>
          </div>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <span style={{
              padding: "4px 12px", borderRadius: "20px",
              background: `${statusMeta.color}20`, border: `1px solid ${statusMeta.color}40`,
              color: statusMeta.color, fontSize: "12px", fontWeight: "600",
            }}>
              {statusMeta.label}
            </span>
            <span style={{
              padding: "4px 12px", borderRadius: "20px",
              background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.1)",
              color: T.textSec, fontSize: "12px",
            }}>
              {left
                ? (left.minutes > 0 ? `Arrives in about ${left.minutes} min` : "Arrival time reached")
                : "Arrival time not set yet"}
            </span>
            {request.hasAddon === true && (
              <span style={{ padding: "4px 12px", borderRadius: "20px", background: "rgba(34,197,94,.12)", border: "1px solid rgba(34,197,94,.3)", color: T.green, fontSize: "12px", fontWeight: "600" }}>
                Roadside add-on
              </span>
            )}
          </div>
        </div>

        {/* Content */}
        <div style={{ padding: "24px" }}>

          {error && (
            <div style={{ background: "rgba(239,68,68,.1)", border: "1px solid rgba(239,68,68,.3)", borderRadius: "10px", padding: "10px 14px", marginBottom: "16px", color: T.red, fontSize: "13px" }}>
              {error}
            </div>
          )}

          {/* Chat while the request is open. A finished request shows it inside its details below. */}
          {!["completed", "cancelled"].includes(request.status) && <RoadsideChat requestId={request.id} />}

          {/* Customer Info */}
          <div style={boxStyle}>
            <h4 style={{ margin: "0 0 12px", color: "#ef4444", fontSize: "14px" }}>Customer Information</h4>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              {[
                ["Name", customerName],
                ["Vehicle", request.booking?.carModel || request.bookingInfo?.carModel || "—"],
                ["Contact", customerPhone || customerEmail || "—"],
                ["Request Time", request.createdAt?.toDate
                  ? new Date(request.createdAt.toDate()).toLocaleString()
                  : request.createdAt ? new Date(request.createdAt).toLocaleString() : "—"],
              ].map(([label, val]) => (
                <div key={label}>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "3px" }}>{label}</p>
                  <p style={{ margin: 0, color: "#fff" }}>{val}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Location */}
          <div style={boxStyle}>
            <h4 style={{ margin: "0 0 12px", color: T.cyan, fontSize: "14px" }}>📍 Location</h4>
            <p style={{ margin: 0, color: "#fff" }}>
              {request.location?.address || `${request.location?.lat?.toFixed(5)}, ${request.location?.lng?.toFixed(5)}`}
            </p>
            <a
              href={request.location?.googleMapsUrl || `https://maps.google.com/?q=${request.location?.lat},${request.location?.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "#f87171", fontSize: "12px", marginTop: "8px", display: "inline-block" }}
            >
              Open in Google Maps →
            </a>
          </div>

          {request.customerNote && (
            <div style={{ ...boxStyle, border: "1px solid rgba(76,227,247,.25)" }}>
              <h4 style={{ margin: "0 0 8px", color: T.cyan, fontSize: "14px" }}>📝 Customer's note</h4>
              <p style={{ margin: 0, color: "#fff", fontSize: "13px", lineHeight: 1.5 }}>{request.customerNote}</p>
            </div>
          )}

          {Array.isArray(request.customerPhotos) && request.customerPhotos.length > 0 && (
            <div style={{ ...boxStyle, border: "1px solid rgba(76,227,247,.25)" }}>
              <h4 style={{ margin: "0 0 4px", color: T.cyan, fontSize: "14px" }}>📷 Photos from the customer</h4>
              <PhotoStrip paths={request.customerPhotos} />
            </div>
          )}

          {/* Price the customer agreed to */}
          <div style={{ ...boxStyle, border: "1px solid rgba(245,158,11,.25)" }}>
            <h4 style={{ margin: "0 0 10px", color: T.orange, fontSize: "14px" }}>💰 Price</h4>
            {quote && quote.kind === "included" && (
              <p style={{ margin: 0, color: T.green, fontSize: "13px" }}>
                Included in the customer's Roadside add-on (free). Spare parts and fuel can be added as charges when you finish.
              </p>
            )}
            {quote && quote.kind === "paid" && (
              <p style={{ margin: 0, color: "#fff", fontSize: "13px" }}>
                The customer saw and agreed to <strong style={{ color: T.orange }}><Money n={quote.total} /></strong> (your approved price).
                {quote.note ? <span style={{ color: T.textSec }}> {quote.note}</span> : null}
              </p>
            )}
            {needsPrice && (
              <p style={{ margin: 0, color: "#fff", fontSize: "13px" }}>
                You have no approved price for this service. Choose how you will help and send the customer a price to accept.
              </p>
            )}
            {offer && (
              <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid rgba(255,255,255,.08)", fontSize: "13px", color: "#fff" }}>
                <div style={{ fontWeight: "700", marginBottom: "4px" }}>
                  {offer.mode === "local_provider" ? "Nearby provider" : "Your team"}: {offer.provider && offer.provider.name}
                  {offer.provider && offer.provider.phone ? ` (${offer.provider.phone})` : ""}
                </div>
                <div style={{ color: T.textSec }}>
                  Service <Money n={offer.serviceCharge} /> + travel <Money n={offer.travelCharge} /> = <strong style={{ color: "#fff" }}><Money n={offer.total} /></strong>
                </div>
                {offer.note ? <div style={{ marginTop: "6px", color: T.textSec, fontSize: "12px" }}>Your note: {offer.note}</div> : null}
                <div style={{ marginTop: "6px", fontWeight: "700", color: waitingOffer ? T.orange : offerDeclined ? T.red : T.green }}>
                  {waitingOffer ? "⏳ Waiting for the customer to accept" : offerDeclined ? "❌ The customer declined this price" : "✅ The customer accepted this price"}
                </div>
              </div>
            )}
          </div>

          {/* Assigned Provider (if any) */}
          {request.assignedProvider && (
            <div style={{
              background: "rgba(34,197,94,.08)", borderRadius: "16px", padding: "16px",
              marginBottom: "20px", border: "1px solid rgba(34,197,94,.2)",
            }}>
              <h4 style={{ margin: "0 0 12px", color: T.green, fontSize: "14px" }}>
                ✅ {request.assignedProvider.kind === "local_provider" ? "Nearby provider" : "Helping"}
              </h4>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <p style={{ margin: 0, color: "#fff", fontWeight: "600" }}>{request.assignedProvider.name}</p>
                  {request.assignedProvider.phone ? <p style={{ margin: "4px 0 0", color: T.textSec, fontSize: "11px" }}>📞 {request.assignedProvider.phone}</p> : null}
                </div>
                {request.assignedProvider.phone ? (
                  <button
                    onClick={() => window.open(`tel:${request.assignedProvider.phone}`)}
                    style={{ padding: "8px 16px", background: "rgba(34,197,94,.1)", border: "1px solid rgba(34,197,94,.3)", borderRadius: "8px", color: T.green, cursor: "pointer", fontSize: "12px" }}
                  >
                    📞 Call
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {/* Choose how to help: only while pending and no offer is waiting */}
          {request.status === "pending" && !waitingOffer && !action && (
            <div>
              <h4 style={{ margin: "0 0 12px", color: "#fff", fontSize: "14px" }}>How will you help?</h4>
              <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "12px" }}>
                <button onClick={() => openOption("own")} style={bigBtn("linear-gradient(135deg, #4338ca, #9333ea)")}>
                  🚗 Option 1: send my own team
                  <div style={{ fontWeight: "400", fontSize: "11px", marginTop: "4px", opacity: 0.85 }}>Best when the customer is close to you.</div>
                </button>
                <button onClick={() => openOption("local")} style={bigBtn("linear-gradient(135deg, #b45309, #f59e0b)")}>
                  📍 Option 2: nearby provider
                  <div style={{ fontWeight: "400", fontSize: "11px", marginTop: "4px", opacity: 0.85 }}>Customer is far away: a local provider arrives faster.</div>
                </button>
              </div>
              <button onClick={() => { setError(""); setAction("reject"); }} style={{ width: "100%", padding: "11px", background: "rgba(239,68,68,.12)", border: "1px solid rgba(239,68,68,.3)", borderRadius: "10px", color: T.red, cursor: "pointer", fontWeight: "700", fontFamily: "inherit" }}>
                Reject Request
              </button>
            </div>
          )}

          {request.status === "pending" && waitingOffer && !action && (
            <button onClick={() => { setError(""); setAction("reject"); }} style={{ width: "100%", padding: "11px", background: "rgba(239,68,68,.12)", border: "1px solid rgba(239,68,68,.3)", borderRadius: "10px", color: T.red, cursor: "pointer", fontWeight: "700", fontFamily: "inherit" }}>
              Cancel this request
            </button>
          )}

          {/* Option 1: own team (the dealer's saved in-house providers) */}
          {action === "own" && (() => {
            const list = providers.filter((p) => p.isActive !== false && (p.type || "in_house") === "in_house");
            const typing = manual || list.length === 0;
            const ready = providerName.trim() && validEta(etaInput) !== null && (!needsPrice || String(serviceCharge).trim() !== "");
            return (
              <div>
                <h4 style={{ margin: "0 0 6px", color: T.cyan, fontSize: "14px" }}>Option 1: your own team</h4>
                <p style={{ margin: "0 0 12px", color: T.textSec, fontSize: "12px" }}>
                  {needsPrice ? "You have no approved price for this service, so the customer must accept the price you send." : "The customer already agreed to your price. Help is confirmed straight away."}
                </p>
                <ProviderPicker
                  list={list} pick={pick} onPick={pickProvider} manual={manual} onManual={goManual}
                  emptyText="You have no in-house team saved yet. Type the details below (or save your team in Service Providers to pick them in one click)."
                />
                {typing && (
                  <div>
                    <input value={providerName} onChange={(e) => setProviderName(e.target.value)} placeholder="Who is going? (name) *" style={inputStyle} />
                    <input value={providerPhone} onChange={(e) => setProviderPhone(e.target.value)} placeholder="Phone number" style={inputStyle} />
                  </div>
                )}
                <input value={etaInput} onChange={(e) => setEtaInput(e.target.value)} placeholder="Time needed to reach the customer (minutes) *" inputMode="numeric" style={inputStyle} />
                {needsPrice && (
                  <div style={{ display: "flex", gap: "10px" }}>
                    <input value={serviceCharge} onChange={(e) => setServiceCharge(e.target.value)} placeholder="Service charge (₹) *" inputMode="numeric" style={inputStyle} />
                    <input value={travelCharge} onChange={(e) => setTravelCharge(e.target.value)} placeholder="Travel charge (₹)" inputMode="numeric" style={inputStyle} />
                  </div>
                )}
                <div style={{ display: "flex", gap: "10px" }}>
                  <button onClick={() => setAction(null)} style={backBtn}>Back</button>
                  <button
                    onClick={() => (needsPrice ? sendOffer("own_team") : sendOwnTeam())}
                    disabled={loading || !ready}
                    style={goBtn(loading || !ready)}
                  >
                    {loading ? "Saving..." : needsPrice ? "Send price to customer →" : "Confirm: my team is going →"}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Option 2: nearby provider (the dealer's saved partners, or a new one) */}
          {action === "local" && (() => {
            const list = providers.filter((p) => p.isActive !== false && (p.type || "") !== "in_house");
            const typing = manual || list.length === 0;
            const ready = providerName.trim() && providerPhone.trim() && validEta(etaInput) !== null && String(serviceCharge).trim() !== "";
            return (
              <div>
                <h4 style={{ margin: "0 0 6px", color: T.orange, fontSize: "14px" }}>Option 2: nearby local provider</h4>
                <p style={{ margin: "0 0 12px", color: T.textSec, fontSize: "12px" }}>
                  Call a provider close to the customer and type the price they gave you (their service charge plus their travel charge). The customer must accept it before help is sent.
                </p>
                <ProviderPicker
                  list={list} pick={pick} onPick={pickProvider} manual={manual} onManual={goManual}
                  emptyText="You have no partner providers saved yet. Type the details below (or save them in Service Providers to pick them in one click)."
                />
                {typing && (
                  <div>
                    <input value={providerName} onChange={(e) => setProviderName(e.target.value)} placeholder="Provider name *" style={inputStyle} />
                    <input value={providerPhone} onChange={(e) => setProviderPhone(e.target.value)} placeholder="Provider phone *" style={inputStyle} />
                  </div>
                )}
                <input value={etaInput} onChange={(e) => setEtaInput(e.target.value)} placeholder="Time they need to reach the customer (minutes) *" inputMode="numeric" style={inputStyle} />
                <div style={{ display: "flex", gap: "10px" }}>
                  <input value={serviceCharge} onChange={(e) => setServiceCharge(e.target.value)} placeholder="Service charge (₹) *" inputMode="numeric" style={inputStyle} />
                  <input value={travelCharge} onChange={(e) => setTravelCharge(e.target.value)} placeholder="Travel charge (₹)" inputMode="numeric" style={inputStyle} />
                </div>
                <input value={offerNote} onChange={(e) => setOfferNote(e.target.value)} placeholder="Note for the customer (optional)" style={inputStyle} />
                <div style={{ display: "flex", gap: "10px" }}>
                  <button onClick={() => setAction(null)} style={backBtn}>Back</button>
                  <button onClick={() => sendOffer("local_provider")} disabled={loading || !ready} style={goBtn(loading || !ready)}>
                    {loading ? "Sending..." : "Send price to customer →"}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Reject Form */}
          {action === "reject" && (
            <div>
              <h4 style={{ margin: "0 0 15px", color: T.red, fontSize: "14px" }}>Reason</h4>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={3}
                placeholder="Please provide a reason for rejecting this assistance request..."
                style={{ ...inputStyle, resize: "vertical", marginBottom: "15px" }}
              />
              <div style={{ display: "flex", gap: "10px" }}>
                <button onClick={() => setAction(null)} style={backBtn}>Back</button>
                <button
                  onClick={handleReject}
                  disabled={loading || !rejectReason.trim()}
                  style={{ ...goBtn(loading || !rejectReason.trim()), background: (loading || !rejectReason.trim()) ? "rgba(255,255,255,.1)" : `linear-gradient(135deg, ${T.red}, #dc2626)` }}
                >
                  {loading ? "Working..." : "Confirm →"}
                </button>
              </div>
            </div>
          )}

          {/* Status updates for a confirmed request */}
          {!["pending", "completed", "cancelled"].includes(request.status) && action !== "complete" && (
            <div style={{ marginTop: "10px", paddingTop: "20px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
              <h4 style={{ margin: "0 0 10px", color: T.orange, fontSize: "14px" }}>⏱ Arrival time</h4>
              <p style={{ margin: "0 0 10px", color: T.textSec, fontSize: "12px" }}>
                {left
                  ? (left.minutes > 0
                      ? `The customer sees: arriving in about ${left.minutes} min (around ${left.arrivalAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}).`
                      : "The time you set has passed. Update it so the customer knows.")
                  : "The customer does not see an arrival time yet. Type the minutes from now."}
              </p>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
                {[10, 20, 30, 45, 60].map((m) => (
                  <button key={m} disabled={loading} onClick={() => changeEta(m)}
                    style={{ padding: "6px 12px", borderRadius: "999px", border: "1px solid rgba(245,158,11,.4)", background: "rgba(245,158,11,.08)", color: T.orange, fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }}>
                    {m} min
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: "8px", marginBottom: "20px" }}>
                <input value={newEta} onChange={(e) => setNewEta(e.target.value)} placeholder="Other: minutes from now" inputMode="numeric" style={{ ...inputStyle, marginBottom: 0, flex: 1 }} />
                <button disabled={loading || validEta(newEta) === null} onClick={() => changeEta(newEta)}
                  style={{ padding: "0 18px", borderRadius: "10px", border: "none", background: validEta(newEta) === null ? "rgba(255,255,255,.1)" : "linear-gradient(135deg,#b45309,#f59e0b)", color: "#fff", fontWeight: "700", cursor: validEta(newEta) === null ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
                  Update time
                </button>
              </div>
              <h4 style={{ margin: "0 0 15px", color: T.cyan, fontSize: "14px" }}>Update Status</h4>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {["dispatched", "en_route", "arrived", "in_progress"].map((status) => {
                  const meta = STATUS_META[status];
                  return (
                    <button
                      key={status}
                      onClick={() => handleUpdateStatus(status, `Status updated to ${meta.label}`)}
                      disabled={loading}
                      style={{ padding: "8px 12px", background: "rgba(255,255,255,.05)", border: `1px solid ${meta.color}40`, borderRadius: "8px", color: meta.color, cursor: loading ? "not-allowed" : "pointer", fontSize: "11px", fontWeight: "600" }}
                    >
                      {meta.label}
                    </button>
                  );
                })}
                <button
                  onClick={openComplete}
                  disabled={loading}
                  style={{ padding: "8px 14px", background: "rgba(34,197,94,.12)", border: "1px solid rgba(34,197,94,.4)", borderRadius: "8px", color: T.green, cursor: loading ? "not-allowed" : "pointer", fontSize: "11px", fontWeight: "700" }}
                >
                  ✅ Help finished...
                </button>
              </div>
            </div>
          )}

          {/* Finish: what help was provided and the final charges */}
          {action === "complete" && (
            <div style={{ marginTop: "10px", paddingTop: "20px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
              <h4 style={{ margin: "0 0 12px", color: T.green, fontSize: "14px" }}>Help finished: what was done?</h4>
              <textarea
                value={helpProvided}
                onChange={(e) => setHelpProvided(e.target.value)}
                rows={3}
                placeholder="Example: Changed the flat rear tyre with the spare and checked the air pressure."
                style={{ ...inputStyle, resize: "vertical" }}
              />
              {isLocalJob ? (
                <p style={{ margin: "0 0 14px", color: T.textSec, fontSize: "12px" }}>
                  📷 Work photos are not available when a nearby provider did the job.
                </p>
              ) : (
                <div style={{ marginBottom: "6px" }}>
                  <PhotoUpload section="Before" photos={beforeFiles} onPhotosChange={setBeforeFiles} maxPhotos={4} />
                  <PhotoUpload section="After" photos={afterFiles} onPhotosChange={setAfterFiles} maxPhotos={4} />
                </div>
              )}
              <h4 style={{ margin: "6px 0 8px", color: "#fff", fontSize: "13px" }}>Final charges</h4>
              <p style={{ margin: "0 0 10px", color: T.textSec, fontSize: "11px" }}>
                Start from the price the customer agreed to. Add spare parts, fuel or extra km if they were used. The customer will see each line and can accept or dispute it.
              </p>
              {lines.map((l, i) => (
                <div key={i} style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px", alignItems: "center" }}>
                  <input value={l.label} onChange={(e) => editLine(i, "label", e.target.value)} placeholder="Charge name" style={{ ...inputStyle, flex: "2 1 140px", width: "auto", marginBottom: 0 }} />
                  <input value={l.amount} onChange={(e) => editLine(i, "amount", e.target.value)} placeholder="₹" inputMode="numeric" style={{ ...inputStyle, flex: "1 1 80px", width: "auto", marginBottom: 0 }} />
                  <input value={l.reason} onChange={(e) => editLine(i, "reason", e.target.value)} placeholder="Reason (optional)" style={{ ...inputStyle, flex: "2 1 140px", width: "auto", marginBottom: 0 }} />
                  <button onClick={() => removeLine(i)} aria-label="Remove line" style={{ background: "none", border: "none", color: T.red, fontSize: "20px", cursor: "pointer" }}>×</button>
                </div>
              ))}
              <button
                onClick={() => setLines((old) => old.concat([{ label: "", amount: "", reason: "" }]))}
                style={{ background: "none", border: "1px dashed rgba(255,255,255,.25)", color: T.cyan, borderRadius: "8px", padding: "8px 14px", cursor: "pointer", fontSize: "12px", marginBottom: "14px", fontFamily: "inherit" }}
              >
                + Add a charge
              </button>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 14px", background: "rgba(255,255,255,.04)", borderRadius: "10px", marginBottom: "14px", color: "#fff", fontWeight: "700" }}>
                <span>Total for the customer</span>
                <span style={{ color: cleaned.ok && cleaned.total > 0 ? T.orange : T.green }}>
                  {cleaned.ok ? (cleaned.total > 0 ? <Money n={cleaned.total} /> : "Free") : "—"}
                </span>
              </div>
              {!cleaned.ok && <p style={{ margin: "0 0 10px", color: T.red, fontSize: "12px" }}>{cleaned.error}</p>}
              <div style={{ display: "flex", gap: "10px" }}>
                <button onClick={() => setAction(null)} style={backBtn}>Back</button>
                <button onClick={finish} disabled={loading || !cleaned.ok || helpProvided.trim().length < 5} style={goBtn(loading || !cleaned.ok || helpProvided.trim().length < 5)}>
                  {uploadingPhotos ? "Uploading photos..." : loading ? "Saving..." : "Finish and send to customer →"}
                </button>
              </div>
            </div>
          )}

          {/* Everything about a finished or cancelled request (kept for good in the Resolved list) */}
          {["completed", "cancelled"].includes(request.status) && (
            <div style={{ marginBottom: "18px" }}>
              <RoadsideRequestDetails request={request} />
            </div>
          )}

          {/* Summary after the help is done */}
          {false && request.status === "completed" && request.completion && (
            <div style={{ ...boxStyle, border: "1px solid rgba(34,197,94,.25)", marginBottom: 0 }}>
              <h4 style={{ margin: "0 0 10px", color: T.green, fontSize: "14px" }}>✅ Help provided</h4>
              <p style={{ margin: "0 0 12px", color: "#fff", fontSize: "13px", lineHeight: 1.5 }}>{request.completion.helpProvided}</p>
              {request.completion.performedBy ? <p style={{ margin: "0 0 12px", color: T.textSec, fontSize: "12px" }}>Done by: {request.completion.performedBy}</p> : null}
              {request.charges && (request.charges.lines || []).map((l, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", color: "#fff", padding: "4px 0" }}>
                  <span>{l.label}{l.reason ? <span style={{ color: T.textSec }}> ({l.reason})</span> : null}</span>
                  <Money n={l.amount} />
                </div>
              ))}
              {request.charges && (
                <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px solid rgba(255,255,255,.08)", display: "flex", justifyContent: "space-between", fontWeight: "700", color: "#fff" }}>
                  <span>Total</span><Money n={request.charges.total} />
                </div>
              )}
              {request.charges && chargesStatusLabel[request.charges.status] && (
                <p style={{ margin: "10px 0 0", fontSize: "12px", fontWeight: "700", color: chargesStatusLabel[request.charges.status][1] }}>
                  {chargesStatusLabel[request.charges.status][0]}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// An SOS has its own screen (customer and emergency-contact numbers, live location, respond / resolve);
// every other request keeps the screen above.
export default function AssistanceDetailModal(props) {
  if (props.request && props.request.isSos) {
    return <SosDetailModal request={props.request} dealerId={props.dealerId} role="dealer" onClose={props.onClose} />;
  }
  return <StandardAssistanceDetailModal {...props} />;
}