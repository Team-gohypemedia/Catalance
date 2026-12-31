import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_CONTACT_ALERT_EMAIL, createContactInquiryService, normalizeContactSettings } from "../../contact/contact-inquiries.js";
import { loadProblems, resolveProblems } from "../problems/problems-queue.js";
import { buildProjectEvents, loadProjectTimeline } from "../../projects/project-timeline.js";

// ---- contact inquiries ------------------------------------------------------------------------------------

const contactDb = ({ rows = [], inbound = null, statusMissing = false } = {}) => {
  const data = rows.map((row) => ({ status: "NEW", ...row }));
  const audits = [];
  return {
    audits,
    data,
    contactInquiry: {
      findMany: async ({ where = {} } = {}) => {
        if (statusMissing && where.status) throw Object.assign(new Error("Unknown argument `status`"), { name: "PrismaClientValidationError" });
        return data.filter((row) => !where.status || row.status === where.status);
      },
      groupBy: async () => {
        if (statusMissing) throw Object.assign(new Error("Unknown field"), { name: "PrismaClientValidationError" });
        const counts = {};
        for (const row of data) counts[row.status] = (counts[row.status] || 0) + 1;
        return Object.entries(counts).map(([status, count]) => ({ status, _count: { _all: count } }));
      },
      findUnique: async ({ where }) => data.find((row) => row.id === where.id) || null,
      update: async ({ where, data: changes }) => Object.assign(data.find((row) => row.id === where.id), changes),
    },
    whatsAppMessage: { findFirst: async () => (inbound ? { createdAt: inbound } : null) },
    engagementAdminAuditLog: { create: async ({ data: row }) => audits.push(row) },
  };
};

const settingsOf = (value) => ({ current: async () => normalizeContactSettings(value) });
const NOW = new Date("2026-12-31T10:00:00Z");

test("contact settings start from today's inbox; recipients are cleaned", () => {
  assert.deepEqual(normalizeContactSettings(null).alertEmails, [DEFAULT_CONTACT_ALERT_EMAIL]);
  assert.deepEqual(normalizeContactSettings({ alertEmails: ["Team@Example.com", "nope"] }).alertEmails, ["team@example.com"]);
  assert.deepEqual(normalizeContactSettings({ alertEmails: [] }).alertEmails, []);
});

test("list with a status filter and counts; still works before the migration", async () => {
  const db = contactDb({ rows: [{ id: "a" }, { id: "b", status: "REPLIED" }, { id: "c", status: "CLOSED" }] });
  const service = createContactInquiryService({ db, settings: settingsOf(null), sendEmail: async () => true });
  const result = await service.list({ status: "replied" });
  assert.deepEqual(result.inquiries.map((row) => row.id), ["b"]);
  assert.deepEqual(result.counts, { ALL: 3, NEW: 1, REPLIED: 1, CLOSED: 1 });
  const old = createContactInquiryService({ db: contactDb({ rows: [{ id: "a" }], statusMissing: true }), settings: settingsOf(null), sendEmail: async () => true });
  const fallback = await old.list({ status: "NEW" });
  assert.equal(fallback.statusAvailable, false);
  assert.equal(fallback.inquiries[0].status, "NEW");
});

test("reply by email: sent with reply-to, logged, status REPLIED (or CLOSED)", async () => {
  const db = contactDb({ rows: [{ id: "a", name: "Asha", email: "asha@example.com", subject: "Pricing" }] });
  const mails = [];
  const service = createContactInquiryService({ db, settings: settingsOf({ alertEmails: ["team@example.com"] }), sendEmail: async (mail) => mails.push(mail) && true, now: () => NOW });
  const { inquiry, channel } = await service.reply("a", { message: "Thanks, here is the price list.", actorId: "admin1", actorName: "Admin" });
  assert.equal(channel, "email");
  assert.equal(inquiry.status, "REPLIED");
  assert.equal(inquiry.repliedById, "admin1");
  assert.equal(mails[0].to, "asha@example.com");
  assert.equal(mails[0].replyTo, "team@example.com");
  assert.equal(mails[0].subject, "Re: Pricing");
  assert.equal(db.audits[0].action, "CONTACT_INQUIRY_REPLY");
  const closed = await service.reply("a", { message: "Done", close: true });
  assert.equal(closed.inquiry.status, "CLOSED");
  await assert.rejects(service.reply("a", { message: "" }), /write the reply/);
});

