// Pure helpers shared by the installment payment links and the Razorpay webhook route
// (whatsapp-agent/sales/payments-router.js imports this file at load time: no env, no DB, no Razorpay).

import crypto from "crypto";

export const INSTALLMENT_LINK_SOURCE = "catalance_installment";
export const INSTALLMENT_REFERENCE_PREFIX = "pin_";

/** Razorpay reference_id: unique, <= 40 chars ("pin_<last 10 of project id>_<installment>_<time36><rand>"). */
export const buildInstallmentReferenceId = ({ projectId, sequence, now = Date.now(), random = crypto.randomBytes } = {}) => {
  const tail = String(projectId || "x").replace(/[^A-Za-z0-9]/g, "").slice(-10) || "x";
  const seq = Math.max(0, Math.trunc(Number(sequence) || 0));
  const rand = random(3).toString("hex");
  return `${INSTALLMENT_REFERENCE_PREFIX}${tail}_${seq}_${Number(now).toString(36)}${rand}`.slice(0, 40);
};

const entityOf = (payload, name) => payload?.payload?.[name]?.entity || null;

/** True when a parsed Razorpay webhook payload is about one of our installment links. */
export const isInstallmentLinkPayload = (payload) => {
  if (!payload || typeof payload !== "object") return false;
  const link = entityOf(payload, "payment_link");
  const payment = entityOf(payload, "payment");
  const reference = String(link?.reference_id || payment?.notes?.installment_ref || "").trim();
  if (reference.startsWith(INSTALLMENT_REFERENCE_PREFIX)) return true;
  return [link?.notes?.source, payment?.notes?.source].some((source) => String(source || "") === INSTALLMENT_LINK_SOURCE);
};

/** Same check on the raw webhook body (before its signature is checked by the service that handles it). */
export const isInstallmentLinkEvent = (rawBody) => {
  try {
    const text = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody ?? {});
    if (!text.includes(INSTALLMENT_REFERENCE_PREFIX) && !text.includes(INSTALLMENT_LINK_SOURCE)) return false;
    return isInstallmentLinkPayload(JSON.parse(text));
  } catch {
    return false;
  }
};
