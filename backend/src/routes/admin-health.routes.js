// round 8 (P3) admin API, mounted inside /api/admin (requireAuth + requireAdmin, admin.routes.js): email health,
// expert profile reminders and the WhatsApp spend settings. Admin only.
//
// Email health (Admin → Emails → Sent and failed)
//   GET  /email-health?days=7&status=failed|waiting|sent|all&search=&limit=
//        → { ready, message?, counts: { sent, failed, waiting, total }, rows: [row], days }
//   POST /email-health/:id/retry              → { row, status, reason }   (failed rows with a body only)
//   POST /email-health/retry-failed { days? } → { started, skipped }      (sent again one by one in the background)
//   POST /email-health/test                   → { sentTo, status, reason } (to the signed-in admin)
// Expert profile reminders (Admin → Expert rules → Profile reminders)
//   GET  /expert-reminders                    → { settings, defaults, updatedAt, history }
//   PUT  /expert-reminders { enabled, everyDays, channel, note? } → same
//   POST /expert-reminders/restore { versionId } → same
// WhatsApp spend (Admin → WhatsApp Analytics → Analytics and spend)
//   GET  /whatsapp/spend-settings             → { settings, defaults, updatedAt, history, metaTemplates: { ok, templates, error } }
//   PUT  /whatsapp/spend-settings { rates, templates, freeUtilityInWindow, note? } → same
//   POST /whatsapp/spend-settings/restore { versionId } → same
//   GET  /whatsapp/spend/meta?timeframe=today|7d|30d → Meta's own numbers, or { ok: false, error } in plain words

import { Router } from "express";

import { EMAIL_LOG_STATUS, WAITING_STATUSES, emailLogView, enableEmailLog, getEmailLog } from "../modules/admin-ops/emails/email-log.js";
import { emailCatalogEntry } from "../modules/admin-ops/emails/catalog.js";
import {
  DEFAULT_EXPERT_REMINDER_SETTINGS,
  MAX_EVERY_DAYS,
  MIN_EVERY_DAYS,
  REMINDER_CHANNELS,
  getExpertReminderSettingsStore,
} from "../modules/admin-ops/expert-reminders/expert-reminders.js";
import {
  DEFAULT_SPEND_SETTINGS,
  PAID_CATEGORIES,
  fetchMetaPricing,
  getWhatsappSpendSettingsStore,
  loadMetaTemplateCategories,
} from "../modules/admin-ops/whatsapp-spend/whatsapp-spend.js";

const DAY = 24 * 60 * 60 * 1000;
const STATUS_FILTERS = Object.freeze({
  failed: [EMAIL_LOG_STATUS.FAILED],
  waiting: [...WAITING_STATUSES],
  sent: [EMAIL_LOG_STATUS.SENT],
  all: null,
});
const EMAIL_AUTH_HINT =
  "Emails land in the inbox (not spam) only when the domain's DNS has SPF and DKIM records for the sender (Hostinger, and Resend if it is used). This is set where the domain's DNS is managed, not here.";
const labelOf = (key) => emailCatalogEntry(key)?.label || (key === "admin.test_email" ? "Test email from Admin" : null);

