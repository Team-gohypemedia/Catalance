// Round 4 (E2) admin API, mounted inside /api/admin (requireAuth + requireAdmin, admin.routes.js):
//
// Emails (Admin → Emails)
//   GET  /emails                               → { emails: [catalog entry + enabled, subject, text, group, groupSubject, placeholders], groupWindowMinutes, pending, updatedAt, history }
//   PUT  /emails                               { groupWindowMinutes, emails: { key: { enabled, subject, text, group, groupSubject } }, note? } → same
//   POST /emails/restore                       { versionId } → same
//   POST /emails/:key/test                     { subject?, text? } → { sentTo } (to the signed-in admin; unsaved words allowed)
// AI cost (Admin → AI Usage → Cost and budget)
//   GET  /ai-cost?months=6                     → { settings, report: { months, features, budget, usdToInr }, history, updatedAt }
//   PUT  /ai-cost                              { usdToInr, defaultRate, rates, monthlyBudgetInr, alertAt, alertEmails, teamAlert, note? } → same
//   POST /ai-cost/restore                      { versionId } → same
// Contact inquiries (Admin → Contact Inquiries; the list is GET /contact-inquiries?status=&search=)
//   GET  /contact-inquiries/settings           → { settings, history, updatedAt }
//   PUT  /contact-inquiries/settings           { alertEmails, teamAlert, replyTo, newsletterAlerts, note? } → same
//   POST /contact-inquiries/settings/restore   { versionId } → same
//   PATCH /contact-inquiries/:id/status        { status: NEW | REPLIED | CLOSED } → { inquiry }
//   POST /contact-inquiries/:id/reply          { channel: email | whatsapp, message, subject?, close? } → { inquiry, channel }
// Problems (Admin → Problems)
//   GET  /problems?sources=a,b                 → { rows, counts, errors }
//   POST /problems/resolve                     { items: [{ source, id }], note? } → { done: [key], skipped: [{ key, reason }] }
// Project timeline (Admin → Projects → project → Timeline)
//   GET  /projects/:projectId/timeline?types=&limit= → { events, counts, total, hasAi }

import { Router } from "express";
import { z } from "zod";

import { emailCatalogEntry, placeholdersOf } from "../modules/admin-ops/emails/catalog.js";
import { describeEmails, getEmailSettingsStore } from "../modules/admin-ops/emails/email-settings.js";
import { getEmailGate, withRequired } from "../modules/admin-ops/emails/email-gate.js";
import { renderPlaceholders, stripEmojis, textToHtml } from "../modules/admin-ops/emails/email-text.js";
import { getAiCostSettingsStore } from "../modules/admin-ops/ai-cost/ai-cost.js";
import { buildCostReport } from "../modules/admin-ops/ai-cost/ai-cost-report.js";
import { getContactInquiryService, getContactSettingsStore } from "../modules/contact/contact-inquiries.js";
import { loadProblems, resolveProblems } from "../modules/admin-ops/problems/problems-queue.js";
import { loadProjectTimeline, parseProjectTimelineTypes } from "../modules/projects/project-timeline.js";

const prismaOf = async () => (await import("../lib/prisma.js")).prisma;
const userIdOf = (req) => req.user?.sub || req.user?.id || null;

const handle = (label, work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    if (status >= 500) console.error(`[admin ${label}]`, error?.message || error);
    res.status(status).json({ message: status >= 500 ? `Could not load or save ${label}. Please try again.` : error.message, ...(error?.code ? { code: error.code } : {}) });
  }
};

const historyOf = async (store) => {
  try {
    return await store.history({ limit: 20 });
  } catch {
    return [];
  }
};

const resolveSchema = z
  .object({
    items: z.array(z.object({ source: z.string().regex(/^[a-z_]{2,40}$/), id: z.string().min(1).max(160) })).min(1).max(300),
    note: z.string().max(500).optional(),
  })
  .strict();

