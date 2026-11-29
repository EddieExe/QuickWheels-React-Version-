// src/utils/privateStorage.js
//
// PRIVATE files (inspection photos, handover signatures, ID photos).
// Unlike Cloudinary links, these live in Firebase Storage under private/bookings/{bookingId}/...
// and can only be read by that booking's customer, that booking's approved dealer, or an admin
// (decided by the Storage rules). Firestore keeps only the file PATH, never an open link.
//
// Old data still holds ordinary https links (Cloudinary); resolvePrivateUrl() passes those
// through unchanged, so old and new reports both keep working.
import { ref, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage } from "../firebase";

const MAX_BYTES = 10 * 1024 * 1024; // keep in sync with the Storage rules

export const isPrivatePath = (value) => typeof value === "string" && value.startsWith("private/");

// Folder pieces may only contain letters, digits, "_" and "-".
const cleanFolder = (folder) =>
  String(folder || "misc")
    .split("/")
    .map((part) => part.replace(/[^a-zA-Z0-9_-]/g, "_"))
    .filter(Boolean)
    .join("/");

/**
 * Upload one file privately.
 * @param {File|Blob} file
 * @param {string} folder e.g. `bookings/${bookingId}/signatures` (must start with bookings/{id})
 * @param {(pct:number)=>void} [onProgress]
 * @returns {Promise<string>} the storage PATH (store this, not a link)
 */
export async function uploadPrivateFile(file, folder, onProgress) {
  if (!file) throw new Error("No file to upload");
  if (file.size > MAX_BYTES) throw new Error("File is too large (maximum 10 MB)");

  const rawExt = String(file.name || "").split(".").pop() || "";
  const ext = rawExt.replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 5) || "jpg";
  const name = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const path = `private/${cleanFolder(folder)}/${name}`;

  const task = uploadBytesResumable(ref(storage, path), file, {
    contentType: file.type || "image/jpeg",
  });
  await new Promise((resolve, reject) => {
    task.on(
      "state_changed",
      (snap) => {
        if (onProgress && snap.totalBytes) onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
      },
      reject,
      resolve
    );
  });
  return path;
}

const urlCache = new Map();

/**
 * Turn a stored value into something an <img> can show.
 * - old https link  -> returned as is
 * - private path    -> a viewing link, only handed out if the Storage rules allow this user
 */
export function resolvePrivateUrl(value) {
  if (!isPrivatePath(value)) return Promise.resolve(value);
  if (!urlCache.has(value)) {
    const p = getDownloadURL(ref(storage, value)).catch((err) => {
      urlCache.delete(value); // do not remember a failure
      throw err;
    });
    urlCache.set(value, p);
  }
  return urlCache.get(value);
}