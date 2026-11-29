/* global module */
// functions/commissionReminders.js
// Automatic reminders to dealers for commission they still owe QuickWheels. Pure logic (no Firebase), tested on its own.
// Schedule per commission entry, counted in days since it became due (finalizedAt, else createdAt; same as the Commission screen):
//   day 5  = "due soon"  (it becomes overdue on day 7)
//   day 7  = "overdue"
//   then every 7 days (day 14, 21, 28 ...)
// Each entry remembers the last stage it was reminded at (reminderStage), so a missed day still sends the reminder once, and nothing is
// ever sent twice. One notice per dealer per run (not one per booking).
const { COMMISSION_OVERDUE_DAYS } = require("./commissionSettlement");

const FIRST_REMINDER_DAY = 5;
const toMs = (v) => {
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
  const d = new Date(v).getTime();
  return Number.isFinite(d) ? d : null;
};

// stage -1 = no reminder yet, 0 = due soon (day 5), 1 = overdue (day 7), 2 = day 14, 3 = day 21 ...
function stageFor(days) {
  if (days < FIRST_REMINDER_DAY) return -1;
  if (days < COMMISSION_OVERDUE_DAYS) return 0;
  return 1 + Math.floor((days - COMMISSION_OVERDUE_DAYS) / 7);
}

// entries = [{ id, data }] of commissions not settled. Returns { [dealerId]: plan }.
function planReminders(entries, nowMs) {
  const plans = {};
  for (const { id, data: c } of entries || []) {
    if (!c || !c.dealerId || !c.settlementStatus || c.settlementStatus === "void" || c.settlementStatus === "settled" || c.direction !== "dealer_owes_platform") continue;
    const since = toMs(c.finalizedAt) || toMs(c.createdAt);
    if (since === null) continue;
    const days = Math.floor((nowMs - since) / 86400000);
    const stage = stageFor(days);
    const last = Number.isInteger(c.reminderStage) ? c.reminderStage : -1;
    if (stage < 0 || stage <= last) continue; // too early, or already reminded at this stage
    const p = (plans[c.dealerId] = plans[c.dealerId] || { dealerId: c.dealerId, count: 0, overdue: 0, dueSoon: 0, totalInr: 0, oldestDays: 0, minDaysLeft: null, firstId: id, updates: [] });
    p.count++;
    if (days >= COMMISSION_OVERDUE_DAYS) p.overdue++;
    else {
      p.dueSoon++;
      const left = COMMISSION_OVERDUE_DAYS - days;
      p.minDaysLeft = p.minDaysLeft === null ? left : Math.min(p.minDaysLeft, left);
    }
    const inr = Number(c.settlementAmountInr);
    if (c.settlementAmountInr != null && Number.isFinite(inr) && inr > 0) p.totalInr += inr;
    p.oldestDays = Math.max(p.oldestDays, days);
    p.updates.push({ id, stage });
  }
  for (const p of Object.values(plans)) p.totalInr = Math.round(p.totalInr * 100) / 100;
  return plans;
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const inrText = (n) => `\u20B9${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

function buildReminderNotice(p) {
  const amount = p.totalInr > 0 ? ` (${inrText(p.totalInr)})` : "";
  if (p.overdue > 0) {
    const more = p.dueSoon > 0 ? `, and ${plural(p.dueSoon, "more booking")} due soon` : "";
    return {
      type: "commission_due", title: "Commission overdue", color: "#ef4444", priority: "high",
      message: `Commission for ${plural(p.overdue, "booking")}${amount} is overdue (the oldest is ${p.oldestDays} days old)${more}. Please pay it from the Commission tab.`,
    };
  }
  const left = p.minDaysLeft === 1 ? "tomorrow" : `in ${p.minDaysLeft} days`;
  return {
    type: "commission_due", title: "Commission due soon", color: "#f59e0b", priority: "high",
    message: `Commission for ${plural(p.dueSoon, "booking")}${amount} becomes overdue ${left}. You can pay it now from the Commission tab.`,
  };
}

module.exports = { stageFor, planReminders, buildReminderNotice, FIRST_REMINDER_DAY };