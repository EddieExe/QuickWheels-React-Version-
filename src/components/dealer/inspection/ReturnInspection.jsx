// src/components/dealer/inspection/ReturnInspection.jsx
import { useState, useEffect } from "react";
import { doc, setDoc, collection, query, where, getDocs } from "firebase/firestore";
import { db } from "../../../firebase";
import PhotoUpload from "./PhotoUpload";
import { getChargePolicy, getChargeWarnings, getChargeBlockers } from "../../../config/extraChargePolicy";
import { transitionBookingStatus } from "../../../utils/bookingStatus";
import { BOOKING_STATUS } from "../../../utils/statusTransitions";
import DamageReport from "./DamageReport";
import { 
  uploadInspectionPhotos, 
  getCurrentLocation, 
  formatInspectionData,
  calculateMileageCharge,
  calculateFuelCharge,
} from "../../../utils/inspectionUtils";
import { calculateLateReturnPenalty, calculateEarlyReturnCredit, resolveExpectedReturn } from "../../../config/paymentConfig";

const T = {
  cyan: "#9333ea",
  green: "#22c55e",
  red: "#ef4444",
  textSec: "rgba(255,255,255,0.4)",
};

export default function ReturnInspection({ booking, pickupInspection, onComplete, onCancel }) {
  // Display-only conversion of the flat USD fee schedule into the booking's currency.
  const policy = getChargePolicy(booking); // all rates/fees come from here
  const dispFx = booking.exchangeRateAtBooking || 1;
  const dispSym = booking.currencySymbol || "$";
  const fmtUSD = (usd) => `${dispSym}${(usd * dispFx).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  const [currentStep, setCurrentStep] = useState(0);
  // Odometer value the dealer has acknowledged a charge warning for. Tied to the
  // value (not a plain boolean) so editing the reading re-triggers the check.
  const [ackedOdometer, setAckedOdometer] = useState(null);
  const [loading, setLoading] = useState(false);
  const [location, setLocation] = useState(null);
  const [damages, setDamages] = useState([]);
  const [formData, setFormData] = useState({
    newDamagePhotos: [],
    fuelLevel: "",
    odometer: "",
    cleaningCondition: "clean",
    documentsReturned: {
      rc: true,
      insurance: true,
    },
    notes: "",
    inspectorName: "",
  });
  
  const [calculations, setCalculations] = useState({
    mileage: { charge: 0, extraKms: 0 },
    fuel: { charge: 0, difference: 0 },
    late: { charge: 0, daysLate: 0, hoursLate: 0 },
    extension: { charge: 0, usedDays: 0, approvedDays: 0 },
    roadside: 0,
    totalExtraCharges: 0,
    earlyReturn: { credit: 0, unusedDays: 0 },
  });

  // Roadside help the customer ACCEPTED during this trip (saved on the booking by the server, always in INR).
  // It joins the bill only for INR bookings: for another currency we have no exchange rate for it.
  const roadsideInr = Number(booking.roadsideCharges && booking.roadsideCharges.total) || 0;
  const roadsideBilled = (booking.currency || "USD") === "INR" ? roadsideInr : 0;
  const roadsideSkipped = roadsideInr > 0 && roadsideBilled === 0;

  // Roadside charges still waiting for the customer (or disputed): they are NOT in the bill yet, so warn the dealer.
  const [roadsideOpen, setRoadsideOpen] = useState({ count: 0, total: 0 });
  useEffect(() => {
    let alive = true;
    getDocs(query(collection(db, "assistance_requests"), where("dealerId", "==", booking.dealerId), where("bookingInfo.bookingDocId", "==", booking.id)))
      .then((snap) => {
        if (!alive) return;
        const open = snap.docs.map((d) => d.data()).filter((r) => !r.isSos && r.charges && (r.charges.status === "waiting_customer" || r.charges.status === "disputed"));
        setRoadsideOpen({ count: open.length, total: open.reduce((s, r) => s + (Number(r.charges.total) || 0), 0) });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [booking.id, booking.dealerId]);

  const steps = [
    { title: "New Damage", icon: "🔍", field: "damage" },
    { title: "Fuel & Odometer", icon: "⛽", field: "fuelOdometer" },
    { title: "Charges Summary", icon: "💰", field: "charges" },
    { title: "Review & Complete", icon: "✅", field: "review" },
  ];

  // Get geolocation on mount
  useEffect(() => {
    getCurrentLocation()
      .then(loc => setLocation(loc))
      .catch(err => console.error("Geolocation error:", err));
  }, []);

  // Recalculate charges when form data changes
  useEffect(() => {
    if (pickupInspection && formData.fuelLevel && formData.odometer) {
      const days = Math.ceil(
        (new Date(booking.dropoffDate) - new Date(booking.pickupDate)) / (1000 * 60 * 60 * 24)
      );
      
      // Included km/day and the per-km rate now come from the charge policy (derived
      // from this car's daily rate) instead of a flat $0.50/km.
      const mileage = calculateMileageCharge(
        pickupInspection.odometer,
        parseInt(formData.odometer),
        days,
        policy.includedKmsPerDay,
        policy.extraKmRateUSD
      );
      
      const fuel = calculateFuelCharge(
        pickupInspection.fuelLevel,
        parseFloat(formData.fuelLevel),
        policy.fuelPricePerLiterUSD,
        "percent",
        policy.tankLiters
      );
      
      // The moment the car came back ("Driver Arrived Back"). Late fee, extension days, early-return credit and trip length are
      // counted up to then, not up to when the dealer happens to do this inspection.
      const returnedAt = resolveExpectedReturn(booking.driverArrivedAt) || new Date();

      // FIX: previously passed new Date().toISOString().split('T')[0] — which
      // strips the time and always evaluates to midnight UTC of today. Since
      // the booking's dropoffDate almost always has a later time-of-day, that
      // made (actual - expected) negative — and clamped to 0 — for ANY return
      // happening on the same calendar day as the deadline, no matter how many
      // hours late. Same-day late returns were silently charged $0. Passing
      // the full timestamp fixes both the hours-late and days-late math.
      // SINGLE late-fee formula: the same calculateLateReturnPenalty() the
      // backend scheduler and bookingStatus.applyLateReturnFee() use (2h grace,
      // dailyRate x started days x 1.5, 7-day cap, same daily-rate basis), so the
      // fee the customer was notified about, the ledger entry and this bill all
      // agree. This used to be a separate hourly/daily formula.
      const lateResult = calculateLateReturnPenalty(
        (booking.total || 0) / (policy.days || 1),
        booking.dropoffDate,
        returnedAt
      );
      const late = {
        charge: lateResult.isLate ? lateResult.penaltyAmount : 0,
        daysLate: lateResult.extraDays,
        hoursLate: Math.max(0, Math.round((returnedAt.getTime() - (resolveExpectedReturn(booking.dropoffDate)?.getTime() ?? returnedAt.getTime())) / 3600000)),
      };
      
      // Approved trip extensions are billed HERE, at return, and only for the extra days
      // the customer actually used. extensionCost is the approved total (USD); it was
      // saved on the booking but nothing ever charged it, so extension days were free.
      //   days used = whole days past the ORIGINAL return time (2h grace), capped at the
      //   days approved. Back by the original time = nothing to pay.
      // (A date-only original return means "by the end of that day".)
      const extApproved = Number(booking.extensionDays) || 0;
      let extension = { charge: 0, usedDays: 0, approvedDays: extApproved };
      if (extApproved > 0 && Number(booking.extensionCost) > 0) {
        const orig = booking.originalDropoffDate || booking.dropoffDate;
        const due = (resolveExpectedReturn(orig) || new Date(orig)).getTime();
        const overMs = returnedAt.getTime() - due - 2 * 3600000;
        const usedDays = Math.min(extApproved, Math.max(0, Math.ceil(overMs / 86400000)));
        extension = {
          usedDays,
          approvedDays: extApproved,
          charge: Math.round(usedDays * (Number(booking.extensionCost) / extApproved) * 100) / 100,
        };
      }

      const damageTotal = damages.reduce((sum, d) => sum + (d.penalty || 0), 0);
      // Was a flat 50 for ANY dirt level, even though the dropdown advertised 25/50/100.
      const cleaningFee = policy.cleaningFeeUSD(formData.cleaningCondition);
      
      // Early return: 50% of the day price for each full unused day (see paymentConfig.js).
      const early = calculateEarlyReturnCredit(
        (booking.total || 0) / (policy.days || 1),
        policy.days,
        booking.originalDropoffDate || booking.dropoffDate,
        returnedAt
      );

      setCalculations({
        earlyReturn: { credit: early.creditAmount, unusedDays: early.unusedDays },
        mileage: { charge: mileage.charge, extraKms: mileage.extraKms, totalKms: mileage.totalKms },
        fuel: { charge: fuel.charge, difference: fuel.difference },
        late: { charge: late.charge, daysLate: late.daysLate, hoursLate: late.hoursLate },
        extension,
        damageTotal,
        cleaningFee,
        roadside: roadsideBilled / (booking.exchangeRateAtBooking || 1), // canonical USD, like every other charge here
        totalExtraCharges: mileage.charge + fuel.charge + late.charge + extension.charge + damageTotal + cleaningFee + roadsideBilled / (booking.exchangeRateAtBooking || 1),
      });
    }
  }, [formData.fuelLevel, formData.odometer, formData.cleaningCondition, damages, pickupInspection, booking]);

  // Charge sanity gate: warnings must be acknowledged, implausible figures
  // (odometer typos) must be corrected. Enforced on submit as well as on Next,
  // because the step tabs let the dealer jump straight to the last step.
  // How many days did the car really run? booking.days is only the ORIGINAL booking (for example 1 day), but a trip can
  // be extended (+6 days) and returned late (+2 days). Using 1 day here made a normal 5,000 km trip look like
  // "5,000 km/day" and blocked the dealer. The km allowance above uses the booked days incl. extension; the
  // "is this odometer plausible?" check uses the days the car was really out: from pickup until now (late days count).
  const bookedDays = Math.max(
    policy.days,
    Math.ceil((new Date(booking.dropoffDate) - new Date(booking.pickupDate)) / 86400000) || 1
  );
  const pickupMs = new Date(booking.pickupDate).getTime();
  const elapsedDays = Number.isFinite(pickupMs) ? Math.ceil(((resolveExpectedReturn(booking.driverArrivedAt)?.getTime() ?? Date.now()) - pickupMs) / 86400000) : 1;
  const sanityDays = Math.max(bookedDays, elapsedDays, 1);

  const chargeWarnings = getChargeWarnings({
    extraKmCharge: calculations.mileage.charge,
    baseRental: policy.dailyRateUSD * bookedDays,
    totalKms: calculations.mileage.totalKms || 0,
    days: sanityDays,
  });
  const chargeBlockers = getChargeBlockers({
    totalKms: calculations.mileage.totalKms || 0,
    days: sanityDays,
  });
  const needsAck = chargeWarnings.length > 0 && ackedOdometer !== formData.odometer;
  const chargeGateClosed = chargeBlockers.length > 0 || needsAck;

  const handleDamageAdd = (damage) => {
    setDamages([...damages, { ...damage, id: Date.now(), timestamp: new Date().toISOString() }]);
  };

  const handleDamageRemove = (damageId) => {
    setDamages(damages.filter(d => d.id !== damageId));
  };

  const handleSubmit = async () => {
    setLoading(true);
    try {
      // Upload new damage photos
      const uploadedDamagePhotos = [];
      if (formData.newDamagePhotos.length > 0) {
        const urls = await uploadInspectionPhotos(
          formData.newDamagePhotos,
          booking.id,
          `return/damages`
        );
        uploadedDamagePhotos.push(...urls);
      }
      
      // Attach photo URLs to damages
      const damagesWithPhotos = damages.map((damage, index) => ({
        ...damage,
        photos: uploadedDamagePhotos.slice(index * 3, (index + 1) * 3),
      }));

      // FIX: extraCharges must be FLAT numbers + a separate `breakdown` object.
      // Both generateInvoiceHTML() (verificationUtils.js) and
      // ReturnVerificationModal read extraCharges.mileage / .fuel / .damages /
      // .cleaning / .lateReturn as plain numbers (calling .toFixed() on them,
      // comparing with > 0). The previous version stored nested objects
      // ({charge, extraKms, ...}) for mileage/fuel/lateReturn and omitted
      // damages/cleaning entirely — which silently broke the invoice and the
      // verification modal's summary (damage/cleaning fees never displayed,
      // and .toFixed() would throw on the object fields).
      const extraCharges = {
        mileage: calculations.mileage.charge,
        fuel: calculations.fuel.charge,
        damages: calculations.damageTotal,
        cleaning: calculations.cleaningFee,
        lateReturn: calculations.late.charge,
        extension: calculations.extension.charge,
        roadside: calculations.roadside,
        earlyReturnCredit: calculations.earlyReturn.credit,
        total: calculations.totalExtraCharges,
        breakdown: {
          earlyReturnUnusedDays: calculations.earlyReturn.unusedDays,
          extensionDaysUsed: calculations.extension.usedDays,
          extensionDaysApproved: calculations.extension.approvedDays,
          extraKms: calculations.mileage.extraKms,
          totalKms: calculations.mileage.totalKms,
          fuelDifference: calculations.fuel.difference,
          daysLate: calculations.late.daysLate,
          hoursLate: calculations.late.hoursLate,
        },
      };

      // Prepare inspection data
      const inspectionData = formatInspectionData({
        type: "return",
        bookingId: booking.id,
        dealerId: booking.dealerId,
        vehicleId: booking.vehicleId || booking.carModel,
        pickupInspectionRef: `bookings/${booking.id}/inspections/pickup`,
        damages: damagesWithPhotos,
        fuelLevel: parseFloat(formData.fuelLevel),
        odometer: parseInt(formData.odometer),
        cleaningCondition: formData.cleaningCondition,
        cleaningFee: calculations.cleaningFee,
        documentsReturned: formData.documentsReturned,
        extraCharges,
        inspector: {
          name: formData.inspectorName,
          timestamp: new Date().toISOString(),
          location: location,
        },
        notes: formData.notes,
        // "completed" here describes the INSPECTION record's own status,
        // not the booking's status — those are two different fields, kept
        // as-is intentionally.
        status: "completed",
      });
      
      // Save to Firestore
      const inspectionRef = doc(db, "bookings", booking.id, "inspections", "return");
      await setDoc(inspectionRef, inspectionData);
      
      // Update booking with extra charges. (Booking status is intentionally
      // NOT touched here — it's set to the terminal "completed" state only
      // at the end of ReturnVerificationModal's handleReleaseDeposit, after
      // customer approval, invoice, and deposit release have all happened.)
      // FIX (schema): this used to write extraCharges as a plain NUMBER
      // (calculations.totalExtraCharges) here, while ReturnVerificationModal
      // and every dashboard that reads booking.extraCharges expect an
      // OBJECT with .total/.mileage/.fuel/etc. It only worked end-to-end
      // because ReturnVerificationModal later overwrites this field with
      // the correct object shape — but for the window between this write
      // and that one, booking.extraCharges was the wrong type. Now writes
      // the same object shape from the start.
      //
      // FIX (currency): every charge here is computed in raw USD
      // (calculateMileageCharge/calculateFuelCharge/calculateLateFee and
      // DamageReport.jsx's penalties are all flat USD figures) with no
      // conversion — while booking.total/totalDisplayed already IS
      // converted to the customer's real currency at booking time. That
      // mismatch is exactly why dashboards/receipts showed a ₹ total next
      // to $ line items. Converts every component using the same
      // exchangeRateAtBooking the original total already used, so
      // everything downstream (dashboards, receipt, invoice email) is
      // consistently in one currency. The /inspections/return subcollection
      // doc above (inspectionData.extraCharges) intentionally stays in raw
      // USD as the canonical dealer-facing record — same
      // canonical-USD-vs-converted-display split bookingCreationService.js
      // already uses for the original booking total.
      const fxRate = booking.exchangeRateAtBooking || 1;
      const round2 = (n) => Math.round(n * 100) / 100;
      const convertedCharges = {
        mileage: round2(calculations.mileage.charge * fxRate),
        fuel: round2(calculations.fuel.charge * fxRate),
        damages: round2(calculations.damageTotal * fxRate),
        cleaning: round2(calculations.cleaningFee * fxRate),
        lateReturn: round2(calculations.late.charge * fxRate),
        extension: round2(calculations.extension.charge * fxRate),
        roadside: round2(calculations.roadside * fxRate),
      };
      const extraChargesTotal = round2(
        convertedCharges.mileage + convertedCharges.fuel + convertedCharges.damages +
        convertedCharges.cleaning + convertedCharges.lateReturn + convertedCharges.extension + convertedCharges.roadside
      );
      // driver_arrived → return_inspected, through the validated transition
      // (the old code wrote the flags with a raw updateDoc and left the status
      // untouched, so nothing in the UI knew the workflow had moved on).
      const earlyCreditConverted = round2(calculations.earlyReturn.credit * fxRate);
      const res = await transitionBookingStatus(booking.id, BOOKING_STATUS.RETURN_INSPECTED, {
        confirmedBy: "dealer",
        reason: "Return inspection completed",
        additionalData: {
          returnInspected: true,
          returnInspectionDate: new Date().toISOString(),
          returnOdometer: inspectionData.odometer,
          returnFuel: inspectionData.fuelLevel,
          extraCharges: {
            ...convertedCharges,
            total: extraChargesTotal,
            earlyReturnCredit: earlyCreditConverted,
            earlyReturnUnusedDays: calculations.earlyReturn.unusedDays,
            exchangeRateAtCharge: fxRate,
            // the day counts the verification screen prints ("6 of 6 day(s) used"); it showed "? of ?" without this
            breakdown: extraCharges.breakdown,
          },
          extraChargesBreakdown: { ...convertedCharges, earlyReturnCredit: earlyCreditConverted },
        },
      });
      if (!res.success) throw new Error(res.error || "Could not advance booking status");
      
      onComplete(inspectionData);
    } catch (error) {
      console.error("Error saving return inspection:", error);
      alert("Failed to save inspection. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const renderStep = () => {
    switch (currentStep) {
      case 0: // New Damage
        return (
          <div>
            <h3 style={{ color: "#fff", marginBottom: "20px" }}>New Damage Report</h3>
            
            {/* Pickup vs Current comparison */}
            {pickupInspection && (
              <div style={{
                background: "rgba(255,255,255,.03)",
                borderRadius: "12px",
                padding: "16px",
                marginBottom: "20px"
              }}>
                <h4 style={{ color: T.cyan, marginBottom: "12px" }}>Comparison with Pickup</h4>
                <div style={{ fontSize: "13px", color: T.textSec }}>
                  <div>Pickup Odometer: {pickupInspection.odometer} km</div>
                  <div>Pickup Fuel: {pickupInspection.fuelLevel}%</div>
                  <div>Pickup Exterior: {pickupInspection.exterior?.scratches} scratches, {pickupInspection.exterior?.dents} dents</div>
                </div>
              </div>
            )}
            
            <DamageReport 
              onAddDamage={handleDamageAdd}
              onRemoveDamage={handleDamageRemove}
              existingDamages={damages}
              penalties={policy.damagePenaltiesUSD}
              currencySymbol={dispSym}
              exchangeRate={dispFx}
            />
            
            <div style={{ marginTop: "20px" }}>
              <PhotoUpload
                section="New Damage Evidence"
                photos={formData.newDamagePhotos}
                onPhotosChange={(photos) => setFormData(prev => ({ ...prev, newDamagePhotos: photos }))}
                maxPhotos={20}
              />
            </div>
          </div>
        );
        
      case 1: // Fuel & Odometer
        return (
          <div>
            <h3 style={{ color: "#fff", marginBottom: "20px" }}>Final Readings</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
              <div>
                <label style={{ color: T.cyan, fontSize: "12px", fontWeight: "600", marginBottom: "8px", display: "block" }}>
                  Current Fuel Level (%) *
                </label>
                <input
                  type="number"
                  value={formData.fuelLevel}
                  onChange={(e) => setFormData(prev => ({ ...prev, fuelLevel: e.target.value }))}
                  placeholder="Enter fuel percentage"
                  min="0"
                  max="100"
                  required
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff"
                  }}
                />
                {pickupInspection && pickupInspection.fuelLevel && (
                  <div style={{ fontSize: "11px", color: T.textSec, marginTop: "4px" }}>
                    Pickup fuel: {pickupInspection.fuelLevel}% · 
                    Difference: {(pickupInspection.fuelLevel - formData.fuelLevel).toFixed(1)}%
                    {pickupInspection.fuelLevel - formData.fuelLevel > 5 && (
                      <span style={{ color: T.orange, marginLeft: "5px" }}>⚠️ Fuel will be charged</span>
                    )}
                  </div>
                )}
              </div>
              
              <div>
                <label style={{ color: T.cyan, fontSize: "12px", fontWeight: "600", marginBottom: "8px", display: "block" }}>
                  Current Odometer (km) *
                </label>
                <input
                  type="number"
                  value={formData.odometer}
                  onChange={(e) => setFormData(prev => ({ ...prev, odometer: e.target.value }))}
                  placeholder="Enter current mileage"
                  required
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff"
                  }}
                />
                {pickupInspection && pickupInspection.odometer && (
                  <div style={{ fontSize: "11px", color: T.textSec, marginTop: "4px" }}>
                    Pickup odometer: {pickupInspection.odometer} km · 
                    Distance driven: {formData.odometer - pickupInspection.odometer} km
                  </div>
                )}
              </div>
              
              <div>
                <label style={{ color: T.cyan, fontSize: "12px", fontWeight: "600", marginBottom: "8px", display: "block" }}>
                  Cleaning Condition
                </label>
                <select
                  value={formData.cleaningCondition}
                  onChange={(e) => setFormData(prev => ({ ...prev, cleaningCondition: e.target.value }))}
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff"
                  }}
                >
                  <option value="clean">Clean (No fee)</option>
                  <option value="moderate">Moderate Dirt ({fmtUSD(policy.cleaningFeeUSD("moderate"))} fee)</option>
                  <option value="dirty">Dirty ({fmtUSD(policy.cleaningFeeUSD("dirty"))} fee)</option>
                  <option value="excessive">Excessively Dirty ({fmtUSD(policy.cleaningFeeUSD("excessive"))} fee)</option>
                </select>
              </div>
            </div>
          </div>
        );
        
      case 2: // Charges Summary
        // FIX: every amount below used to be shown in raw USD regardless of
        // the customer's actual booking currency — the dealer would see
        // (and confirm) a number that didn't match what actually gets
        // charged/stored/invoiced. Converted using the same
        // exchangeRateAtBooking the original booking total already uses.
        const fx = booking.exchangeRateAtBooking || 1;
        const sym = booking.currencySymbol || "$";
        const fmt = (usd) => `${sym}${(usd * fx).toFixed(2)}`;
        return (
          <div>
            <h3 style={{ color: "#fff", marginBottom: "20px" }}>Extra Charges Summary</h3>
            <div style={{
              background: "rgba(255,255,255,.05)",
              borderRadius: "12px",
              padding: "20px",
              marginBottom: "20px"
            }}>
              <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span>Mileage Overcharge</span>
                  <span style={{ color: calculations.mileage.charge > 0 ? T.orange : T.green }}>
                    {fmt(calculations.mileage.charge)}
                  </span>
                </div>
                {calculations.mileage.extraKms > 0 && (
                  <div style={{ fontSize: "11px", color: T.textSec }}>
                    {calculations.mileage.extraKms} extra km @ {sym}{(policy.extraKmRateUSD * fx).toFixed(2)}/km
                    {" "}({policy.includedKmsPerDay} km/day included)
                  </div>
                )}
                {chargeBlockers.map((msg, i) => (
                  <div key={`b${i}`} style={{ marginTop: "8px", padding: "8px 10px", borderRadius: "8px", background: "rgba(239,68,68,.1)", border: "1px solid rgba(239,68,68,.4)", color: T.red, fontSize: "11px", fontWeight: "600" }}>
                    ⛔ {msg}
                  </div>
                ))}
                {chargeWarnings.map((msg, i) => (
                  <div key={i} style={{ marginTop: "8px", padding: "8px 10px", borderRadius: "8px", background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.3)", color: "#f59e0b", fontSize: "11px" }}>
                    ⚠️ {msg}
                  </div>
                ))}
                {chargeWarnings.length > 0 && chargeBlockers.length === 0 && (
                  <label style={{ display: "flex", alignItems: "flex-start", gap: "8px", marginTop: "10px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={ackedOdometer === formData.odometer}
                      onChange={(e) => setAckedOdometer(e.target.checked ? formData.odometer : null)}
                      style={{ width: "16px", height: "16px", marginTop: "2px", flexShrink: 0 }}
                    />
                    <span style={{ fontSize: "11px", color: T.textSec }}>
                      I have double-checked the pickup and return odometer readings and confirm these charges are correct.
                    </span>
                  </label>
                )}
              </div>
              
              <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span>Fuel Refill</span>
                  <span style={{ color: calculations.fuel.charge > 0 ? T.orange : T.green }}>
                    {fmt(calculations.fuel.charge)}
                  </span>
                </div>
                {calculations.fuel.difference > 0 && (
                  <div style={{ fontSize: "11px", color: T.textSec }}>
                    {calculations.fuel.difference}% fuel missing
                  </div>
                )}
              </div>
              
              {calculations.extension.approvedDays > 0 && (
                <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                    <span>Trip Extension</span>
                    <span style={{ color: calculations.extension.charge > 0 ? T.orange : T.green }}>
                      {fmt(calculations.extension.charge)}
                    </span>
                  </div>
                  <div style={{ fontSize: "11px", color: T.textSec }}>
                    {calculations.extension.approvedDays} extra day(s) were approved; {calculations.extension.usedDays} used.
                    {calculations.extension.usedDays === 0 ? " Returned by the original return time, so nothing is charged." : " Charged only for the days used."}
                  </div>
                </div>
              )}

              {calculations.late.charge > 0 && (
                <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                    <span>Late Return Fee</span>
                    <span style={{ color: T.red }}>{fmt(calculations.late.charge)}</span>
                  </div>
                  <div style={{ fontSize: "11px", color: T.textSec }}>
                    {calculations.late.hoursLate} hour(s) past the return time. 2 hours' grace, then 10% of the daily rate per hour (up to 1.5× the daily rate per day).
                  </div>
                </div>
              )}
              
              <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span>Damages ({damages.length} item{damages.length !== 1 ? "s" : ""})</span>
                  <span style={{ color: T.red }}>{fmt(calculations.damageTotal)}</span>
                </div>
                {damages.map(d => (
                  <div key={d.id} style={{ fontSize: "11px", color: T.textSec, marginTop: "4px" }}>
                    • {d.severity}: {d.description} ({fmt(d.penalty)})
                  </div>
                ))}
              </div>
              
              <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Cleaning Fee</span>
                  <span style={{ color: calculations.cleaningFee > 0 ? T.orange : T.green }}>
                    {fmt(calculations.cleaningFee)}
                  </span>
                </div>
              </div>
              
              {calculations.roadside > 0 && (
                <div style={{ marginBottom: "15px", paddingBottom: "15px", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>Roadside help (accepted by the customer)</span>
                    <span style={{ color: T.orange }}>{fmt(calculations.roadside)}</span>
                  </div>
                </div>
              )}

              {roadsideSkipped && (
                <div style={{ marginBottom: "15px", padding: "10px 12px", borderRadius: "10px", background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.25)", color: "#f59e0b", fontSize: "12px" }}>
                  Roadside help of ₹{roadsideInr.toLocaleString("en-IN")} is not in this bill, because this booking is not in INR. Settle it with the customer separately.
                </div>
              )}

              {roadsideOpen.count > 0 && (
                <div style={{ marginBottom: "15px", padding: "10px 12px", borderRadius: "10px", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.25)", color: "#fca5a5", fontSize: "12px" }}>
                  {roadsideOpen.count} roadside charge{roadsideOpen.count !== 1 ? "s" : ""} (₹{roadsideOpen.total.toLocaleString("en-IN")}) {roadsideOpen.count !== 1 ? "are" : "is"} still waiting for the customer or disputed, so {roadsideOpen.count !== 1 ? "they are" : "it is"} NOT in this bill yet.
                </div>
              )}

              <div style={{ marginTop: "15px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "18px", fontWeight: "800" }}>
                  <span style={{ color: T.cyan }}>Total Extra Charges</span>
                  <span style={{ color: T.orange }}>{fmt(calculations.totalExtraCharges)}</span>
                </div>
              </div>

              {calculations.earlyReturn.credit > 0 && (
                <div style={{ marginTop: "15px", paddingTop: "15px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                    <span>Early Return Credit ({calculations.earlyReturn.unusedDays} unused day{calculations.earlyReturn.unusedDays !== 1 ? "s" : ""}, 50%)</span>
                    <span style={{ color: T.green }}>-{fmt(calculations.earlyReturn.credit)}</span>
                  </div>
                  <div style={{ fontSize: "12px", color: T.textSec }}>
                    {calculations.earlyReturn.credit >= calculations.totalExtraCharges
                      ? `The credit covers all extra charges. ${fmt(calculations.earlyReturn.credit - calculations.totalExtraCharges)} goes back to the customer with the deposit.`
                      : `Extra charges after the credit: ${fmt(calculations.totalExtraCharges - calculations.earlyReturn.credit)}`}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
        
      case 3: // Review & Complete
        return (
          <div>
            <h3 style={{ color: "#fff", marginBottom: "20px" }}>Review & Complete Return</h3>
            <div style={{
              background: "rgba(255,255,255,.03)",
              borderRadius: "12px",
              padding: "20px",
              marginBottom: "20px"
            }}>
              <div style={{ marginBottom: "15px" }}>
                <strong style={{ color: "#fff" }}>Final Readings:</strong>
                <p style={{ color: T.textSec, fontSize: "13px" }}>
                  Fuel: {formData.fuelLevel}%<br />
                  Odometer: {formData.odometer} km
                </p>
              </div>
              
              <div style={{ marginBottom: "15px" }}>
                <strong style={{ color: "#fff" }}>Damages Found:</strong>
                <p style={{ color: T.textSec, fontSize: "13px" }}>
                  {damages.length} damage report{damages.length !== 1 ? "s" : ""}
                </p>
              </div>
              
              <div style={{ marginBottom: "15px" }}>
                <strong style={{ color: "#fff" }}>Documents Returned:</strong>
                <div style={{ marginTop: "8px" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "5px" }}>
                    <input
                      type="checkbox"
                      checked={formData.documentsReturned.rc}
                      onChange={(e) => setFormData(prev => ({
                        ...prev,
                        documentsReturned: { ...prev.documentsReturned, rc: e.target.checked }
                      }))}
                    />
                    Registration Certificate
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <input
                      type="checkbox"
                      checked={formData.documentsReturned.insurance}
                      onChange={(e) => setFormData(prev => ({
                        ...prev,
                        documentsReturned: { ...prev.documentsReturned, insurance: e.target.checked }
                      }))}
                    />
                    Insurance Certificate
                  </label>
                </div>
              </div>
              
              <div style={{ marginBottom: "15px" }}>
                <label style={{ color: T.cyan, fontSize: "12px", fontWeight: "600", marginBottom: "8px", display: "block" }}>
                  Additional Notes
                </label>
                <textarea
                  value={formData.notes}
                  onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                  rows={3}
                  placeholder="Any additional notes about the return..."
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff",
                    resize: "vertical"
                  }}
                />
              </div>
              
              <div>
                <label style={{ color: T.cyan, fontSize: "12px", fontWeight: "600", marginBottom: "8px", display: "block" }}>
                  Inspector Name *
                </label>
                <input
                  type="text"
                  value={formData.inspectorName}
                  onChange={(e) => setFormData(prev => ({ ...prev, inspectorName: e.target.value }))}
                  placeholder="Enter your name"
                  required
                  style={{
                    width: "100%",
                    padding: "10px",
                    background: "rgba(255,255,255,.05)",
                    border: "1px solid rgba(255,255,255,.1)",
                    borderRadius: "8px",
                    color: "#fff"
                  }}
                />
              </div>
            </div>
          </div>
        );
        
      default:
        return null;
    }
  };

  const isStepValid = () => {
    if (currentStep === 0) return true; // Damage reporting is optional
    if (currentStep === 1) {
      return formData.fuelLevel && formData.odometer;
    }
    if (currentStep === 2) {
      return !chargeGateClosed;
    }
    if (currentStep === 3) {
      return formData.inspectorName.trim() && !chargeGateClosed;
    }
    return true;
  };

  return (
    <div style={{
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
      overflowY: "auto"
    }}>
      <div style={{
        maxWidth: "800px",
        width: "100%",
        background: "#0c0c16",
        borderRadius: "24px",
        border: `1px solid ${T.cyan}33`,
        maxHeight: "90vh",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden"
      }}>
        {/* Header */}
        <div style={{
          padding: "20px 24px",
          borderBottom: "1px solid rgba(255,255,255,.1)",
          background: "rgba(0,0,0,.3)"
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <h2 style={{ color: T.cyan, margin: 0 }}>
              🔄 Return Inspection
            </h2>
            <button
              onClick={onCancel}
              style={{
                background: "none",
                border: "none",
                color: T.textSec,
                fontSize: "24px",
                cursor: "pointer"
              }}
            >
              ×
            </button>
          </div>
          
          {/* Progress steps */}
          <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
            {steps.map((step, index) => (
              <button
                key={step.field}
                onClick={() => setCurrentStep(index)}
                style={{
                  padding: "6px 12px",
                  borderRadius: "20px",
                  background: currentStep === index ? T.cyan + "20" : "rgba(255,255,255,.05)",
                  border: currentStep === index ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.1)",
                  color: currentStep === index ? T.cyan : T.textSec,
                  fontSize: "11px",
                  cursor: "pointer",
                  fontWeight: "600"
                }}
              >
                {step.icon} {step.title}
              </button>
            ))}
          </div>
        </div>
        
        {/* Content */}
        <div style={{ flex: 1, overflowY: "auto", padding: "24px" }}>
          {renderStep()}
        </div>
        
        {/* Footer */}
        {chargeGateClosed && currentStep >= 2 && (
          <div style={{ padding: "8px 24px", color: "#f59e0b", fontSize: "12px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
            {chargeBlockers.length > 0
              ? "Correct the odometer reading before continuing."
              : "Confirm the odometer check on the Charges Summary step to continue."}
          </div>
        )}
        <div style={{
          padding: "16px 24px",
          borderTop: "1px solid rgba(255,255,255,.1)",
          display: "flex",
          justifyContent: "space-between",
          gap: "12px"
        }}>
          <button
            onClick={() => currentStep > 0 ? setCurrentStep(currentStep - 1) : onCancel()}
            style={{
              padding: "10px 24px",
              background: "rgba(255,255,255,.05)",
              border: "1px solid rgba(255,255,255,.1)",
              borderRadius: "10px",
              color: "#fff",
              cursor: "pointer",
              fontWeight: "600"
            }}
          >
            {currentStep > 0 ? "← Back" : "Cancel"}
          </button>
          
          {currentStep < steps.length - 1 ? (
            <button
              onClick={() => setCurrentStep(currentStep + 1)}
              disabled={!isStepValid()}
              style={{
                padding: "10px 24px",
                background: isStepValid() ? `linear-gradient(135deg, #4338ca, ${T.cyan})` : "rgba(255,255,255,.1)",
                border: "none",
                borderRadius: "10px",
                color: "#fff",
                cursor: isStepValid() ? "pointer" : "not-allowed",
                fontWeight: "600",
                opacity: isStepValid() ? 1 : 0.5
              }}
            >
              Next →
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={loading || !isStepValid()}
              style={{
                padding: "10px 24px",
                background: `linear-gradient(135deg, ${T.green}, #16a34a)`,
                border: "none",
                borderRadius: "10px",
                color: "#fff",
                cursor: loading ? "not-allowed" : "pointer",
                fontWeight: "600",
                opacity: loading ? 0.7 : 1
              }}
            >
              {loading ? "Processing..." : "Complete & Generate Invoice →"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}