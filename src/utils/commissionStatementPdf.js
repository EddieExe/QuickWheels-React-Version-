// src/utils/commissionStatementPdf.js
// The PDF of a monthly commission statement (built by commissionStatement.js). Same look as the receipt PDF (receiptPdf.js).
// Loaded only when someone presses "Download PDF" (dynamic import), so the PDF library stays out of the first page load.
import jsPDF from "jspdf";
import { STATEMENT_CONFIG, groupByDealer, inrText, statementFileName } from "./commissionStatement";

const COLS = [ // x = left edge (mm); right = right edge for numbers
  { label: "Date", x: 14 },
  { label: "Commission no.", x: 34 },
  { label: "Booking", x: 66 },
  { label: "Commission", right: 146 },
  { label: "Status", x: 150 },
  { label: "Paid on / reference", x: 168 },
];
const clip = (s, n) => { const t = String(s == null ? "" : s); return t.length > n ? `${t.slice(0, n - 1)}...` : t; };

export function buildStatementPdf(statement) {
  const doc = new jsPDF();
  const t = statement.totals;
  const groups = groupByDealer(statement);
  const single = groups.length <= 1;
  const dealerTitle = single ? (groups[0] && groups[0].dealerName) || "Dealer" : "All dealers";
  let y = 0;

  const room = (need = 8) => {
    if (y + need > 278) { doc.addPage(); y = 20; tableHead(); }
  };
  const tableHead = () => {
    doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(60, 60, 60);
    COLS.forEach((c) => doc.text(c.label, c.right || c.x, y, c.right ? { align: "right" } : undefined));
    doc.setDrawColor(200, 200, 200); doc.line(14, y + 2, 196, y + 2);
    y += 7;
  };
  const rowLine = (r) => {
    room(7);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.text(r.date, 14, y);
    doc.text(clip(r.commissionNumber, 20), 34, y);
    doc.text(clip(r.bookingId, 22), 66, y);
    doc.text(r.commissionInr !== null ? inrText(r.commissionInr) : `USD ${Number(r.commissionUsd || 0).toFixed(2)}`, 146, y, { align: "right" });
    const c = r.status === "Paid" ? [22, 120, 60] : r.status === "Overdue" ? [200, 60, 60] : [180, 110, 10];
    doc.setTextColor(c[0], c[1], c[2]);
    doc.text(r.status, 150, y);
    doc.setTextColor(60, 60, 60);
    doc.text(clip(r.paidOn ? `${r.paidOn} ${r.reference || ""}` : "", 26), 168, y);
    y += 6;
  };
  const labelValue = (label, value, bold = false) => {
    room(7);
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(10);
    doc.setTextColor(60, 60, 60); doc.text(label, 20, y);
    doc.setTextColor(0, 0, 0); doc.text(value, 190, y, { align: "right" });
    y += 7;
  };

  // header
  doc.setFillColor(4, 0, 255); doc.rect(0, 0, 210, 30, "F");
  doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(20);
  doc.text(STATEMENT_CONFIG.COMPANY_NAME, 20, 18);
  doc.setFontSize(10); doc.text("Commission Statement", 190, 14, { align: "right" }); doc.text(statement.monthLabel, 190, 21, { align: "right" });
  y = 42;

  labelValue("Dealer", dealerTitle, true);
  labelValue("Period", `${statement.monthLabel} (${statement.basisLabel.toLowerCase()}, India time)`);
  labelValue("Generated on", statement.generatedAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
  y += 2;
  doc.setDrawColor(200, 200, 200); doc.line(20, y, 190, y); y += 8;
  labelValue("Bookings", String(t.count));
  labelValue("Total commission", t.commissionInr > 0 || t.noInr === 0 ? inrText(t.commissionInr) : "-", true);
  labelValue("Paid", inrText(t.paidInr));
  labelValue("Still due", `${inrText(t.dueInr)}${t.overdueCount ? `  (${t.overdueCount} overdue: ${inrText(t.overdueInr)})` : ""}`, true);
  if (t.noInr > 0) {
    doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text(`${t.noInr} booking(s) have no rupee amount (not booked in rupees): shown in USD, not included in the INR totals.`, 20, y); y += 6;
  }
  y += 4;

  if (t.count === 0) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(90, 90, 90);
    doc.text("No commissions in this period.", 20, y); y += 8;
  } else {
    tableHead();
    groups.forEach((g) => {
      if (!single) {
        room(14);
        doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(4, 0, 255);
        doc.text(clip(g.dealerName, 60), 14, y); y += 6;
      }
      g.rows.forEach(rowLine);
      if (!single) {
        room(9);
        doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(0, 0, 0);
        doc.text(`Subtotal (${g.totals.count})`, 66, y);
        doc.text(inrText(g.totals.commissionInr), 146, y, { align: "right" });
        y += 9;
      }
    });
    room(12);
    doc.setDrawColor(120, 120, 120); doc.line(14, y - 3, 196, y - 3);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(0, 0, 0);
    doc.text("TOTAL", 66, y + 2);
    doc.text(inrText(t.commissionInr), 146, y + 2, { align: "right" });
    y += 12;
  }

  // notes
  room(26);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
  const note = doc.splitTextToSize(STATEMENT_CONFIG.GST_NOTE, 176);
  doc.text(note, 14, y); y += note.length * 4 + 3;
  doc.text("Computer-generated statement. Commission amounts are in INR where the booking was made in rupees (USD column in the CSV).", 14, y); y += 4;
  doc.text(`For support: ${STATEMENT_CONFIG.SUPPORT_EMAIL}`, 14, y);

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(150, 150, 150);
    doc.text(`Page ${p} of ${pages}`, 196, 290, { align: "right" });
  }
  return doc;
}

export function downloadStatementPdf(statement, dealerLabel) {
  buildStatementPdf(statement).save(statementFileName(statement, "pdf", dealerLabel));
}