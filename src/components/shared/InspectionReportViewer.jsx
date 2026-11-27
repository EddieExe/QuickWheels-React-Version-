// src/components/shared/InspectionReportViewer.jsx
//
// Read-only viewer for a booking's pickup/return inspection + verification
// history. This is the "report viewer" — it does not write anything to
// Firestore. It only fetches:
//   - bookings/{id}/inspections/pickup
//   - bookings/{id}/inspections/return
// and reads verification data that's already denormalized onto the
// booking doc itself (booking.pickupVerification, booking.extraCharges,
// booking.depositReleased, etc — written by PickupVerificationModal.jsx /
// ReturnVerificationModal.jsx).
//
// Shared across DealerDashboard.jsx, Admin.jsx, and Profile.jsx — one
// component, one place to fix bugs or add a new section, instead of three
// dashboards drifting out of sync the way the status vocabulary did.
//
// ── HOW TO EXTEND THIS FILE ──────────────────────────────────────────
// 1. New section to show (e.g. a future "live tracking snapshot"): add a
//    <Section> block in the relevant tab's render function below. Nothing
//    else needs to change.
// 2. New field that should be hidden from customers (e.g. dealer-only
//    internal notes added later): add one line to SECTION_VISIBILITY.
//    Everything defaults to visible-to-everyone unless listed there, so
//    you only ever add restrictions, never touch layout code to add one.
// 3. New viewer role (e.g. a future "support" role): just start passing
//    that string as `viewerRole` — SECTION_VISIBILITY entries are plain
//    arrays of allowed roles, so add the new role string wherever it
//    should have access.
// ──────────────────────────────────────────────────────────────────────

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { calculateDepositRelease } from "../../utils/verificationUtils";
import { hasOutstandingBalance } from "../../utils/bookingFlow";
import { getDepositPolicy } from "../../config/extraChargePolicy";
import { isPrivatePath, resolvePrivateUrl } from "../../utils/privateStorage";

const T = {
  cyan: "#4ce3f7",
  purple: "#9333ea",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  textSec: "rgba(255,255,255,0.4)",
};

// Section → which viewerRole values may see it. Any section NOT listed
// here is visible to every role by default. This is the one place to
// touch when deciding "should the customer see X" in the future.
const SECTION_VISIBILITY = {
  idDetails: ["dealer", "admin"], // raw ID number + uploaded ID photos
};

function canSee(sectionKey, viewerRole) {
  const allowed = SECTION_VISIBILITY[sectionKey];
  if (!allowed) return true;
  return allowed.includes(viewerRole);
}

const SEVERITY_COLORS = {
  minor: "#fbbf24",
  moderate: "#f59e0b",
  major: "#ef4444",
  severe: "#dc2626",
};

function Section({ title, icon, children }) {
  return (
    <div style={{ marginBottom: "22px" }}>
      <h4
        style={{
          color: T.cyan,
          fontSize: "13px",
          fontWeight: "700",
          marginBottom: "10px",
          textTransform: "uppercase",
          letterSpacing: "0.5px",
        }}
      >
        {icon} {title}
      </h4>
      <div
        style={{
          background: "rgba(255,255,255,.03)",
          border: "1px solid rgba(255,255,255,.08)",
          borderRadius: "12px",
          padding: "16px",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Row({ label, value }) {
  if (value === undefined || value === null || value === "") return null;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        padding: "6px 0",
        borderBottom: "1px solid rgba(255,255,255,.05)",
        fontSize: "13px",
      }}
    >
      <span style={{ color: T.textSec }}>{label}</span>
      <span style={{ color: "#fff", fontWeight: "600", textAlign: "right" }}>
        {value}
      </span>
    </div>
  );
}

// Shows a photo whether it is an old open link or a new private storage path.
// Private paths are turned into a viewing link on demand; the Storage rules decide who may see it.
function PrivateImg({ src, alt, style, ...rest }) {
  const [url, setUrl] = useState(isPrivatePath(src) ? null : src);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!isPrivatePath(src)) {
      setUrl(src);
      return undefined;
    }
    setUrl(null);
    resolvePrivateUrl(src)
      .then((u) => { if (alive) setUrl(u); })
      .catch((err) => {
        console.error("Could not load private photo:", err);
        if (alive) setFailed(true);
      });
    return () => { alive = false; };
  }, [src]);
  if (failed) {
    return (
      <div style={{ ...style, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "10px", color: "rgba(255,255,255,.4)", border: "1px dashed rgba(255,255,255,.15)", borderRadius: "6px", textAlign: "center" }}>
        Photo unavailable
      </div>
    );
  }
  if (!url) return <div style={{ ...style, minHeight: "40px", background: "rgba(255,255,255,.05)", borderRadius: "6px" }} />;
  return <img src={url} alt={alt} style={style} {...rest} />;
}

