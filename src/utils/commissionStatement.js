// src/utils/commissionStatement.js
// The MONTHLY COMMISSION STATEMENT for accounting: what a dealer owes QuickWheels for one month, as rows + totals, and as a CSV.
// Pure logic (no React, no Firebase, no PDF library), so it is tested on its own. The PDF is in commissionStatementPdf.js.
//
// FLEXIBLE ON PURPOSE (so a change is one line, not a rewrite):
//   * which month a commission belongs to   -> BASES  (completed month, paid month; add another by adding one entry)
//   * what each CSV column shows            -> CSV_COLUMNS
//   * the words printed about GST etc.      -> STATEMENT_CONFIG
// Months are always counted in INDIA time (IST), so a commission completed at 11 pm on 30 Nov belongs to November.
import { isLiveEntry, isSettled, isOverdue, toDateLoose } from "./commissionStatus";

export const STATEMENT_CONFIG = {
  COMPANY_NAME: "QuickWheels",
  SUPPORT_EMAIL: "quickwheels.support@gmail.com",
  // QuickWheels is not registered for GST yet (see GST_REGISTERED in paymentConfig.js), so no GST is charged on the commission.
  // When it registers, change this text (check the wording with an accountant). Both the PDF and the screen follow.
  GST_NOTE: "QuickWheels is not registered for GST yet, so no GST is charged on the commission. Amounts are shown exactly as recorded on each booking.",
  CURRENCY_CODE: "INR", // PDF fonts cannot draw the rupee sign, so the code is printed instead
};

const IST_MS = 330 * 60000;
const two = (n) => String(n).padStart(2, "0");

