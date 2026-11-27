// src/components/shared/PaymentReceipts.jsx
//
// Every payment (and refund) on a booking has a saved receipt, written by the server.
// This shows them to whoever is looking and lets them download each one as a PDF.
//   customer: <PaymentReceipts bookingId={id} role="customer" uid={userId} />
//   dealer:   <PaymentReceipts bookingId={id} role="dealer" dealerId={dealerId} />
//   admin:    <PaymentReceipts bookingId={id} role="admin" />
// (the filters match what the security rules allow each role to read)
import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import jsPDF from "jspdf";
import { db } from "../../firebase";

const toDate = (v) => {
  if (!v) return new Date();
  if (typeof v.toDate === "function") return v.toDate();
  const d = new Date(v);
  return isNaN(d.getTime()) ? new Date() : d;
};

export function downloadReceiptPdf(r) {
  const doc = new jsPDF();
  const money = `${r.currency || "INR"} ${Number(r.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  doc.setFontSize(20);
  doc.text("QuickWheels", 14, 20);
  doc.setFontSize(13);
  doc.text(r.direction === "out" ? "Refund Receipt" : "Payment Receipt", 14, 29);
  doc.setDrawColor(200);
  doc.line(14, 33, 196, 33);
  const rows = [
    ["Receipt no.", r.receiptNo],
    ["Date", toDate(r.createdAt).toLocaleString()],
    ["Booking", r.bookingId],
    ["Customer", r.userName || r.userEmail],
    ["Vehicle", r.carModel],
    ["Description", r.label],
    ["Method", r.method],
    ["Reference", r.reference],
    [r.direction === "out" ? "Amount refunded" : "Amount paid", money],
  ].filter(([, v]) => v);
  doc.setFontSize(11);
  let y = 44;
  rows.forEach(([k, v]) => {
    doc.setTextColor(120);
    doc.text(String(k), 14, y);
    doc.setTextColor(20);
    doc.text(String(v), 70, y);
    y += 9;
  });
  doc.setTextColor(120);
  doc.setFontSize(9);
  doc.text("This is a computer-generated receipt.", 14, y + 8);
  doc.save(`${r.receiptNo || "receipt"}.pdf`);
}

export default function PaymentReceipts({ bookingId, role, uid, dealerId }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!bookingId) return undefined;
    const filters = [where("bookingDocId", "==", bookingId)];
    if (role === "customer") {
      if (!uid) return undefined;
      filters.push(where("userId", "==", uid));
    } else if (role === "dealer") {
      if (!dealerId) return undefined;
      filters.push(where("dealerId", "==", dealerId));
    }
    return onSnapshot(
      query(collection(db, "receipts"), ...filters),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => toDate(a.createdAt) - toDate(b.createdAt));
        setItems(list);
      },
      (err) => console.error("receipts listener:", err),
    );
  }, [bookingId, role, uid, dealerId]);

  if (items.length === 0) return null;

  return (
    <div style={{ flexBasis: open ? "100%" : "auto", marginBottom: "10px" }} onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{ padding: "7px 14px", borderRadius: "8px", border: "1px solid rgba(76,227,247,.3)", background: "rgba(76,227,247,.08)", color: "#4ce3f7", fontSize: "11px", fontWeight: "700", cursor: "pointer" }}
      >
        Payment receipts ({items.length}) {open ? "▲" : "▼"}
      </button>
      {open && (
        <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
          {items.map((r) => (
            <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "8px 12px", borderRadius: "10px", background: "rgba(255,255,255,.03)", border: "1px solid rgba(255,255,255,.07)" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: "#fff", fontSize: "12px", fontWeight: "700" }}>{r.label}</div>
                <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "10px" }}>
                  {r.receiptNo} · {toDate(r.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ color: r.direction === "out" ? "#3b82f6" : "#22c55e", fontSize: "13px", fontWeight: "800" }}>
                  {r.direction === "out" ? "-" : ""}
                  {r.currencySymbol || "₹"}
                  {Number(r.amount || 0).toLocaleString("en-IN")}
                </span>
                <button
                  onClick={() => downloadReceiptPdf(r)}
                  style={{ padding: "5px 10px", borderRadius: "7px", border: "1px solid rgba(168,85,247,.35)", background: "rgba(168,85,247,.1)", color: "#a855f7", fontSize: "10px", fontWeight: "700", cursor: "pointer" }}
                >
                  Download PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}