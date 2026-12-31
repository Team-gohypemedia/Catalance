// Round 5 (P5): a test world for payment answers (money-answers.js) and paid extra work (extras.js) inside the REAL
// engine. The sandbox database (brain/sandbox-world.js), the website SOP with its default payment plan (₹50,000, the
// first 20% paid), a made-up Razorpay behind the real link service (brain/sandbox-payments.js, which records extra
// work links like production does), a made-up price table and a messenger that follows the WS-A contract
// (FIXED_TEXT_KINDS are sent even in draft mode, MONEY_OK_KINDS are checked with allowMoney). No database, no
// network, no AI. Made-up people only.
import { createHmac } from "node:crypto";

import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader } from "../chat-reader.js";
import { buildPlan, createPlanStore } from "../plan-builder.js";
import { createSopLibrary, getDefaultSops } from "../sop-library.js";
import { atIst } from "../clock.js";
import { checkOutgoing } from "../guard.js";
import { FIXED_TEXT_KINDS, MONEY_OK_KINDS } from "../messenger.js";
import { createSandboxPrisma, seedSandboxProject } from "../brain/sandbox-world.js";
import { createSandboxPayments, preparePaymentPlan } from "../brain/sandbox-payments.js";
import { DEFAULT_PRICE_ROWS } from "../../whatsapp-agent/sales/constants.js";

export const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
export const WEEK = { mon: "2027-01-04", tue: "2027-01-05", wed: "2027-01-06", thu: "2027-01-07", fri: "2027-01-08", mon2: "2027-01-11", mon3: "2027-01-18" };
export const PAYMENTS_PAGE = "https://example.com/client/payments";
const WEBHOOK_SECRET = "test_lab_webhook_secret"; // the Test lab's own made-up secret (brain/sandbox-payments.js)

/** The logo row with all three prices and what each includes (Admin → WhatsApp Sales Bot → Price table). */
export const LOGO_ROW = Object.freeze({
  id: "brand_logo",
  service: "branding",
  scenario: "Logo",
  low: 2000,
  high: 10000,
  basic: 3000,
  recommended: 6500,
  premium: 9000,
  unit: "one_time",
  time: "3 to 7 days",
  includes: {
    basic: ["1 logo idea", "1 round of changes"],
    recommended: ["3 logo ideas", "2 rounds of changes", "Final files"],
    premium: ["5 logo ideas", "Changes until you love it", "Brand colours"],
  },
});

/** A price table with the logo row above (others as built in). withoutPremium: the logo row has no Premium price. */
export const priceTable = ({ withoutPremium = false } = {}) => ({
  rows: DEFAULT_PRICE_ROWS.map((row) => {
    if (row.id !== LOGO_ROW.id) return { ...row };
    const logo = structuredClone(LOGO_ROW);
    if (withoutPremium) {
      delete logo.premium;
      delete logo.includes.premium;
    }
    return logo;
  }),
});

/**
 * tagAs(message) → a tag to use instead of the deterministic reader's ({ type: "SCOPE_CHANGE", isOutsideScope: true }),
 * or null: stands in for the AI reader, which tells "please also add a logo" is work outside the plan.
 */
const readerWith = (reader, tagAs) => {
  if (typeof tagAs !== "function") return reader;
  return {
    ...reader,
    tagMessages: async (aiProject, messages, options) => {
      const tags = (await reader.tagMessages(aiProject, messages, options)) || [];
      return tags.map((tag) => {
        const message = messages.find((item) => item.id === tag?.messageId);
        const own = message ? tagAs(message) : null;
        return own ? { ...tag, confidence: 0.9, linkedTaskId: null, ...own } : tag;
      });
    },
  };
};

