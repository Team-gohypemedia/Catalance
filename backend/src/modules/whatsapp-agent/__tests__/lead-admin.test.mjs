// Round 4 (B2, senior's doc 4.7): archive a chat, reset a test number, void a 20% record. Fake Prisma only
// (no database). Made-up numbers. Run from backend/: node --test src/modules/whatsapp-agent/__tests__/lead-admin.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  ARCHIVE_KEY,
  LeadAdminError,
  archivedPhoneList,
  archivedPhoneSet,
  createLeadAdmin,
  maskPhone,
  phoneVariants,
} from "../lead-admin.js";
import { linkView } from "../lead-proposals.js";

const PHONE = "919800000123";
const quiet = { info() {}, warn() {}, error() {} };

const fakePrisma = ({ leads = [], events = [], sessions = [], takeovers = [], users = [], projects = [], prepayments = [], settings = {} } = {}) => {
  const db = { leads, events, sessions, takeovers, users, projects, prepayments, settings, audits: [], leadEvents: [] };
  const inList = (value, cond) => (cond && typeof cond === "object" && "in" in cond ? cond.in.includes(value) : value === cond);
  const removeWhere = (rows, test) => {
    let count = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (test(rows[i])) {
        rows.splice(i, 1);
        count += 1;
      }
    }
    return { count };
  };
  const prisma = {
    db,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (where.key in settings ? { key: where.key, value: structuredClone(settings[where.key]) } : null),
      upsert: async ({ where, create, update }) => {
        settings[where.key] = structuredClone((where.key in settings ? update : create).value);
        return { key: where.key };
      },
    },
    whatsAppLead: {
      findMany: async ({ where }) => leads.filter((lead) => inList(lead.phone, where.phone)).map((lead) => ({ ...lead })),
      deleteMany: async ({ where }) => removeWhere(leads, (lead) => inList(lead.id, where.id)),
      findFirst: async ({ where }) => leads.find((lead) => where.OR.some((c) => (c.projectId ? lead.projectId === c.projectId : inList(lead.phone, c.phone)))) || null,
    },
    whatsAppLeadEvent: {
      deleteMany: async ({ where }) => removeWhere(events, (event) => inList(event.leadId, where.leadId)),
      create: async ({ data }) => (db.leadEvents.push(data), data),
    },
    whatsAppAgentSession: { deleteMany: async ({ where }) => removeWhere(sessions, (row) => inList(row.phone, where.phone)) },
    whatsAppTakeover: { deleteMany: async ({ where }) => removeWhere(takeovers, (row) => inList(row.phone, where.phone)) },
    whatsAppPrepayment: {
      findUnique: async ({ where }) => {
        const row = prepayments.find((p) => p.id === where.id);
        return row ? structuredClone(row) : null;
      },
      updateMany: async ({ where, data }) => {
        const row = prepayments.find((p) => p.id === where.id && inList(p.status, where.status));
        if (!row) return { count: 0 };
        Object.assign(row, structuredClone(data));
        return { count: 1 };
      },
    },
    engagementAdminAuditLog: { create: async ({ data }) => (db.audits.push(data), data) },
  };
  prisma.$transaction = async (work) => work(prisma);
  return prisma;
};

const expectError = async (promise, code, status) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof LeadAdminError, error?.message);
    assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  });
};

test("helpers: a masked number in logs, the stored forms of a number", () => {
  assert.equal(maskPhone(PHONE), "…0123");
  assert.equal(maskPhone(""), "unknown");
  assert.deepEqual(phoneVariants(PHONE), [PHONE, "9800000123"]);
});

