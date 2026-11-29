/**
 * bookingCreationService.js — Production-Grade Booking Service
 *
 * Implements atomic, production-safe booking creation for QuickWheels.
 * Enforces backend data integrity, dealer approval, car availability,
 * cross-user date conflict checks, canonical USD pricing, locked-in display
 * currency values, and non-blocking email status tracking.
 */

import { db } from "../firebase";
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  runTransaction,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";
import { sendBookingReceipt } from "../utils/emailService";

/**
 * Checks if two date ranges overlap.
 */
export function datesOverlap(existingPickup, existingDropoff, newPickup, newDropoff) {
  if (!existingPickup || !existingDropoff || !newPickup || !newDropoff) return false;
  const ep = new Date(existingPickup + "T00:00:00");
  const ed = new Date(existingDropoff + "T00:00:00");
  const np = new Date(newPickup + "T00:00:00");
  const nd = new Date(newDropoff + "T00:00:00");
  return np < ed && nd > ep;
}

/**
 * Canonical pricing definitions for add-ons.
 */
export const CANONICAL_ADDONS = {
  1: { id: 1, name: "Child Safety Seats", price: 10 },
  2: { id: 2, name: "Wi-Fi Hotspot", price: 8 },
  3: { id: 3, name: "Roadside Assistance", price: 15 },
  4: { id: 4, name: "Insurance Package", price: 20 },
};

/**
 * Executes one atomic booking creation flow.
 *
 * @param {object} params
 * @param {object} params.user - Current Auth User ({ uid, email, displayName })
 * @param {object} params.selectedCar - Car object ({ id, dealerId, price, model, ... })
 * @param {object} params.bookingData - Booking details ({ pickup, dropoff, pickupDate, dropoffDate, tripType })
 * @param {Array} params.selectedAddons - Selected add-ons list
 * @param {string} params.paymentMethod - "cash" | "card" | "upi"
 * @param {object} params.currencyContext - { currency, symbol, rates }
 *
 * @returns {Promise<{ success: boolean, booking?: object, docId?: string, emailStatus?: string, error?: string, code?: string, details?: object }>}
 */
