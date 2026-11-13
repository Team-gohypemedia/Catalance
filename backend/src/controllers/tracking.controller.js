import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { trackMetaServerEvent } from "../lib/meta-capi.js";
import {
  META_ALLOWED_CLIENT_EVENTS,
  extractClientIp
} from "../lib/meta-capi-payload.js";

// Best-effort per-IP limiter (per serverless instance). The endpoint only
// forwards to Meta, so abuse impact is limited to noisy analytics.
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 30;
const rateLimitStore = new Map();

const isRateLimited = (key) => {
  const now = Date.now();
  const hits = (rateLimitStore.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) {
    rateLimitStore.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitStore.set(key, hits);
  if (rateLimitStore.size > 5000) {
    const oldestKey = rateLimitStore.keys().next().value;
    rateLimitStore.delete(oldestKey);
  }
  return false;
};

const metaEventSchema = z.object({
  // Purchase is intentionally NOT accepted here: it is only sent server-side
  // from the verified payment path with the verified amount.
  eventName: z.enum(META_ALLOWED_CLIENT_EVENTS),
  eventId: z
    .string()
    .trim()
    .min(8)
    .max(100)
    .regex(/^[A-Za-z0-9_\-:.]+$/),
  eventSourceUrl: z.string().trim().max(2000).optional(),
  fbp: z.string().trim().max(500).optional(),
  fbc: z.string().trim().max(500).optional(),
  fbclid: z.string().trim().max(500).optional(),
  contentName: z.string().trim().max(200).optional()
});

const resolveUserIdFromToken = (req) => {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) return null;
  try {
    const payload = jwt.verify(header.slice(7).trim(), env.JWT_SECRET);
    return payload?.sub || payload?.id || null;
  } catch {
    return null;
  }
};

const loadUserForMatching = async (userId) => {
  if (!userId) return null;
  try {
    return await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true, phoneNumber: true }
    });
  } catch {
    return null;
  }
};

/**
 * POST /api/tracking/meta-event
 * Body: { eventName: "Lead" | "CompleteRegistration", eventId, eventSourceUrl?, fbp?, fbc?, fbclid? }
 * Always answers 202 (tracking must never break the UI).
 */
export const trackMetaEventHandler = async (req, res) => {
  try {
    const parsed = metaEventSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid tracking payload" });
    }

    if (isRateLimited(extractClientIp(req) || "unknown")) {
      return res.status(429).json({ message: "Too many tracking events" });
    }

    const body = parsed.data;
    const userId = resolveUserIdFromToken(req);
    const user = await loadUserForMatching(userId);

    // CompleteRegistration must come from a signed-in session (just verified via OTP).
    if (body.eventName === "CompleteRegistration" && !user) {
      return res.status(202).json({ data: { accepted: false } });
    }

    const result = await trackMetaServerEvent({
      req,
      eventName: body.eventName,
      eventId: body.eventId,
      eventSourceUrl: body.eventSourceUrl,
      browserContext: body,
      user: user
        ? {
            email: user.email,
            phone: user.phoneNumber || user.phone,
            externalId: user.id
          }
        : {},
      custom: body.contentName ? { contentName: body.contentName } : {}
    });

    return res.status(202).json({ data: { accepted: true, sent: Boolean(result?.sent) } });
  } catch (error) {
    console.warn("[Meta CAPI] tracking endpoint error:", error?.message);
    return res.status(202).json({ data: { accepted: false } });
  }
};
