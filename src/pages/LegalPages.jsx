// src/pages/LegalPages.jsx
//
// Terms, Privacy and Cancellation pages. Every number about money (refund steps, late fee,
// early-return credit, no-show penalty) is READ from src/config/paymentConfig.js, the same
// file the server and the screens use, so these pages can never disagree with what the
// system really does.
//
// Business details: fill in COMPANY below. Empty lines are simply not shown.
import { Link } from "react-router-dom";
import { PAYMENT_CONFIG as P } from "../config/paymentConfig";
import { LEGAL_UPDATED_LABEL } from "../config/legalConfig";
import { INR_PRICES, POLICY_DEFAULTS } from "../config/extraChargePolicy";

const COMPANY = {
  brand: "QuickWheels",
  supportEmail: "quickwheels.support@gmail.com",
  legalName: "", // e.g. "QuickWheels Private Limited" (shown only when filled in)
  address: "", // registered address (shown only when filled in)
  grievanceOfficer: "", // person who handles privacy complaints (shown only when filled in)
  jurisdiction: "Pune, Maharashtra, India",
};
const LAST_UPDATED = LEGAL_UPDATED_LABEL;

const pct = (x) => `${Math.round(x * 100)}%`;
const times = (x) => `${x}\u00D7`;
const rs = (n) => `\u20B9${Number(n).toLocaleString("en-IN")}`;

const C = {
  bg: "#05050b",
  card: "rgba(255,255,255,.04)",
  line: "rgba(255,255,255,.1)",
  text: "rgba(255,255,255,.82)",
  dim: "rgba(255,255,255,.55)",
  accent: "#c084fc",
};

function Layout({ title, intro, children }) {
  return (
    <main style={{ background: C.bg, minHeight: "100vh", padding: "120px 20px 70px", color: C.text }}>
      <div style={{ maxWidth: "820px", margin: "0 auto" }}>
        <h1 style={{ color: "#fff", fontSize: "34px", margin: "0 0 6px" }}>{title}</h1>
        <div style={{ color: C.dim, fontSize: "13px", marginBottom: "16px" }}>Last updated: {LAST_UPDATED}</div>
        {intro && <p style={{ lineHeight: 1.7, marginBottom: "26px" }}>{intro}</p>}
        {children}
        <Contact />
        <LegalNav />
      </div>
    </main>
  );
}

function Section({ n, title, children }) {
  return (
    <section style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: "14px", padding: "18px 20px", marginBottom: "14px" }}>
      <h2 style={{ color: C.accent, fontSize: "17px", margin: "0 0 10px" }}>{n}. {title}</h2>
      <div style={{ fontSize: "14.5px", lineHeight: 1.75 }}>{children}</div>
    </section>
  );
}

const ul = { margin: "8px 0 8px 20px", padding: 0 };
const p = { margin: "0 0 10px" };

function Contact() {
  return (
    <section style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: "14px", padding: "18px 20px", marginBottom: "14px" }}>
      <h2 style={{ color: C.accent, fontSize: "17px", margin: "0 0 10px" }}>Contact us</h2>
      <div style={{ fontSize: "14.5px", lineHeight: 1.75 }}>
        {COMPANY.legalName && <div>{COMPANY.legalName}</div>}
        {COMPANY.address && <div>{COMPANY.address}</div>}
        <div>Email: <a href={`mailto:${COMPANY.supportEmail}`} style={{ color: C.accent }}>{COMPANY.supportEmail}</a></div>
        {COMPANY.grievanceOfficer && <div>Grievance officer: {COMPANY.grievanceOfficer}</div>}
      </div>
    </section>
  );
}

function LegalNav() {
  const a = { color: C.accent, textDecoration: "none", fontSize: "13px" };
  return (
    <div style={{ display: "flex", gap: "18px", flexWrap: "wrap", marginTop: "22px" }}>
      <Link to="/terms" style={a}>Terms of Service</Link>
      <Link to="/privacy" style={a}>Privacy Policy</Link>
      <Link to="/cancellation-policy" style={a}>Cancellation and Refund Policy</Link>
    </div>
  );
}

