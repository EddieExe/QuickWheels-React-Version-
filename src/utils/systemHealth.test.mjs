import assert from "assert";
import { computeHealth, jobState, agoText, toMs } from "./systemHealth.js";
const NOW = Date.UTC(2026, 10, 1, 12, 0, 0);
const min = (m) => NOW - m * 60000;
const ts = (ms) => ({ toDate: () => new Date(ms) });
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
t("job state from the last heartbeat", () => {
  assert.equal(jobState(min(5), 15, NOW).key, "ok");
  assert.equal(jobState(min(22), 15, NOW).key, "ok");   // up to 1.5 x the schedule is normal
  assert.equal(jobState(min(30), 15, NOW).key, "late");
  assert.equal(jobState(min(46), 15, NOW).key, "down");
  assert.equal(jobState(null, 15, NOW).key, "unknown");
  assert.equal(jobState(min(80), 60, NOW).key, "ok");
});
t("time text", () => { assert.equal(agoText(null, NOW), "never"); assert.equal(agoText(min(0), NOW), "just now"); assert.equal(agoText(min(7), NOW), "7 min ago"); assert.equal(agoText(min(130), NOW), "2 h 10 min ago"); assert.equal(agoText(min(60 * 72), NOW), "3 days ago"); });
t("everything fine: all green, real counts, no made-up numbers", () => {
  const h = computeHealth({ now: NOW, dbState: "ok", scheduler: { lastRunAt: ts(min(4)), bookingsChecked: 14, failures: 0 }, dealerSync: { lastRunAt: ts(min(20)) },
    logs: [{ level: "info", timestamp: ts(min(10)) }], emailLogs: Array.from({ length: 76 }, () => ({ success: true, sentAt: ts(min(100)) })) });
  assert.ok(h.allGood);
  assert.deepEqual(h.services.map((s) => s.status), ["Operational", "Running", "Operational", "Running"]);
  assert.deepEqual(h.telemetry.map((x) => x.value), ["0", "0", "76 / 0", "4 min ago"]);
  assert.match(h.schedulerCard.summary, /checked 14 bookings with no problems/);
  assert.ok(h.schedulerCard.freshness > 85);
});
t("old records are ignored (only the last 24 hours count)", () => {
  const h = computeHealth({ now: NOW, dbState: "ok", scheduler: null, dealerSync: null,
    logs: [{ level: "error", timestamp: ts(min(60 * 30)) }, { level: "error", timestamp: ts(min(60 * 2)) }, { level: "warn", timestamp: ts(min(5)) }],
    emailLogs: [{ success: false, sentAt: ts(min(60 * 40)) }, { success: true, sentAt: ts(min(30)) }] });
  assert.deepEqual(h.telemetry.map((x) => x.value).slice(0, 3), ["1", "1", "1 / 0"]);
});
t("email service: degraded when some fail, failing when many fail, neutral when none", () => {
  const mk = (ok, bad) => computeHealth({ now: NOW, dbState: "ok", emailLogs: [...Array(ok).fill({ success: true, sentAt: ts(min(5)) }), ...Array(bad).fill({ success: false, sentAt: ts(min(5)) })] }).services[2];
  assert.equal(mk(80, 0).status, "Operational"); assert.equal(mk(80, 4).status, "Degraded"); assert.equal(mk(5, 5).status, "Failing"); assert.equal(mk(0, 0).status, "No emails in 24h");
});
t("scheduler stopped: shows Not running in red, never 'all good'", () => {
  const h = computeHealth({ now: NOW, dbState: "ok", scheduler: { lastRunAt: ts(min(200)), bookingsChecked: 3, failures: 2 }, dealerSync: { lastRunAt: ts(min(30)) } });
  assert.equal(h.services[1].status, "Not running"); assert.equal(h.services[1].color, "#ef4444"); assert.equal(h.allGood, false);
  assert.equal(h.schedulerCard.freshness, 0); assert.match(h.schedulerCard.summary, /2 problems/);
});
t("no heartbeat yet (fresh deploy): says so honestly", () => {
  const h = computeHealth({ now: NOW, dbState: "ok", scheduler: null, dealerSync: null });
  assert.equal(h.services[1].status, "No run recorded yet"); assert.match(h.schedulerCard.summary, /No sweep recorded yet/); assert.equal(h.telemetry[3].value, "never");
});
t("database states", () => {
  const s = (dbState) => computeHealth({ now: NOW, dbState }).services[0];
  assert.equal(s("ok").status, "Operational"); assert.equal(s("checking").status, "Checking…"); assert.match(s("denied").status, /No access/); assert.equal(s("error").status, "Unreachable");
});
t("quiet day (no emails at all) with everything else fine is NOT 'needs attention'", () => {
  const h = computeHealth({ now: NOW, dbState: "ok", scheduler: { lastRunAt: ts(min(3)), bookingsChecked: 0, failures: 0 }, dealerSync: { lastRunAt: ts(min(10)) }, logs: [], emailLogs: [] });
  assert.equal(h.services[2].status, "No emails in 24h"); assert.equal(h.allGood, true);
  assert.equal(computeHealth({ now: NOW, dbState: "ok", scheduler: null, dealerSync: { lastRunAt: ts(min(10)) } }).allGood, false); // scheduler never reported
  assert.equal(computeHealth({ now: NOW, dbState: "checking", scheduler: { lastRunAt: ts(min(3)) }, dealerSync: { lastRunAt: ts(min(10)) } }).allGood, false);
  assert.equal(computeHealth({ now: NOW, dbState: "ok", scheduler: { lastRunAt: ts(min(3)) }, dealerSync: { lastRunAt: ts(min(10)) }, emailLogs: [{ success: false, sentAt: ts(min(5)) }, { success: true, sentAt: ts(min(5)) }] }).allGood, false); // failing emails
});
t("timestamp helpers", () => { assert.equal(toMs({ seconds: 10 }), 10000); assert.equal(toMs(5), 5); assert.equal(toMs(null), null); assert.equal(toMs(ts(7)), 7); });
console.log(`ALL ${n} HEALTH TESTS PASSED`);