test("archive: hidden list (stored + 10-digit forms), restore, who and when; no table → 503", async () => {
  const prisma = fakePrisma();
  const admin = createLeadAdmin({ prisma, now: () => new Date("2026-12-31T10:00:00Z"), logger: quiet });
  assert.deepEqual(await archivedPhoneList(prisma), []);
  const done = await admin.setArchived({ phone: "+91 98000 00123", archived: true, userId: "admin1", note: "test number" });
  assert.deepEqual(done, { phone: PHONE, archived: true, at: "2026-12-31T10:00:00.000Z", byUserId: "admin1" });
  assert.deepEqual(prisma.db.settings[ARCHIVE_KEY].phones[PHONE], { at: "2026-12-31T10:00:00.000Z", byUserId: "admin1", note: "test number" });
  assert.deepEqual(await archivedPhoneList(prisma), [PHONE, "9800000123"], "the cache is cleared on a change");
  assert.equal((await archivedPhoneSet(prisma)).has(PHONE), true);
  assert.deepEqual((await admin.listArchived()).map((entry) => entry.phone), [PHONE]);

  await admin.setArchived({ phone: PHONE, archived: false, userId: "admin1" });
  assert.deepEqual(await archivedPhoneList(prisma), []);
  await expectError(admin.setArchived({ phone: "12", archived: true }), "BAD_PHONE");
  await expectError(createLeadAdmin({ prisma: {}, logger: quiet }).setArchived({ phone: PHONE }), "UNAVAILABLE", 503);
  assert.deepEqual(await archivedPhoneList({}), [], "no settings table: nothing is hidden");
});

test("reset this number: deletes the session, lead(s), lead events and takeover; keeps the user, projects and payments; logged", async () => {
  const prisma = fakePrisma({
    leads: [
      { id: "lead_1", phone: PHONE, stage: "paid", projectId: "proj_1", userId: "user_1" },
      { id: "lead_old", phone: "9800000123", stage: "options", projectId: null, userId: null },
      { id: "lead_other", phone: "919800000999", stage: "options" },
    ],
    events: [{ id: "e1", leadId: "lead_1" }, { id: "e2", leadId: "lead_old" }, { id: "e3", leadId: "lead_other" }],
    sessions: [{ phone: PHONE }, { phone: "919800000999" }],
    takeovers: [{ phone: PHONE }],
    users: [{ id: "user_1", phone: PHONE }],
    projects: [{ id: "proj_1", ownerId: "user_1" }],
    prepayments: [{ id: "pp_1", phone: PHONE, projectId: "proj_1", status: "APPLIED" }],
  });
  const admin = createLeadAdmin({ prisma, logger: quiet });
  await expectError(admin.resetNumber({ phone: PHONE, confirm: "9999", userId: "admin1" }), "CONFIRM");
  assert.equal(prisma.db.leads.length, 3, "a wrong confirmation changes nothing");

  const result = await admin.resetNumber({ phone: PHONE, confirm: "0123", userId: "admin1" });
  assert.deepEqual(result.deleted, { sessions: 1, leads: 2, leadEvents: 2, takeovers: 1 });
  assert.deepEqual(result.leadIds.sort(), ["lead_1", "lead_old"]);
  assert.deepEqual(prisma.db.leads.map((lead) => lead.id), ["lead_other"]);
  assert.deepEqual(prisma.db.events.map((event) => event.id), ["e3"]);
  assert.deepEqual(prisma.db.sessions.map((row) => row.phone), ["919800000999"]);
  assert.equal(prisma.db.users.length, 1, "the user account stays");
  assert.equal(prisma.db.projects.length, 1, "projects stay");
  assert.equal(prisma.db.prepayments.length, 1, "payments stay");
  const [audit] = prisma.db.audits;
  assert.equal(audit.action, "WHATSAPP_NUMBER_RESET");
  assert.equal(audit.adminId, "admin1");
  assert.equal(audit.entityId, PHONE);
  assert.deepEqual(audit.newValue.kept, ["user account", "projects", "payments", "message log"]);
});

