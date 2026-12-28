// Admin API of the WhatsApp sales bot (contract: CONTRACTS.md section "A").
// Mounted by part F (lazily) at /api/whatsapp-agent/sales/admin. Admins only: the same requireAuth +
// requireAdmin middlewares as routes/admin.routes.js (imported on first request, so importing this
// file in tests does not load config/env.js or the Prisma client).
//
//   GET  /settings              → { data: { settings, defaults, preview } }
//   PUT  /settings/:key {value} → { data: { key, value, preview? } }   (400 { message, errors })
//   POST /settings/:key/reset   → { data: { key, value } }
//   GET  /leads?stage=&q=&limit= → { data: { leads, total, limit } }
//   GET  /leads/:id             → { data: { lead, events, prepayments } } (last 100 events)
// Each lead also carries adClick and ad ({ headline, body, sourceUrl, sourceId, sourceType } or null).

import express, { Router } from "express";
import { SETTING_KEYS } from "./constants.js";
import { DEFAULT_SETTINGS, SettingsValidationError, getSettingsStore, isSettingKey } from "./settings.js";
import { rowPrices } from "./pricing.js";

const MAX_LEADS = 200;
const DEFAULT_LEADS = 50;
const EVENTS_PER_LEAD = 100;

let authPromise = null;
const loadAuth = () => {
  if (!authPromise) {
    authPromise = Promise.all([import("../../../middlewares/require-auth.js"), import("../../../middleware/admin.middleware.js")])
      .then(([authModule, adminModule]) => ({ requireAuth: authModule.requireAuth, requireAdmin: adminModule.requireAdmin }))
      .catch((error) => {
        authPromise = null;
        throw error;
      });
  }
  return authPromise;
};
const requireAuth = (req, res, next) => {
  loadAuth()
    .then(({ requireAuth: middleware }) => middleware(req, res, next))
    .catch(next);
};
const requireAdmin = (req, res, next) => {
  loadAuth()
    .then(({ requireAdmin: middleware }) => middleware(req, res, next))
    .catch(next);
};

const defaultGetPrisma = async () => (await import("../../../lib/prisma.js")).prisma;

const pricePreview = (table) =>
  Object.fromEntries((table?.rows || []).map((row) => [row.id, rowPrices(row)]));

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve()
    .then(() => handler(req, res, next))
    .catch(next);
};

const digitsOf = (value) => String(value || "").replace(/\D/g, "");

const AD_BODY_MAX = 120;
const textOrNull = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
};
// lead.referral is what sales-flow.js cleanReferral kept from Meta's Click-to-WhatsApp referral
// (snake_case keys). A cleared referral is stored as {}, so an empty object means "no referral".
const usableReferral = (referral) =>
  referral && typeof referral === "object" && !Array.isArray(referral) && Object.keys(referral).length ? referral : null;

/** The ad a lead came from: { headline, body (first 120 chars), sourceUrl, sourceId, sourceType }, or null. */
export const adFromReferral = (rawReferral) => {
  const referral = usableReferral(rawReferral);
  if (!referral) return null;
  const body = textOrNull(referral.body);
  const ad = {
    headline: textOrNull(referral.headline),
    body: body ? Array.from(body).slice(0, AD_BODY_MAX).join("") : null,
    sourceUrl: textOrNull(referral.source_url),
    sourceId: textOrNull(referral.source_id),
    sourceType: textOrNull(referral.source_type),
  };
  return Object.values(ad).some(Boolean) ? ad : null;
};

const summarizeLead = (lead) => {
  const brief = lead?.brief && typeof lead.brief === "object" ? lead.brief : {};
  const lastMessageAt = [lead?.lastInboundAt, lead?.lastOutboundAt]
    .filter(Boolean)
    .map((value) => new Date(value))
    .sort((a, b) => b - a)[0] || null;
  return {
    ...lead,
    services: Array.isArray(brief.services) ? brief.services : [],
    business: brief.business || null,
    businessText: brief.businessText || null,
    businessName: brief.businessName || null,
    adClick: Boolean(lead?.ctwaClid || usableReferral(lead?.referral)),
    ad: adFromReferral(lead?.referral),
    lastMessageAt,
  };
};

/**
 * Builds the router. Tests inject `getPrisma`, `getSettings` and `auth` (an array of middlewares);
 * production uses the defaults.
 */
