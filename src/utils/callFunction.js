// src/utils/callFunction.js
// Calls one of our Cloud Functions (region us-central1) and returns its data.
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "firebase/functions";

// options: for example { timeout: 300000 } for a slow function
export function callFunction(name, data, options) {
  return httpsCallable(getFunctions(getApp(), "us-central1"), name, options)(data || {}).then((r) => r.data);
}

// Turns a function error into a short sentence for the screen.
export function errorText(e) {
  return e && e.message ? String(e.message).replace(/^.*?:\s*/, "") : "Something went wrong. Please try again.";
}