function PhotoGrid({ label, urls = [], onOpen }) {
  if (!urls || urls.length === 0) return null;
  return (
    <div style={{ marginBottom: "14px" }}>
      <div style={{ fontSize: "11px", color: T.textSec, marginBottom: "6px", textTransform: "uppercase", letterSpacing: "0.5px" }}>
        {label} ({urls.length})
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: "8px" }}>
        {urls.map((url, i) => (
          <PrivateImg
            key={i}
            src={url}
            alt={`${label} ${i + 1}`}
            onClick={() => onOpen(url)}
            style={{
              width: "100%",
              height: "80px",
              objectFit: "cover",
              borderRadius: "8px",
              border: "1px solid rgba(255,255,255,.1)",
              cursor: "pointer",
            }}
          />
        ))}
      </div>
    </div>
  );
}

function DamageEntry({ damage, onOpenPhoto, currencySymbol = "$", exchangeRate = 1 }) {
  const color = SEVERITY_COLORS[damage.severity] || T.orange;
  return (
    <div
      style={{
        background: "rgba(255,255,255,.03)",
        borderRadius: "10px",
        padding: "12px",
        marginBottom: "10px",
        borderLeft: `3px solid ${color}`,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "6px" }}>
        <strong style={{ color: "#fff" }}>{damage.type}</strong>
        <span style={{ color, fontWeight: "700" }}>
          {currencySymbol}{((damage.penalty || 0) * exchangeRate).toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </span>
      </div>
      <div style={{ fontSize: "12px", color: T.textSec }}>
        Location: {damage.location} • Severity:{" "}
        <span style={{ color, textTransform: "capitalize" }}>{damage.severity}</span>
      </div>
      {damage.description && (
        <div style={{ fontSize: "11px", color: T.textSec, marginTop: "4px" }}>{damage.description}</div>
      )}
      {damage.photos && damage.photos.length > 0 && (
        <div style={{ display: "flex", gap: "6px", marginTop: "8px", flexWrap: "wrap" }}>
          {damage.photos.map((url, i) => (
            <PrivateImg
              key={i}
              src={url}
              alt={`Damage ${i + 1}`}
              onClick={() => onOpenPhoto(url)}
              style={{ width: "60px", height: "60px", objectFit: "cover", borderRadius: "6px", cursor: "pointer" }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function InspectionReportViewer({ booking, viewerRole = "dealer", onClose }) {
  const [loading, setLoading] = useState(true);
  const [pickupInspection, setPickupInspection] = useState(null);
  const [returnInspection, setReturnInspection] = useState(null);
  const [activeTab, setActiveTab] = useState("pickup");
  const [lightboxUrl, setLightboxUrl] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [pickupSnap, returnSnap] = await Promise.all([
          getDoc(doc(db, "bookings", booking.id, "inspections", "pickup")),
          getDoc(doc(db, "bookings", booking.id, "inspections", "return")),
        ]);
        if (cancelled) return;
        const pickup = pickupSnap.exists() ? pickupSnap.data() : null;
        const ret = returnSnap.exists() ? returnSnap.data() : null;
        setPickupInspection(pickup);
        setReturnInspection(ret);
        setActiveTab(ret ? "return" : "pickup");
      } catch (err) {
        console.error("Failed to load inspection report:", err);
        if (!cancelled) setError("Failed to load report. Please try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [booking.id]);

  const currencySymbol = booking.currencySymbol || "$";
  const pickupVerification = booking.pickupVerification || null;

  // Extra charges: prefer the converted figure already on the booking
  // (written by ReturnVerificationModal), fall back to the raw inspection
  // doc's figure — same precedence ReturnVerificationModal itself uses.
  const extraCharges =
    booking.extraCharges || returnInspection?.extraCharges || null;

  // Must match ReturnVerificationModal: default deposit is USD-based, so convert.
  const depositAmount = getDepositPolicy(booking).amount;
  const depositInfo =
    booking.depositReleased !== undefined
      ? {
          releaseAmount: booking.depositReleased,
          deductedAmount: booking.depositDeducted,
          deposit: depositAmount,
        }
      : extraCharges
      ? calculateDepositRelease(depositAmount, extraCharges.total)
      : null;

  const tabs = [
    { id: "pickup", label: "Pickup", icon: "📸", available: !!pickupInspection },
    { id: "return", label: "Return", icon: "🔄", available: !!returnInspection },
  ].filter((t) => t.available);

  // Rendered through a portal so the modal is always positioned relative to
  // the viewport. BookingCards in Admin/Dealer/Profile apply hover
  // transforms, and a transformed ancestor turns position:fixed children
  // into card-relative ones, which would break the overlay.
  return createPortal(
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: "rgba(0,0,0,.95)",
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        overflowY: "auto",
      }}
    >
      <div
        style={{
          maxWidth: "760px",
          width: "100%",
          background: "#0c0c16",
          borderRadius: "24px",
          border: `1px solid ${T.cyan}33`,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div style={{ padding: "20px 24px", borderBottom: "1px solid rgba(255,255,255,.1)", background: "rgba(0,0,0,.3)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <h2 style={{ color: T.cyan, margin: 0, fontSize: "18px" }}>📋 Trip Report</h2>
            <button
              onClick={onClose}
              style={{ background: "none", border: "none", color: T.textSec, fontSize: "24px", cursor: "pointer" }}
            >
              ×
            </button>
          </div>
          <div style={{ fontSize: "12px", color: T.textSec }}>
            {booking.carModel} • Booking #{(booking.bookingId || booking.id)?.slice(-8)}
          </div>

          {tabs.length > 1 && (
            <div style={{ display: "flex", gap: "10px", marginTop: "15px" }}>
              {tabs.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  style={{
                    flex: 1,
                    padding: "8px",
                    textAlign: "center",
                    background: activeTab === t.id ? `${T.cyan}20` : "rgba(255,255,255,.05)",
                    borderRadius: "8px",
                    border: activeTab === t.id ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.05)",
                    color: activeTab === t.id ? T.cyan : T.textSec,
                    fontSize: "12px",
                    fontWeight: "600",
                    cursor: "pointer",
                  }}
                >
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: "auto", padding: "24px" }}>
          {loading && <div style={{ color: T.textSec, textAlign: "center", padding: "40px" }}>Loading report…</div>}

          {error && <div style={{ color: T.red, textAlign: "center", padding: "40px" }}>{error}</div>}

          {!loading && !error && tabs.length === 0 && (
            <div style={{ color: T.textSec, textAlign: "center", padding: "40px" }}>
              No inspection data has been recorded for this booking yet.
            </div>
          )}

          {!loading && !error && activeTab === "pickup" && pickupInspection && (
            <PickupTab
              inspection={pickupInspection}
              verification={pickupVerification}
              payment={booking.pickupPayment || null}
              currencySymbol={currencySymbol}
              viewerRole={viewerRole}
              onOpenPhoto={setLightboxUrl}
            />
          )}

          {!loading && !error && activeTab === "return" && returnInspection && (
            <ReturnTab
              inspection={returnInspection}
              extraCharges={extraCharges}
              depositInfo={depositInfo}
              remainingBalanceDue={booking.remainingBalanceDue}
              balanceSettled={!hasOutstandingBalance(booking)}
              currencySymbol={currencySymbol}
              exchangeRate={booking.exchangeRateAtBooking || 1}
              onOpenPhoto={setLightboxUrl}
            />
          )}
        </div>
      </div>

      {/* Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,.9)",
            zIndex: 1100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "30px",
            cursor: "zoom-out",
          }}
        >
          <PrivateImg src={lightboxUrl} alt="Full size" style={{ maxWidth: "100%", maxHeight: "100%", borderRadius: "8px" }} />
        </div>
      )}
    </div>,
    document.body
  );
}

function PickupTab({ inspection, verification, payment, currencySymbol, viewerRole, onOpenPhoto }) {
  const photos = inspection.photos || {};
  const mapLink = inspection.inspector?.location
    ? `https://www.google.com/maps?q=${inspection.inspector.location.lat},${inspection.inspector.location.lng}`
    : null;

  return (
    <div>
      <Section title="Vehicle Photos" icon="📸">
        {["front", "back", "left", "right", "interior", "dashboard"].map((key) => (
          <PhotoGrid key={key} label={key} urls={photos[key]} onOpen={onOpenPhoto} />
        ))}
        {Object.values(photos).flat().length === 0 && (
          <div style={{ color: T.textSec, fontSize: "12px" }}>No photos recorded.</div>
        )}
      </Section>

      <Section title="Exterior Condition" icon="🚗">
        <Row label="Scratches" value={inspection.exterior?.scratches} />
        <Row label="Dents" value={inspection.exterior?.dents} />
        <Row label="Paint condition" value={inspection.exterior?.paintCondition} />
        <Row label="Notes" value={inspection.exterior?.notes} />
      </Section>

      <Section title="Interior Condition" icon="💺">
        <Row label="Seats" value={inspection.interior?.seats} />
        <Row label="AC" value={inspection.interior?.ac} />
        <Row label="Entertainment" value={inspection.interior?.entertainment} />
        <Row label="Cleanliness" value={inspection.interior?.cleanliness} />
        <Row label="Notes" value={inspection.interior?.notes} />
      </Section>

      <Section title="Mechanical" icon="🔧">
        <Row label="Engine sound" value={inspection.mechanical?.engineSound} />
        <Row label="Brakes" value={inspection.mechanical?.brakes} />
        <Row label="Lights" value={inspection.mechanical?.lights} />
        <Row label="Tyres" value={inspection.mechanical?.tyres} />
        <Row label="Notes" value={inspection.mechanical?.notes} />
      </Section>

      <Section title="Fuel & Odometer" icon="⛽">
        <Row label="Fuel level" value={inspection.fuelLevel != null ? `${inspection.fuelLevel}%` : null} />
        <Row label="Odometer" value={inspection.odometer != null ? `${inspection.odometer} km` : null} />
      </Section>

      <Section title="Documents Checked" icon="📄">
        <Row label="RC" value={inspection.documents?.rc ? "✓ Present" : "✗ Missing"} />
        <Row label="Insurance" value={inspection.documents?.insurance ? "✓ Present" : "✗ Missing"} />
        <Row label="PUC" value={inspection.documents?.puc ? "✓ Present" : "✗ Missing"} />
        <Row label="Notes" value={inspection.documents?.notes} />
      </Section>

      <Section title="Inspector" icon="🧑‍🔧">
        <Row label="Name" value={inspection.inspector?.name} />
        <Row
          label="Time"
          value={inspection.inspector?.timestamp ? new Date(inspection.inspector.timestamp).toLocaleString() : null}
        />
        {mapLink && (
          <div style={{ marginTop: "8px" }}>
            <a href={mapLink} target="_blank" rel="noreferrer" style={{ color: T.cyan, fontSize: "12px" }}>
              📍 View pickup location on map
            </a>
          </div>
        )}
      </Section>

      {(payment?.received || verification?.handover?.paymentReceived) && (
        <Section title="Payment at Pickup" icon="💵">
          {payment?.received ? (
            <>
              <Row
                label="Amount received"
                value={`${payment.currencySymbol || currencySymbol}${Number(payment.amount || 0).toLocaleString()}`}
              />
              <Row label="Method" value={payment.method ? payment.method.toUpperCase() : null} />
              <Row label="Reference" value={payment.reference} />
              <Row label="Received at" value={payment.receivedAt ? new Date(payment.receivedAt).toLocaleString() : null} />
            </>
          ) : (
            // Bookings verified under the old flow recorded payment inside the handover step.
            <Row label="Payment" value="✓ Confirmed at pickup" />
          )}
        </Section>
      )}

      {verification && (
        <>
          <Section title="Identity Verification" icon="🔐">
            <Row label="Method" value={verification.identity?.method} />
            {canSee("idDetails", viewerRole) && (
              <>
                <Row label="ID type" value={verification.identity?.idType} />
                <Row label="ID number" value={verification.identity?.idNumber} />
              </>
            )}
            <Row
              label="Verified at"
              value={verification.identity?.verifiedAt ? new Date(verification.identity.verifiedAt).toLocaleString() : null}
            />
            {canSee("idDetails", viewerRole) && verification.identity?.idPhotos?.length > 0 && (
              <div style={{ marginTop: "10px" }}>
                <PhotoGrid label="ID Document" urls={verification.identity.idPhotos} onOpen={onOpenPhoto} />
              </div>
            )}
          </Section>

          <Section title="Handover" icon="✍️">
            <Row
              label="Handover time"
              value={verification.handover?.handoverTime ? new Date(verification.handover.handoverTime).toLocaleString() : null}
            />
            <div style={{ display: "flex", gap: "16px", marginTop: "12px", flexWrap: "wrap" }}>
              {verification.handover?.signatures?.dealer && (
                <div>
                  <div style={{ fontSize: "11px", color: T.textSec, marginBottom: "6px" }}>Dealer signature</div>
                  <PrivateImg
                    src={verification.handover.signatures.dealer}
                    alt="Dealer signature"
                    onClick={() => onOpenPhoto(verification.handover.signatures.dealer)}
                    style={{ width: "140px", background: "#fff", borderRadius: "6px", cursor: "pointer" }}
                  />
                </div>
              )}
              {verification.handover?.signatures?.customer && (
                <div>
                  <div style={{ fontSize: "11px", color: T.textSec, marginBottom: "6px" }}>Customer signature</div>
                  <PrivateImg
                    src={verification.handover.signatures.customer}
                    alt="Customer signature"
                    onClick={() => onOpenPhoto(verification.handover.signatures.customer)}
                    style={{ width: "140px", background: "#fff", borderRadius: "6px", cursor: "pointer" }}
                  />
                </div>
              )}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}

function ReturnTab({ inspection, extraCharges, depositInfo, remainingBalanceDue, balanceSettled, currencySymbol, exchangeRate, onOpenPhoto }) {
  const damages = inspection.damages || [];

  return (
    <div>
      <Section title="Damage Report" icon="🔍">
        {damages.length === 0 ? (
          <div style={{ color: T.textSec, fontSize: "12px" }}>No new damage reported at return.</div>
        ) : (
          damages.map((d, i) => (
            <DamageEntry key={d.id || i} damage={d} onOpenPhoto={onOpenPhoto} currencySymbol={currencySymbol} exchangeRate={exchangeRate} />
          ))
        )}
      </Section>

      <Section title="Fuel & Odometer" icon="⛽">
        <Row label="Fuel level" value={inspection.fuelLevel != null ? `${inspection.fuelLevel}%` : null} />
        <Row label="Odometer" value={inspection.odometer != null ? `${inspection.odometer} km` : null} />
        {extraCharges?.breakdown?.extraKms > 0 && <Row label="Extra km driven" value={`${extraCharges.breakdown.extraKms} km`} />}
        {extraCharges?.breakdown?.fuelDifference > 0 && (
          <Row label="Fuel shortfall" value={`${extraCharges.breakdown.fuelDifference}%`} />
        )}
      </Section>

      <Section title="Cleanliness & Documents" icon="🧽">
        <Row label="Condition on return" value={inspection.cleaningCondition} />
        <Row label="RC returned" value={inspection.documentsReturned?.rc ? "✓ Yes" : "✗ No"} />
        <Row label="Insurance returned" value={inspection.documentsReturned?.insurance ? "✓ Yes" : "✗ No"} />
        {inspection.notes && <Row label="Notes" value={inspection.notes} />}
      </Section>

      {extraCharges && (
        <Section title="Extra Charges" icon="💰">
          {extraCharges.mileage > 0 && <Row label="Extra mileage" value={`${currencySymbol}${extraCharges.mileage.toFixed(2)}`} />}
          {extraCharges.fuel > 0 && <Row label="Fuel refill" value={`${currencySymbol}${extraCharges.fuel.toFixed(2)}`} />}
          {extraCharges.damages > 0 && <Row label="Damage penalty" value={`${currencySymbol}${extraCharges.damages.toFixed(2)}`} />}
          {extraCharges.cleaning > 0 && <Row label="Cleaning fee" value={`${currencySymbol}${extraCharges.cleaning.toFixed(2)}`} />}
          {extraCharges.lateReturn > 0 && (
            <Row label="Late return fee" value={`${currencySymbol}${extraCharges.lateReturn.toFixed(2)}`} />
          )}
          {extraCharges.extension > 0 && (
            <Row label="Trip extension" value={`${currencySymbol}${extraCharges.extension.toFixed(2)}`} />
          )}
          {extraCharges.earlyReturnCredit > 0 && (
            <Row label="Early return credit" value={`-${currencySymbol}${extraCharges.earlyReturnCredit.toFixed(2)}`} />
          )}
          <div style={{ marginTop: "8px", paddingTop: "8px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
            <Row label="Total extra charges" value={`${currencySymbol}${extraCharges.total.toFixed(2)}`} />
          </div>
        </Section>
      )}

      {depositInfo && (
        <Section title="Security Deposit" icon="🔒">
          <Row label="Deposit collected" value={`${currencySymbol}${depositInfo.deposit.toLocaleString()}`} />
          <Row label="Deducted" value={`${currencySymbol}${depositInfo.deductedAmount.toLocaleString()}`} />
          <Row label="Released" value={`${currencySymbol}${depositInfo.releaseAmount.toLocaleString()}`} />
          {remainingBalanceDue > 0 && (
            <div style={{ marginTop: "10px", color: balanceSettled ? T.green : T.red, fontSize: "12px", fontWeight: "600" }}>
              {balanceSettled
                ? `✓ ${currencySymbol}${remainingBalanceDue.toLocaleString()} exceeded the deposit and was paid by the customer at return.`
                : `⚠️ ${currencySymbol}${remainingBalanceDue.toLocaleString()} is owed beyond the deposit.`}
            </div>
          )}
        </Section>
      )}

      <Section title="Inspector" icon="🧑‍🔧">
        <Row label="Name" value={inspection.inspector?.name} />
        <Row
          label="Time"
          value={inspection.inspector?.timestamp ? new Date(inspection.inspector.timestamp).toLocaleString() : null}
        />
      </Section>
    </div>
  );
}