import assert from "assert";
import { tagFor, summarize, canPay, cannotPayOnline, needsRepair, isLiveEntry, isDue, payBatch, amountText, inrOf, rupees, MAX_PAY_BATCH, COMMISSION_OVERDUE_DAYS } from "./commissionStatus.js";
const NOW = Date.UTC(2026, 9, 28);
const ago = (d) => ({ seconds: (NOW - d * 86400000) / 1000 });
const mk = (o) => ({ settlementStatus: "due", direction: "dealer_owes_platform", settlementAmount: 10, settlementAmountInr: 830, finalizedAt: ago(1), ...o });
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
t("old, void and wrong-model entries show nothing", () => {
  assert.equal(tagFor({ status: "pending" }, "$1", NOW), null);
  assert.equal(tagFor(mk({ settlementStatus: "void" }), "$1", NOW), null);
  assert.equal(tagFor(mk({ direction: "platform_owes_dealer" }), "$1", NOW), null);
  assert.equal(isLiveEntry(null), false);
});
t("due / overdue at 7 days / settled", () => {
  assert.equal(tagFor(mk({}), "$1", NOW).key, "due");
  assert.equal(tagFor(mk({ finalizedAt: ago(6) }), "$1", NOW).key, "due");
  assert.equal(tagFor(mk({ finalizedAt: ago(7) }), "$1", NOW).key, "overdue");
  assert.match(tagFor(mk({ finalizedAt: ago(9) }), "$1", NOW).label, /9 days/);
  const s = tagFor(mk({ settlementStatus: "settled", settlement: { reference: "pay_AbC123" } }), "$1", NOW);
  assert.equal(s.key, "settled"); assert.match(s.label, /pay_AbC123/);
});
t("the old 'awaiting confirmation' entries count as still due and can be paid", () => {
  const c = mk({ settlementStatus: "awaiting_confirmation", status: "pending" });
  assert.equal(isDue(c), true); assert.equal(tagFor(c, "$1", NOW).key, "due"); assert.equal(canPay(c), true); assert.equal(needsRepair(c), true);
});
t("amount shown is the rupee amount that will be charged", () => {
  assert.equal(amountText(mk({}), "$10"), "₹830.00");
  assert.equal(amountText(mk({ settlementAmountInr: 1234.5 }), "$10"), "₹1,234.50");
  assert.equal(amountText(mk({ settlementAmountInr: null }), "$10"), "≈ $10"); // estimate only
  assert.equal(rupees(9984.51), "₹9,984.51");
});
t("Pay button: only when due and not a non-rupee booking", () => {
  assert.equal(canPay(mk({})), true);
  assert.equal(canPay(mk({ settlementAmountInr: undefined })), false); // unknown amount: not offered (the repair fills it in)
  assert.equal(cannotPayOnline(mk({ settlementAmountInr: undefined })), true);
  assert.equal(cannotPayOnline(mk({})), false); assert.equal(cannotPayOnline(mk({ settlementStatus: "settled" })), false);
  assert.equal(canPay(mk({ settlementAmountInr: null })), false);
  assert.equal(canPay(mk({ settlementStatus: "settled" })), false);
  assert.equal(inrOf(mk({ settlementAmountInr: undefined })), undefined);
});
t("needsRepair mirrors the server repair", () => {
  const e = (o) => ({ status: "pending", ...mk({}), ...o });
  assert.equal(needsRepair(e({})), false);
  assert.equal(needsRepair(e({ settlementStatus: undefined })), true);
  assert.equal(needsRepair(e({ direction: "platform_owes_dealer" })), true);
  assert.equal(needsRepair(e({ direction: "platform_owes_dealer", settlementStatus: "settled" })), false);
  assert.equal(needsRepair(e({ settlementAmountInr: undefined })), true);
  assert.equal(needsRepair(e({ settlementAmountInr: null })), false); // already looked at: not a rupee booking
  assert.equal(needsRepair(e({ status: "settled" })), false);
  assert.equal(needsRepair(e({ settlementStatus: "void" })), false);
});
t("batch: oldest first, payable only, at most 10", () => {
  const list = Array.from({ length: 14 }, (_, i) => mk({ id: "c" + i, finalizedAt: ago(20 - i) }));
  list.push(mk({ id: "usd", settlementAmountInr: null, finalizedAt: ago(40) }), mk({ id: "unk", settlementAmountInr: undefined, finalizedAt: ago(45) }), mk({ id: "paid", settlementStatus: "settled", finalizedAt: ago(50) }));
  const b = payBatch(list);
  assert.equal(b.length, MAX_PAY_BATCH); assert.equal(b[0].id, "c0"); assert.equal(b[9].id, "c9");
  assert.ok(!b.some((c) => c.id === "usd" || c.id === "paid" || c.id === "unk")); // one unpayable entry can no longer break a batch
});
t("totals", () => {
  const s = summarize([mk({ settlementAmountInr: 100 }), mk({ settlementAmountInr: 50, finalizedAt: ago(8) }), mk({ settlementAmountInr: null, settlementAmount: 3 }), mk({ settlementStatus: "settled", settlementAmountInr: 70 }), mk({ settlementStatus: "void" }), mk({ direction: "platform_owes_dealer" })], NOW);
  assert.deepEqual([s.dueCount, s.overdueCount, s.dueInr, s.dueWithoutInr, s.paidCount, s.paidInr], [3, 1, 150, 1, 1, 70]);
});
t("constants match the server", () => { assert.equal(COMMISSION_OVERDUE_DAYS, 7); assert.equal(MAX_PAY_BATCH, 10); });
console.log(`ALL ${n} STATUS TESTS PASSED`);