function Table({ head, rows }) {
  const cell = { padding: "8px 10px", borderBottom: `1px solid ${C.line}`, textAlign: "left" };
  return (
    <div style={{ overflowX: "auto", margin: "10px 0" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "14px" }}>
        <thead>
          <tr>{head.map((h) => <th key={h} style={{ ...cell, color: "#fff" }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} style={cell}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LateFeeText() {
  return (
    <>
      Cars are due back by 11:59 pm India time on the return date. After a {P.LATE_RETURN_GRACE_HOURS}-hour grace period, each
      overdue hour costs {pct(P.LATE_RETURN_HOURLY_FRACTION)} of the daily rate (never more than {times(P.LATE_RETURN_MULTIPLIER)} the
      daily rate for a partial day), and each full overdue day costs {times(P.LATE_RETURN_MULTIPLIER)} the daily rate. The late fee
      is capped at {P.MAX_PENALTY_DAYS} days' worth.
    </>
  );
}

function EarlyReturnText() {
  return (
    <>
      If you return the car before the original return date, you get {pct(P.EARLY_RETURN_CREDIT_RATE)} of the day price back for each
      FULL unused day (24-hour block). At least one day always counts as used, and extending a trip never earns a credit. The credit
      is applied to any extra charges first, and the rest is returned to you with your deposit.
    </>
  );
}

function RefundTiers() {
  const r = P.REFUND_RULES;
  return (
    <Table
      head={["When you cancel", "Rental refund"]}
      rows={[
        ["48 hours or more before pickup", pct(r.MORE_THAN_48H)],
        ["24 to 48 hours before pickup", pct(r.BETWEEN_24_48H)],
        ["12 to 24 hours before pickup", pct(r.BETWEEN_12_24H)],
        ["Less than 12 hours before pickup", pct(r.LESS_THAN_12H)],
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <Layout
      title="Terms of Service"
      intro={`By creating an account or making a booking on ${COMPANY.brand} you agree to these terms. Please read them, and the Cancellation and Refund Policy and Privacy Policy that go with them.`}
    >
      <Section n="1" title="What QuickWheels is">
        <p style={p}>{COMPANY.brand} is an online platform that connects customers with independent car rental dealers. The cars belong to the dealers. We run the booking system, payments, notifications and safety tools. Each rental is between you and the dealer you book with, on these terms.</p>
      </Section>
      <Section n="2" title="Who can book">
        <ul style={ul}>
          <li>You must be at least 18 and hold a valid driving licence for the car you rent.</li>
          <li>The details you give us must be true and up to date.</li>
          <li>At pickup the dealer verifies your identity: a one-time code sent to your email, and your ID document (type, number and photo). If your identity cannot be verified, the dealer may refuse to hand over the car.</li>
        </ul>
      </Section>
      <Section n="3" title="How a booking works">
        <ul style={ul}>
          <li>You send a booking request. It stays pending until the dealer approves or declines it.</li>
          <li>If the dealer does not answer within 60 minutes, the booking is confirmed automatically.</li>
          <li>A dealer may also put a booking on hold or cancel it. See the Cancellation and Refund Policy for what you get back.</li>
          <li>At pickup the dealer inspects the car with photos, verifies you, and you both sign the handover. The trip starts only after payment is confirmed.</li>
          <li>At return the dealer inspects the car again and settles any charges. The booking closes after settlement.</li>
        </ul>
      </Section>
      <Section n="4" title="Prices and payment">
        <p style={p}>Prices are shown in the currency you choose, converted at the rate fixed when you book. Online payment (through Razorpay) is available for bookings in Indian rupees: after the dealer approves, you can pay the rental online or at pickup. The refundable deposit can optionally be paid online during pickup. We do not see or store your card details.</p>
      </Section>
      <Section n="5" title="Pickup">
        <p style={p}>If your booking has only a pickup date (no time), you may collect the car at any time that day. You must collect it by 11:59 pm India time on that day, plus a {P.LATE_RETURN_GRACE_HOURS}-hour grace period. After that the booking is recorded as a no-show and a penalty of {pct(P.NO_SHOW_PENALTY_RATE)} of the booking total applies (minimum equivalent of US${P.NO_SHOW_PENALTY_MIN}). If you paid online, only the penalty is kept and the rest of your online payment is refunded automatically.</p>
      </Section>
      <Section n="6" title="Security deposit">
        <p style={p}>A refundable security deposit is taken at pickup. It is normally 1.5 days of the daily rate, within a minimum and maximum set by the platform, and the dealer may set their own amount within those limits. The amount is shown to you before you pay it and is locked once the car is handed over. After return it is released to you, minus any charges described below.</p>
      </Section>
      <Section n="7" title="During the rental">
        <ul style={ul}>
          <li>Only the verified driver may drive the car.</li>
          <li>Use the car lawfully and with care. You are responsible for fines, tolls and penalties incurred during the rental.</li>
          <li>{COMPANY.brand} does not itself insure vehicles. Ask the dealer before you book what insurance applies and what you must pay if the car is damaged.</li>
        </ul>
      </Section>
      <Section n="8" title="Returning the car and late fees">
        <p style={p}><LateFeeText /></p>
        <p style={p}>You can ask for a trip extension from your trip screen. The dealer approves or declines it (or it is confirmed automatically after 60 minutes if the dealer does not answer). Extension days are billed at return for the days actually used.</p>
      </Section>
      <Section n="9" title="Early return">
        <p style={p}><EarlyReturnText /></p>
      </Section>
      <Section n="10" title="Charges found at return">
        <p style={p}>At return the dealer inspects the car and records, with photos where relevant: extra kilometres above the daily allowance, fuel used, cleaning, damage and any late fee. These are shown to you in the bill. They are taken from your deposit first. If they are more than the deposit, the balance must be paid before the trip is closed.</p>
        <p style={p}>
          For bookings in Indian rupees: {POLICY_DEFAULTS.includedKmsPerDay} km per day are included. Extra kilometres cost {rs(INR_PRICES.extraKmFloor)} to {rs(INR_PRICES.extraKmCap)} each (worked out from the car&apos;s daily rate). Fuel is {rs(INR_PRICES.fuelPerLiter)} per litre. Cleaning costs {rs(INR_PRICES.cleaning.moderate)}, {rs(INR_PRICES.cleaning.dirty)} or {rs(INR_PRICES.cleaning.excessive)} depending on how dirty the car is. Damage is charged by size: {rs(INR_PRICES.damage.minor)}, {rs(INR_PRICES.damage.moderate)}, {rs(INR_PRICES.damage.major)} or {rs(INR_PRICES.damage.severe)}. Other currencies are converted at the rate fixed when you booked.
        </p>
      </Section>
      <Section n="11" title="Cancellations and refunds">
        <p style={p}>See the <Link to="/cancellation-policy" style={{ color: C.accent }}>Cancellation and Refund Policy</Link>.</p>
      </Section>
      <Section n="12" title="Accidents, breakdowns and emergencies">
        <p style={p}>In an emergency call your local emergency number first. {COMPANY.brand} is not an emergency service. The SOS feature in your trip screen can alert your saved emergency contacts and the dealer with your location, but it depends on your phone, network and the details you saved.</p>
      </Section>
      <Section n="13" title="Our responsibility">
        <p style={p}>Dealers are independent businesses. We work to keep the platform accurate and available, but we do not promise it will always be uninterrupted or error-free. Nothing in these terms limits any right or liability that cannot be limited under law.</p>
      </Section>
      <Section n="14" title="Suspending accounts">
        <p style={p}>We may suspend or close an account for false information, misuse of the platform, fraud, or breaking these terms.</p>
      </Section>
      <Section n="15" title="Disputes and governing law">
        <p style={p}>Please contact us first and we will try to resolve it. These terms are governed by the laws of India, and the courts at {COMPANY.jurisdiction} have jurisdiction, subject to any consumer rights you have by law.</p>
      </Section>
      <Section n="16" title="Changes">
        <p style={p}>We may update these terms. The date at the top shows the latest version. Bookings you already made stay under the terms that applied when you booked.</p>
      </Section>
    </Layout>
  );
}

export function PrivacyPage() {
  return (
    <Layout
      title="Privacy Policy"
      intro={`This explains what personal information ${COMPANY.brand} collects, why, and who can see it.`}
    >
      <Section n="1" title="What we collect">
        <ul style={ul}>
          <li><strong>Your account:</strong> name, email, phone and address if you add them, profile photo.</li>
          <li><strong>Your bookings:</strong> car, dates, pickup and drop-off places, price and currency, status history, reviews.</li>
          <li><strong>Payments:</strong> the payment reference, amount and status from Razorpay. We never see or store your card number.</li>
          <li><strong>At pickup and return:</strong> the one-time code we email you, your ID type, ID number and ID photo, handover signatures, inspection photos, odometer and fuel readings, and the location of the dealer's device when the inspection is made.</li>
          <li><strong>During your trip:</strong> your location, only if you allow it in your browser, for routes, navigation, fuel stations and nearby places.</li>
          <li><strong>Safety:</strong> the emergency contacts you save, and details of any SOS alert you send.</li>
          <li><strong>Messages:</strong> the emails, notifications and, for emergencies, text messages we send you.</li>
          <li><strong>Dealers:</strong> business details, shop location and business documents such as a GST certificate.</li>
        </ul>
      </Section>
      <Section n="2" title="Why we use it">
        <p style={p}>To run your bookings and trip, verify who collects a car, take payments and make refunds, keep you safe, send you notices, prevent fraud and misuse, settle disputes, and meet tax and legal duties.</p>
      </Section>
      <Section n="3" title="Who can see it">
        <ul style={ul}>
          <li><strong>You</strong>, for your own account and bookings.</li>
          <li><strong>The dealer of your booking</strong>: your name, contact details, booking details and the pickup and return records they make.</li>
          <li><strong>{COMPANY.brand} administrators</strong>, to run and support the platform.</li>
          <li><strong>Service providers</strong> that help us run the platform: Google (Firebase for sign-in, database, file storage and hosting; Google Maps), Razorpay (payments), Cloudinary (car photos, logos, profile photos), EmailJS (emails), Twilio (emergency text messages) and Google Gemini (suggestions for places near your route or destination).</li>
          <li>Authorities, where the law requires it.</li>
        </ul>
        <p style={p}>We do not sell your personal data.</p>
      </Section>
      <Section n="4" title="ID photos, signatures and inspection photos">
        <p style={p}>These are kept in private storage. Only the dealer of that booking and {COMPANY.brand} administrators can open your ID photo. You can see the inspection photos and signatures of your own trips. They are not public links.</p>
      </Section>
      <Section n="5" title="How long we keep it">
        <p style={p}>We keep booking, payment and verification records for as long as needed to run your bookings, deal with disputes and meet tax and legal duties. You can ask us to delete other data earlier.</p>
      </Section>
      <Section n="6" title="Your choices and rights">
        <p style={p}>You can ask us to show you the data we hold about you, correct it, delete it (we may have to keep some records by law), or stop using it where you agreed to it. You can download a copy of your data and delete your account yourself in your Profile, under Account Settings: personal details are removed, while past bookings, payments and receipts are kept without your name, email or phone. You can also turn off location in your browser at any time. Write to the email address below. If you are not happy with our answer you may complain to the data protection authority in your country.</p>
      </Section>
      <Section n="7" title="Security">
        <p style={p}>Data is stored with Google Firebase. Access is limited by rules so each person can only see what their role needs. No system is perfectly secure, so please keep your password private.</p>
      </Section>
      <Section n="8" title="Browser storage">
        <p style={p}>We use your browser's storage and sign-in session to keep you signed in and remember choices such as language, currency and theme.</p>
      </Section>
      <Section n="9" title="Children">
        <p style={p}>{COMPANY.brand} is for people aged 18 or over. We do not knowingly collect data from children.</p>
      </Section>
      <Section n="10" title="Changes">
        <p style={p}>If we change this policy, the date at the top changes. For big changes we will tell you.</p>
      </Section>
    </Layout>
  );
}

export function CancellationPage() {
  return (
    <Layout
      title="Cancellation and Refund Policy"
      intro="What you get back when a booking is cancelled, declined or ends early. The percentages below come straight from the system settings."
    >
      <Section n="1" title="You cancel before the trip starts">
        <RefundTiers />
        <p style={p}>The time is counted until your pickup. If your booking has only a pickup date (no time), it is counted from the start of that day, India time. You can cancel from your Booking History until the car is handed over.</p>
      </Section>
      <Section n="2" title="Your security deposit">
        <p style={p}>If the booking is cancelled before the trip starts, a deposit you paid online is returned in full.</p>
      </Section>
      <Section n="3" title="The dealer declines or cancels">
        <p style={p}>If the dealer declines your booking, or the dealer or {COMPANY.brand} cancels it, you get 100% of your rental and deposit back, whatever the timing. The dealer's reason is shown to you.</p>
      </Section>
      <Section n="4" title="No-show">
        <p style={p}>If you do not collect the car by the end of the pickup day plus the {P.LATE_RETURN_GRACE_HOURS}-hour grace period, the booking is recorded as a no-show. A penalty of {pct(P.NO_SHOW_PENALTY_RATE)} of the booking total applies (minimum equivalent of US${P.NO_SHOW_PENALTY_MIN}). If you paid online, only the penalty is kept and the rest of your online payment is refunded automatically (5 to 7 business days). If you had not paid anything online, nothing is charged online and the penalty is recorded on your booking. Contact us if something prevented you from coming.</p>
      </Section>
      <Section n="5" title="After the trip has started">
        <p style={p}>A trip in progress cannot be cancelled. <EarlyReturnText /></p>
        <p style={p}><LateFeeText /></p>
      </Section>
      <Section n="6" title="How refunds are paid">
        <ul style={ul}>
          <li>Online payments are refunded automatically to the original payment method, and usually reach you in 5 to 7 business days. You get a notification, an email and a receipt.</li>
          <li>If you chose to pay at pickup, nothing was charged online, so there is nothing to refund. If you paid cash to the dealer and the booking is then cancelled, the dealer must return it. Contact us if they do not.</li>
          <li>Refunds are made in the currency you paid in.</li>
        </ul>
      </Section>
    </Layout>
  );
}