test("reply on WhatsApp: a template is needed when the person never wrote (or wrote over 24 h ago)", async () => {
  const sent = [];
  const make = (inbound) =>
    createContactInquiryService({
      db: contactDb({ rows: [{ id: "a", email: "a@example.com", phone: "9XXXXXXXXX".replace(/X/g, "1"), subject: "Hi" }], inbound }),
      settings: settingsOf(null),
      sendEmail: async () => true,
      sendWhatsapp: async (message) => sent.push(message),
      now: () => NOW,
    });
  await assert.rejects(make(null).reply("a", { channel: "whatsapp", message: "Hello" }), (error) => error.code === "template_needed" && error.statusCode === 409);
  await assert.rejects(make(new Date(NOW.getTime() - 30 * 3600 * 1000)).reply("a", { channel: "whatsapp", message: "Hello" }), (error) => error.code === "template_needed");
  const ok = await make(new Date(NOW.getTime() - 3600 * 1000)).reply("a", { channel: "whatsapp", message: "Hello" });
  assert.equal(ok.channel, "whatsapp");
  assert.equal(sent.length, 1);
  assert.equal(ok.inquiry.status, "REPLIED");
});

test("a new inquiry goes to the alert emails of the setting and raises a team alert", async () => {
  const mails = [];
  const alerts = [];
  const service = createContactInquiryService({ db: contactDb(), settings: settingsOf({ alertEmails: ["one@example.com", "two@example.com"] }), sendEmail: async (mail) => mails.push(mail) && true, teamAlert: async (alert) => alerts.push(alert) });
  const result = await service.announce({ id: "i1", name: "Asha", email: "asha@example.com", subject: "Need a logo" }, { emailPayload: { subject: "[Catalance Contact] Need a logo", text: "x" } });
  assert.deepEqual(result, { emailed: true, alerted: true });
  assert.deepEqual(mails[0].to, ["one@example.com", "two@example.com"]);
  assert.equal(mails[0].emailKey, "team.contact_inquiry");
  assert.equal(alerts[0].link, "/admin/contact-inquiries");
  const quiet = createContactInquiryService({ db: contactDb(), settings: settingsOf({ alertEmails: [], teamAlert: false }), sendEmail: async () => assert.fail("no email"), teamAlert: async () => assert.fail("no alert") });
  assert.deepEqual(await quiet.announce({ id: "i2" }, { emailPayload: {} }), { emailed: false, alerted: false });
});

// ---- problems queue ---------------------------------------------------------------------------------------

const HOURS = (n) => new Date(NOW.getTime() - n * 3600 * 1000);
const problemsDb = () => {
  const settings = new Map();
  const escalations = [{ id: "ae1", reason: "freelancer_change_request", description: "Client wants a new expert", status: "OPEN", createdAt: HOURS(5), raisedById: "pm1", projectId: "p1", project: { title: "Logo", managerId: "pm1" }, raisedBy: { fullName: "PM One" } }];
  return {
    settings,
    escalations,
    aiPmEscalation: { findMany: async () => [{ id: "d1", type: "FREELANCER_SILENT", title: "Expert silent", whatHappened: "No reply", decisionNeeded: "Chase or replace", createdAt: HOURS(30), aiProject: { projectId: "p1", humanPmId: "pm1", project: { title: "Logo", managerId: "pm1" } } }] },
    adminEscalation: {
      findMany: async () => escalations.filter((row) => row.status !== "RESOLVED"),
      findUnique: async ({ where }) => escalations.find((row) => row.id === where.id) || null,
      update: async ({ where, data }) => Object.assign(escalations.find((row) => row.id === where.id), data),
    },
    dispute: { findMany: async () => [{ id: "s1", description: "Work not delivered", status: "OPEN", createdAt: HOURS(48), projectId: "p2", managerId: null, project: { title: "App", managerId: "pm2" }, raisedBy: { fullName: "Client" } }] },
    whatsAppLeadEvent: {
      findMany: async () => [
        { id: "e1", type: "no_accept_24h", data: { sent: ["f1", "f2"] }, createdAt: HOURS(2), lead: { id: "l1", phone: "91XXXXXXXXXX", name: "Lead", stage: "sent", projectId: "p3" } },
        { id: "e0", type: "no_accept_24h", data: {}, createdAt: HOURS(3), lead: { id: "l2", phone: "91XXXXXXXXXX", name: "Hired lead", stage: "hired", projectId: "p4" } },
      ],
    },
    whatsAppPrepayment: { findMany: async () => [{ id: "w1", projectId: "p3", userId: "c1", phone: "x", totalAmount: 1180, refundRequestedAt: HOURS(1), createdAt: HOURS(50) }] },
    payoutRequest: { findMany: async () => [
      { id: "po1", amount: 5000, createdAt: HOURS(10), freelancerId: "f1", projectId: "p2", freelancer: { fullName: "Expert" }, project: { title: "App", managerId: "pm2" } },
      { id: "po2", amount: 100, createdAt: HOURS(10), freelancerId: "tester", projectId: null, freelancer: { fullName: "Test" }, project: null },
    ] },
    project: {
      findMany: async ({ where, select }) => {
        const all = [
          { id: "p1", title: "Logo", managerId: "pm1", status: "IN_PROGRESS", deletedAt: null, isInternal: false, owner: { isTest: false } },
          { id: "p2", title: "App", managerId: "pm2", status: "IN_PROGRESS", deletedAt: null, isInternal: false, owner: { isTest: false } },
          { id: "p3", title: "Site", managerId: null, status: "OPEN", deletedAt: null, isInternal: false, owner: { isTest: false } },
          { id: "p5", title: "Deleted", managerId: "pm1", status: "IN_PROGRESS", deletedAt: NOW, owner: { isTest: false } },
          { id: "p6", title: "Test owner", managerId: "pm1", status: "IN_PROGRESS", deletedAt: null, owner: { isTest: true } },
        ];
        void select;
        return all.filter((row) => where.id.in.includes(row.id));
      },
    },
    user: {
      findMany: async ({ where }) => (where.isTest ? [{ id: "tester" }] : [{ id: "pm1", fullName: "PM One" }, { id: "pm2", fullName: "PM Two" }].filter((row) => where.id.in.includes(row.id))),
    },
    aiPm: null,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      upsert: async ({ where, create, update }) => settings.set(where.key, (settings.has(where.key) ? update : create).value),
    },
  };
};

