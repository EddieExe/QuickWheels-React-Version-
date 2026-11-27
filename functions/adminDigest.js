/* global module */
// functions/adminDigest.js
// The admin's daily summary (sent every morning at 9:00 India time by adminDailyDigest in index.js).
// Pure logic (no Firebase): it counts what needs attention and writes the one-line text. Tested on its own.
const { ALL_DEALER_DOCS } = require("./dealerVerification");
const { COMMISSION_OVERDUE_DAYS } = require("./commissionSettlement");

const SCHEDULER_STALE_MIN = 45; // the status sweep runs every 15 minutes; older than this means it has stopped
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;
const toMs = (v) => {
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  const d = new Date(v).getTime();
  return Number.isFinite(d) ? d : null;
};

// list = bookings that are in a "stuck-watched" status. A stuck booking is one the status sweep flagged (needsAttention for
// its CURRENT status); level 2 is the serious one. A late return is a return_pending booking the sweep already warned about.
function summarizeBookings(list) {
  const s = { stuck: 0, stuckCritical: 0, lateReturns: 0 };
  for (const b of list || []) {
    const na = b && b.needsAttention;
    if (na && na.status === b.status) {
      s.stuck++;
      if (Number(na.level) >= 2) s.stuckCritical++;
    }
    if (b && b.status === "return_pending" && b.lateReturnNotified) s.lateReturns++;
  }
  return s;
}

// list = dealer records. A document waits for the admin when it was uploaded and is neither verified nor rejected.
function summarizeDealers(list) {
  const s = { dealersWaiting: 0, docsWaiting: 0 };
  for (const d of list || []) {
    const docs = (d && d.documents) || {};
    let n = 0;
    for (const id of ALL_DEALER_DOCS) {
      const x = docs[id];
      if (x && x.status !== "verified" && x.status !== "rejected") n++;
    }
    if (n > 0) { s.dealersWaiting++; s.docsWaiting += n; }
  }
  return s;
}

// list = commission entries not yet settled. Same rule as src/utils/commissionStatus.js: live = dealer owes QuickWheels,
// overdue = open for COMMISSION_OVERDUE_DAYS or more days (counted from finalizedAt, else createdAt).
function summarizeCommissions(list, nowMs) {
  const s = { overdue: 0, overdueDealers: 0, overdueInr: 0, overdueNoInr: 0 };
  const dealers = new Set();
  for (const c of list || []) {
    if (!c || !c.settlementStatus || c.settlementStatus === "void" || c.settlementStatus === "settled" || c.direction !== "dealer_owes_platform") continue;
    const since = toMs(c.finalizedAt) || toMs(c.createdAt);
    if (since === null || Math.floor((nowMs - since) / 86400000) < COMMISSION_OVERDUE_DAYS) continue;
    s.overdue++;
    if (c.dealerId) dealers.add(c.dealerId);
    const inr = Number(c.settlementAmountInr);
    if (c.settlementAmountInr != null && Number.isFinite(inr) && inr > 0) s.overdueInr += inr; else s.overdueNoInr++;
  }
  s.overdueDealers = dealers.size;
  s.overdueInr = Math.round(s.overdueInr * 100) / 100;
  return s;
}

// logs = system_logs of the last 24 hours ({ level }); scheduler = { lastRunAtMs, failures } or null
function summarizeHealth(logs, scheduler, nowMs) {
  const h = { errors: 0, warnings: 0, schedulerAgeMin: null, schedulerStale: false, schedulerFailures: 0 };
  for (const l of logs || []) {
    if (l && l.level === "error") h.errors++;
    else if (l && l.level === "warn") h.warnings++;
  }
  if (scheduler && scheduler.lastRunAtMs) {
    h.schedulerAgeMin = Math.max(0, Math.round((nowMs - scheduler.lastRunAtMs) / 60000));
    h.schedulerStale = h.schedulerAgeMin > SCHEDULER_STALE_MIN;
    h.schedulerFailures = Number(scheduler.failures) || 0;
  } else {
    h.schedulerStale = true; // never ran, or no record
  }
  return h;
}

const inrText = (n) => `\u20B9${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

// c = { pendingApprovals, bookings, dealers, commissions, health } (the summaries above). Returns { title, message, allClear, counts, accent }.
function buildDigest(c) {
  const parts = [];
  if (c.dealers.docsWaiting) parts.push(`${plural(c.dealers.docsWaiting, "document")} waiting`);
  if (c.pendingApprovals) parts.push(`${plural(c.pendingApprovals, "approval")} pending`);
  if (c.commissions.overdue) {
    const amt = c.commissions.overdueInr > 0 ? ` (${inrText(c.commissions.overdueInr)})` : "";
    parts.push(`${plural(c.commissions.overdue, "overdue commission")}${c.commissions.overdueDealers ? ` from ${plural(c.commissions.overdueDealers, "dealer")}` : ""}${amt}`);
  }
  if (c.bookings.lateReturns) parts.push(`${plural(c.bookings.lateReturns, "late return")}`);
  if (c.bookings.stuck) parts.push(`${plural(c.bookings.stuck, "stuck booking")}${c.bookings.stuckCritical ? ` (${c.bookings.stuckCritical} serious)` : ""}`);

  const h = c.health;
  const sysProblem = h.errors > 0 || h.schedulerStale || h.schedulerFailures > 0;
  let system = "System OK";
  if (h.schedulerStale) system = h.schedulerAgeMin === null ? "System: scheduler has no record" : `System: scheduler last ran ${h.schedulerAgeMin} min ago`;
  else if (h.errors > 0) system = `System: ${plural(h.errors, "error")}${h.warnings ? `, ${plural(h.warnings, "warning")}` : ""} in 24h`;
  else if (h.schedulerFailures > 0) system = `System: ${plural(h.schedulerFailures, "booking")} failed in the last sweep`;
  else if (h.warnings > 0) system = `System OK (${plural(h.warnings, "warning")} in 24h)`;

  const allClear = parts.length === 0 && !sysProblem;
  const message = parts.length === 0 ? `All clear: nothing needs your attention. ${system}.` : `${parts.join(" \u00B7 ")} \u00B7 ${system}`;
  return {
    title: allClear ? "Daily summary: all clear" : "Daily summary",
    message,
    allClear,
    accent: allClear ? "#22c55e" : sysProblem ? "#ef4444" : "#f59e0b",
    counts: {
      docsWaiting: c.dealers.docsWaiting, pendingApprovals: c.pendingApprovals, overdueCommissions: c.commissions.overdue,
      lateReturns: c.bookings.lateReturns, stuck: c.bookings.stuck, errors: h.errors, warnings: h.warnings,
    },
  };
}

module.exports = { summarizeBookings, summarizeDealers, summarizeCommissions, summarizeHealth, buildDigest, SCHEDULER_STALE_MIN };