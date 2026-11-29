// src/components/dealer/lateReturn/ExtensionRequestManager.jsx
import { useState, useEffect } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../../firebase";
import { processExtensionRequest } from "../../../utils/lateReturnUtils";
import useMoney from "../../../hooks/useMoney";

// Firestore Timestamp, ISO string, Date or millis -> milliseconds (0 if unusable)
const toMs = (v) => {
  if (!v) return 0;
  const d = typeof v.toDate === "function" ? v.toDate() : new Date(v);
  const t = d.getTime();
  return isNaN(t) ? 0 : t;
};
const fmtWhen = (v) => {
  const t = toMs(v);
  return t ? new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
};

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  textSec: "rgba(255,255,255,0.4)",
};

export default function ExtensionRequestManager({ dealerId, onProcessed }) {
  const { money } = useMoney();
  const [allRequests, setAllRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [processingId, setProcessingId] = useState(null);
  const [notes, setNotes] = useState({});

  // Live, by dealerId — the one filter the Firestore rules allow a dealer to list by.
  // (It used to fetch all the dealer's bookings and then search requests by booking
  // id; the rules rejected that and the error was swallowed as an empty list.)
  useEffect(() => {
    if (!dealerId) return;
    setLoading(true);
    return onSnapshot(
      query(collection(db, "extensionRequests"), where("dealerId", "==", dealerId)),
      (snap) => {
        setAllRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoadError("");
        setLoading(false);
      },
      (err) => {
        console.error("extensionRequests listener:", err);
        setLoadError(err.code === "permission-denied" ? "You don't have permission to view extension requests." : "Couldn't load extension requests.");
        setLoading(false);
      },
    );
  }, [dealerId]);

  // Waiting for the dealer's decision, newest first...
  const requests = allRequests
    .filter((r) => r.status === "pending")
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  // ...and everything already decided — including extensions customers made themselves,
  // which are applied immediately and recorded as auto-approved.
  const history = allRequests
    .filter((r) => r.status !== "pending")
    .sort((a, b) => toMs(b.processedAt || b.createdAt) - toMs(a.processedAt || a.createdAt))
    .slice(0, 30);

  const handleProcess = async (request, action) => {
    setProcessingId(request.id);
    try {
      const result = await processExtensionRequest(
        request.id,
        action,
        dealerId,
        notes[request.id] || ""
      );
      
      if (result.success) {
        // (the live listener removes it from the pending list)
        if (onProcessed) onProcessed({ request, action, result });
        
        // Show success message
        alert(`Extension request ${action === "approve" ? "approved" : "rejected"} successfully`);
      } else {
        alert(`Failed to ${action} request: ${result.error}`);
      }
    } catch (error) {
      console.error("Error processing request:", error);
      alert("An error occurred. Please try again.");
    } finally {
      setProcessingId(null);
      setNotes(prev => ({ ...prev, [request.id]: "" }));
    }
  };

  const getTimeRemaining = (expiresAt) => {
    const expiry = new Date(expiresAt);
    const now = new Date();
    const diff = expiry - now;
    
    if (diff <= 0) return "Expired";
    
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  };

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "40px", color: T.textSec }}>
        <div style={{ width: "30px", height: "30px", margin: "0 auto", border: "2px solid rgba(99,102,241,.2)", borderTopColor: "#6366f1", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
        <p style={{ marginTop: "10px" }}>Loading extension requests...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div style={{ textAlign: "center", padding: "40px", color: T.red, fontSize: "13px" }}>{loadError}</div>
    );
  }

  if (requests.length === 0 && history.length === 0) {
  return (
    <div style={{
      background: "rgba(255,255,255,.02)",
      borderRadius: "16px",
      padding: "40px",
      textAlign: "center",
      border: "1px solid rgba(255,255,255,.06)",
    }}>
      {/* Empty inbox / document SVG matching extension purple (#a855f7) */}
      <div style={{ 
        display: "flex", 
        justifyContent: "center", 
        alignItems: "center", 
        marginBottom: "14px" 
      }}>
        <svg 
          width="48" 
          height="48" 
          viewBox="0 0 24 24" 
          fill="none" 
          stroke="#4f46e5" 
          // stroke="rgba(255,255,255,0.2)" use this for gray
          strokeWidth="2" 
          strokeLinecap="round" 
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
      </div>
      
      <h3 style={{ color: "#fff", marginBottom: "5px" }}>No Extension Activity Yet</h3>
      <p style={{ color: T.textSec, fontSize: "13px" }}>
        Trips your customers extend will be listed here, and any request waiting for your decision.
      </p>
    </div>
  );
}