export const createAdminHealthRouter = ({
  getPrisma = async () => (await import("../lib/prisma.js")).prisma,
  emailLog = () => getEmailLog() || enableEmailLog(),
  emailService = async () => import("../lib/email-service.js"),
  expertReminderStore = () => getExpertReminderSettingsStore(),
  spendStore = () => getWhatsappSpendSettingsStore(),
  loadMetaTemplates = (options) => loadMetaTemplateCategories(options),
  metaPricing = (options) => fetchMetaPricing(options),
  config = null, // tests: { WHATSAPP_WABA_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_GRAPH_VERSION }
  now = () => Date.now(),
  background = (work) => {
    void Promise.resolve().then(work).catch((error) => console.warn("[admin email health] retry all stopped:", error?.message || error));
  },
} = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const handle = (label, work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      if (status >= 500 && status !== 503) console.error(`[admin ${label}]`, error?.message || error);
      res.status(status).json({ message: status >= 500 && status !== 503 ? `Could not load or save ${label}. Please try again.` : error.message, ...(error?.code ? { code: error.code } : {}) });
    }
  };

  const historyOf = async (store) => {
    try {
      return await store.history({ limit: 20 });
    } catch {
      return [];
    }
  };

  const settingResponse = async (res, store, extra = {}) => {
    const [state, history] = await Promise.all([store.get().catch(() => ({ value: store.normalize(null), updatedAt: null })), historyOf(store)]);
    res.json({ data: { settings: state.value, updatedAt: state.updatedAt || null, history, ...extra } });
  };

  // ------------------------------------------------------------------ email health
  router.get(
    "/email-health",
    handle("the email health", async (req, res) => {
      const days = Math.min(90, Math.max(1, Math.round(Number(req.query?.days) || 7)));
      const filter = String(req.query?.status || "failed").toLowerCase();
      const statuses = Object.prototype.hasOwnProperty.call(STATUS_FILTERS, filter) ? STATUS_FILTERS[filter] : STATUS_FILTERS.failed;
      const limit = Math.min(500, Math.max(1, Math.round(Number(req.query?.limit) || 100)));
      const store = emailLog();
      const base = { days, status: filter, hint: EMAIL_AUTH_HINT };
      try {
        const [counts, rows] = await Promise.all([
          store.counts({ days }),
          store.list({ statuses, days, limit, search: String(req.query?.search || "") }),
        ]);
        res.json({ data: { ...base, ready: true, counts, rows: rows.map((row) => emailLogView(row, { labelOf })) } });
      } catch (error) {
        if (error?.code !== "EMAIL_LOG_NOT_READY") throw error;
        res.json({ data: { ...base, ready: false, message: error.message, counts: { sent: 0, failed: 0, waiting: 0, total: 0 }, rows: [] } });
      }
    })
  );

  router.post(
    "/email-health/retry-failed",
    handle("the retry", async (req, res) => {
      const days = Math.min(30, Math.max(1, Math.round(Number(req.body?.days) || 7)));
      const store = emailLog();
      const rows = await store.list({ statuses: [EMAIL_LOG_STATUS.FAILED], days, limit: 200 });
      const ready = rows.filter((row) => !row.sensitive && row.payload && typeof row.payload === "object" && row.payload.to);
      const service = await emailService();
      background(async () => {
        for (const row of ready) {
          await service.retryLoggedEmail(row, { store }).catch(() => null);
        }
      });
      res.json({ data: { started: ready.length, skipped: rows.length - ready.length } });
    })
  );

  router.post(
    "/email-health/test",
    handle("the test email", async (req, res) => {
      const db = await getPrisma();
      const me = await db.user.findUnique({ where: { id: String(userIdOf(req) || "") }, select: { email: true, fullName: true } });
      if (!me?.email) return res.status(400).json({ message: "Your account has no email address." });
      const when = new Date(now()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
      const text = `Hi ${String(me.fullName || "").split(/\s+/)[0] || "there"},\n\nThis is a test from Admin → Emails → Sent and failed (${when} IST). If you can read this, the email sender works.\n\nTeam Catalance`;
      const service = await emailService();
      const result = await service.sendEmailWithResult({ to: me.email, subject: "[Test] Catalance email check", title: "Email check", text, logKey: "admin.test_email" });
      const reason = result.status === EMAIL_LOG_STATUS.SENT ? "Sent" : result.status === EMAIL_LOG_STATUS.QUEUED ? "Waiting: the sender asked to slow down, it will be sent again in a few minutes" : "Not sent";
      if (!result.ok) return res.status(502).json({ message: `The test email could not be sent: ${emailLogView({ status: "failed", lastError: typeof result.error === "string" ? result.error : result.error?.message || "" }).reason}.` });
      res.json({ data: { sentTo: me.email, status: result.status, reason } });
    })
  );

  router.post(
    "/email-health/:id/retry",
    handle("the retry", async (req, res) => {
      const store = emailLog();
      const row = await store.get(req.params.id);
      if (!row) return res.status(404).json({ message: "This email was not found." });
      const service = await emailService();
      const result = await service.retryLoggedEmail(row, { store });
      if (result.code === "not_failed" || result.code === "no_body") return res.status(400).json({ message: result.error, code: result.code });
      const fresh = (await store.get(row.id).catch(() => null)) || { ...row, status: result.status };
      const view = emailLogView(fresh, { labelOf });
      res.status(result.ok ? 200 : 502).json(result.ok ? { data: { row: view, status: result.status, reason: view.reason } } : { message: `Still not sent: ${view.reason}.`, data: { row: view } });
    })
  );

  // ------------------------------------------------------------------ expert profile reminders
  const reminderExtra = () => ({ defaults: DEFAULT_EXPERT_REMINDER_SETTINGS, channels: REMINDER_CHANNELS, minDays: MIN_EVERY_DAYS, maxDays: MAX_EVERY_DAYS });
  router.get("/expert-reminders", handle("the reminder settings", async (_req, res) => settingResponse(res, expertReminderStore(), reminderExtra())));
  router.put(
    "/expert-reminders",
    handle("the reminder settings", async (req, res) => {
      const body = req.body || {};
      await expertReminderStore().save({ enabled: body.enabled, everyDays: body.everyDays, channel: body.channel }, { userId: userIdOf(req), note: body.note });
      await settingResponse(res, expertReminderStore(), reminderExtra());
    })
  );
  router.post(
    "/expert-reminders/restore",
    handle("the reminder settings", async (req, res) => {
      await expertReminderStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await settingResponse(res, expertReminderStore(), reminderExtra());
    })
  );

  // ------------------------------------------------------------------ WhatsApp spend
  const spendExtra = async () => {
    const meta = await loadMetaTemplates().catch(() => ({ ok: false, templates: [], error: "Meta's template list could not be read." }));
    return { defaults: DEFAULT_SPEND_SETTINGS, categories: PAID_CATEGORIES, metaTemplates: { ok: Boolean(meta?.ok), templates: meta?.templates || [], error: meta?.error || null } };
  };
  router.get("/whatsapp/spend-settings", handle("the spend settings", async (_req, res) => settingResponse(res, spendStore(), await spendExtra())));
  router.put(
    "/whatsapp/spend-settings",
    handle("the spend settings", async (req, res) => {
      const body = req.body || {};
      await spendStore().save({ rates: body.rates, templates: body.templates, freeUtilityInWindow: body.freeUtilityInWindow }, { userId: userIdOf(req), note: body.note });
      await settingResponse(res, spendStore(), await spendExtra());
    })
  );
  router.post(
    "/whatsapp/spend-settings/restore",
    handle("the spend settings", async (req, res) => {
      await spendStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await settingResponse(res, spendStore(), await spendExtra());
    })
  );

  router.get(
    "/whatsapp/spend/meta",
    handle("Meta's numbers", async (req, res) => {
      const source = config || (await import("../config/env.js")).env;
      const timeframe = String(req.query?.timeframe || "7d");
      const span = timeframe === "today" ? 1 : timeframe === "30d" ? 30 : 7;
      const end = now();
      const result = await metaPricing({
        wabaId: source.WHATSAPP_WABA_ID,
        accessToken: source.WHATSAPP_ACCESS_TOKEN,
        graphVersion: String(source.WHATSAPP_GRAPH_VERSION || "").trim() || "v21.0",
        startMs: end - span * DAY,
        endMs: end,
      });
      res.json({ data: { ...result, timeframe } });
    })
  );

  return router;
};

export const adminHealthRouter = createAdminHealthRouter();