export const createSalesAdminRouter = ({ getPrisma = defaultGetPrisma, getSettings = getSettingsStore, auth = [requireAuth, requireAdmin] } = {}) => {
  const router = Router();
  if (Array.isArray(auth) && auth.length) router.use(...auth);
  router.use(express.json({ limit: "1mb" }));

  const prismaOrFail = async () => {
    const prisma = await getPrisma();
    if (!prisma?.whatsAppLead) {
      const error = new Error("Database connection not available");
      error.statusCode = 503;
      throw error;
    }
    return prisma;
  };

  const sendError = (res, status, message, errors = []) => res.status(status).json({ message, errors });

  // ---------------------------------------------------------------- settings
  router.get(
    "/settings",
    asyncRoute(async (_req, res) => {
      const settings = await getSettings().getAll();
      res.json({ data: { settings, defaults: DEFAULT_SETTINGS, preview: pricePreview(settings[SETTING_KEYS.PRICE_TABLE]) } });
    }),
  );

  router.put(
    "/settings/:key",
    asyncRoute(async (req, res) => {
      const { key } = req.params;
      if (!isSettingKey(key)) return sendError(res, 400, "Unknown setting key", [{ path: "key", message: `Unknown setting key "${key}"` }]);
      const value = req.body?.value;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return sendError(res, 400, "Validation failed", [{ path: "value", message: "Send { value: { ... } }" }]);
      }
      try {
        const saved = await getSettings().set(key, value, { userId: req.user?.id || req.user?.sub || null });
        const data = { key, value: saved };
        if (key === SETTING_KEYS.PRICE_TABLE) data.preview = pricePreview(saved);
        return res.json({ data });
      } catch (error) {
        if (error instanceof SettingsValidationError || error?.name === "SettingsValidationError") {
          return sendError(res, 400, "Validation failed", error.errors || []);
        }
        throw error;
      }
    }),
  );

  router.post(
    "/settings/:key/reset",
    asyncRoute(async (req, res) => {
      const { key } = req.params;
      if (!isSettingKey(key)) return sendError(res, 400, "Unknown setting key", [{ path: "key", message: `Unknown setting key "${key}"` }]);
      const value = await getSettings().reset(key);
      const data = { key, value };
      if (key === SETTING_KEYS.PRICE_TABLE) data.preview = pricePreview(value);
      return res.json({ data });
    }),
  );

  // ---------------------------------------------------------------- leads
  router.get(
    "/leads",
    asyncRoute(async (req, res) => {
      const prisma = await prismaOrFail();
      const stage = String(req.query.stage || "").trim();
      const q = String(req.query.q || "").trim().slice(0, 100);
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, MAX_LEADS) : DEFAULT_LEADS;

      const where = {};
      if (stage && stage.toLowerCase() !== "all") {
        const stages = stage.split(",").map((s) => s.trim()).filter(Boolean);
        where.stage = stages.length === 1 ? stages[0] : { in: stages };
      }
      if (q) {
        const or = [
          { displayName: { contains: q, mode: "insensitive" } },
          { brief: { path: ["businessName"], string_contains: q } },
          { brief: { path: ["businessText"], string_contains: q } },
        ];
        const lower = q.toLowerCase();
        if (lower !== q) {
          or.push({ brief: { path: ["businessName"], string_contains: lower } }, { brief: { path: ["businessText"], string_contains: lower } });
        }
        const digits = digitsOf(q);
        if (digits.length >= 3) or.unshift({ phone: { contains: digits } });
        where.OR = or;
      }

      const [rows, total] = await Promise.all([
        prisma.whatsAppLead.findMany({ where, orderBy: { updatedAt: "desc" }, take: limit }),
        prisma.whatsAppLead.count({ where }),
      ]);
      res.json({ data: { leads: (rows || []).map(summarizeLead), total, limit } });
    }),
  );

  router.get(
    "/leads/:id",
    asyncRoute(async (req, res) => {
      const prisma = await prismaOrFail();
      const id = String(req.params.id || "").trim();
      const lead = id ? await prisma.whatsAppLead.findUnique({ where: { id } }) : null;
      if (!lead) return sendError(res, 404, "Lead not found");
      const events = await prisma.whatsAppLeadEvent.findMany({
        where: { leadId: lead.id },
        orderBy: { createdAt: "desc" },
        take: EVENTS_PER_LEAD,
      });
      let prepayments = [];
      if (lead.projectId && prisma.whatsAppPrepayment?.findMany) {
        prepayments = await prisma.whatsAppPrepayment
          .findMany({ where: { projectId: lead.projectId }, orderBy: { createdAt: "desc" }, take: 20 })
          .catch(() => []);
      }
      return res.json({ data: { lead: summarizeLead(lead), events: events || [], prepayments } });
    }),
  );

  // Errors without an AppError (e.g. 503 above) keep their status; everything else goes to the app handler.
  router.use((error, _req, res, next) => {
    if (error?.statusCode === 503) return sendError(res, 503, error.message);
    return next(error);
  });

  return router;
};

export const salesAdminRouter = createSalesAdminRouter();