/** "2026-11" for a Date, in India time. */
export function monthKeyOf(date) {
  const d = new Date(date.getTime() + IST_MS);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`;
}
/** "2026-11-30" for a Date, in India time. */
export function dayOf(date) {
  const d = new Date(date.getTime() + IST_MS);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
}
/** "November 2026" */
export function monthLabel(key) {
  const [y, m] = String(key).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

// Which date decides the month of a commission entry. Add a basis here and it appears in the screens.
export const BASES = {
  due: { label: "Month completed", dateOf: (c) => toDateLoose(c.finalizedAt) || toDateLoose(c.createdAt) }, // same date the Commission screen counts days from
  paid: { label: "Month paid", dateOf: (c) => (isSettled(c) ? toDateLoose(c.settlement && c.settlement.paidAt) || toDateLoose(c.settledAt) : null) },
};

const METHOD_LABEL = { razorpay: "Razorpay", upi: "UPI", bank_transfer: "Bank transfer", cash: "Cash" };

/** The months (newest first) that have at least one commission, for the month picker. */
export function availableMonths(entries, basis = "due") {
  const b = BASES[basis] || BASES.due;
  const set = new Set();
  for (const c of entries || []) {
    if (!isLiveEntry(c)) continue;
    const d = b.dateOf(c);
    if (d) set.add(monthKeyOf(d));
  }
  return [...set].sort().reverse();
}

const num = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * entries     = commission documents (one dealer, or all dealers for the admin)
 * month       = "YYYY-MM" (India time)
 * basis       = key of BASES
 * dealerId    = only this dealer (null = all)
 * dealerNames = { [dealerId]: "Business name" }
 * Returns { month, monthLabel, basis, basisLabel, dealerId, generatedAt, rows, totals }.
 */
export function buildStatement(entries, { month, basis = "due", dealerId = null, dealerNames = {}, nowMs = Date.now() } = {}) {
  const b = BASES[basis] || BASES.due;
  const rows = [];
  for (const c of entries || []) {
    if (!isLiveEntry(c)) continue;
    if (dealerId && c.dealerId !== dealerId) continue;
    const d = b.dateOf(c);
    if (!d || monthKeyOf(d) !== month) continue;
    const paid = isSettled(c);
    const paidAt = paid ? toDateLoose(c.settlement && c.settlement.paidAt) || toDateLoose(c.settledAt) : null;
    const inr = num(c.settlementAmountInr);
    rows.push({
      id: c.id || "",
      dealerId: c.dealerId || "",
      dealerName: dealerNames[c.dealerId] || "",
      commissionNumber: c.commissionNumber || "",
      bookingId: c.bookingId || c.bookingDocId || "",
      date: dayOf(d),
      dateMs: d.getTime(),
      grossUsd: num(c.grossAmount),
      ratePct: num(c.commissionRate) === null ? null : round2(num(c.commissionRate) * 100),
      commissionInr: inr !== null && inr > 0 ? round2(inr) : null,
      commissionUsd: num(c.settlementAmount) !== null ? round2(c.settlementAmount) : num(c.commissionAmount) !== null ? round2(c.commissionAmount) : null,
      status: paid ? "Paid" : isOverdue(c, nowMs) ? "Overdue" : "Due",
      paidOn: paidAt ? dayOf(paidAt) : "",
      method: paid ? METHOD_LABEL[c.settlement && c.settlement.method] || (c.settlement && c.settlement.method) || "" : "",
      reference: paid ? (c.settlement && c.settlement.reference) || "" : "",
    });
  }
  rows.sort((x, y) => x.dateMs - y.dateMs || String(x.commissionNumber).localeCompare(String(y.commissionNumber)));

  const t = { count: rows.length, commissionInr: 0, commissionUsd: 0, grossUsd: 0, paidInr: 0, paidUsd: 0, dueInr: 0, dueUsd: 0, overdueInr: 0, overdueCount: 0, paidCount: 0, dueCount: 0, noInr: 0 };
  for (const r of rows) {
    t.grossUsd += r.grossUsd || 0;
    t.commissionUsd += r.commissionUsd || 0;
    if (r.commissionInr === null) t.noInr++; else t.commissionInr += r.commissionInr;
    if (r.status === "Paid") { t.paidCount++; t.paidUsd += r.commissionUsd || 0; t.paidInr += r.commissionInr || 0; }
    else { t.dueCount++; t.dueUsd += r.commissionUsd || 0; t.dueInr += r.commissionInr || 0; if (r.status === "Overdue") { t.overdueCount++; t.overdueInr += r.commissionInr || 0; } }
  }
  for (const k of ["commissionInr", "commissionUsd", "grossUsd", "paidInr", "paidUsd", "dueInr", "dueUsd", "overdueInr"]) t[k] = round2(t[k]);

  return { month, monthLabel: monthLabel(month), basis, basisLabel: b.label, dealerId: dealerId || null, generatedAt: new Date(nowMs), rows, totals: t };
}

/** Rows grouped per dealer (admin "all dealers"), with a subtotal for each. */
export function groupByDealer(statement) {
  const map = new Map();
  for (const r of statement.rows) {
    const key = r.dealerId || "unknown";
    if (!map.has(key)) map.set(key, { dealerId: r.dealerId, dealerName: r.dealerName || r.dealerId || "Dealer", rows: [] });
    map.get(key).rows.push(r);
  }
  return [...map.values()].map((g) => ({ ...g, totals: sumRows(g.rows) }));
}
export function sumRows(rows) {
  const t = { count: rows.length, commissionInr: 0, commissionUsd: 0, paidInr: 0, dueInr: 0 };
  for (const r of rows) {
    t.commissionInr += r.commissionInr || 0;
    t.commissionUsd += r.commissionUsd || 0;
    if (r.status === "Paid") t.paidInr += r.commissionInr || 0; else t.dueInr += r.commissionInr || 0;
  }
  for (const k of ["commissionInr", "commissionUsd", "paidInr", "dueInr"]) t[k] = round2(t[k]);
  return t;
}

// ── CSV ──
// Each column: label + a function that gives the cell. Text cells are quoted and protected against spreadsheet formulas
// (a value starting with = + - @ would otherwise run as a formula in Excel); number cells are plain numbers with 2 decimals.
export const CSV_COLUMNS = [
  { label: "Dealer", get: (r) => r.dealerName || r.dealerId },
  { label: "Commission no.", get: (r) => r.commissionNumber },
  { label: "Booking ID", get: (r) => r.bookingId },
  { label: "Date (India time)", get: (r) => r.date },
  { label: "Booking amount (USD)", get: (r) => r.grossUsd, number: true },
  { label: "Commission rate (%)", get: (r) => r.ratePct, number: true },
  { label: "Commission (INR)", get: (r) => r.commissionInr, number: true },
  { label: "Commission (USD)", get: (r) => r.commissionUsd, number: true },
  { label: "Status", get: (r) => r.status },
  { label: "Paid on", get: (r) => r.paidOn },
  { label: "Payment method", get: (r) => r.method },
  { label: "Payment reference", get: (r) => r.reference },
];

function cell(value, isNumber) {
  if (value === null || value === undefined || value === "") return "";
  if (isNumber) return Number.isFinite(Number(value)) ? Number(value).toFixed(2) : "";
  let s = String(value).replace(/[\r\n]+/g, " ");
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`; // never let a cell run as a formula
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(statement) {
  const lines = [];
  lines.push(CSV_COLUMNS.map((c) => cell(c.label)).join(","));
  for (const r of statement.rows) lines.push(CSV_COLUMNS.map((c) => cell(c.get(r), c.number)).join(","));
  const t = statement.totals;
  const blank = CSV_COLUMNS.map(() => "");
  const idx = (label) => CSV_COLUMNS.findIndex((c) => c.label === label);
  const total = (name, inr, usd) => {
    const row = [...blank];
    row[0] = cell(name);
    row[idx("Commission (INR)")] = cell(inr, true);
    row[idx("Commission (USD)")] = cell(usd, true);
    lines.push(row.join(","));
  };
  lines.push(blank.join(","));
  total("TOTAL", t.commissionInr, t.commissionUsd);
  total("PAID", t.paidInr, t.paidUsd);
  total("STILL DUE", t.dueInr, t.dueUsd);
  if (t.noInr > 0) lines.push([cell(`Note: ${t.noInr} booking(s) have no rupee amount (not booked in rupees); they are in the USD column only.`), ...blank.slice(1)].join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`; // BOM so Excel reads UTF-8 correctly
}

export function statementFileName(statement, ext, dealerLabel) {
  const who = String(dealerLabel || (statement.dealerId ? statement.dealerId : "all-dealers")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "all-dealers";
  return `${STATEMENT_CONFIG.COMPANY_NAME}-commission-statement-${statement.month}-${who}.${ext}`;
}

/** Browser only: saves the CSV. */
export function downloadStatementCsv(statement, dealerLabel) {
  const blob = new Blob([toCsv(statement)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = statementFileName(statement, "csv", dealerLabel);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const inrText = (n) => `${STATEMENT_CONFIG.CURRENCY_CODE} ${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;