/* global module */
// functions/emailTemplatesAdmin.js
// The server side of Admin > Email Templates. The admin can change the WORDS of each email (subject, heading, message, footer, button
// text) with {{placeholders}}; the design and the data rows stay fixed. Everything an admin saves is checked here (the browser never
// writes email_templates itself), and the admin can preview the exact email and send a test to their own address.
//   email_templates/{type} = { version: 2, subject, heading, message, footer, buttonText, updatedAt, updatedBy }   (empty field = use the default)
const { buildParamsSync, sendEmailOnce } = require("./emailCore");
const { LAYOUT_HTML } = require("./emailLayout");
const { TOKENS, FIELD_LIMITS, sampleInputs, reverseSamples, validateFields, renderLayout, buttonFor } = require("./emailTemplates");

// Every email type an admin can edit. `when` is shown in the editor so the admin knows what triggers it.
// To add a new email type later: add its case in emailCore.js, then ONE line here.
const EMAIL_TYPES = [
  { id: "booking_confirmed", label: "Booking confirmed", audience: "Customer", group: "Bookings", when: "A booking is confirmed (by the dealer or automatically)." },
  { id: "booking_rejected", label: "Booking declined", audience: "Customer", group: "Bookings", when: "A dealer declines a booking request." },
  { id: "pickup_reminder", label: "Pickup reminder", audience: "Customer", group: "Reminders", when: "Shortly before the pickup day." },
  { id: "pickup_2h_reminder", label: "Pickup in 2 hours", audience: "Customer", group: "Reminders", when: "About 2 hours before pickup." },
  { id: "return_reminder", label: "Return reminder", audience: "Customer", group: "Reminders", when: "The car is due back today." },
  { id: "late_return", label: "Late return alert", audience: "Customer", group: "Penalties", when: "The car is not returned on time." },
  { id: "no_show_penalty", label: "No-show penalty", audience: "Customer", group: "Penalties", when: "The customer did not collect the car." },
  { id: "payment_received", label: "Payment received", audience: "Customer", group: "Payments", when: "An online rental payment is confirmed." },
  { id: "deposit_received", label: "Deposit received", audience: "Customer", group: "Payments", when: "An online security deposit is confirmed." },
  { id: "refund_initiated", label: "Refund started", audience: "Customer", group: "Payments", when: "A refund is sent back to the customer." },
  { id: "extension_approved", label: "Extension approved", audience: "Customer", group: "Trips", when: "A trip extension is approved." },
  { id: "extension_rejected", label: "Extension declined", audience: "Customer", group: "Trips", when: "A trip extension is declined." },
  { id: "trip_completed", label: "Trip summary", audience: "Customer", group: "Trips", when: "A trip is completed." },
  { id: "commission_due_soon", label: "Commission due soon", audience: "Dealer", group: "Commission", when: "Day 5 after a booking's commission became due." },
  { id: "commission_overdue", label: "Commission overdue", audience: "Dealer", group: "Commission", when: "Day 7, then every week while unpaid." },
  { id: "commission_settled", label: "Commission received", audience: "Dealer", group: "Commission", when: "A commission is paid or recorded as paid." },
  { id: "document_verified", label: "Document verified", audience: "Dealer", group: "Documents", when: "The admin verifies one document." },
  { id: "documents_verified", label: "All documents verified", audience: "Dealer", group: "Documents", when: "The last required document is verified." },
  { id: "document_rejected", label: "Document rejected", audience: "Dealer", group: "Documents", when: "The admin rejects a document." },
  { id: "data_export_ready", label: "Your data is ready", audience: "Customer", group: "Account", when: "A person asks for a copy of their data (the email holds a private download link)." },
  { id: "account_deleted", label: "Account deleted", audience: "Customer", group: "Account", when: "A person deletes their account (confirmation of what was removed and kept)." },
  { id: "emergency_sos", label: "SOS alert", audience: "Dealer and admin", group: "Safety", when: "A customer sends an SOS alert." },
];
const TYPE_IDS = EMAIL_TYPES.map((t) => t.id);

// Sample rows for the emails that show a details card from extra.details (dealer emails)
const SAMPLE_DETAILS = {
  data_export_ready: [{ label: "Account", value: "sample@example.com" }, { label: "Link valid until", value: "29 Nov 2026" }],
  account_deleted: [{ label: "Account", value: "sample@example.com" }, { label: "Removed", value: "3 notifications, 1 profile record" }, { label: "Kept without your name", value: "2 bookings, 2 payments" }],
  commission_due_soon: [{ label: "Bookings", value: "2" }, { label: "Amount", value: "₹1,660" }, { label: "Becomes overdue in", value: "2 days" }],
  commission_overdue: [{ label: "Bookings", value: "3" }, { label: "Amount", value: "₹2,490" }, { label: "Oldest", value: "9 days" }],
  commission_settled: [{ label: "Bookings", value: "2" }, { label: "Amount", value: "₹1,660" }, { label: "Payment reference", value: "pay_Sample123" }],
};

// forDisplay = a preview or test email (realistic rupee amounts); otherwise the distinctive samples used to find the placeholders
function sampleFor(type, forDisplay = false) {
  const s = sampleInputs();
  const extra = { ...s.extra };
  if (SAMPLE_DETAILS[type]) extra.details = SAMPLE_DETAILS[type];
  // dealer emails are not about a booking: no booking id in their preview
  if (EMAIL_TYPES.find((t) => t.id === type)?.audience === "Dealer") s.booking.id = "";
  if (type === "emergency_sos") Object.assign(s.booking, { locationUrl: "https://maps.google.com/?q=18.52,73.85", coordinates: "18.52, 73.85", numberPlate: "MH 12 AB 1234" });
  if (forDisplay) Object.assign(s.booking, { currency: "INR", currencySymbol: "₹" });
  return { booking: { ...s.booking }, extra };
}

