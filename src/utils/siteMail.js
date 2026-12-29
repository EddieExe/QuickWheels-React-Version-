// src/utils/siteMail.js
// Sends an email through our server (Gmail). "params" are the fields of the shared email layout; params.email is who gets it.
import { callFunction } from "./callFunction";

export const sendSiteMail = (params) => callFunction("sendSiteEmail", { kind: "custom", to: params.email, fields: params });
