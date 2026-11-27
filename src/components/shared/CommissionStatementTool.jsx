// src/components/shared/CommissionStatementTool.jsx
// "Monthly statement" for accounting: pick a month, download a CSV (for Excel) or a PDF.
//   mode "dealer": the dealer's own commissions (entries = the dealer's live feed)
//   mode "admin" : every dealer, or one dealer (entries = all commissions, dealers = the dealer list)
// All the rules (which month a commission belongs to, the totals, the files) live in src/utils/commissionStatement*.js.
import { useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { availableMonths, buildStatement, monthLabel, BASES, downloadStatementCsv, inrText } from "../../utils/commissionStatement";
import { isLiveEntry } from "../../utils/commissionStatus";

const font = "Quicksand, sans-serif";
const sel = { background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", padding: "7px 9px", fontSize: 12, fontFamily: font, colorScheme: "dark" };
const lbl = { display: "block", fontSize: 10, fontWeight: 800, color: "rgba(255,255,255,0.5)", marginBottom: 3, textTransform: "uppercase", letterSpacing: "0.5px" };
const btn = (primary, off) => ({
  padding: "8px 14px", borderRadius: 10, cursor: off ? "default" : "pointer", fontWeight: 800, fontSize: 12, fontFamily: font, opacity: off ? 0.5 : 1,
  border: primary ? "none" : "1px solid rgba(255,255,255,0.2)", background: primary ? "linear-gradient(135deg,#6366f1,#a855f7)" : "transparent", color: "#fff",
});

export default function CommissionStatementTool({ mode = "dealer", entries = [], dealers = [], startOpen = false }) {
  const isAdmin = mode === "admin";
  const [open, setOpen] = useState(startOpen || !isAdmin); // the dealer's card is always open; the admin's opens from a button
  const [basis, setBasis] = useState("due");
  const [month, setMonth] = useState("");
  const [dealerId, setDealerId] = useState(""); // admin: "" = all dealers
  const [ownName, setOwnName] = useState(""); // dealer: the business name, read from the public dealer record
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const live = useMemo(() => (entries || []).filter(isLiveEntry), [entries]);
  const names = useMemo(() => {
    const m = {};
    (dealers || []).forEach((d) => { if (d && d.id) m[d.id] = d.businessName || d.id; });
    if (!isAdmin && live[0] && live[0].dealerId && ownName) m[live[0].dealerId] = ownName;
    return m;
  }, [dealers, isAdmin, live, ownName]);

  const dealerIdOfDealer = !isAdmin && live[0] ? live[0].dealerId : null;
  useEffect(() => {
    if (isAdmin || !dealerIdOfDealer) return undefined;
    let alive = true;
    getDoc(doc(db, "dealers", dealerIdOfDealer))
      .then((s) => { if (alive && s.exists()) setOwnName(s.data().businessName || ""); })
      .catch(() => {}); // the name is only a nicety: the statement works without it
    return () => { alive = false; };
  }, [isAdmin, dealerIdOfDealer]);

  const scoped = useMemo(() => (dealerId ? live.filter((c) => c.dealerId === dealerId) : live), [live, dealerId]);
  const months = useMemo(() => availableMonths(scoped, basis), [scoped, basis]);
  const activeMonth = months.includes(month) ? month : months[0] || "";
  const statement = useMemo(
    () => (activeMonth ? buildStatement(scoped, { month: activeMonth, basis, dealerNames: names }) : null),
    [scoped, activeMonth, basis, names],
  );
  const dealerOptions = useMemo(() => {
    const ids = [...new Set(live.map((c) => c.dealerId).filter(Boolean))];
    return ids.map((id) => ({ id, name: names[id] || id })).sort((a, b) => a.name.localeCompare(b.name));
  }, [live, names]);
  const label = dealerId ? names[dealerId] || dealerId : isAdmin ? "all-dealers" : ownName || "";

  const csv = () => { setErr(""); try { downloadStatementCsv(statement, label); } catch (e) { setErr(e.message || "Could not create the CSV."); } };
  const pdf = async () => {
    setBusy("pdf"); setErr("");
    try {
      const { downloadStatementPdf } = await import("../../utils/commissionStatementPdf"); // loaded only now
      downloadStatementPdf(statement, label);
    } catch (e) { setErr(e.message || "Could not create the PDF."); }
    setBusy("");
  };

  const box = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, marginBottom: isAdmin ? 0 : 14, fontFamily: font, color: "#fff" };
  const toggle = isAdmin && (
    <button type="button" onClick={() => setOpen((v) => !v)} style={{ fontSize: 11, fontWeight: 700, color: "#a5b4fc", background: "rgba(99,102,241,0.12)", border: "1px solid rgba(99,102,241,0.35)", padding: "4px 12px", borderRadius: 8, cursor: "pointer" }}>
      {open ? "Hide statements" : "Monthly statement"}
    </button>
  );
  if (isAdmin && !open) return toggle;

  return (
    <>
      {toggle}
      <div style={{ ...box, ...(isAdmin ? { flexBasis: "100%", marginTop: 8 } : {}) }}>
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 2 }}>Monthly statement</div>
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.55)", marginBottom: 12, lineHeight: 1.5 }}>
          {isAdmin ? "Commission owed by dealers, for accounting." : "What you owe QuickWheels for a month, for your accounts."} Download it as a CSV (opens in Excel) or a PDF. Months use India time.
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div>
            <label style={lbl} htmlFor="stmt-month">Month</label>
            <select id="stmt-month" style={sel} value={activeMonth} onChange={(e) => setMonth(e.target.value)} disabled={!months.length}>
              {months.length === 0 && <option value="">No commissions yet</option>}
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl} htmlFor="stmt-basis">Count by</label>
            <select id="stmt-basis" style={sel} value={basis} onChange={(e) => setBasis(e.target.value)}>
              {Object.entries(BASES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
          {isAdmin && (
            <div>
              <label style={lbl} htmlFor="stmt-dealer">Dealer</label>
              <select id="stmt-dealer" style={sel} value={dealerId} onChange={(e) => setDealerId(e.target.value)}>
                <option value="">All dealers</option>
                {dealerOptions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          )}
          <button type="button" style={btn(true, !statement || !statement.rows.length)} disabled={!statement || !statement.rows.length} onClick={csv}>Download CSV</button>
          <button type="button" style={btn(false, !statement || !statement.rows.length || busy === "pdf")} disabled={!statement || !statement.rows.length || busy === "pdf"} onClick={pdf}>{busy === "pdf" ? "Preparing..." : "Download PDF"}</button>
        </div>
        {statement && (
          <div style={{ marginTop: 12, fontSize: 12, color: "rgba(255,255,255,0.7)", lineHeight: 1.6 }}>
            {statement.totals.count} booking{statement.totals.count === 1 ? "" : "s"} in {statement.monthLabel}: commission {inrText(statement.totals.commissionInr)}, paid {inrText(statement.totals.paidInr)}, still due {inrText(statement.totals.dueInr)}
            {statement.totals.overdueCount ? ` (${statement.totals.overdueCount} overdue)` : ""}.
            {statement.totals.noInr > 0 && <span style={{ color: "rgba(255,255,255,0.45)" }}> {statement.totals.noInr} booking(s) have no rupee amount and are only in the USD column.</span>}
          </div>
        )}
        {err && <div role="alert" style={{ marginTop: 8, fontSize: 12, color: "#fca5a5" }}>{err}</div>}
      </div>
    </>
  );
}