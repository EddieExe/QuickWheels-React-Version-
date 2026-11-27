// src/components/dealer/DealerDocumentsTab.jsx
// The dealer's "Documents" tab: upload the verification documents and see what the admin decided.
// Files go to private Firebase Storage; the server (submitDealerDocument) records them as "pending".
// The dealer can never mark anything verified. Until the 3 required documents are verified, the dealer's
// cars are hidden from customers.
import { useEffect, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { ref, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { getFunctions, httpsCallable } from "firebase/functions";
import { db, storage } from "../../firebase";

const DOCS = [
  { id: "gst_certificate", label: "GST Certificate", required: true, desc: "GST registration certificate issued by the government" },
  { id: "business_registration", label: "Business Registration", required: true, desc: "Certificate of incorporation or business registration document" },
  { id: "owner_id", label: "Owner ID Proof", required: true, desc: "Official identification card or passport of the business owner" },
  { id: "insurance", label: "Vehicle Insurance Policy", required: false, desc: "Fleet or individual vehicle insurance documents (optional)" },
  { id: "bank_details", label: "Bank Account Proof", required: false, desc: "Cancelled cheque or bank statement for payout setup (optional)" },
];

const STATUS = {
  verified: { label: "Verified", color: "#10b981", bg: "rgba(16,185,129,0.1)" },
  pending: { label: "Pending verification", color: "#f59e0b", bg: "rgba(245,158,11,0.1)" },
  uploaded: { label: "Pending verification", color: "#f59e0b", bg: "rgba(245,158,11,0.1)" },
  rejected: { label: "Rejected", color: "#ef4444", bg: "rgba(239,68,68,0.1)" },
  missing: { label: "Not uploaded", color: "rgba(255,255,255,0.45)", bg: "rgba(255,255,255,0.05)" },
};

export default function DealerDocumentsTab({ dealerId }) {
  const [dealer, setDealer] = useState(null);
  const [details, setDetails] = useState({}); // private details of each document (file name, reason if rejected)
  const [uploading, setUploading] = useState({});
  const [progress, setProgress] = useState({});
  const [error, setError] = useState("");
  const inputs = useRef({});

  useEffect(() => {
    if (!dealerId) return undefined;
    return onSnapshot(doc(db, "dealers", dealerId), (snap) => setDealer(snap.exists() ? snap.data() : null));
  }, [dealerId]);

  // This dealer's private document details (dealers/{id}/private/documents) are merged over the public status record.
  useEffect(() => {
    if (!dealerId) return undefined;
    return onSnapshot(
      doc(db, "dealers", dealerId, "private", "documents"),
      (snap) => setDetails(snap.exists() ? snap.data() : {}),
      (err) => console.error("Private document details:", err)
    );
  }, [dealerId]);

  const publicDocs = dealer?.documents || {};
  const docs = {};
  Object.keys(publicDocs).forEach((id) => { docs[id] = { ...publicDocs[id], ...(details[id] || {}) }; });
  const statusOf = (id) => docs[id]?.status || "missing";
  const requiredOk = DOCS.filter((d) => d.required).every((d) => statusOf(d.id) === "verified");
  const todo = DOCS.filter((d) => d.required && statusOf(d.id) !== "verified");

  async function handleFile(d, file) {
    if (!file) return;
    setError("");
    if (!(file.type.startsWith("image/") || file.type === "application/pdf")) {
      setError("Please choose an image or a PDF file.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("The file is too large. The maximum size is 10 MB.");
      return;
    }
    if (d.required && statusOf(d.id) === "verified") {
      const ok = window.confirm(
        "This document is already verified. If you replace it, your cars will be hidden from customers until the new file is verified. Continue?",
      );
      if (!ok) return;
    }
    setUploading((p) => ({ ...p, [d.id]: true }));
    setProgress((p) => ({ ...p, [d.id]: 0 }));
    try {
      const ext = (file.name.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
      const path = `dealers/${dealerId}/documents/${d.id}_${Date.now()}.${ext}`;
      const task = uploadBytesResumable(ref(storage, path), file, { contentType: file.type });
      await new Promise((resolve, reject) => {
        task.on(
          "state_changed",
          (s) => setProgress((p) => ({ ...p, [d.id]: Math.round((s.bytesTransferred / s.totalBytes) * 100) })),
          reject,
          resolve,
        );
      });
      await httpsCallable(getFunctions(), "submitDealerDocument")({ docId: d.id, storagePath: path, fileName: file.name });
    } catch (err) {
      console.error("Document upload failed:", err);
      setError(err?.message && !String(err.message).includes("internal") ? err.message : "Upload failed. Please try again.");
    } finally {
      setUploading((p) => ({ ...p, [d.id]: false }));
      setProgress((p) => ({ ...p, [d.id]: 0 }));
      if (inputs.current[d.id]) inputs.current[d.id].value = "";
    }
  }

  async function removeDoc(d) {
    const warn = d.required && statusOf(d.id) === "verified"
      ? " This document is verified, so your cars will be hidden from customers until you upload a new one and it is verified."
      : "";
    if (!window.confirm(`Delete "${d.label}"?${warn}`)) return;
    setError("");
    setUploading((p) => ({ ...p, [d.id]: true }));
    try {
      await httpsCallable(getFunctions(), "deleteDealerDocument")({ docId: d.id });
    } catch (err) {
      console.error("Delete document failed:", err);
      setError(err?.message && !String(err.message).includes("internal") ? err.message : "Could not delete the document. Please try again.");
    } finally {
      setUploading((p) => ({ ...p, [d.id]: false }));
    }
  }

  async function openDoc(d) {
    const tab = window.open("", "_blank");
    try {
      const link = await getDownloadURL(ref(storage, docs[d.id].storagePath));
      if (tab) tab.location.href = link;
      else window.open(link, "_blank");
    } catch (err) {
      console.error("Open document failed:", err);
      if (tab) tab.close();
      setError("Could not open this document.");
    }
  }

  const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "16px", padding: "18px 20px" };
  const btn = {
    padding: "8px 14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.05)",
    color: "#fff", fontFamily: "Quicksand,sans-serif", fontWeight: 700, fontSize: "12px", cursor: "pointer",
  };

  if (!dealer) return <div style={{ padding: "40px", color: "rgba(255,255,255,0.6)" }}>Loading...</div>;

  return (
    <div style={{ fontFamily: "Quicksand,sans-serif", color: "#fff", padding: "24px 0", maxWidth: "860px" }}>
      <h2 style={{ margin: "0 0 6px", fontSize: "1.4rem" }}>Documents</h2>
      <p style={{ margin: "0 0 20px", color: "rgba(255,255,255,0.55)", fontSize: "13px" }}>
        Upload your business documents. QuickWheels checks them, and your cars become visible to customers once the 3 required documents are verified.
      </p>

      <div
        style={{
          ...card, marginBottom: "18px",
          borderColor: requiredOk ? "rgba(16,185,129,0.4)" : "rgba(245,158,11,0.4)",
          background: requiredOk ? "rgba(16,185,129,0.06)" : "rgba(245,158,11,0.06)",
        }}
      >
        <div style={{ fontWeight: 800, fontSize: "15px", color: requiredOk ? "#10b981" : "#f59e0b" }}>
          {requiredOk ? "Verified: your cars are visible to customers" : "Under verification: your cars are hidden from customers"}
        </div>
        {!requiredOk && (
          <div style={{ marginTop: "6px", fontSize: "13px", color: "rgba(255,255,255,0.7)" }}>
            Still needed: {todo.map((d) => `${d.label} (${STATUS[statusOf(d.id)].label.toLowerCase()})`).join(", ")}.
          </div>
        )}
      </div>

      {error && (
        <div style={{ ...card, marginBottom: "14px", borderColor: "rgba(239,68,68,0.4)", color: "#fca5a5", fontSize: "13px" }}>{error}</div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {DOCS.map((d) => {
          const st = statusOf(d.id);
          const s = STATUS[st] || STATUS.missing;
          const data = docs[d.id];
          const busy = uploading[d.id];
          return (
            <div key={d.id} style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
                <div style={{ minWidth: "220px", flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: "14px" }}>
                    {d.label}{" "}
                    <span style={{ fontSize: "10px", fontWeight: 700, color: d.required ? "#f43f5e" : "rgba(255,255,255,0.4)" }}>
                      {d.required ? "REQUIRED" : "OPTIONAL"}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.5)", marginTop: "2px" }}>{d.desc}</div>
                  {data?.fileName && (
                    <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", marginTop: "6px" }}>{data.fileName}</div>
                  )}
                  {st === "rejected" && data?.rejectionNote && (
                    <div style={{ fontSize: "12px", color: "#fca5a5", marginTop: "6px" }}>Reason: {data.rejectionNote}</div>
                  )}
                </div>
                <span style={{ background: s.bg, color: s.color, fontSize: "11px", fontWeight: 800, padding: "4px 10px", borderRadius: "20px" }}>
                  {s.label}
                </span>
                <div style={{ display: "flex", gap: "8px" }}>
                  {data?.storagePath && (
                    <button type="button" style={btn} onClick={() => openDoc(d)}>View</button>
                  )}
                  {data?.storagePath && (
                    <button
                      type="button"
                      disabled={busy}
                      style={{ ...btn, color: "#fca5a5", borderColor: "rgba(239,68,68,0.3)", opacity: busy ? 0.6 : 1 }}
                      onClick={() => removeDoc(d)}
                    >
                      Delete
                    </button>
                  )}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    style={{ display: "none" }}
                    ref={(el) => { inputs.current[d.id] = el; }}
                    onChange={(e) => handleFile(d, e.target.files && e.target.files[0])}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    style={{ ...btn, background: st === "missing" || st === "rejected" ? "linear-gradient(30deg,#0400ff,#4ce3f7)" : btn.background, opacity: busy ? 0.6 : 1 }}
                    onClick={() => inputs.current[d.id] && inputs.current[d.id].click()}
                  >
                    {busy ? `${progress[d.id] || 0}%` : st === "missing" ? "Upload" : "Replace"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}