const SAMPLE_VARS = Object.freeze({
  name: "Asha",
  project: "Logo for a cafe",
  subject: "Sample subject",
  message: "This is where the email's own text goes.",
  count: 3,
  // round 6 (R3): the password reset, welcome and dispute reminder placeholders
  link: "https://catalance.in/example-link",
  minutes: 60,
  role: "client",
  time: "1 Jan 2027, 11:00 am IST",
  // round 8 (P3): the expert profile reminder placeholders
  percent: 60,
  missing: "work samples, skills",
});

export const createAdminOpsRouter = () => {
  const router = Router();

  // ------------------------------------------------------------------ emails
  const emailsResponse = async (res) => {
    const store = getEmailSettingsStore();
    const [state, history] = await Promise.all([store.get().catch(() => ({ value: store.normalize(null), updatedAt: null })), historyOf(store)]);
    res.json({
      data: {
        emails: describeEmails(state.value).map((item) => ({ ...item, placeholders: placeholdersOf(item) })),
        groupWindowMinutes: state.value.groupWindowMinutes,
        pending: getEmailGate().pending(),
        updatedAt: state.updatedAt,
        history,
      },
    });
  };

  router.get("/emails", handle("the email settings", async (_req, res) => emailsResponse(res)));
  router.put(
    "/emails",
    handle("the email settings", async (req, res) => {
      await getEmailSettingsStore().save({ groupWindowMinutes: req.body?.groupWindowMinutes, emails: req.body?.emails }, { userId: userIdOf(req), note: req.body?.note });
      await emailsResponse(res);
    })
  );
  router.post(
    "/emails/restore",
    handle("the email settings", async (req, res) => {
      await getEmailSettingsStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await emailsResponse(res);
    })
  );
  router.post(
    "/emails/:key/test",
    handle("the test email", async (req, res) => {
      const item = emailCatalogEntry(req.params.key);
      if (!item) return res.status(404).json({ message: "This email is not known." });
      if (!item.editable) return res.status(400).json({ message: "This email is built by the code and cannot be tested here." }); // round 6 (R3)
      const db = await prismaOf();
      const me = await db.user.findUnique({ where: { id: String(userIdOf(req) || "") }, select: { email: true, fullName: true } });
      if (!me?.email) return res.status(400).json({ message: "Your account has no email address." });
      const settings = await getEmailSettingsStore().current();
      const saved = settings.emails?.[item.key] || {};
      const vars = { ...SAMPLE_VARS, name: me.fullName || SAMPLE_VARS.name };
      const subjectTemplate = typeof req.body?.subject === "string" && req.body.subject.trim() ? req.body.subject : saved.subject || item.label;
      const textTemplate = typeof req.body?.text === "string" && req.body.text.trim() ? req.body.text : saved.text || `This is a test of the email "${item.label}".\n\n{message}`;
      const subject = stripEmojis(`[Test] ${renderPlaceholders(subjectTemplate, vars)}`).slice(0, 200);
      const text = stripEmojis(renderPlaceholders(withRequired(textTemplate, item), vars));
      const { sendEmailNow } = await import("../lib/email-service.js");
      const sent = await sendEmailNow({ to: me.email, subject, title: subject, text, html: textToHtml(text) });
      if (!sent) return res.status(502).json({ message: "The test email could not be sent." });
      res.json({ data: { sentTo: me.email, subject } });
    })
  );

  // ------------------------------------------------------------------ AI cost
  const costResponse = async (req, res) => {
    const store = getAiCostSettingsStore();
    const state = await store.get().catch(() => ({ value: store.normalize(null), updatedAt: null }));
    const db = await prismaOf();
    const [report, history] = await Promise.all([buildCostReport(db, state.value, { months: Number(req.query?.months) || 6 }), historyOf(store)]);
    res.json({ data: { settings: state.value, report, history, updatedAt: state.updatedAt } });
  };
  router.get("/ai-cost", handle("the AI cost", costResponse));
  router.put(
    "/ai-cost",
    handle("the AI cost settings", async (req, res) => {
      const { note, ...value } = req.body || {};
      await getAiCostSettingsStore().save(value, { userId: userIdOf(req), note });
      await costResponse(req, res);
    })
  );
  router.post(
    "/ai-cost/restore",
    handle("the AI cost settings", async (req, res) => {
      await getAiCostSettingsStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await costResponse(req, res);
    })
  );

  // ------------------------------------------------------------------ contact inquiries
  const contactSettingsResponse = async (res) => {
    const store = getContactSettingsStore();
    const [state, history] = await Promise.all([store.get().catch(() => ({ value: store.normalize(null), updatedAt: null })), historyOf(store)]);
    res.json({ data: { settings: state.value, history, updatedAt: state.updatedAt } });
  };
  router.get("/contact-inquiries/settings", handle("the contact settings", async (_req, res) => contactSettingsResponse(res)));
  router.put(
    "/contact-inquiries/settings",
    handle("the contact settings", async (req, res) => {
      const { note, ...value } = req.body || {};
      await getContactSettingsStore().save(value, { userId: userIdOf(req), note });
      await contactSettingsResponse(res);
    })
  );
  router.post(
    "/contact-inquiries/settings/restore",
    handle("the contact settings", async (req, res) => {
      await getContactSettingsStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await contactSettingsResponse(res);
    })
  );
  router.patch(
    "/contact-inquiries/:id/status",
    handle("the inquiry", async (req, res) => {
      const service = await getContactInquiryService();
      const inquiry = await service.setStatus(req.params.id, req.body?.status, { actorId: userIdOf(req) });
      res.json({ data: { inquiry } });
    })
  );
  router.post(
    "/contact-inquiries/:id/reply",
    handle("the reply", async (req, res) => {
      const service = await getContactInquiryService();
      const db = await prismaOf();
      const me = await db.user.findUnique({ where: { id: String(userIdOf(req) || "") }, select: { fullName: true } }).catch(() => null);
      const result = await service.reply(req.params.id, {
        channel: req.body?.channel === "whatsapp" ? "whatsapp" : "email",
        message: req.body?.message,
        subject: req.body?.subject,
        close: req.body?.close === true,
        actorId: userIdOf(req),
        actorName: me?.fullName || null,
      });
      res.json({ data: result });
    })
  );

  // ------------------------------------------------------------------ problems
  router.get(
    "/problems",
    handle("the problems", async (req, res) => {
      const sources = String(req.query?.sources || "").split(",").map((value) => value.trim()).filter(Boolean);
      const result = await loadProblems({ db: await prismaOf(), sources });
      res.json({ data: result });
    })
  );
  router.post(
    "/problems/resolve",
    handle("the problems", async (req, res) => {
      const parsed = resolveSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ message: "Please pick the problems to close." });
      let aiPm = null;
      try {
        aiPm = (await import("../modules/ai-pm/index.js")).getAiPm();
      } catch {
        aiPm = null;
      }
      const result = await resolveProblems({ db: await prismaOf(), aiPm, items: parsed.data.items, note: parsed.data.note, userId: userIdOf(req) });
      res.json({ data: result });
    })
  );

  // ------------------------------------------------------------------ project timeline
  router.get(
    "/projects/:projectId/timeline",
    handle("the timeline", async (req, res) => {
      const limit = Number(req.query?.limit);
      const result = await loadProjectTimeline({
        prisma: await prismaOf(),
        projectId: req.params.projectId,
        types: parseProjectTimelineTypes(req.query?.types),
        limit: Number.isFinite(limit) && limit > 0 ? limit : 200,
      });
      if (!result) return res.status(404).json({ message: "Project not found." });
      res.json({ data: result });
    })
  );

  return router;
};

export const adminOpsRouter = createAdminOpsRouter();