const fakeHealth = async () => [
  { project: { id: "p2", title: "App", managerId: "pm2" }, health: { status: "STUCK", waitingOn: "EXPERT", waitingSince: HOURS(60).toISOString(), reason: "The expert has not replied for 2 days.", managedBy: { mode: "HUMAN", pmId: "pm2", pmName: "PM Two" } } },
  { project: { id: "p1", title: "Logo", managerId: "pm1" }, health: { status: "STUCK", waitingOn: "CLIENT", waitingSince: HOURS(60).toISOString(), managedBy: { mode: "AI" } } },
  { project: { id: "p5", title: "Deleted", managerId: "pm1" }, health: { status: "STUCK", waitingOn: "CLIENT", waitingSince: HOURS(60).toISOString(), managedBy: { mode: "HUMAN" } } },
  { project: { id: "p6", title: "Test owner", managerId: "pm1" }, health: { status: "STUCK", waitingOn: "CLIENT", waitingSince: HOURS(60).toISOString(), managedBy: { mode: "HUMAN" } } },
  { project: { id: "p7", title: "Fine" }, health: { status: "ON_TRACK", managedBy: { mode: "HUMAN" } } },
];

test("the problems queue reads every source, with type, project, age and owner", async () => {
  const db = problemsDb();
  const { rows, counts, errors } = await loadProblems({ db, loadHealth: fakeHealth, now: () => NOW });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    Object.fromEntries(Object.entries(counts).filter(([key]) => key !== "total")),
    { ai_pm_decision: 1, admin_escalation: 1, dispute: 1, wa_no_accept: 1, refund_request: 1, payout_request: 1, stuck_project: 1 }
  );
  const decision = rows.find((row) => row.source === "ai_pm_decision");
  assert.equal(decision.ageHours, 30);
  assert.equal(decision.ownerName, "PM One");
  assert.equal(decision.projectTitle, "Logo");
  assert.ok(decision.actions.includes("resolve"));
  const stuck = rows.find((row) => row.source === "stuck_project");
  assert.equal(stuck.projectId, "p2", "AI-run, deleted and test-account projects are left out");
  assert.ok(stuck.actions.includes("change_expert"));
  assert.equal(rows.find((row) => row.source === "wa_no_accept").id, "e1", "a hired lead is not a problem");
  assert.equal(rows.filter((row) => row.source === "payout_request").length, 1, "test accounts' payouts are left out");
  assert.equal(rows[0].ageHours >= rows[rows.length - 1].ageHours, true, "oldest first");
});

