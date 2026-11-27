// src/config/extraChargePolicy.js
//
// ONE place that decides what the return-inspection extra charges cost.
//
// WHY THIS EXISTS: the old code priced everything as flat USD figures
// ($0.50/km, $1.50/L, $50 cleaning, $30-$1000 damage) and only converted to the
// customer's currency afterwards. In INR that meant ₹48 per extra km, ₹144 per
// litre and ₹4,800 for a dirty car — while a whole day's rental was ~₹7,500.
// A ₹15,000 booking turned into a ₹66,000 bill.
//
// HOW IT WORKS NOW
//  • Prices are defined in the booking's LOCAL currency (LOCAL_TABLES), so they
//    can be set to what that market actually charges. Currencies without a
//    table fall back to the USD defaults scaled by the booking's locked rate.
//  • The extra-km price is derived from THIS car's daily rate, so a budget hatch
//    and a premium SUV are charged proportionally, then clamped to a sane
//    per-currency floor/cap.
//  • A booking (or later, a car/dealer setting) can override any of it via
//    booking.chargePolicy — amounts in the BOOKING's currency:
//      { includedKmsPerDay, extraKmRate, fuelPricePerLiter, tankLiters }
//  • Internally the app still calculates in canonical USD and converts with
//    exchangeRateAtBooking, so everything downstream (ledger, receipts, invoice
//    email) is unchanged. Every *USD value returned here is already divided by
//    the booking's rate for that reason.
//
// TO CHANGE PRICING: edit LOCAL_TABLES / POLICY_DEFAULTS below. Nothing else.

export const POLICY_DEFAULTS = {
  includedKmsPerDay: 250, // typical self-drive allowance; customer should see this at booking
  // Extra km costs this fraction of the per-km value of the daily rate
  // (dailyRate / includedKmsPerDay). 0.5 => ~₹15/km on a ₹7,500/day car.
  extraKmFractionOfPerKmValue: 0.5,
  tankLiters: 50,
  // Flag charges that look wrong instead of silently billing them.
  warnExtraKmChargeOverBaseRatio: 0.5, // extra-km charge > 50% of the base rental
  warnKmPerDayOver: 800, // implausible daily distance => odometer typo?
  blockKmPerDay: 1500, // physically implausible (~20h of driving/day) => must be corrected, not acknowledged
  // Refundable security deposit = this many days of the car's own daily rate,
  // clamped to the per-currency floor/cap below (so a cheap hatchback is never
  // asked for a premium-car deposit, and no car is ever asked for a huge one).
  depositDays: 1.5,
};

// Amounts are in the LOCAL currency of the key.
const LOCAL_TABLES = {
  INR: {
    fuelPerLiter: 105,
    cleaning: { moderate: 500, dirty: 1000, excessive: 2000 },
    damage: { minor: 1500, moderate: 5000, major: 20000, severe: 50000 },
    extraKmFloor: 8,
    extraKmCap: 25,
    // Typical Indian self-drive range: ~₹2,000 (economy) to ~₹10,000 (premium).
    deposit: { floor: 2000, cap: 10000, roundTo: 500 },
  },
};

// The rupee price list, shown on the Terms page so the page can never differ from what is billed.
export const INR_PRICES = LOCAL_TABLES.INR;

// Fallback for currencies with no table: USD-scale defaults × the booking's rate.
const USD_DEFAULTS = {
  fuelPerLiter: 1.0,
  cleaning: { moderate: 25, dirty: 50, excessive: 100 },
  damage: { minor: 30, moderate: 100, major: 350, severe: 1000 },
  extraKmFloor: 0.25,
  extraKmCap: 0.75,
  deposit: { floor: 50, cap: 250, roundTo: 5 },
};

const scaleTable = (t, k) => ({
  fuelPerLiter: t.fuelPerLiter * k,
  cleaning: Object.fromEntries(Object.entries(t.cleaning).map(([a, b]) => [a, b * k])),
  damage: Object.fromEntries(Object.entries(t.damage).map(([a, b]) => [a, b * k])),
  extraKmFloor: t.extraKmFloor * k,
  extraKmCap: t.extraKmCap * k,
  // Unlisted currency: scale the USD floor/cap, round to whole units.
  deposit: { floor: t.deposit.floor * k, cap: t.deposit.cap * k, roundTo: 1 },
});

const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

