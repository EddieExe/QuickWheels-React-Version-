// src/utils/siteMail.js
// Sends an email through our server (Gmail). "params" are the fields of the shared email layout; params.email is who gets it.
import { callFunction } from "./callFunction";

// attachment (optional, dealers and admins only): { name: "Receipt.pdf", data: "<base64 of the PDF>" }
export const sendSiteMail = (params, attachment) => callFunction("sendSiteEmail", { kind: "custom", to: params.email, fields: params, attachment });