export async function createAtomicBooking({
  user,
  selectedCar,
  bookingData,
  selectedAddons = [],
  paymentMethod = "cash",
  currencyContext = {},
}) {
  // ── 1. Auth & Input Validation ─────────────────────────────
  if (!user?.uid || !user?.email) {
    return {
      success: false,
      code: "AUTH_REQUIRED",
      error: "You must be signed in to make a booking.",
    };
  }

  if (!selectedCar?.id || !selectedCar?.dealerId) {
    return {
      success: false,
      code: "MISSING_CAR_DATA",
      error: "Vehicle listing is incomplete or missing dealer information.",
    };
  }

  if (!bookingData?.pickupDate || !bookingData?.dropoffDate) {
    return {
      success: false,
      code: "MISSING_BOOKING_DATES",
      error: "Pickup and dropoff dates are required.",
    };
  }

  // Date Parsing & Bounds Verification
  const pickupDateObj = new Date(bookingData.pickupDate + "T00:00:00");
  const dropoffDateObj = new Date(bookingData.dropoffDate + "T00:00:00");
  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);

  const maxPickupDate = new Date(todayMidnight);
  maxPickupDate.setDate(maxPickupDate.getDate() + 90);

  if (isNaN(pickupDateObj.getTime()) || isNaN(dropoffDateObj.getTime())) {
    return {
      success: false,
      code: "INVALID_DATES",
      error: "Selected dates are invalid. Please re-enter your dates.",
    };
  }

  if (pickupDateObj < todayMidnight) {
    return {
      success: false,
      code: "PICKUP_IN_PAST",
      error: "Pickup date cannot be in the past.",
    };
  }

  if (pickupDateObj > maxPickupDate) {
    return {
      success: false,
      code: "PICKUP_TOO_FAR",
      error: "Pickup date cannot be more than 90 days in advance.",
    };
  }

  if (dropoffDateObj <= pickupDateObj) {
    return {
      success: false,
      code: "DROPOFF_BEFORE_PICKUP",
      error: "Dropoff date must be after pickup date.",
    };
  }

  const durationDays = Math.max(
    1,
    Math.ceil((dropoffDateObj - pickupDateObj) / (1000 * 60 * 60 * 24)),
  );

  if (durationDays > 30) {
    return {
      success: false,
      code: "DURATION_EXCEEDED",
      error: "Maximum rental duration is 30 days per booking.",
    };
  }

  // ── 2. Pre-Fetch Active Bookings for Conflict Checks ────────
  // FIX: carBookingsSnap previously queried the full /bookings collection
  // across ALL users to check for date conflicts on this car — which is
  // exactly why /bookings needed a wide-open `list` rule (any signed-in
  // user could list every OTHER user's full booking documents: name,
  // email, totals, everything). Now reads from /bookingAvailability, a
  // denormalized index containing only {carId, dealerId, userId,
  // pickupDate, dropoffDate, status} — zero PII — seeded by this same
  // function below (tx.set alongside the real booking write) and kept in
  // sync by bookingStatus.js's transitionBookingStatus() on
  // cancel/complete/no-show. /bookings' own `list` rule can now be
  // scoped to owner/dealer/admin-only.
  const carBookingsSnap = await getDocs(
    query(
      collection(db, "bookingAvailability"),
      where("carId", "==", selectedCar.id),
      where("status", "in", ["confirmed", "on_hold", "pending_approval"]),
    ),
  );

  // Query user's own active bookings for duplicate/overlap checks
  const userBookingsSnap = await getDocs(
    query(
      collection(db, "bookings"),
      where("userId", "==", user.uid),
      where("status", "in", ["confirmed", "on_hold", "pending_approval"]),
    ),
  );

  let hasDuplicateUserBooking = false;
  let hasUserOverlap = false;
  let userOverlapDetails = null;

  userBookingsSnap.forEach((d) => {
    const b = d.data();
    if (!b.pickupDate || !b.dropoffDate) return;
    if (
      datesOverlap(
        b.pickupDate,
        b.dropoffDate,
        bookingData.pickupDate,
        bookingData.dropoffDate,
      )
    ) {
      if (b.carId === selectedCar.id) {
        hasDuplicateUserBooking = true;
      } else {
        hasUserOverlap = true;
        userOverlapDetails = {
          carModel: b.carModel,
          pickup: b.pickup || b.pickupLocation || "—",
          dropoff: b.dropoff || "—",
          pickupDate: b.pickupDate,
          dropoffDate: b.dropoffDate,
        };
      }
    }
  });

  if (hasDuplicateUserBooking) {
    return {
      success: false,
      code: "DUPLICATE_USER_BOOKING",
      error: "You already have a booking for this car during these dates.",
    };
  }

  if (hasUserOverlap) {
    return {
      success: false,
      code: "OVERLAP_USER_BOOKING",
      error: "You have another active booking during these dates.",
      details: userOverlapDetails,
    };
  }

  let isBookedByOtherUser = false;
  carBookingsSnap.forEach((d) => {
    const b = d.data();
    if (!b.pickupDate || !b.dropoffDate) return;
    if (
      b.userId !== user.uid &&
      datesOverlap(
        b.pickupDate,
        b.dropoffDate,
        bookingData.pickupDate,
        bookingData.dropoffDate,
      )
    ) {
      isBookedByOtherUser = true;
    }
  });

  if (isBookedByOtherUser) {
    return {
      success: false,
      code: "CAR_BOOKED_BY_OTHER",
      error: "This vehicle was reserved by another customer for your selected dates.",
    };
  }

  // ── 3. Atomic Transaction (Server Read & Write) ─────────────
  try {
    // DIAGNOSTIC: Log auth state before transaction
    console.log("[bookingCreationService] Auth Check:", {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      timestamp: new Date().toISOString(),
    });

    const result = await runTransaction(db, async (tx) => {
      // Read Dealer Doc
      const dealerRef = doc(db, "dealers", selectedCar.dealerId);
      const dealerSnap = await tx.get(dealerRef);
      // The dealer must be approved AND have verified documents (the security rules enforce this too).
      if (
        !dealerSnap.exists() ||
        dealerSnap.data().status !== "approved" ||
        dealerSnap.data().verificationStatus !== "verified"
      ) {
        throw new Error("DEALER_INACTIVE");
      }
      const dealerData = dealerSnap.data();

      // Read Car Doc
      const carRef = doc(
        db,
        "dealers",
        selectedCar.dealerId,
        "cars",
        selectedCar.id,
      );
      const carSnap = await tx.get(carRef);
      if (!carSnap.exists()) {
        throw new Error("CAR_NOT_FOUND");
      }
      const carData = carSnap.data();
      if (carData.isAvailable === false) {
        throw new Error("CAR_UNAVAILABLE");
      }

      // Authoritative Pricing Calculation
      const carBasePriceUSD =
        Number(carData.price) > 0 ? Number(carData.price) : Number(selectedCar.price) || 0;

      const verifiedAddons = (selectedAddons || [])
        .filter((a) => CANONICAL_ADDONS[a.id])
        .map((a) => ({
          id: a.id,
          name: CANONICAL_ADDONS[a.id].name,
          price: CANONICAL_ADDONS[a.id].price,
        }));

      const addonsTotalUSD = verifiedAddons.reduce(
        (sum, a) => sum + a.price * durationDays,
        0,
      );
      const carTotalUSD = carBasePriceUSD * durationDays;
      const totalUSD = carTotalUSD + addonsTotalUSD;

      // Currency Display Conversion
      const currency = currencyContext.currency || "USD";
      const currencySymbol = currencyContext.symbol || "$";
      const rate = currencyContext.rates?.[currency]?.rate || 1;

      const totalDisplayed = Math.round(totalUSD * rate * 100) / 100;
      const carTotalDisplayed = Math.round(carTotalUSD * rate * 100) / 100;
      const addonsTotalDisplayed = Math.round(addonsTotalUSD * rate * 100) / 100;

      const newBookingRef = doc(collection(db, "bookings"));
      const bookingId = "QW-" + Date.now();
      const approvalDeadline = new Date(Date.now() + 60 * 60 * 1000);
      const now = new Date();

      const bookingPayload = {
        bookingId,
        userId: user.uid,
        userEmail: user.email,
        userName: user.displayName || user.email.split("@")[0],
        carId: carSnap.id,
        carModel: carData.model,
        carImage:
          carData.image || (carData.images && carData.images[0]) || "",
        dealerId: selectedCar.dealerId,
        dealerName: dealerData.businessName || null,
        pickup: bookingData.pickup,
        dropoff: bookingData.dropoff,
        pickupDate: bookingData.pickupDate,
        dropoffDate: bookingData.dropoffDate,
        days: durationDays,
        tripType: bookingData.tripType || "One Way",

        // Proof of what the customer accepted when booking (Terms, Privacy and Cancellation policy).
        termsAcceptedAt: bookingData.termsAcceptedAt || null,
        termsVersion: bookingData.termsVersion || null,

        // Canonical USD Ledger (Immutable)
        baseCurrency: "USD",
        total: totalUSD,
        carTotal: carTotalUSD,
        addonsTotal: addonsTotalUSD,

        // Display Currency (Locked at booking time)
        currency,
        currencySymbol,
        exchangeRateAtBooking: rate,
        totalDisplayed,
        carTotalDisplayed,
        addonsTotalDisplayed,

        addons: verifiedAddons,
        paymentMethod,
        paymentStatus: "pay_at_pickup",
        status: "pending_approval",
        approvalDeadline,
        date: now.toLocaleDateString(),
        createdAt: now,
        pickupLocation: bookingData.pickup,

        // Non-blocking Email Status Tracking
        emailStatus: "pending",
        emailSentAt: null,
        emailError: null,

        // Specifications
        carNumberPlate: carData.numberPlate || "",
        carSafetyRating: carData.safetyRating || 0,
        carEmergencyKit: carData.emergencyKit || false,
        carGpsAvailable: carData.gpsAvailable || false,
        carInsuranceInfo: carData.insuranceInfo || "",
        carRcBook: carData.rcBook || "",
        carPucCertificate: carData.pucCertificate || "",
        carLastServiceDate: carData.lastServiceDate || "",
        carTransmission: carData.transmission || "",
        carFuel: carData.fuel || "",
        carSeats: carData.seats || 5,
        carBags: carData.bags || "",
        carType: carData.type || "",
      };

      // DIAGNOSTIC: Log the exact payload before write
      console.log("[bookingCreationService] Writing booking with payload:", {
        bookingId: bookingPayload.bookingId,
        userId: bookingPayload.userId,
        userEmail: bookingPayload.userEmail,
        carModel: bookingPayload.carModel,
        dealerId: bookingPayload.dealerId,
        status: bookingPayload.status,
        total: bookingPayload.total,
        keys: Object.keys(bookingPayload).length,
      });

      tx.set(newBookingRef, bookingPayload);

      // FIX: seeds the PII-free availability index this same function's
      // conflict check (above) and Fleet.jsx's display badges read from,
      // written atomically alongside the real booking so the two can
      // never drift out of sync at creation time. Doc ID matches the
      // booking's own Firestore ID 1:1, so status-transition code can
      // update/delete it by the same key. See bookingStatus.js's
      // transitionBookingStatus() for how this gets released on
      // cancel/complete/no-show.
      tx.set(doc(db, "bookingAvailability", newBookingRef.id), {
        carId: bookingPayload.carId,
        dealerId: bookingPayload.dealerId,
        userId: bookingPayload.userId,
        pickupDate: bookingPayload.pickupDate,
        dropoffDate: bookingPayload.dropoffDate,
        status: bookingPayload.status,
      });

      console.log("[bookingCreationService] Booking written successfully to:", newBookingRef.id);

      return {
        booking: bookingPayload,
        docId: newBookingRef.id,
      };
    });

    // ── 4. Non-Blocking Side Effect: Send Email Receipt ────────
    let initialEmailStatus = "sent";
    try {
      await sendBookingReceipt({
        name: result.booking.userName,
        email: user.email,
        carModel: result.booking.carModel,
        pickup: bookingData.pickup,
        dropoff: bookingData.dropoff,
        pickupDate: bookingData.pickupDate,
        dropoffDate: bookingData.dropoffDate,
        days: durationDays,
        tripType: bookingData.tripType || "One Way",
        addons: result.booking.addons,
        carTotal: result.booking.carTotalDisplayed,
        addonsTotal: result.booking.addonsTotalDisplayed,
        total: result.booking.totalDisplayed,
        bookingId: result.booking.bookingId,
        paymentMethod,
        currency: result.booking.currency,
        currencySymbol: result.booking.currencySymbol,
      });

      await updateDoc(doc(db, "bookings", result.docId), {
        emailStatus: "sent",
        emailSentAt: serverTimestamp(),
        emailError: null,
      });
    } catch (emailErr) {
      console.error("[bookingCreationService] Email receipt delivery failed:", emailErr);
      initialEmailStatus = "failed";
      await updateDoc(doc(db, "bookings", result.docId), {
        emailStatus: "failed",
        // FIX: EmailJS's browser SDK rejects with an EmailJSResponseStatus
        // object shaped { status, text } — it has NO .message property.
        // emailErr?.message was therefore always undefined for real EmailJS
        // failures, silently falling through to the generic string below
        // and masking the actual reason (e.g. "The recipients address is
        // empty", a 403 from a blocked origin, an invalid template ID).
        // .text is checked first since that's where EmailJS puts it;
        // .message is kept as a fallback for any other error shape.
        emailError: emailErr?.text || emailErr?.message || "Failed to send receipt email",
      });
    }

    return {
      success: true,
      booking: {
        ...result.booking,
        docId: result.docId,
        emailStatus: initialEmailStatus,
      },
      docId: result.docId,
      emailStatus: initialEmailStatus,
    };
  } catch (txErr) {
    console.error("[bookingCreationService] Atomic transaction error:", {
      message: txErr.message,
      code: txErr.code,
      fullError: txErr,
      userUid: user?.uid,
      userEmail: user?.email,
    });

    if (txErr.message === "DEALER_INACTIVE") {
      return {
        success: false,
        code: "DEALER_INACTIVE",
        error: "The dealer for this vehicle is not currently active.",
      };
    }
    if (txErr.message === "CAR_NOT_FOUND") {
      return {
        success: false,
        code: "CAR_NOT_FOUND",
        error: "This vehicle listing was not found or was removed.",
      };
    }
    if (txErr.message === "CAR_UNAVAILABLE") {
      return {
        success: false,
        code: "CAR_UNAVAILABLE",
        error: "This vehicle is currently marked as unavailable by the dealer.",
      };
    }

    return {
      success: false,
      code: "TRANSACTION_FAILED",
      error: txErr.message || "Failed to complete booking transaction.",
    };
  }
}

