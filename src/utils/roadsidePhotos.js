// src/utils/roadsidePhotos.js
// Photos of a roadside request. They are PRIVATE (Firebase Storage, see privateStorage.js): only the booking's customer,
// the booking's approved dealer and an admin can see them. Firestore keeps only the file paths.
//   kind "customer": photos of the problem, taken by the customer when asking for help
//   kind "work":     before / after photos added by the dealer's own team (not for a nearby local provider)
import { uploadPrivateFile } from './privateStorage';

export const MAX_ROADSIDE_PHOTOS = 4;

// Uploads the files one after the other and returns their storage paths.
export async function uploadAssistancePhotos(bookingDocId, files, kind, onProgress) {
  if (!bookingDocId) throw new Error('This booking has no id, so photos cannot be saved.');
  const folder = `bookings/${bookingDocId}/assistance/${kind === 'work' ? 'work' : 'customer'}`;
  const list = Array.isArray(files) ? files.slice(0, MAX_ROADSIDE_PHOTOS) : [];
  const paths = [];
  for (let i = 0; i < list.length; i += 1) {
    paths.push(await uploadPrivateFile(list[i], folder, (pct) => { if (onProgress) onProgress(i + 1, list.length, pct); }));
  }
  return paths;
}