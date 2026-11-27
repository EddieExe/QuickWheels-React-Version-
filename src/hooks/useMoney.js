// src/hooks/useMoney.js
//
// One way to show money on the dealer and admin dashboards, in WHATEVER
// currency the signed-in user picked in their profile (CurrencyContext keeps
// that choice in Firestore users/{email}.preferredCurrency, so it follows them
// across devices and applies to every screen automatically).
//
// Two kinds of amounts exist in this app, and they convert differently:
//
//   money(usd, opts)
//       For canonical USD figures — booking.total, summed revenue, car.price,
//       penalties. Converted USD -> the viewer's currency at the CURRENT rate.
//
//   moneyFrom(amount, booking, opts)
//       For figures stored in the booking's OWN currency — totalDisplayed,
//       finalAmount, extraCharges, depositReleased. Converted booking currency
//       -> USD (with the rate locked at booking time) -> the viewer's currency.
//       If the booking is already in the viewer's currency the stored number is
//       shown untouched, so an INR dealer sees INR bookings to the exact rupee.
//
// What this does NOT touch, on purpose: receipts, invoices and emails. Those are
// documents of what the customer actually paid and stay in the booking's
// currency.
//
//   local(amount, opts)
//       Format an amount that is ALREADY in the viewer's currency (no conversion).
//
// opts: { decimals = 2 (max fraction digits), fixed = false (always show that
//         many), compact = false (1.2K / 3.4L / 1.5Cr style for chart labels),
//         code = false ("INR 57,406" instead of "₹57,406", for PDF text) }

import { useCallback } from "react";
import { useCurrency } from "../context/CurrencyContext";
import { FALLBACK_RATES } from "../utils/currencyUtils";

const LOCALE = { INR: "en-IN" }; // lakh/crore digit grouping for rupees

function compactNumber(v, currency) {
  const n = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (currency === "INR") {
    if (n >= 1e7) return `${sign}${(n / 1e7).toFixed(1)}Cr`;
    if (n >= 1e5) return `${sign}${(n / 1e5).toFixed(1)}L`;
    if (n >= 1e3) return `${sign}${(n / 1e3).toFixed(1)}K`;
  } else {
    if (n >= 1e6) return `${sign}${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${sign}${(n / 1e3).toFixed(1)}K`;
  }
  return `${sign}${Math.round(n)}`;
}

// If a screen is ever rendered outside <CurrencyProvider> this falls back to
// USD instead of crashing the whole dashboard.
function readCurrency() {
  try {
    return useCurrency();
  } catch {
    return null;
  }
}

export default function useMoney() {
  const ctx = readCurrency();
  const currency = ctx?.currency || "USD";
  const symbol = ctx?.symbol || "$";
  const rates = ctx?.rates;

  const rateOf = useCallback(
    (code) => rates?.[code]?.rate ?? FALLBACK_RATES[code] ?? 1,
    [rates],
  );
  const rate = rateOf(currency);

  const format = useCallback(
    (value, { decimals = 2, fixed = false, compact = false, code = false } = {}) => {
      const v = Number(value) || 0;
      // code: true prints "INR 57,406" instead of "₹57,406" — for jsPDF/PDF text,
      // whose built-in fonts cannot draw ₹ or د.إ (they come out as garbage).
      const sign = code ? `${currency} ` : symbol;
      if (compact) return `${sign}${compactNumber(v, currency)}`;
      const d = currency === "JPY" ? 0 : decimals;
      // Paise/cents are noise on big totals: from 1,000 up show whole units
      // (unless the caller asked for fixed decimals, e.g. an average).
      const maxDecimals = fixed ? d : Math.abs(v) >= 1000 ? 0 : d;
      return `${sign}${v.toLocaleString(LOCALE[currency], {
        minimumFractionDigits: fixed ? d : 0,
        maximumFractionDigits: maxDecimals,
      })}`;
    },
    [symbol, currency],
  );

  const money = useCallback((usd, opts) => format((Number(usd) || 0) * rate, opts), [format, rate]);

  const moneyFrom = useCallback(
    (amount, booking, opts) => {
      const bookingCurrency = booking?.currency || "USD";
      if (bookingCurrency === currency) return format(amount, opts); // already in the viewer's currency
      const bookingRate =
        booking?.exchangeRateAtBooking || (bookingCurrency === "USD" ? 1 : rateOf(bookingCurrency));
      return money((Number(amount) || 0) / bookingRate, opts);
    },
    [currency, format, money, rateOf],
  );

  // local(amount): format a number that is ALREADY in the viewer's currency
  // (no conversion) — e.g. an illustrative example amount.
  return { money, moneyFrom, local: format, symbol, currency, rate };
}