// What an email says today with no custom wording, written with placeholders ("{{userName}}" instead of a name).
function defaultsFor(type) {
  const { booking, extra } = sampleFor(type);
  const p = buildParamsSync(type, booking, extra, null);
  return {
    subject: reverseSamples(p.email_subject),
    heading: reverseSamples(p.email_subtitle),
    message: reverseSamples(p.admin_message),
    footer: reverseSamples(p.footer_message),
    buttonText: p.button_text || "",
  };
}

function makeEmailTemplatesAdmin({ db, FieldValue, HttpsError, emailKey }) {
  const bad = (m) => new HttpsError("invalid-argument", m);
  const ref = (type) => db.collection("email_templates").doc(type);
  const requireAdmin = (who) => { if (!who || !who.isAdmin) throw new HttpsError("permission-denied", "Only the admin can do this."); };
  const requireType = (data) => {
    const type = data && data.type;
    if (typeof type !== "string" || !TYPE_IDS.includes(type)) throw bad("Unknown email type.");
    return type;
  };
  const ts = () => FieldValue.serverTimestamp();
  async function audit(action, who, extra) {
    try { await db.collection("admin_audit_logs").add({ action, by: who.email || null, ...extra, createdAt: ts() }); } catch (e) { console.error("[emailTemplates] audit failed:", e.message); }
  }
  const savedFields = (d) => (d && d.version === 2 ? Object.fromEntries(Object.keys(FIELD_LIMITS).map((f) => [f, typeof d[f] === "string" ? d[f] : ""])) : null);

  // everything the editor screen needs, in one call
  async function list(who) {
    requireAdmin(who);
    const snap = await db.collection("email_templates").get();
    const byId = new Map(snap.docs.map((d) => [d.id, d.data()]));
    const types = EMAIL_TYPES.map((t) => {
      const defaults = defaultsFor(t.id);
      const saved = savedFields(byId.get(t.id));
      const customised = !!saved && Object.keys(FIELD_LIMITS).some((f) => saved[f].trim() !== "" && saved[f].trim() !== (defaults[f] || ""));
      const upd = byId.get(t.id) && byId.get(t.id).updatedAt;
      return {
        ...t, defaults, saved: customised ? saved : null, customised, hasButton: !!buttonFor(t.id),
        updatedAt: customised && upd && typeof upd.toDate === "function" ? upd.toDate().toISOString() : null,
      };
    });
    return { types, placeholders: TOKENS.map((t) => ({ token: t.token, label: t.label, example: t.money ? Number(t.sample).toFixed(2) : String(t.sample) })), limits: FIELD_LIMITS };
  }

  async function save(who, data) {
    requireAdmin(who);
    const type = requireType(data);
    const v = validateFields(data.fields);
    if (!v.ok) throw bad(v.message);
    const defaults = defaultsFor(type);
    const value = {};
    for (const f of Object.keys(FIELD_LIMITS)) value[f] = v.value[f] === (defaults[f] || "") ? "" : v.value[f]; // same as the default = not customised
    if (Object.values(value).every((x) => x === "")) {
      await ref(type).delete();
      await audit("email_template_reset", who, { type });
      return { saved: true, customised: false };
    }
    await ref(type).set({ version: 2, ...value, updatedAt: ts(), updatedBy: who.email || null });
    await audit("email_template_saved", who, { type });
    return { saved: true, customised: true };
  }

  async function reset(who, data) {
    requireAdmin(who);
    const type = requireType(data);
    await ref(type).delete();
    await audit("email_template_reset", who, { type });
    return { reset: true };
  }

  // the params of an email of this type with the admin's (possibly unsaved) wording, filled with the sample values
  function previewParams(type, fields) {
    let saved = null;
    if (fields) {
      const v = validateFields(fields);
      if (!v.ok) throw bad(v.message);
      saved = { version: 2, ...v.value };
    }
    const { booking, extra } = sampleFor(type, true);
    return buildParamsSync(type, booking, extra, saved);
  }

  async function preview(who, data) {
    requireAdmin(who);
    const type = requireType(data);
    const p = previewParams(type, data.fields);
    return { html: renderLayout(LAYOUT_HTML, p), subject: p.email_subject };
  }

  // sends a real email (through the same EmailJS path as every email) to the admin's OWN address, with sample data
  async function sendTest(who, data) {
    requireAdmin(who);
    const type = requireType(data);
    if (!who.email) throw bad("Your account has no email address.");
    const p = previewParams(type, data.fields);
    p.email = who.email;
    p.email_subject = `[TEST] ${p.email_subject}`;
    p.booking_id = p.booking_id || "";
    const r = await sendEmailOnce(p, emailKey());
    if (!r || !r.success) throw new HttpsError("unavailable", `The test email could not be sent: ${(r && r.error) || "unknown error"}`);
    await audit("email_template_test_sent", who, { type });
    return { sent: true, to: who.email };
  }

  return { list, save, reset, preview, sendTest };
}

module.exports = { makeEmailTemplatesAdmin, EMAIL_TYPES, defaultsFor, sampleFor };