return (
  <div>
    <div style={{ marginBottom: "20px" }}>
      {/* Header with inline SVG instead of clipboard emoji */}
      <h2 style={{ 
        margin: "0 0 5px", 
        fontSize: "22px", 
        fontWeight: "800", 
        color: "#fff",
        display: "flex",
        alignItems: "center",
        gap: "10px"
      }}>
        <svg 
          width="22" 
          height="22" 
          viewBox="0 0 24 24" 
          fill="none" 
          stroke="#6366f1" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round"
          style={{ transform: "translateY(-1px)" }}
        >
          <line x1="8" y1="6" x2="21" y2="6" />
          <line x1="8" y1="12" x2="21" y2="12" />
          <line x1="8" y1="18" x2="21" y2="18" />
          <line x1="3" y1="6" x2="3.01" y2="6" />
          <line x1="3" y1="12" x2="3.01" y2="12" />
          <line x1="3" y1="18" x2="3.01" y2="18" />
        </svg>
        Extension Requests
      </h2>
      <p style={{ margin: 0, color: T.textSec, fontSize: "13px" }}>
        {requests.length} pending request{requests.length !== 1 ? "s" : ""} · {history.length} recent extension{history.length !== 1 ? "s" : ""}
      </p>
    </div>
      
      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        {requests.map(request => {
          // Past its 60 minutes the server confirms the request automatically (checked every
          // ~15 minutes). Until it does, the dealer can still approve or reject it — so this
          // only changes the wording and colour, it never disables the buttons.
          const isExpiring = getTimeRemaining(request.expiresAt) === "Expired";
          return (
            <div
              key={request.id}
              style={{
                background: "linear-gradient(145deg,rgba(255,255,255,.03),rgba(255,255,255,.01))",
                border: `1px solid ${isExpiring ? T.green + "40" : "#6366f1" + "40"}`,
                borderRadius: "16px",
                padding: "20px",
                transition: "all .3s ease",
              }}
            >
              {/* Header */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "15px", flexWrap: "wrap", gap: "10px" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "5px", flexWrap: "wrap" }}>
                    <h3 style={{ margin: 0, color: "#fff", fontSize: "16px" }}>{request.carModel}</h3>
                    <span style={{
                      padding: "4px 10px",
                      borderRadius: "20px",
                      background: request.isLate ? `${T.orange}20` : `${T.green}20`,
                      border: `1px solid ${request.isLate ? T.orange : T.green}40`,
                      color: request.isLate ? T.orange : T.green,
                      fontSize: "11px",
                      fontWeight: "700",
                    }}>
                      {request.isLate ? "Late Request" : "Advance Request"}
                    </span>
                    {request.isPremiumRate && (
                      <span style={{
                        padding: "4px 10px",
                        borderRadius: "20px",
                        background: `${T.red}20`,
                        border: `1px solid ${T.red}40`,
                        color: T.red,
                        fontSize: "11px",
                        fontWeight: "700",
                      }}>
                        Premium Rate
                      </span>
                    )}
                  </div>
                  <p style={{ margin: 0, color: T.textSec, fontSize: "12px" }}>
                    {request.customerName || request.customerEmail} • Requested {request.requestedDays} day{request.requestedDays !== 1 ? "s" : ""}
                  </p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <p style={{ margin: 0, fontSize: "20px", fontWeight: "800", color: isExpiring ? T.red : T.green }}>
                    {money(request.proposedCharge)}
                  </p>
                  <p style={{ margin: 0, fontSize: "11px", color: T.textSec }}>Proposed Charge</p>
                </div>
              </div>
              
              {/* Details Grid */}
              <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: "12px",
                padding: "12px 0",
                borderTop: "1px solid rgba(255,255,255,.05)",
                borderBottom: "1px solid rgba(255,255,255,.05)",
                marginBottom: "15px",
              }}>
                <div>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "4px" }}>Current Return</p>
                  <p style={{ margin: 0, color: "#fff", fontSize: "13px", fontWeight: "600" }}>
                    {new Date(request.currentDropoffDate).toLocaleDateString()}
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "4px" }}>New Return Date</p>
                  <p style={{ margin: 0, color: "#818cf8", fontSize: "13px", fontWeight: "600" }}>
                    {request.requestedNewDropoffDate}
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "4px" }}>Daily Rate</p>
                  <p style={{ margin: 0, color: "#fff", fontSize: "13px" }}>
                    {money(request.dailyRate)}/day
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "4px" }}>Auto-confirms in</p>
                  <p style={{ margin: 0, color: isExpiring ? T.green : T.orange, fontSize: "13px", fontWeight: "600" }}>
                    {isExpiring ? "Any moment now" : getTimeRemaining(request.expiresAt)}
                  </p>
                </div>
              </div>
              
              {/* Reason */}
              {request.reason && (
                <div style={{
                  background: "rgba(255,255,255,.02)",
                  borderRadius: "10px",
                  padding: "10px",
                  marginBottom: "15px",
                }}>
                  <p style={{ fontSize: "10px", color: T.textSec, marginBottom: "4px" }}>Customer Reason</p>
                  <p style={{ margin: 0, color: "#fff", fontSize: "12px" }}>{request.reason}</p>
                </div>
              )}
              
              {/* Dealer Notes */}
              <div style={{ marginBottom: "15px" }}>
                <label style={{ fontSize: "11px", color: T.textSec, marginBottom: "5px", display: "block" }}>
                  Internal Notes (Optional)
                </label>
                <textarea
                  value={notes[request.id] || ""}
                  onChange={(e) => setNotes(prev => ({ ...prev, [request.id]: e.target.value }))}
                  rows={2}
                  placeholder="Add notes about this request..."
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff",
                    fontSize: "12px",
                    resize: "vertical",
                  }}
                />
              </div>
              
              {/* Action Buttons */}
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                <button
                  onClick={() => handleProcess(request, "approve")}
                  disabled={processingId === request.id}
                  style={{
                    flex: 1,
                    padding: "10px 16px",
                    background: `linear-gradient(135deg, ${T.green}, #16a34a)`,
                    border: "none",
                    borderRadius: "8px",
                    color: "#fff",
                    cursor: processingId === request.id ? "not-allowed" : "pointer",
                    fontWeight: "600",
                    fontSize: "13px",
                    opacity: processingId === request.id ? 0.6 : 1,
                  }}
                >
                  {processingId === request.id ? "Processing..." : "✅ Approve Extension"}
                </button>
                <button
                  onClick={() => handleProcess(request, "reject")}
                  disabled={processingId === request.id}
                  style={{
                    flex: 1,
                    padding: "10px 16px",
                    background: `linear-gradient(135deg, ${T.red}, #dc2626)`,
                    border: "none",
                    borderRadius: "8px",
                    color: "#fff",
                    cursor: processingId === request.id ? "not-allowed" : "pointer",
                    fontWeight: "600",
                    fontSize: "13px",
                    opacity: processingId === request.id ? 0.6 : 1,
                  }}
                >
                  ❌ Reject Request
                </button>
              </div>
              
              <div style={{ marginTop: "12px", fontSize: "11px", color: T.textSec, textAlign: "center" }}>
                {isExpiring
                  ? "⏱ No response within 60 minutes — this extension is being confirmed automatically."
                  : "If you don't respond in time, this extension is confirmed automatically."}
              </div>
            </div>
          );
        })}
      </div>

      {requests.length === 0 && (
        <div style={{ padding: "14px 16px", borderRadius: "12px", background: "rgba(255,255,255,.02)", border: "1px solid rgba(255,255,255,.06)", color: T.textSec, fontSize: "13px", marginBottom: "8px" }}>
          Nothing is waiting for your decision.
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: "28px" }}>
          <h3 style={{ margin: "0 0 4px", fontSize: "16px", fontWeight: "800", color: "#fff" }}>Recent Extensions</h3>
          <p style={{ margin: "0 0 14px", color: T.textSec, fontSize: "12px" }}>
            Extensions customers made themselves are applied instantly and shown here for your records.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {history.map((r) => {
              const rejected = r.status === "rejected";
              const label = rejected ? "Rejected" : r.autoApproved ? "Auto-approved" : "Approved";
              const color = rejected ? T.red : T.green;
              return (
                <div
                  key={r.id}
                  style={{
                    padding: "14px 16px",
                    borderRadius: "14px",
                    background: "linear-gradient(145deg,rgba(255,255,255,.03),rgba(255,255,255,.01))",
                    border: "1px solid rgba(255,255,255,.07)",
                    borderLeft: `3px solid ${color}`,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span style={{ color: "#fff", fontWeight: "700", fontSize: "14px" }}>{r.carModel || "Vehicle"}</span>
                        <span style={{ padding: "3px 9px", borderRadius: "20px", background: `${color}20`, border: `1px solid ${color}40`, color, fontSize: "10px", fontWeight: "700" }}>
                          {label}
                        </span>
                        {r.isLate && (
                          <span style={{ padding: "3px 9px", borderRadius: "20px", background: `${T.orange}20`, border: `1px solid ${T.orange}40`, color: T.orange, fontSize: "10px", fontWeight: "700" }}>
                            Late (+50%)
                          </span>
                        )}
                      </div>
                      <p style={{ margin: "4px 0 0", color: T.textSec, fontSize: "12px" }}>
                        {r.customerName || r.customerEmail || "Customer"} · +{r.requestedDays} day{r.requestedDays !== 1 ? "s" : ""}
                        {r.bookingRefId ? ` · #${r.bookingRefId}` : ""}
                      </p>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ color: rejected ? T.textSec : T.green, fontWeight: "800", fontSize: "16px", textDecoration: rejected ? "line-through" : "none" }}>
                        {money(r.proposedCharge)}
                      </div>
                      <div style={{ color: T.textSec, fontSize: "10px" }}>{fmtWhen(r.processedAt || r.createdAt)}</div>
                    </div>
                  </div>
                  <div style={{ marginTop: "8px", display: "flex", gap: "16px", flexWrap: "wrap", fontSize: "11px", color: T.textSec }}>
                    <span>Was due: <span style={{ color: "#fff" }}>{r.currentDropoffDate ? fmtWhen(r.currentDropoffDate) : "—"}</span></span>
                    <span>New return date: <span style={{ color: "#818cf8" }}>{r.requestedNewDropoffDate || "—"}</span></span>
                    {r.notes && <span>Note: <span style={{ color: "#fff" }}>{r.notes}</span></span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}