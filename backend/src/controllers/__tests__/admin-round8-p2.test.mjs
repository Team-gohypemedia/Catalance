// Round 8 (P2): Admin → Projects "Shift end date" route and Admin → "Login and alert email" (controller and
// modules/users/staff-emails.js). Fakes only (no database). Made-up people and example.test addresses.
import { test } from "node:test";
import assert from "node:assert/strict";

import { __setAdminProjectsDepsForTests, bulkShiftProjectDates } from "../admin-projects.controller.js";
import { __setAdminUserEmailsDepsForTests, getAdminUserEmails, updateAdminUserEmails } from "../admin-user-emails.controller.js";
import { ALERT_EMAIL_NOT_READY, EMAILS_CHANGED_AUDIT_ACTION, checkEmailChange, createStaffEmails, loginEmailNotices } from "../../modules/users/staff-emails.js";
import { __resetAlertEmailForTests } from "../../lib/alert-email.js";

const invoke = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
        return this;
      },
    };
    Promise.resolve(handler(req, res, (error) => (error ? reject(error) : resolve({ status: res.statusCode, body: null })))).catch(reject);
  });

// ------------------------------------------------------------------ shift end date route

test("shift end date route: passes the choice to the service and returns its counts", async () => {
  const calls = [];
  __setAdminProjectsDepsForTests({
    getDateShift: async () => ({
      shiftMany: async (input) => {
        calls.push(input);
        return { changed: [{ id: "p1", days: 30 }], skipped: [], failed: [] };
      },
    }),
  });
  const { body } = await invoke(bulkShiftProjectDates, { user: { id: "admin1", role: "ADMIN" }, body: { projectIds: ["p1"], mode: "days", days: 30, reason: "Client asked" } });
  assert.deepEqual(calls[0], { projectIds: ["p1"], mode: "days", days: 30, endDate: undefined, reason: "Client asked", actorId: "admin1" });
  assert.equal(body.data.changed.length, 1);
});

test("shift end date route: a bad choice is a 400 with the plain message", async () => {
  __setAdminProjectsDepsForTests({
    getDateShift: async () => ({
      shiftMany: async () => {
        throw Object.assign(new Error("Write a reason of 3 to 300 characters."), { statusCode: 400 });
      },
    }),
  });
  await assert.rejects(invoke(bulkShiftProjectDates, { user: { id: "admin1" }, body: {} }), (error) => error.statusCode === 400 && /reason/.test(error.message));
  await assert.rejects(invoke(bulkShiftProjectDates, { user: null, body: {} }), (error) => error.statusCode === 401);
});

// ------------------------------------------------------------------ staff emails: fake prisma

