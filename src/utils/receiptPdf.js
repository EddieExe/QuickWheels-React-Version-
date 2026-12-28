// src/utils/receiptPdf.js
//
// ONE receipt PDF for the whole app (customer Profile, dealer dashboard, admin). It used to exist as three
// slightly different copies that never showed online payments, refunds, the early-return credit or what a
// cancelled / no-show booking kept. PDF fonts cannot draw the rupee sign, so amounts print the currency
// CODE (for example "INR 3,000.00"); amounts are always in the customer's booking currency.
import jsPDF from "jspdf";

const toDate = (v) => {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  if (typeof v === "object" && typeof v.seconds === "number") return new Date(v.seconds * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

export function buildReceiptDoc(booking) {
  const b = booking || {};
  const doc = new jsPDF();
  const code = b.currency || "USD";
  const fmt = (n) =>
    `${code} ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const paise = (n) => (Number(n) || 0) / 100; // online amounts are saved in paise
  let y = 0;

  const room = (need = 10) => {
    if (y + need > 275) {
      doc.addPage();
      y = 20;
    }
  };
  const heading = (text) => {
    room(18);
    y += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(4, 0, 255);
    doc.text(text, 20, y);
    doc.setDrawColor(200, 200, 200);
    doc.line(20, y + 2, 190, y + 2);
    y += 9;
  };
  const row = (label, value, opts = {}) => {
    if (value === undefined || value === null || value === "") return;
    room(8);
    doc.setFont("helvetica", opts.bold ? "bold" : "normal");
    doc.setFontSize(10);
    doc.setTextColor(60, 60, 60);
    doc.text(String(label), 24, y);
    doc.setTextColor(opts.color ? opts.color[0] : 0, opts.color ? opts.color[1] : 0, opts.color ? opts.color[2] : 0);
    doc.text(String(value), 186, y, { align: "right" });
    y += 7.5;
  };

  // ── header ──
  doc.setFillColor(4, 0, 255);
  doc.rect(0, 0, 210, 30, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("QuickWheels", 20, 18);
  doc.setFontSize(10);
  doc.text("Car Rental Receipt", 150, 18);
  y = 42;

  const created = toDate(b.createdAt);
  row("Booking ID", b.bookingId || b.id);
  row("Date", b.date || (created ? created.toLocaleDateString() : ""));
  row("Status", String(b.status || "").replace(/_/g, " "));
  if (b.userName || b.userEmail) row("Customer", b.userName || b.userEmail);

  heading("Trip");
  row("Vehicle", b.carModel);
  row("Pickup location", b.pickup);
  row("Drop-off location", b.dropoff);
  row("Pickup date", b.pickupDate);
  row("Return date", b.dropoffDate);
  if (b.days) row("Duration", `${b.days} day${b.days === 1 ? "" : "s"}`);

  // ── charges ──
  heading("Charges");
  row("Base rental", fmt(b.totalDisplayed ?? b.total), { bold: true });
  const ec = b.extraCharges && typeof b.extraCharges === "object" ? b.extraCharges : null;
  if (ec) {
    [["Extra mileage", ec.mileage], ["Fuel refill", ec.fuel], ["Damage penalty", ec.damages],
      ["Cleaning fee", ec.cleaning], ["Late return fee", ec.lateReturn], ["Trip extension", ec.extension],
      ["Roadside help", ec.roadside]]
      .forEach(([label, amt]) => { if (Number(amt) > 0) row(label, fmt(amt)); });
    if (Number(ec.earlyReturnCredit) > 0) {
      const d = Number(ec.earlyReturnUnusedDays) || 0;
      row(`Early-return credit${d ? ` (${d} unused day${d === 1 ? "" : "s"})` : ""}`, `- ${fmt(ec.earlyReturnCredit)}`, { color: [22, 120, 60] });
    }
    if (Number(ec.total) > 0) row("Total extra charges", fmt(ec.total), { bold: true });
  }
  // Roadside help the customer accepted (saved on the booking by the server). Roadside prices are always in INR.
  // Once the return bill has been made, the roadside help is already one of the extra charges above: do not print it twice.
  const rs = b.roadsideCharges && Number(b.roadsideCharges.total) > 0 && !(ec && Number(ec.roadside) > 0) ? b.roadsideCharges : null;
  if (rs) {
    const inr = (n) => `INR ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    (Array.isArray(rs.items) ? rs.items : []).forEach((it) => row(`Roadside help: ${it.service || "service"}`, inr(it.amount)));
    row("Total roadside assistance", inr(rs.total), { bold: true });
  }
  if (Number(b.securityDeposit) > 0) row("Security deposit (refundable)", fmt(b.securityDeposit));
  if (b.depositReleased !== undefined && b.depositReleased !== null) row("Deposit returned to customer", fmt(b.depositReleased));
  if (Number(b.depositDeducted) > 0) row("Deducted from deposit", fmt(b.depositDeducted));
  if (Number(b.remainingBalanceDue) > 0) row("Balance beyond the deposit", fmt(b.remainingBalanceDue));
  if (b.finalAmount !== undefined && b.finalAmount !== null) row("Final amount", fmt(b.finalAmount), { bold: true });

  // ── payments and refunds ──
  const op = b.onlinePayment;
  const od = b.onlineDeposit;
  const hasPayments = op || od || b.pickupPaymentReceived;
  if (hasPayments) {
    heading("Payments and refunds");
    if (op && op.status === "paid") {
      row("Rental paid online", fmt(paise(op.amount) || b.totalDisplayed || b.total), { color: [22, 120, 60] });
      row("Payment reference", op.paymentId);
    } else if (b.pickupPaymentReceived) {
      row("Rental paid at pickup", "Yes");
    }
    if (od && od.status === "paid") {
      row("Deposit paid online", fmt(paise(od.amount)), { color: [22, 120, 60] });
      row("Deposit reference", od.paymentId);
    }
    const rf = op && op.refund;
    if (rf) {
      const pct = Number.isFinite(Number(rf.rate)) ? ` (${Math.round(Number(rf.rate) * 100)}%)` : "";
      if (rf.status === "none") row("Refund", "No refund");
      else if (rf.status === "failed") row("Rental refund", "Delayed - being handled by QuickWheels", { color: [200, 60, 60] });
      else row(`Rental refund${pct}`, fmt(rf.amount), { color: [30, 90, 200] });
      // What the dealer kept when a booking was cancelled late or the customer did not show up.
      if (["cancelled", "no_show"].includes(b.status) && Number.isFinite(Number(rf.rate)) && Number(rf.rate) < 1) {
        const kept = (Number(b.totalDisplayed ?? b.total) || 0) * (1 - Number(rf.rate));
        row(b.status === "no_show" ? "No-show penalty kept" : "Cancellation fee kept", fmt(kept));
      }
    }
    if (op && op.earlyRefund && op.earlyRefund.amount) row("Early-return credit refunded", fmt(op.earlyRefund.amount), { color: [30, 90, 200] });
    if (od && od.refund && od.refund.amount) row("Deposit refunded", fmt(od.refund.amount), { color: [30, 90, 200] });
  }

  room(20);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(130, 130, 130);
  doc.text("Computer-generated receipt. All amounts are in the booking currency.", 20, y);
  y += 5;
  doc.text("Thank you for choosing QuickWheels!  For support: quickwheels.support@gmail.com", 20, y);
  return doc;
}

export function downloadBookingReceipt(booking) {
  const doc = buildReceiptDoc(booking);
  doc.save(`Receipt-${(booking && (booking.bookingId || booking.id)) || "booking"}.pdf`);
}