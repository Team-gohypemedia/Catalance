// Which payment plan a service uses (Admin → Services → Payment plan), looked up the ways the
// platform names a service:
//   serviceId    a Service row id, or a Bot Control service id (Bot Control ids are Service.slug)
//   serviceSlug  Service.slug, which is also Project.serviceKey (e.g. "website_uiux"); a combined
//                agency value such as "website_uiux, seo" uses the first service found
//   serviceName  Service.name or Project.serviceType (e.g. "Web Development", "SEO")
//   salesKey     a Sales Bot service key or price-table key ("website", "seo", "social", "ads",
//                "store", "fix", ...), mapped to the Service row through sales/constants.js
//                (platformKey = Service.slug, platformName = Project.serviceType)
//
// No plan saved on the service (or no service found) → the default: WEBSITE_PAYMENT_PLAN for a
// website-type service, else DEFAULT_PAYMENT_PLAN. Never throws. The service rows are cached for
// SERVICE_PLAN_CACHE_MS so a chat turn does not query the database each time; Admin → Services
// clears the cache when a plan is saved.
//
//   resolveServicePaymentPlan({ prisma?, serviceId?, serviceSlug?, serviceName?, salesKey? })
//     → Promise<{ parts }>                                  the plan to use / show ({plan})
//   resolveServicePaymentPlanDetails(same)
//     → Promise<{ plan, service: { id, slug, name } | null, isDefault }>
//   paymentPlanSnapshotFor({ prisma?, ...same ids })
//     → Promise<{ parts, serviceSlug } | null>              store it as Project.paymentPlan on a NEW
//        project. null only when this server's Prisma client has no Project.paymentPlan column yet
//        (run prisma generate): leave paymentPlan out of the create then. Never pass null to Prisma
//        for a Json field; spread it: `...(snapshot ? { paymentPlan: snapshot } : {})`.

import { ALL_SERVICES } from "../whatsapp-agent/sales/constants.js";
import {
  clonePaymentPlan,
  defaultPaymentPlanFor,
  validatePaymentPlan,
} from "./service-payment-plan.js";

export const SERVICE_PLAN_CACHE_MS = 30_000;

// Price-table / older names for Sales Bot keys.
const SALES_KEY_ALIASES = Object.freeze({
  social_media: "social",
  social_media_management: "social",
  social_media_marketing: "social",
  paid_ads: "ads",
  performance_marketing: "ads",
  paid_advertising: "ads",
  web: "website",
  web_development: "website",
});

