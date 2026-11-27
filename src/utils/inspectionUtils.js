// src/utils/inspectionUtils.js
import { uploadPrivateFile } from "./privateStorage";

/**
 * Calculate extra mileage charges
 */
export const calculateMileageCharge = (
  pickupOdometer,
  returnOdometer,
  days,
  includedKmsPerDay = 250,
  extraKmRate = 0.50
) => {
  const totalKms = Math.max(0, returnOdometer - pickupOdometer);
  const includedKms = days * includedKmsPerDay;
  const extraKms = Math.max(0, totalKms - includedKms);
  const charge = extraKms * extraKmRate;
  return { totalKms, includedKms, extraKms, charge };
};

/**
 * Calculate fuel charge based on difference
 */
export const calculateFuelCharge = (
  pickupFuel,
  returnFuel,
  fuelPricePerLiter = 1.50,
  unit = "percent",
  tankLiters = 50
) => {
  let difference = pickupFuel - returnFuel;
  let charge = 0;

  if (difference > 0) {
    if (unit === "percent") {
      const litersNeeded = (difference / 100) * tankLiters;
      charge = litersNeeded * fuelPricePerLiter;
    } else {
      charge = difference * fuelPricePerLiter;
    }
  }

  return { difference: Math.max(0, difference), charge };
};

/**
 * Upload inspection photos PRIVATELY (Firebase Storage, see privateStorage.js).
 * Returns the storage PATHS (not open links); InspectionReportViewer turns them into
 * viewing links for the customer, the booking's dealer and admins only.
 * @param {File[]} files
 * @param {string} bookingId
 * @param {string} section - e.g. "pickup", "return/damages" — used to build
 *   the Cloudinary folder path so inspection photos land under their own
 *   per-booking, per-section folder instead of mixing with everything else.
 */
export const uploadInspectionPhotos = async (
  files,
  bookingId,
  section,
  onProgress = null
) => {
  // FIX: `section` was accepted as a parameter but never actually used —
  // every call fell through to uploadToCloudinary(file, onProgress) with
  // no folder, so all inspection photos (pickup AND return, across every
  // booking) landed in the same default dealer_cars folder. Now it builds
  // a real per-booking, per-section folder path.
  // Must start with bookings/{bookingId}: the Storage rules read the booking from this path.
  const folder = `bookings/${bookingId}/inspections/${section}`;

  const uploadPromises = files.map(async (file, index) => {
    const path = await uploadPrivateFile(
      file,
      folder,
      (pct) => {
        if (onProgress) {
          onProgress(((index + pct / 100) / files.length) * 100);
        }
      }
    );
    return path;
  });

  return Promise.all(uploadPromises);
};

/**
 * Get geolocation from browser
 */
export const getCurrentLocation = () => {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation not supported"));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          timestamp: new Date().toISOString(),
        });
      },
      (error) => {
        reject(error);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });
};

/**
 * Format inspection data for storage
 */
export const formatInspectionData = (inspectionData) => {
  return {
    ...inspectionData,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "completed",
  };
};