export const makeMoneyWorld = async ({ rules = {}, table = priceTable(), clientMessageMode = "DRAFT", tagAs = null } = {}) => {
  let current = atIst(WEEK.mon, 9, 55);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  const customSop = {
    phases: website.phases.map((phase) => ({ id: String(phase.id), name: phase.name })),
    tasks: website.phases.flatMap((phase) => phase.steps.map((step) => ({ id: String(step.id), title: step.title, phase: String(phase.id), assignedRole: "FREELANCER" }))),
  };
  const people = await seedSandboxProject(world, { title: "Bloom Bakery website", serviceKey: "website", serviceName: "Website", description: "A website", deliverables: ["Home"], customSop, hiredAt: atIst(WEEK.mon, 9, 0) });
  await preparePaymentPlan(world, { projectId: people.project.id, proposalId: people.proposal.id, serviceKey: "website", serviceName: "Website" });
  const notices = [];
  const payments = createSandboxPayments({ world, now, projectId: people.project.id, onNotify: () => notices.push(now()) });
  const tables = { current: table };

  const messenger = {
    enqueue: async (aiProject, { kind, toRole, toUserId, subject, body, channels, dedupeKey }) => {
      const fresh = await world.aiPmProject.findUnique({ where: { id: aiProject.id } });
      if (fresh.status === "PAUSED" || fresh.status === "STOPPED") return { skipped: "paused" };
      if (fresh.takeoverById && toRole !== "PM") return { skipped: "takeover" };
      if (dedupeKey) {
        const dup = await world.aiPmOutbox.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey } });
        if (dup) return { outbox: dup, status: dup.status, duplicate: true };
      }
      const check = toRole === "PM" ? { ok: true, reasons: [] } : checkOutgoing(`${subject || ""}\n${body}`, { role: toRole, allowMoney: MONEY_OK_KINDS.has(kind) });
      const draft = !FIXED_TEXT_KINDS.has(kind) && ((toRole === "CLIENT" && fresh.clientMessageMode === "DRAFT") || (toRole === "FREELANCER" && fresh.freelancerMessageMode === "DRAFT"));
      const status = !check.ok ? "BLOCKED" : draft ? "DRAFT" : "SENT";
      const row = await world.aiPmOutbox.create({ data: { aiProjectId: aiProject.id, kind, toRole, toUserId, subject, body, channels: channels || [], dedupeKey, status, sentAt: status === "SENT" ? now() : null, error: check.ok ? null : check.reasons.join(", ") } });
      return { outbox: row, status, ...(check.ok ? {} : { reasons: check.reasons }) };
    },
    sendDraft: async () => ({ ok: false }),
    discard: async () => ({ ok: false }),
    flushDue: async () => ({ sent: 0 }),
  };

  const engine = createAiPmEngine({
    prisma: world,
    llm: null,
    now,
    logger: quiet,
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [website] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader: readerWith(createChatReader({ prisma: world, llm: null, logger: quiet }), tagAs),
    verifier: { verify: async () => ({ result: "VERIFIED", note: "checked (test)", checkedAt: now() }) },
    composer: createComposer({ llm: null, logger: quiet }),
    messenger,
    notifyUser: async () => null,
    debounceMs: 0,
    payments: payments.service,
    paymentsPageUrl: () => PAYMENTS_PAGE,
    getPriceTable: async () => tables.current,
    getBrain: async () => ({ settings: rules }),
  });

  let aiProjectId = null;
  const at = (dayKey, hour, minute = 0) => {
    current = atIst(dayKey, hour, minute);
  };
  const later = (minutes = 10) => {
    current = new Date(current.getTime() + minutes * 60 * 1000);
  };
  const post = async (sender, role, text) => {
    later();
    const message = await world.chatMessage.create({ data: { conversationId: people.conversation.id, senderId: sender.id, senderName: sender.fullName, senderRole: role, role: "user", content: text, createdAt: now() } });
    await engine.handleEvent(aiProjectId, { type: "chat_message", messageId: message.id });
    return message;
  };
  const w = {
    world,
    engine,
    people,
    payments,
    notices,
    tables,
    at,
    later,
    now,
    get id() {
      return aiProjectId;
    },
    start: async () => {
      at(WEEK.mon, 10);
      aiProjectId = (await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode })).aiProjectId;
      // The first part has steps that need the client; the client sends everything right away.
      await post(people.client, "CLIENT", "I have sent the logo, photos, page text and hosting access.");
      return aiProjectId;
    },
    daily: async (dayKey) => {
      at(dayKey, 10);
      return engine.runDaily(aiProjectId, { trigger: "test" });
    },
    client: (text) => post(people.client, "CLIENT", text),
    expert: (text) => post(people.expert, "FREELANCER", text),
    approve: async (phase) => {
      later();
      const ready = phase || world.aiPmPhase.rows.find((row) => row.aiProjectId === aiProjectId && row.status === "AWAITING_APPROVAL");
      return engine.handleEvent(aiProjectId, { type: "client_approval", phaseId: ready.id, userId: people.client.id });
    },
    /** The open extra work link is paid at the made-up Razorpay; its webhook is signed and goes through the real check. */
    payExtraLink: async () => {
      later();
      const link = (world.projectPaymentLink?.rows || []).find((row) => row.projectId === people.project.id && row.status === "CREATED" && Number(row.installment) > 2000);
      const paid = payments.razorpay.payLink(link.razorpayLinkId);
      const rawBody = JSON.stringify({ entity: "event", event: "payment_link.paid", payload: { payment_link: { entity: paid.link }, payment: { entity: paid.payment } } });
      const signature = createHmac("sha256", WEBHOOK_SECRET).update(rawBody).digest("hex");
      return payments.service.handleWebhook({ rawBody, signature });
    },
    toClient: () => world.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && row.toRole === "CLIENT"),
    outbox: (filter = {}) => world.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && Object.entries(filter).every(([key, value]) => row[key] === value)),
    escalations: (type) => world.aiPmEscalation.rows.filter((row) => row.aiProjectId === aiProjectId && (!type || row.type === type)),
    phases: () => world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).sort((a, b) => a.order - b.order),
    tasksOf: (phase) => world.aiPmTask.rows.filter((row) => row.phaseId === phase.id),
    project: () => world.project.rows.find((row) => row.id === people.project.id),
    aiProject: () => world.aiPmProject.rows.find((row) => row.id === aiProjectId),
    links: () => (world.projectPaymentLink?.rows || []).filter((row) => row.projectId === people.project.id),
    quotes: () => world.aiPmProject.rows.find((row) => row.id === aiProjectId)?.settings?.extras?.quotes || [],
  };
  return w;
};

/** The client messages sent since `count` client messages were in the outbox. */
export const newClientMessages = (w, count) => w.toClient().slice(count);