/**
 * Retries sending confirmation email for an existing booking.
 */
export async function retryBookingEmail(booking) {
  if (!booking?.bookingId) return false;
  try {
    await sendBookingReceipt({
      name: booking.userName || "Customer",
      email: booking.userEmail,
      carModel: booking.carModel,
      pickup: booking.pickup,
      dropoff: booking.dropoff,
      pickupDate: booking.pickupDate,
      dropoffDate: booking.dropoffDate,
      days: booking.days,
      tripType: booking.tripType || "One Way",
      addons: booking.addons || [],
      carTotal: booking.carTotalDisplayed ?? booking.carTotal,
      addonsTotal: booking.addonsTotalDisplayed ?? booking.addonsTotal ?? 0,
      total: booking.totalDisplayed ?? booking.total,
      bookingId: booking.bookingId,
      paymentMethod: booking.paymentMethod,
      currency: booking.currency || "USD",
      currencySymbol: booking.currencySymbol || "$",
    });

    if (booking.docId) {
      await updateDoc(doc(db, "bookings", booking.docId), {
        emailStatus: "sent",
        emailSentAt: serverTimestamp(),
        emailError: null,
      });
    }
    return true;
  } catch (err) {
    console.error("[bookingCreationService] Email retry failed:", err);
    if (booking.docId) {
      await updateDoc(doc(db, "bookings", booking.docId), {
        emailStatus: "failed",
        // FIX: same issue as the initial-send catch above — EmailJS
        // rejects with { status, text }, never .message. Check .text first.
        emailError: err?.text || err?.message || "Email retry failed",
      });
    }
    return false;
  }
}