const staffDb = ({ withColumn = true, users = null } = {}) => {
  const rows = users || [
    { id: "pm1", fullName: "Priya Sharma", email: "priya.old@example.test", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", deletedAt: null, alertEmail: null },
    { id: "adm1", fullName: "Asha Admin", email: "asha@example.test", role: "ADMIN", roles: [], status: "ACTIVE", deletedAt: null, alertEmail: null },
    { id: "cl1", fullName: "Kiran Client", email: "kiran@example.test", role: "CLIENT", roles: [], status: "ACTIVE", deletedAt: null, alertEmail: null },
    { id: "other", fullName: "Taken", email: "taken@example.test", role: "FREELANCER", roles: [], status: "ACTIVE", deletedAt: null, alertEmail: null },
  ];
  const audits = [];
  const missing = () => Object.assign(new Error("Unknown field `alertEmail` for select statement on model `User`."), { name: "PrismaClientValidationError" });
  const pick = (row, select) => Object.fromEntries(Object.keys(select).filter((key) => key in row || key === "alertEmail").map((key) => [key, row[key] ?? null]));
  return {
    rows,
    audits,
    user: {
      findUnique: async ({ where, select }) => {
        if (!withColumn && select?.alertEmail) throw missing();
        const row = rows.find((entry) => entry.id === where.id);
        return row ? pick(row, select) : null;
      },
      findFirst: async ({ where }) => {
        const wanted = where.email.equals.toLowerCase();
        return rows.find((entry) => entry.email.toLowerCase() === wanted && entry.id !== where.id.not) || null;
      },
      update: async ({ where, data, select }) => {
        if (!withColumn && ("alertEmail" in data || select?.alertEmail)) throw missing();
        const row = rows.find((entry) => entry.id === where.id);
        Object.assign(row, data);
        return pick(row, select);
      },
    },
    engagementAdminAuditLog: { create: async ({ data }) => audits.push(data) },
  };
};

const mailbox = () => {
  const sent = [];
  return { sent, send: async (payload) => sent.push(payload) > 0 };
};
const quiet = { info() {}, warn() {} };

test("staff emails: the login email is checked, lower-cased, unique, audited, and both addresses are told", async () => {
  __resetAlertEmailForTests();
  const db = staffDb();
  const mail = mailbox();
  const service = createStaffEmails({ prisma: db, sendEmail: mail.send, logger: quiet });
  await assert.rejects(service.updateEmails({ userId: "pm1", actorId: "adm1", email: "not an email" }), (error) => error.statusCode === 400);
  await assert.rejects(service.updateEmails({ userId: "pm1", actorId: "adm1", email: "Taken@Example.test" }), (error) => error.statusCode === 409);
  const result = await service.updateEmails({ userId: "pm1", actorId: "adm1", email: "  Priya.New@Example.TEST " });
  assert.equal(db.rows[0].email, "priya.new@example.test");
  assert.deepEqual(result.changed, { email: true, alertEmail: false });
  assert.equal(result.alertsGoTo, "priya.new@example.test");
  assert.equal(db.audits.length, 1);
  assert.equal(db.audits[0].action, EMAILS_CHANGED_AUDIT_ACTION);
  assert.equal(db.audits[0].adminId, "adm1");
  assert.deepEqual(db.audits[0].oldValue, { email: "priya.old@example.test" });
  assert.deepEqual(mail.sent.map((entry) => entry.to).sort(), ["priya.new@example.test", "priya.old@example.test"]);
  const toOld = mail.sent.find((entry) => entry.to === "priya.old@example.test");
  assert.doesNotMatch(toOld.text, /priya\.new@example\.test/, "the old inbox only sees the new address masked");
  assert.match(toOld.text, /pr\*\*\*@example\.test/);
  assert.equal(result.notices, 2);
});

test("staff emails: the alert email is saved; empty or the same as the login email means the login email", async () => {
  __resetAlertEmailForTests();
  const db = staffDb();
  const mail = mailbox();
  const service = createStaffEmails({ prisma: db, sendEmail: mail.send, logger: quiet });
  let result = await service.updateEmails({ userId: "pm1", actorId: "adm1", alertEmail: "Priya.Alerts@Example.test" });
  assert.equal(db.rows[0].alertEmail, "priya.alerts@example.test");
  assert.equal(result.alertsGoTo, "priya.alerts@example.test");
  assert.deepEqual(mail.sent.map((entry) => entry.to), ["priya.alerts@example.test"], "the new alert address gets a short notice");
  result = await service.updateEmails({ userId: "pm1", actorId: "adm1", alertEmail: "priya.old@example.test" });
  assert.equal(db.rows[0].alertEmail, null, "the same as the login email is kept empty");
  assert.equal(result.alertsGoTo, "priya.old@example.test");
  result = await service.updateEmails({ userId: "pm1", actorId: "adm1", alertEmail: "" });
  assert.deepEqual(result.changed, { email: false, alertEmail: false }, "already empty: nothing to change");
  await assert.rejects(service.updateEmails({ userId: "pm1", actorId: "adm1", alertEmail: "a@b" }), (error) => error.statusCode === 400);
});

test("staff emails: only team accounts; unknown accounts are a 404", async () => {
  __resetAlertEmailForTests();
  const service = createStaffEmails({ prisma: staffDb(), sendEmail: mailbox().send, logger: quiet });
  await assert.rejects(service.getEmails("cl1"), (error) => error.statusCode === 400 && /team accounts/.test(error.message));
  await assert.rejects(service.getEmails("nobody"), (error) => error.statusCode === 404);
  const admin = await service.getEmails("adm1");
  assert.equal(admin.alertEmailReady, true);
  assert.equal(admin.alertsGoTo, "asha@example.test");
});

test("staff emails: before the migration the login email still changes and the alert email says why not", async () => {
  __resetAlertEmailForTests();
  const db = staffDb({ withColumn: false });
  const mail = mailbox();
  const service = createStaffEmails({ prisma: db, sendEmail: mail.send, logger: quiet });
  const view = await service.getEmails("pm1");
  assert.equal(view.alertEmailReady, false);
  await assert.rejects(service.updateEmails({ userId: "pm1", actorId: "adm1", alertEmail: "x@example.test" }), (error) => error.statusCode === 503 && error.message === ALERT_EMAIL_NOT_READY);
  const result = await service.updateEmails({ userId: "pm1", actorId: "adm1", email: "priya.new@example.test" });
  assert.equal(db.rows[0].email, "priya.new@example.test");
  assert.equal(result.alertEmailReady, false);
  __resetAlertEmailForTests();
});

test("staff emails: a notice that fails never undoes the change", async () => {
  __resetAlertEmailForTests();
  const db = staffDb();
  const service = createStaffEmails({
    prisma: db,
    sendEmail: async () => {
      throw new Error("451 rate limit");
    },
    logger: quiet,
  });
  const result = await service.updateEmails({ userId: "pm1", actorId: "adm1", email: "priya.new@example.test" });
  assert.equal(db.rows[0].email, "priya.new@example.test");
  assert.equal(result.notices, 0);
});

test("staff emails: a change made in Edit PM gets the audit note and both notices", async () => {
  __resetAlertEmailForTests();
  const db = staffDb();
  const mail = mailbox();
  const service = createStaffEmails({ prisma: db, sendEmail: mail.send, logger: quiet });
  const out = await service.recordLoginEmailChange({ userId: "pm1", actorId: "adm1", fullName: "Priya Sharma", oldEmail: "priya.old@example.test", newEmail: "priya.new@example.test" });
  assert.equal(out.notices, 2);
  assert.equal(db.audits[0].newValue.via, "project_manager_edit");
  assert.deepEqual(await service.recordLoginEmailChange({ userId: "pm1", oldEmail: "a@example.test", newEmail: "A@example.test" }), { notices: 0 }, "a case change is no change");
});

test("staff emails: the pure checks", () => {
  const user = { email: "priya@example.test", alertEmail: null };
  assert.deepEqual(checkEmailChange({ user, email: "PRIYA@example.test" }), {}, "same address in another case");
  assert.deepEqual(checkEmailChange({ user, email: "new@example.test", alertEmail: "new@example.test" }), { email: "new@example.test" }, "alert = the new login email → empty, no change");
  assert.equal(loginEmailNotices({ fullName: "Priya", oldEmail: null, newEmail: "n@example.test" }).length, 1);
});

// ------------------------------------------------------------------ the controller

test("login and alert email route: reads and saves through the service; errors keep their status", async () => {
  const calls = [];
  __setAdminUserEmailsDepsForTests({
    getService: async () => ({
      getEmails: async (id) => ({ id, email: "a@example.test", alertEmail: null }),
      updateEmails: async (input) => {
        calls.push(input);
        if (input.email === "taken@example.test") throw Object.assign(new Error("Another account already uses this login email."), { statusCode: 409 });
        return { id: input.userId, changed: { email: true, alertEmail: false } };
      },
    }),
  });
  const read = await invoke(getAdminUserEmails, { params: { userId: "pm1" }, user: { id: "adm1" } });
  assert.equal(read.body.data.id, "pm1");
  await invoke(updateAdminUserEmails, { params: { userId: "pm1" }, user: { id: "adm1" }, body: { email: "b@example.test" } });
  assert.deepEqual(calls[0], { userId: "pm1", actorId: "adm1", email: "b@example.test" }, "alertEmail left out when not sent");
  await assert.rejects(invoke(updateAdminUserEmails, { params: { userId: "pm1" }, user: { id: "adm1" }, body: { email: "taken@example.test" } }), (error) => error.statusCode === 409);
});
