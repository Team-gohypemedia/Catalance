// Admin API of the WhatsApp sales bot (contract: CONTRACTS.md section "A").
// Mounted by part F (lazily) at /api/whatsapp-agent/sales/admin. Admins only: the same requireAuth +
// requireAdmin middlewares as routes/admin.routes.js (imported on first request, so importing this
// file in tests does not load config/env.js or the Prisma client).
//
//   GET  /settings              → { data: { settings, defaults, preview, priceLinks } }
//   PUT  /settings/:key {value} → { data: { key, value, preview?, priceLinks? } }   (400 { message, errors })
// priceLinks (../price-links.js describePriceLinks): the services of Admin → Services with their price-row
// counts, each row's link (by service id, by its old code, to a deleted service) and the active services
// with no row. A saved row with a serviceId gets its price group from that service.
//   POST /settings/:key/reset   → { data: { key, value } }
//   GET  /leads?stage=&q=&limit= → { data: { leads, total, limit } }
//   GET  /leads/:id             → { data: { lead, events, prepayments } } (last 100 events)
// Each lead also carries adClick and ad ({ headline, body, sourceUrl, sourceId, sourceType } or null).
//
// Admin controls (CONTRACTS.md section I):
//   GET  /templates                           → { data: { ok, templates, reason?, message? } }  approved WhatsApp
//        templates from Meta, each with what every {{n}} gets and warnings (wa-templates.js describeTemplate)
//   POST /alerts/test { type }                → { data: { type, title, shared, whatsapp, emails, inApp, results } }
//        a clearly marked "Test alert" on that alert's route (talk, high_value, payment_failed, new_lead)
//   GET  /settings/price_table/versions       → { data: { versions: [{ id, note, createdById, createdAt }] } }
//   POST /settings/price_table/versions/:id/restore → { data: { key, value, preview } }
// Saving or resetting the price table first keeps a copy of the current one (../setting-versions.js);
// a restore keeps a copy of the current one too, so it can be undone.
//
// Round 4 (B2):
//   GET  /settings/followups/versions                → { data: { versions } }   (a copy before each save / reset / restore)
//   POST /settings/followups/versions/:id/restore    → { data: { key, value, restoredFrom } }
//   GET  /settings/refunds/versions                  → { data: { versions } }   (round 4, C2: refunds + expert rounds)
//   POST /settings/refunds/versions/:id/restore      → { data: { key, value, restoredFrom } }
//   PUT  /settings/followups checks the template picks: Meta's real shape is saved; a template missing from
//        Meta's list or one that can't be filled (more than 3 values, a media header, another button value) is
//        refused with a plain error (400).
//   GET  /templates also returns kinds: [{ kind, label, values: [{ param, gets, example }] }] (what goes into
//        {{1}}, {{2}}, {{3}} for each follow-up and "expert accepted", shown before a template is picked).
//   GET  /leads hides archived chats (../lead-admin.js); ?archived=1 lists only them.
//
// Round 8 (B4): International clients (currencies and rates, country codes, no GST on exports, international cards).
//   GET  /settings/international/versions             → { data: { versions } }   (a copy before each save / reset / restore)
//   POST /settings/international/versions/:id/restore → { data: { key, value, restoredFrom } }

import express, { Router } from "express";
import { SETTING_KEYS } from "./constants.js";
import { DEFAULT_SETTINGS, SettingsValidationError, getSettingsStore, isSettingKey, validateSetting } from "./settings.js";
import { rowPrices } from "./pricing.js";
import { TEMPLATE_KINDS, TEMPLATE_KIND_LABELS, checkTemplatePicks, describeTemplate, templateValuesFor } from "./wa-templates.js";
import { salesText } from "./bot-texts.js";
import { describePriceLinks, loadServiceRecords, prepareRowsForSave } from "../price-links.js";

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

// ---------------------------------------------------------------- admin controls: defaults (lazy)
const PRICE_SCOPE = "price_table";

