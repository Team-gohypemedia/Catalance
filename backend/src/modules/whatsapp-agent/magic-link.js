// Short-lived "continue on website" links sent over WhatsApp.
//
// The token is signed with a key DERIVED from JWT_SECRET (not JWT_SECRET itself), so the normal
// requireAuth middleware can never accept a magic-link token as an access token. It only becomes a
// session through POST /api/whatsapp-agent/link/exchange.

import crypto from "crypto";
import jwt from "jsonwebtoken";
import { MAGIC_LINK_TTL_SECONDS } from "./config.js";

export const MAGIC_PURPOSE = "wa-magic";

const deriveKey = (jwtSecret) => {
  const secret = String(jwtSecret || "");
  if (secret.length < 16) throw new Error("JWT_SECRET is not configured");
  return crypto.createHash("sha256").update(`${secret}|${MAGIC_PURPOSE}`).digest("hex");
};

/** Only same-site relative paths ("/client/proposal"), never "//evil.com" or absolute URLs. */
export const sanitizeRedirectPath = (value, fallback = "/") => {
  const path = String(value || "").trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /[\r\n]/.test(path)) {
    return fallback;
  }
  return path.slice(0, 300);
};

export const signMagicLinkToken = ({ userId, phone, redirectTo, jwtSecret, role = null, ttlSeconds = MAGIC_LINK_TTL_SECONDS }) => {
  if (!userId) throw new Error("userId is required");
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    {
      sub: userId,
      purpose: MAGIC_PURPOSE,
      ph: String(phone || "").replace(/\D/g, ""),
      redirectTo: sanitizeRedirectPath(redirectTo),
      // Preferred website role. The exchange only uses it if the account has that role.
      ...(role ? { role: String(role).toUpperCase() } : {}),
    },
    deriveKey(jwtSecret),
    { expiresIn: ttlSeconds, jwtid: jti, algorithm: "HS256" }
  );
  return { token, jti };
};

/** Returns the payload or throws an Error with `code` = INVALID_TOKEN. */
export const verifyMagicLinkToken = (token, { jwtSecret } = {}) => {
  try {
    const payload = jwt.verify(String(token || ""), deriveKey(jwtSecret), { algorithms: ["HS256"] });
    if (payload?.purpose !== MAGIC_PURPOSE || !payload?.sub || !payload?.jti) {
      throw new Error("wrong purpose");
    }
    return { ...payload, redirectTo: sanitizeRedirectPath(payload.redirectTo) };
  } catch (error) {
    const invalid = new Error("This link is invalid or has expired. Ask for a new one on WhatsApp.");
    invalid.code = "INVALID_TOKEN";
    invalid.cause = error;
    throw invalid;
  }
};

export const buildMagicLinkUrl = ({ frontendUrl, token }) =>
  `${String(frontendUrl || "").replace(/\/+$/, "")}/wa/continue?token=${encodeURIComponent(token)}`;