const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[_/\\-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const splitValues = (value) =>
  (Array.isArray(value) ? value : [value])
    .flatMap((entry) => String(entry ?? "").split(/\s*,\s*/))
    .map((entry) => entry.trim())
    .filter(Boolean);

const unique = (values) => Array.from(new Set(values.filter(Boolean)));

/** The Sales Bot service entry for a sales key / price-table key / platform key, or null. */
export const salesServiceFor = (salesKey) => {
  const raw = String(salesKey ?? "").trim().toLowerCase();
  if (!raw) return null;
  const key = SALES_KEY_ALIASES[raw] || raw;
  return ALL_SERVICES.find((entry) => entry.key === key || entry.priceService === key || entry.platformKey === key) || null;
};

// ------------------------------------------------------------------ cached service rows
let caches = new WeakMap(); // prisma client → { at, rows, pending }

/** Forget the cached service rows (Admin → Services calls it after saving a plan). */
export const clearServicePaymentPlanCache = () => {
  caches = new WeakMap();
};

const selectServiceRows = async (prisma) => {
  try {
    return await prisma.service.findMany({ select: { id: true, slug: true, name: true, paymentPlan: true } });
  } catch (error) {
    // A Prisma client generated before the column existed: still find the service (for the
    // website default), without admin plans.
    if (!/paymentPlan/i.test(String(error?.message || ""))) throw error;
    return prisma.service.findMany({ select: { id: true, slug: true, name: true } });
  }
};

const loadServiceRows = async (prisma, now) => {
  const entry = caches.get(prisma);
  if (entry?.rows && now - entry.at < SERVICE_PLAN_CACHE_MS) return entry.rows;
  if (entry?.pending) return entry.pending;
  const pending = selectServiceRows(prisma)
    .then((rows) => {
      const list = Array.isArray(rows) ? rows : [];
      caches.set(prisma, { at: now, rows: list });
      return list;
    })
    .catch((error) => {
      caches.delete(prisma);
      throw error;
    });
  caches.set(prisma, { ...(entry || {}), pending });
  return pending;
};

const resolvePrisma = async (prisma) => {
  if (prisma) return prisma;
  const module = await import("../../lib/prisma.js");
  return module.prisma;
};

// ------------------------------------------------------------------ lookup
const findService = (rows, { serviceId, serviceSlug, serviceName, salesKey }) => {
  const sales = salesServiceFor(salesKey) || salesServiceFor(serviceSlug) || null;
  const ids = splitValues(serviceId);
  const byId = rows.find((row) => ids.includes(String(row?.id || "")));
  if (byId) return { row: byId, sales };

  const keys = unique(
    [...splitValues(serviceSlug), ...ids, sales?.platformKey, ...splitValues(serviceName), sales?.platformName, sales?.title].map(normalize),
  );
  for (const key of keys) {
    const row = rows.find((candidate) => normalize(candidate?.slug) === key || normalize(candidate?.name) === key);
    if (row) return { row, sales };
  }
  return { row: null, sales };
};

/** → { plan, service: { id, slug, name } | null, isDefault }. Never throws. */
export const resolveServicePaymentPlanDetails = async ({
  prisma = null,
  serviceId = null,
  serviceSlug = null,
  serviceName = null,
  salesKey = null,
  now = Date.now(),
} = {}) => {
  const ids = { serviceId, serviceSlug, serviceName, salesKey };
  let found = { row: null, sales: salesServiceFor(salesKey) || salesServiceFor(serviceSlug) };
  try {
    const client = await resolvePrisma(prisma);
    if (client?.service?.findMany) found = findService(await loadServiceRows(client, now), ids);
  } catch (error) {
    console.warn?.(`[service-plan] service lookup failed, using the default plan: ${error?.message || error}`);
  }

  const { row, sales } = found;
  const service = row ? { id: row.id, slug: row.slug, name: row.name } : null;
  const saved = row?.paymentPlan ? validatePaymentPlan(row.paymentPlan).value : null;
  if (saved) return { plan: saved, service, isDefault: false };

  const plan = defaultPaymentPlanFor(
    row?.slug,
    row?.name,
    sales?.key,
    sales?.platformKey,
    ...splitValues(serviceSlug),
    ...splitValues(serviceId),
    ...splitValues(serviceName),
    salesKey,
  );
  return { plan, service, isDefault: true };
};

/** The plan a service uses (admin plan, else the default). Never throws. */
export const resolveServicePaymentPlan = async (options = {}) => (await resolveServicePaymentPlanDetails(options)).plan;

/** True unless the Prisma client is known to have no Project.paymentPlan column. */
export const clientHasProjectPaymentPlan = (prisma) => {
  const fields = prisma?._runtimeDataModel?.models?.Project?.fields;
  if (!Array.isArray(fields)) return true;
  return fields.some((field) => field?.name === "paymentPlan");
};

/**
 * The plan to copy onto a NEW project (Project.paymentPlan), so later admin edits never change a
 * live project's payments. Null only when the Prisma client has no such column. Never throws.
 */
export const paymentPlanSnapshotFor = async (options = {}) => {
  try {
    const client = await resolvePrisma(options.prisma);
    if (!clientHasProjectPaymentPlan(client)) return null;
    const { plan, service } = await resolveServicePaymentPlanDetails({ ...options, prisma: client });
    return { ...clonePaymentPlan(plan), serviceSlug: service?.slug || null };
  } catch (error) {
    console.warn?.(`[service-plan] could not copy the payment plan: ${error?.message || error}`);
    return null;
  }
};
