// src/utils/systemHealth.js
// Turns REAL records (the server's "I ran" heartbeats, system_logs, email_logs) into the System Monitor numbers.
// Pure logic: no React, no Firebase. Every number on the panel comes from here, nothing is made up.
export const SCHEDULER_EVERY_MIN = 15; // statusScheduler runs every 15 minutes
export const DEALER_SYNC_EVERY_MIN = 60; // the dealer verification sync runs every hour

const GREEN = "#22c55e", AMBER = "#f59e0b", RED = "#ef4444", GREY = "#94a3b8", BLUE = "#06b6d4", PURPLE = "#6366f1";

export function toMs(v) {
  if (!v) return null;
  if (typeof v === "number") return v;
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

export function agoText(ms, now) {
  if (ms == null) return "never";
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min ago`;
  return `${Math.floor(h / 24)} days ago`;
}

// How healthy a repeating server job looks, from its last heartbeat.
export function jobState(lastRunMs, everyMin, now) {
  if (lastRunMs == null) return { key: "unknown", label: "No run recorded yet", color: GREY, minutes: null };
  const minutes = (now - lastRunMs) / 60000;
  if (minutes <= everyMin * 1.5) return { key: "ok", label: "Running", color: GREEN, minutes };
  if (minutes <= everyMin * 3) return { key: "late", label: "Delayed", color: AMBER, minutes };
  return { key: "down", label: "Not running", color: RED, minutes };
}

function emailState(sent, failed) {
  const total = sent + failed;
  if (total === 0) return { label: "No emails in 24h", color: GREY, neutralOk: true }; // nothing to judge, and nothing wrong
  const rate = failed / total;
  if (failed === 0) return { label: "Operational", color: GREEN };
  if (rate < 0.2) return { label: "Degraded", color: AMBER };
  return { label: "Failing", color: RED };
}

// input: { now, scheduler, dealerSync, logs: [{level, timestamp}], emailLogs: [{success, sentAt}], dbState }
//   dbState: "checking" | "ok" | "denied" | "error"
export function computeHealth({ now, scheduler, dealerSync, logs = [], emailLogs = [], dbState = "checking" }) {
  const dayAgo = now - 24 * 3600 * 1000;
  const recentLogs = logs.filter((l) => (toMs(l.timestamp) || 0) >= dayAgo);
  const errors = recentLogs.filter((l) => l.level === "error").length;
  const warnings = recentLogs.filter((l) => l.level === "warn").length;
  const recentEmails = emailLogs.filter((e) => (toMs(e.sentAt) || 0) >= dayAgo);
  const sent = recentEmails.filter((e) => e.success).length;
  const failed = recentEmails.length - sent;

  const schedMs = scheduler ? toMs(scheduler.lastRunAt) : null;
  const syncMs = dealerSync ? toMs(dealerSync.lastRunAt) : null;
  const sched = jobState(schedMs, SCHEDULER_EVERY_MIN, now);
  const sync = jobState(syncMs, DEALER_SYNC_EVERY_MIN, now);
  const mail = emailState(sent, failed);
  const db =
    dbState === "ok" ? { label: "Operational", color: GREEN }
    : dbState === "checking" ? { label: "Checking…", color: GREY }
    : dbState === "denied" ? { label: "No access (check rules)", color: AMBER }
    : { label: "Unreachable", color: RED };

  const services = [
    { label: "Database", status: db.label, color: db.color },
    { label: "Server scheduler", status: sched.label, color: sched.color },
    { label: "Email Service", status: mail.label, color: mail.color, neutralOk: !!mail.neutralOk },
    { label: "Dealer verification sync", status: sync.label, color: sync.color },
  ];
  const telemetry = [
    { label: "Errors (24h)", value: String(errors), color: errors ? RED : GREEN },
    { label: "Warnings (24h)", value: String(warnings), color: warnings ? AMBER : GREEN },
    { label: "Emails sent / failed (24h)", value: `${sent} / ${failed}`, color: failed ? AMBER : BLUE },
    { label: "Last scheduler sweep", value: agoText(schedMs, now), color: PURPLE },
  ];
  const checked = scheduler && Number.isFinite(Number(scheduler.bookingsChecked)) ? Number(scheduler.bookingsChecked) : null;
  const problems = scheduler && Number.isFinite(Number(scheduler.failures)) ? Number(scheduler.failures) : 0;
  const freshness = sched.minutes == null ? 0 : Math.max(0, Math.min(100, Math.round(100 - (sched.minutes / (SCHEDULER_EVERY_MIN * 3)) * 100)));
  const schedulerCard = {
    headline: sched.label, color: sched.color, lastRun: agoText(schedMs, now), freshness,
    summary: checked == null ? "No sweep recorded yet. The server writes one after each run (every 15 minutes)."
      : `Every ${SCHEDULER_EVERY_MIN} minutes: the last sweep checked ${checked} booking${checked === 1 ? "" : "s"}${problems ? ` and had ${problems} problem${problems === 1 ? "" : "s"} (see the logs)` : " with no problems"}.`,
    problems,
  };
  // "No emails in 24h" is not a problem; an unknown scheduler or a database that is still being checked is not "all good".
  const allGood = services.every((s) => s.color === GREEN || s.neutralOk);
  return { services, telemetry, schedulerCard, allGood };
}