test("void: only a never-paid record; an open link is cancelled at Razorpay first; reason, who and when kept", async () => {
  const rows = [
    { id: "pp_expired", phone: PHONE, projectId: "proj_1", status: "EXPIRED", totalAmount: 4248, notes: { linkId: "x" } },
    { id: "pp_open", phone: PHONE, projectId: "proj_1", status: "CREATED", totalAmount: 4248 },
    { id: "pp_paid", phone: PHONE, projectId: "proj_1", status: "PAID", totalAmount: 4248 },
    { id: "pp_applied", phone: PHONE, projectId: "proj_1", status: "APPLIED", totalAmount: 4248 },
    { id: "pp_someone", phone: "919800000999", projectId: "proj_9", status: "EXPIRED", totalAmount: 4248 },
    { id: "pp_raced", phone: PHONE, projectId: "proj_1", status: "CREATED", totalAmount: 4248 },
  ];
  const prisma = fakePrisma({ prepayments: rows, leads: [{ id: "lead_1", phone: PHONE, projectId: "proj_1" }] });
  const cancels = [];
  const cancelLink = async ({ prepaymentId, adminId }) => {
    cancels.push({ prepaymentId, adminId });
    if (prepaymentId === "pp_raced") throw Object.assign(new Error("This link was already paid"), { code: "ALREADY_PAID" });
    const row = rows.find((p) => p.id === prepaymentId);
    row.status = "CANCELLED";
    return { status: "CANCELLED", prepayment: row };
  };
  const admin = createLeadAdmin({ prisma, cancelLink, now: () => new Date("2026-12-31T11:00:00Z"), logger: quiet });

  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_expired", userId: "admin1", reason: "" }), "REASON");
  const expired = await admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_expired", userId: "admin1", reason: "test payment" });
  assert.deepEqual(expired, { id: "pp_expired", status: "VOID", previousStatus: "EXPIRED", cancelledAtRazorpay: false });
  const stored = rows.find((p) => p.id === "pp_expired");
  assert.equal(stored.status, "VOID");
  assert.deepEqual(stored.notes, { linkId: "x", voided: { at: "2026-12-31T11:00:00.000Z", byUserId: "admin1", reason: "test payment", previousStatus: "EXPIRED" } });
  assert.equal(cancels.length, 0, "a closed link is not sent to Razorpay");
  assert.equal(prisma.db.audits.at(-1).action, "WHATSAPP_PREPAYMENT_VOID");
  assert.equal(prisma.db.leadEvents.at(-1).type, "prepayment_voided");
  assert.equal((await admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_expired", reason: "again" })).already, true, "voiding twice is harmless");

  const open = await admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_open", userId: "admin1", reason: "duplicate link" });
  assert.equal(open.cancelledAtRazorpay, true);
  assert.deepEqual(cancels, [{ prepaymentId: "pp_open", adminId: "admin1" }]);
  assert.equal(rows.find((p) => p.id === "pp_open").status, "VOID");

  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_paid", reason: "nope" }), "NOT_VOIDABLE", 409);
  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_applied", reason: "nope" }), "NOT_VOIDABLE", 409);
  assert.equal(rows.find((p) => p.id === "pp_paid").status, "PAID", "a paid record never changes");
  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_someone", reason: "nope" }), "NOT_FOUND", 404);
  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_none", reason: "nope" }), "NOT_FOUND", 404);
  await expectError(admin.voidPrepayment({ phone: PHONE, prepaymentId: "pp_raced", reason: "late pay" }), "ALREADY_PAID", 409);
  assert.equal(rows.find((p) => p.id === "pp_raced").status, "CREATED", "paid meanwhile: nothing voided");

  const off = createLeadAdmin({ prisma: fakePrisma({ prepayments: [{ id: "pp_x", phone: PHONE, status: "FAILED" }] }), cancelLink: null, logger: quiet });
  await expectError(off.voidPrepayment({ phone: PHONE, prepaymentId: "pp_x", reason: "test" }), "PAYMENTS_OFF", 503);
});

test("lead-proposals: a voided record reads as voided with its reason; only never-paid links can be voided", () => {
  const voided = linkView({ id: "pp_v", status: "VOID", notes: { voided: { at: "2026-12-31T11:00:00.000Z", reason: "test payment" } } });
  assert.equal(voided.canVoid, false);
  assert.deepEqual(voided.voided, { at: "2026-12-31T11:00:00.000Z", reason: "test payment" });
  assert.equal(linkView({ id: "pp_e", status: "EXPIRED" }).canVoid, true);
  assert.equal(linkView({ id: "pp_c", status: "CREATED" }).canVoid, true);
  assert.equal(linkView({ id: "pp_p", status: "PAID" }).canVoid, false);
  assert.equal(linkView({ id: "pp_a", status: "APPLIED" }).canVoid, false);
});