export function getChargePolicy(booking = {}) {
  const currency = booking.currency || "USD";
  const rate = booking.exchangeRateAtBooking || 1;
  const table = LOCAL_TABLES[currency] || scaleTable(USD_DEFAULTS, rate);
  const o = booking.chargePolicy || {};

  const days =
    booking.days ||
    Math.max(1, Math.ceil((new Date(booking.dropoffDate) - new Date(booking.pickupDate)) / 86400000) || 1);
  // carTotal/total are the canonical USD figures (see bookingCreationService).
  const dailyRateUSD = ((booking.carTotal ?? booking.total ?? 0) / days) || 0;
  const dailyRateLocal = dailyRateUSD * rate;

  const includedKmsPerDay = o.includedKmsPerDay || POLICY_DEFAULTS.includedKmsPerDay;
  const derivedKmLocal = (dailyRateLocal / includedKmsPerDay) * POLICY_DEFAULTS.extraKmFractionOfPerKmValue;
  const extraKmLocal = o.extraKmRate ?? clamp(derivedKmLocal || table.extraKmFloor, table.extraKmFloor, table.extraKmCap);

  const toUSD = (local) => local / rate;

  return {
    currency,
    rate,
    days,
    dailyRateUSD,
    includedKmsPerDay,
    tankLiters: o.tankLiters || booking.tankLiters || POLICY_DEFAULTS.tankLiters,
    extraKmRateUSD: toUSD(extraKmLocal),
    fuelPricePerLiterUSD: toUSD(o.fuelPricePerLiter ?? table.fuelPerLiter),
    cleaningFeeUSD: (condition) => toUSD(table.cleaning[condition] || 0),
    damagePenaltiesUSD: Object.fromEntries(Object.entries(table.damage).map(([k, v]) => [k, toUSD(v)])),
  };
}

/**
 * Refundable security deposit for a booking, in the BOOKING's currency.
 *
 * Order of precedence:
 *   1. booking.securityDeposit      — already locked in at pickup (never recomputed)
 *   2. booking.chargePolicy.securityDeposit — explicit per-booking override
 *   3. the dealer's own setting (options.dealerDeposit, entered in ₹ on the
 *      dealer's settings page) — INR bookings only, and clamped to the
 *      platform floor/cap so no dealer can set an excessive deposit
 *   4. policy: depositDays × the car's daily rate, clamped to floor/cap and
 *      rounded (INR: ₹500 steps). Deterministic, so recomputing later for an
 *      older booking gives the same figure the dealer saw at pickup.
 *
 * It is collected at pickup (PickupPaymentModal), held for the trip, and
 * returned at the end minus any extra charges (ReturnVerificationModal).
 */
export function getDepositPolicy(booking = {}, { dealerDeposit } = {}) {
  const currency = booking.currency || "USD";
  const rate = booking.exchangeRateAtBooking || 1;

  const stored = Number(booking.securityDeposit);
  if (stored > 0) return { amount: stored, currency, rate, basis: "stored" };

  const override = Number(booking.chargePolicy?.securityDeposit);
  if (override > 0) return { amount: override, currency, rate, basis: "override" };

  const table = LOCAL_TABLES[currency] || scaleTable(USD_DEFAULTS, rate);
  const { floor, cap, roundTo } = table.deposit;

  // The dealer setting is in ₹, so it can only be applied as-is to INR bookings.
  const dealerValue = Number(dealerDeposit);
  if (currency === "INR" && dealerValue > 0) {
    return { amount: clamp(Math.round(dealerValue), floor, cap), currency, rate, basis: "dealer" };
  }

  const { dailyRateUSD } = getChargePolicy(booking);
  const raw = dailyRateUSD * rate * POLICY_DEFAULTS.depositDays;
  const clamped = clamp(raw || floor, floor, cap);
  const rounded = clamp(Math.round(clamped / roundTo) * roundTo, floor, cap);
  return { amount: rounded, currency, rate, basis: "policy" };
}

/**
 * Human-readable sanity warnings for the dealer, shown BEFORE the charges are
 * confirmed. Nothing is blocked — the dealer can legitimately have a heavy trip —
 * but an odometer typo or a runaway figure should never be billed unnoticed.
 */
export function getChargeWarnings({ extraKmCharge = 0, baseRental = 0, totalKms = 0, days = 1 }) {
  const w = [];
  if (baseRental > 0 && extraKmCharge > baseRental * POLICY_DEFAULTS.warnExtraKmChargeOverBaseRatio) {
    w.push(
      `Extra-mileage charge is ${Math.round((extraKmCharge / baseRental) * 100)}% of the base rental. Please double-check the odometer readings.`,
    );
  }
  if (days > 0 && totalKms / days > POLICY_DEFAULTS.warnKmPerDayOver) {
    w.push(`${Math.round(totalKms / days)} km/day is unusually high — confirm the return odometer was entered correctly.`);
  }
  return w;
}

/**
 * Hard stops: figures so implausible they can only be a data-entry error.
 * Unlike warnings, these cannot be acknowledged — the dealer must fix the
 * odometer reading before the return inspection can be submitted.
 */
export function getChargeBlockers({ totalKms = 0, days = 1 }) {
  const b = [];
  if (days > 0 && totalKms / days > POLICY_DEFAULTS.blockKmPerDay) {
    b.push(
      `${Math.round(totalKms / days)} km/day is not physically plausible. Go back to "Fuel & Odometer" and correct the return odometer reading.`,
    );
  }
  return b;
}