/** ../setting-versions.js (the shared copies of a setting): save never throws, list/get say what is wrong. */
const defaultVersions = {
  save: async (entry) => (await import("../setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("../setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("../setting-versions.js")).getSettingVersion(id),
};

/** The approved templates from Meta (lib/whatsapp.js listApprovedTemplates; never throws). */
const defaultListTemplates = async () => (await import("../../../lib/whatsapp.js")).listApprovedTemplates();

/** The running sales flow's hand-off, else one made for the test alert (the real WhatsApp and email senders). */
const defaultGetHandoff = async () => {
  const running = (await import("./index.js")).getSalesRuntime?.();
  if (running?.handoff?.sendTestAlert) return running.handoff;
  const [{ createHandoff, createRealNotify }, { resolveFrontendUrl }] = await Promise.all([import("./handoff.js"), import("../config.js")]);
  return createHandoff({ settings: getSettingsStore(), leadStore: null, notify: createRealNotify(), frontendUrl: resolveFrontendUrl() });
};

// What the admin is told when Meta's list can't be read: fetchApprovedTemplates' own plain sentence, else this.
const TEMPLATES_UNAVAILABLE = "Meta didn't send the template list. Try Refresh in a moment.";

// round 4 (B2): follow-ups history scope, the Bot Control texts for the template examples, archived chats.
const FOLLOWUPS_SCOPE = "followups";
// round 4 (C2): refunds and expert rounds history scope (senior's doc 3.1).
const REFUNDS_SCOPE = "refunds";
// round 8 (B4): International clients history scope.
const INTERNATIONAL_SCOPE = "international";
const defaultGetBotTexts = async () => {
  const { createLiveBotReaders } = await import("./bot-texts.js");
  return createLiveBotReaders().getBotTexts("en");
};
const defaultArchivedPhones = async (prisma) => (await import("../lead-admin.js")).archivedPhoneList(prisma);
// Sample values for the examples ({service}, {expert}, ...).
const EXAMPLE_VARS = Object.freeze({ service: "website", expert: "Rahul", start: "tomorrow", project: "Bakery website", amount: "₹4,248", count: "2" });
/** What goes into {{1}}, {{2}}, {{3}} for each kind the admin sees (the older picks by stage are left out). */
const templateKindsView = (botT) =>
  TEMPLATE_KINDS.filter((kind) => !kind.startsWith("quiet_")).map((kind) => ({
    kind,
    label: TEMPLATE_KIND_LABELS[kind] || kind,
    values: templateValuesFor(kind, (key) => salesText(botT, key, "en", EXAMPLE_VARS)),
  }));

/**
 * Builds the router. Tests inject `getPrisma`, `getSettings`, `auth` (an array of middlewares),
 * `versions` ({ save, list, get }), `listTemplates` and `getHandoff`; production uses the defaults.
 */
export const createSalesAdminRouter = ({
  getPrisma = defaultGetPrisma,
  getSettings = getSettingsStore,
  auth = [requireAuth, requireAdmin],
  versions = defaultVersions,
  listTemplates = defaultListTemplates,
  getHandoff = defaultGetHandoff,
  // Admin → Services ([{ id, slug, name, active }]); [] when unreadable. Fresh on every admin request.
  getServices = async () => loadServiceRecords({ prisma: await getPrisma(), force: true }),
  // round 4 (B2): the Bot Control texts (template examples) and the archived chats' phones.
  getBotTexts = defaultGetBotTexts,
  archivedPhones = defaultArchivedPhones,
} = {}) => {
  const router = Router();
  const servicesOrEmpty = async () => {
    try {
      const list = await getServices();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const priceLinksOf = async (table, services = null) => describePriceLinks(table, services || (await servicesOrEmpty()));
  const userIdOf = (req) => req.user?.id || req.user?.sub || null;
  /** A copy of the price table as it is now, before it changes (never fails the admin's change). */
  const keepPriceCopy = async (note, userId) => {
    try {
      const current = await getSettings().get(SETTING_KEYS.PRICE_TABLE);
      await versions.save({ scope: PRICE_SCOPE, value: current, note, userId });
    } catch {
      // the change still goes through (setting-versions.js logs its own failures)
    }
  };
  // round 4 (B2): the same undo for the follow-ups (sequence hours, templates).
  const keepFollowupsCopy = async (note, userId) => {
    try {
      const current = await getSettings().get(SETTING_KEYS.FOLLOWUPS);
      await versions.save({ scope: FOLLOWUPS_SCOPE, value: current, note, userId });
    } catch {
      // the change still goes through
    }
  };
  // round 4 (C2): the same undo for the refunds and expert rounds (round 2, internal team, PM, refund hours).
  const keepRefundsCopy = async (note, userId) => {
    try {
      const current = await getSettings().get(SETTING_KEYS.REFUNDS);
      await versions.save({ scope: REFUNDS_SCOPE, value: current, note, userId });
    } catch {
      // the change still goes through
    }
  };
  // round 8 (B4): the same undo for International clients.
  const keepInternationalCopy = async (note, userId) => {
    try {
      const current = await getSettings().get(SETTING_KEYS.INTERNATIONAL);
      await versions.save({ scope: INTERNATIONAL_SCOPE, value: current, note, userId });
    } catch {
      // the change still goes through
    }
  };
  /** The follow-up template picks checked against Meta's list (the picks that changed only). */
  const checkedFollowups = async (value) => {
    if (!value?.templates || typeof value.templates !== "object") return { ok: true, value, errors: [] };
    const current = (await getSettings().get(SETTING_KEYS.FOLLOWUPS))?.templates || {};
    const changed = Object.entries(value.templates).some(([kind, pick]) => {
      const before = current[kind] || {};
      return String(pick?.name || "") !== String(before.name || "") || String(pick?.language || "") !== String(before.language || "");
    });
    let catalog = null;
    if (changed) {
      try {
        catalog = await listTemplates();
      } catch {
        catalog = null;
      }
    }
    const check = checkTemplatePicks(value.templates, { catalog, current });
    return check.ok ? { ok: true, value: { ...value, templates: { ...value.templates, ...check.templates } }, errors: [] } : { ok: false, value, errors: check.errors };
  };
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
      const priceLinks = await priceLinksOf(settings[SETTING_KEYS.PRICE_TABLE]);
      res.json({ data: { settings, defaults: DEFAULT_SETTINGS, preview: pricePreview(settings[SETTING_KEYS.PRICE_TABLE]), priceLinks } });
    }),
  );

  router.put(
    "/settings/:key",
    asyncRoute(async (req, res) => {
      const { key } = req.params;
      if (!isSettingKey(key)) return sendError(res, 400, "Unknown setting key", [{ path: "key", message: `Unknown setting key "${key}"` }]);
      let value = req.body?.value;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return sendError(res, 400, "Validation failed", [{ path: "value", message: "Send { value: { ... } }" }]);
      }
      let services = null;
      try {
        if (key === SETTING_KEYS.PRICE_TABLE) {
          // Each row's service (Admin → Services): its price group is filled in, a deleted one is refused.
          services = await servicesOrEmpty();
          const prepared = prepareRowsForSave(value, services);
          if (prepared.errors.length) return sendError(res, 400, "Validation failed", prepared.errors);
          value = prepared.value;
          // Undo: keep the table as it is now, but only for a change that will be saved.
          const check = validateSetting(key, value);
          if (!check.ok) return sendError(res, 400, "Validation failed", check.errors || []);
          await keepPriceCopy("Before a change", userIdOf(req));
        }
        if (key === SETTING_KEYS.FOLLOWUPS) {
          // round 4 (B2): template picks checked against Meta (never saved with the wrong number of values).
          const checked = await checkedFollowups(value);
          if (!checked.ok) return sendError(res, 400, "Validation failed", checked.errors);
          value = checked.value;
          const check = validateSetting(key, value);
          if (!check.ok) return sendError(res, 400, "Validation failed", check.errors || []);
          await keepFollowupsCopy("Before a change", userIdOf(req));
        }
        if (key === SETTING_KEYS.REFUNDS) {
          // round 4 (C2): keep the refunds as they are now, only for a change that will be saved.
          const check = validateSetting(key, value);
          if (!check.ok) return sendError(res, 400, "Validation failed", check.errors || []);
          await keepRefundsCopy("Before a change", userIdOf(req));
        }
        if (key === SETTING_KEYS.INTERNATIONAL) {
          // round 8 (B4): keep the settings as they are now, only for a change that will be saved.
          const check = validateSetting(key, value);
          if (!check.ok) return sendError(res, 400, "Validation failed", check.errors || []);
          await keepInternationalCopy("Before a change", userIdOf(req));
        }
        const saved = await getSettings().set(key, value, { userId: userIdOf(req) });
        const data = { key, value: saved };
        if (key === SETTING_KEYS.PRICE_TABLE) {
          data.preview = pricePreview(saved);
          data.priceLinks = await priceLinksOf(saved, services);
        }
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
      if (key === SETTING_KEYS.PRICE_TABLE) await keepPriceCopy("Before reset to defaults", userIdOf(req));
      if (key === SETTING_KEYS.FOLLOWUPS) await keepFollowupsCopy("Before reset to defaults", userIdOf(req));
      if (key === SETTING_KEYS.REFUNDS) await keepRefundsCopy("Before reset to defaults", userIdOf(req)); // round 4 (C2)
      if (key === SETTING_KEYS.INTERNATIONAL) await keepInternationalCopy("Before reset to defaults", userIdOf(req)); // round 8 (B4)
      const value = await getSettings().reset(key);
      const data = { key, value };
      if (key === SETTING_KEYS.PRICE_TABLE) {
        data.preview = pricePreview(value);
        data.priceLinks = await priceLinksOf(value);
      }
      return res.json({ data });
    }),
  );

  // ---------------------------------------------------------------- price table history (undo)
  router.get(
    "/settings/price_table/versions",
    asyncRoute(async (req, res) => {
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      try {
        const rows = await versions.list(PRICE_SCOPE, { limit: Number.isFinite(requested) && requested > 0 ? requested : 20 });
        const list = (Array.isArray(rows) ? rows : []).map(({ id, note, createdById, createdAt }) => ({ id, note: note || null, createdById: createdById || null, createdAt }));
        return res.json({ data: { versions: list } });
      } catch (error) {
        return sendError(res, 503, error?.message || "The price table history is not available.");
      }
    }),
  );

  router.post(
    "/settings/price_table/versions/:id/restore",
    asyncRoute(async (req, res) => {
      const id = String(req.params.id || "").trim();
      let version = null;
      try {
        version = id ? await versions.get(id) : null;
      } catch (error) {
        return sendError(res, 503, error?.message || "The price table history is not available.");
      }
      if (!version || version.scope !== PRICE_SCOPE) return sendError(res, 404, "That saved copy of the price table was not found.");
      const check = validateSetting(SETTING_KEYS.PRICE_TABLE, version.value);
      if (!check.ok) return sendError(res, 400, "That saved copy can't be used any more", check.errors || []);
      // The table as it is now is kept too, so the restore can be undone.
      await keepPriceCopy("Before restore", userIdOf(req));
      const saved = await getSettings().set(SETTING_KEYS.PRICE_TABLE, version.value, { userId: userIdOf(req) });
      return res.json({ data: { key: SETTING_KEYS.PRICE_TABLE, value: saved, preview: pricePreview(saved), priceLinks: await priceLinksOf(saved), restoredFrom: version.id } });
    }),
  );

  // ---------------------------------------------------------------- round 4 (B2): follow-ups history (undo)
  router.get(
    "/settings/followups/versions",
    asyncRoute(async (req, res) => {
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      try {
        const rows = await versions.list(FOLLOWUPS_SCOPE, { limit: Number.isFinite(requested) && requested > 0 ? requested : 20 });
        const list = (Array.isArray(rows) ? rows : []).map(({ id, note, createdById, createdAt }) => ({ id, note: note || null, createdById: createdById || null, createdAt }));
        return res.json({ data: { versions: list } });
      } catch (error) {
        return sendError(res, 503, error?.message || "The follow-ups history is not available.");
      }
    }),
  );

  router.post(
    "/settings/followups/versions/:id/restore",
    asyncRoute(async (req, res) => {
      const id = String(req.params.id || "").trim();
      let version = null;
      try {
        version = id ? await versions.get(id) : null;
      } catch (error) {
        return sendError(res, 503, error?.message || "The follow-ups history is not available.");
      }
      if (!version || version.scope !== FOLLOWUPS_SCOPE) return sendError(res, 404, "That saved copy of the follow-ups was not found.");
      const check = validateSetting(SETTING_KEYS.FOLLOWUPS, version.value);
      if (!check.ok) return sendError(res, 400, "That saved copy can't be used any more", check.errors || []);
      await keepFollowupsCopy("Before restore", userIdOf(req));
      const saved = await getSettings().set(SETTING_KEYS.FOLLOWUPS, version.value, { userId: userIdOf(req) });
      return res.json({ data: { key: SETTING_KEYS.FOLLOWUPS, value: saved, restoredFrom: version.id } });
    }),
  );

  // ---------------------------------------------------------------- round 4 (C2): refunds history (undo)
  router.get(
    "/settings/refunds/versions",
    asyncRoute(async (req, res) => {
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      try {
        const rows = await versions.list(REFUNDS_SCOPE, { limit: Number.isFinite(requested) && requested > 0 ? requested : 20 });
        const list = (Array.isArray(rows) ? rows : []).map(({ id, note, createdById, createdAt }) => ({ id, note: note || null, createdById: createdById || null, createdAt }));
        return res.json({ data: { versions: list } });
      } catch (error) {
        return sendError(res, 503, error?.message || "The refunds history is not available.");
      }
    }),
  );

  router.post(
    "/settings/refunds/versions/:id/restore",
    asyncRoute(async (req, res) => {
      const id = String(req.params.id || "").trim();
      let version = null;
      try {
        version = id ? await versions.get(id) : null;
      } catch (error) {
        return sendError(res, 503, error?.message || "The refunds history is not available.");
      }
      if (!version || version.scope !== REFUNDS_SCOPE) return sendError(res, 404, "That saved copy of the refunds was not found.");
      const check = validateSetting(SETTING_KEYS.REFUNDS, version.value);
      if (!check.ok) return sendError(res, 400, "That saved copy can't be used any more", check.errors || []);
      await keepRefundsCopy("Before restore", userIdOf(req));
      const saved = await getSettings().set(SETTING_KEYS.REFUNDS, version.value, { userId: userIdOf(req) });
      return res.json({ data: { key: SETTING_KEYS.REFUNDS, value: saved, restoredFrom: version.id } });
    }),
  );

  // ---------------------------------------------------------------- round 8 (B4): International clients history (undo)
  router.get(
    "/settings/international/versions",
    asyncRoute(async (req, res) => {
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      try {
        const rows = await versions.list(INTERNATIONAL_SCOPE, { limit: Number.isFinite(requested) && requested > 0 ? requested : 20 });
        const list = (Array.isArray(rows) ? rows : []).map(({ id, note, createdById, createdAt }) => ({ id, note: note || null, createdById: createdById || null, createdAt }));
        return res.json({ data: { versions: list } });
      } catch (error) {
        return sendError(res, 503, error?.message || "The International clients history is not available.");
      }
    }),
  );

  router.post(
    "/settings/international/versions/:id/restore",
    asyncRoute(async (req, res) => {
      const id = String(req.params.id || "").trim();
      let version = null;
      try {
        version = id ? await versions.get(id) : null;
      } catch (error) {
        return sendError(res, 503, error?.message || "The International clients history is not available.");
      }
      if (!version || version.scope !== INTERNATIONAL_SCOPE) return sendError(res, 404, "That saved copy of the International clients settings was not found.");
      const check = validateSetting(SETTING_KEYS.INTERNATIONAL, version.value);
      if (!check.ok) return sendError(res, 400, "That saved copy can't be used any more", check.errors || []);
      await keepInternationalCopy("Before restore", userIdOf(req));
      const saved = await getSettings().set(SETTING_KEYS.INTERNATIONAL, version.value, { userId: userIdOf(req) });
      return res.json({ data: { key: SETTING_KEYS.INTERNATIONAL, value: saved, restoredFrom: version.id } });
    }),
  );

  // ---------------------------------------------------------------- WhatsApp templates (Meta)
  router.get(
    "/templates",
    asyncRoute(async (_req, res) => {
      let result = null;
      try {
        result = await listTemplates();
      } catch {
        result = { ok: false, reason: "meta_error" };
      }
      // round 4 (B2): what goes into {{1}}, {{2}}, {{3}} for each message, also when Meta's list can't be read.
      let botT = null;
      try {
        botT = await getBotTexts();
      } catch {
        botT = null;
      }
      const kinds = templateKindsView(botT);
      if (!result?.ok) return res.json({ data: { ok: false, templates: [], kinds, reason: result?.reason || "meta_error", message: result?.error || TEMPLATES_UNAVAILABLE } });
      return res.json({ data: { ok: true, templates: (result.templates || []).map(describeTemplate), kinds } });
    }),
  );

  // ---------------------------------------------------------------- alert routing: a test alert
  router.post(
    "/alerts/test",
    asyncRoute(async (req, res) => {
      const type = String(req.body?.type || "").trim();
      const handoff = await getHandoff();
      if (typeof handoff?.sendTestAlert !== "function") return sendError(res, 503, "Alerts are not available on this server.");
      try {
        return res.json({ data: await handoff.sendTestAlert({ type }) });
      } catch (error) {
        if (error?.statusCode === 400) return sendError(res, 400, error.message);
        throw error;
      }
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
      // round 4 (B2): archived chats are hidden (Inbox → Archive); ?archived=1 lists only them.
      let hidden = [];
      try {
        hidden = (await archivedPhones(prisma)) || [];
      } catch {
        hidden = [];
      }
      const onlyArchived = ["1", "true", "yes"].includes(String(req.query.archived || "").toLowerCase());
      if (onlyArchived) where.phone = { in: hidden };
      else if (hidden.length) where.phone = { notIn: hidden };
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