test("bulk resolve: AI PM decisions through the engine, escalations resolved, alerts and stuck projects dismissed", async () => {
  const db = problemsDb();
  const calls = [];
  const aiPm = { bulkResolveEscalations: async (ids, options) => (calls.push([ids, options]), { closed: ids, skipped: [] }) };
  const first = await loadProblems({ db, loadHealth: fakeHealth, now: () => NOW });
  const stuck = first.rows.find((row) => row.source === "stuck_project");
  const result = await resolveProblems({
    db,
    aiPm,
    userId: "admin1",
    note: "Handled",
    now: () => NOW,
    items: [
      { source: "ai_pm_decision", id: "d1" },
      { source: "admin_escalation", id: "ae1" },
      { source: "wa_no_accept", id: "e1" },
      { source: "stuck_project", id: stuck.id },
      { source: "payout_request", id: "po1" },
    ],
  });
  assert.deepEqual(calls[0], [["d1"], { note: "Handled", userId: "admin1" }]);
  assert.deepEqual(result.done.sort(), ["admin_escalation:ae1", "ai_pm_decision:d1", `stuck_project:${stuck.id}`, "wa_no_accept:e1"].sort());
  assert.deepEqual(result.skipped, [{ key: "payout_request:po1", reason: "use_its_page" }]);
  assert.equal(db.escalations[0].status, "RESOLVED");
  const after = await loadProblems({ db, loadHealth: fakeHealth, now: () => NOW, sources: ["wa_no_accept", "stuck_project", "admin_escalation"] });
  assert.equal(after.counts.total, 0);
  const noEngine = await resolveProblems({ db, aiPm: null, items: [{ source: "ai_pm_decision", id: "d1" }] });
  assert.equal(noEngine.skipped[0].reason, "ai_pm_off");
});

// ---- timeline ---------------------------------------------------------------------------------------------

test("project events: chat, proposals and hire, payments, payouts, refunds, PM and expert changes", () => {
  const events = buildProjectEvents({
    chatMessages: [{ id: "m1", senderName: "Asha", senderRole: "CLIENT", content: "Budget is ₹5,000", createdAt: "2026-12-01T10:00:00Z" }],
    proposals: [{ id: "pr1", status: "ACCEPTED", freelancer: { fullName: "Ravi" }, createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T12:00:00Z" }],
    payments: [{ id: "pay1", amount: 10000, freelancerAmount: 5000, status: "COMPLETED", payoutLabel: "Advance", createdAt: "2026-12-02T10:00:00Z" }],
    payouts: [{ id: "po1", amount: 5000, status: "PENDING", freelancer: { fullName: "Ravi" }, createdAt: "2026-12-03T10:00:00Z" }],
    refunds: [{ id: "r1", amountPaise: 118000, kind: "PARTIAL", reason: "Scope cut", status: "PROCESSED", createdAt: "2026-12-04T10:00:00Z" }],
    audits: [
      { id: "a1", action: "PROJECT_PM_ASSIGNED", oldValue: { managerName: "Old PM" }, newValue: { managerName: "New PM" }, reason: "Load", createdAt: "2026-12-05T10:00:00Z" },
      { id: "a2", action: "PROJECT_EXPERT_CHANGED", oldValue: { freelancerName: "Ravi" }, newValue: { freelancerName: "Meera" }, reason: "Silent", createdAt: "2026-12-06T10:00:00Z" },
    ],
  });
  assert.deepEqual(events.map((event) => event.type), ["people", "people", "payment", "payment", "payment", "chat", "proposal", "proposal"]);
  assert.match(events[0].title, /Ravi → Meera/);
  assert.match(events[1].title, /Old PM → New PM/);
  assert.equal(events.find((event) => event.type === "chat").detail.includes("5,000"), false, "amounts hidden in chat text");
  assert.match(events.find((event) => event.id === "proposal-done:pr1").title, /Ravi was hired/);
});

test("the timeline works for a project without the AI", async () => {
  const db = {
    project: { findUnique: async () => ({ id: "p1", ownerId: "c1", proposals: [{ id: "pr1", status: "PENDING", freelancerId: "f1", freelancer: { fullName: "Ravi" }, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }] }) },
    aiPmProject: { findUnique: async () => null },
    chatConversation: { findMany: async () => [{ id: "conv1", service: "CHAT:p1:c1:f1" }] },
    chatMessage: { findMany: async () => [{ id: "m1", senderId: "c1", senderRole: "CLIENT", content: "Hello", createdAt: "2026-12-02T00:00:00Z" }] },
    payment: { findMany: async () => [] },
    payoutRequest: { findMany: async () => [] },
    engagementAdminAuditLog: { findMany: async () => [] },
    user: { findMany: async () => [{ id: "c1", fullName: "Asha" }] },
  };
  const result = await loadProjectTimeline({ prisma: db, projectId: "p1" });
  assert.equal(result.hasAi, false);
  assert.deepEqual(result.events.map((event) => event.type), ["chat", "proposal"]);
  assert.match(result.events[0].title, /Asha/);
  assert.equal(result.counts.chat, 1);
  const onlyChat = await loadProjectTimeline({ prisma: db, projectId: "p1", types: ["chat"] });
  assert.equal(onlyChat.events.length, 1);
});
