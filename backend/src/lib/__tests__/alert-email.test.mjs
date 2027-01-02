// Round 8 (P2): a team member's alert email (lib/alert-email.js) and where it is used (AI PM alert targets,
// the morning summary). Fake prisma only; made-up example.test addresses.
import test from "node:test";
import assert from "node:assert/strict";

import {
  __resetAlertEmailForTests,
  alertEmailColumnUsable,
  alertEmailOf,
  isMissingAlertEmailColumn,
  isValidEmail,
  readAlertEmail,
  resolveAlertEmail,
  withAlertEmail,
} from "../alert-email.js";
import { alertTargets } from "../../modules/ai-pm/contacts.js";
import { createPmMorningSummary } from "../../modules/projects/pm-morning-summary.js";
import { createLiveProjectDesk } from "../../modules/ai-pm/whatsapp-bridge.js";

const dbWith = (rows, { missing = false } = {}) => {
  const calls = [];
  return {
    calls,
    user: {
      findUnique: async ({ where, select }) => {
        calls.push({ where, select });
        if (missing) throw Object.assign(new Error("The column `User.alertEmail` does not exist in the current database."), { code: "P2022" });
        return rows.find((row) => row.id === where.id) || null;
      },
    },
  };
};

test("alert email: the alert address when set, else the login email", () => {
  assert.equal(alertEmailOf({ email: "pm@example.test", alertEmail: "Alerts@Example.test" }), "alerts@example.test");
  assert.equal(alertEmailOf({ email: "pm@example.test", alertEmail: null }), "pm@example.test");
  assert.equal(alertEmailOf({ email: "pm@example.test", alertEmail: "not-an-email" }), "pm@example.test");
  assert.equal(alertEmailOf({ email: "" }), "");
  assert.equal(alertEmailOf(null), "");
  assert.equal(isValidEmail("a@b.co"), true);
  assert.equal(isValidEmail("a b@c.co"), false);
});

test("alert email: read from the database, guarded", async () => {
  __resetAlertEmailForTests();
  const db = dbWith([{ id: "pm1", email: "pm@example.test", alertEmail: "alerts@example.test" }]);
  assert.equal(await readAlertEmail(db, "pm1"), "alerts@example.test");
  assert.equal(await readAlertEmail(db, "nobody"), "");
  assert.equal(await readAlertEmail(db, null), "");
  assert.deepEqual(db.calls[0].select, { alertEmail: true });
  assert.equal(await resolveAlertEmail(db, { id: "pm1", email: "pm@example.test" }), "alerts@example.test");
  assert.equal(await resolveAlertEmail(db, { id: "pm1", email: "pm@example.test", alertEmail: null }), "pm@example.test", "a user that carries alertEmail is not read again");
  assert.deepEqual(await withAlertEmail(db, { id: "pm1", email: "pm@example.test" }), { id: "pm1", email: "pm@example.test", alertEmail: "alerts@example.test" });
});

test("alert email: an old database (no column) falls back to the login email and is not asked again", async () => {
  __resetAlertEmailForTests();
  const db = dbWith([], { missing: true });
  assert.equal(await resolveAlertEmail(db, { id: "pm1", email: "pm@example.test" }), "pm@example.test");
  assert.equal(alertEmailColumnUsable(), false);
  assert.equal(await resolveAlertEmail(db, { id: "pm1", email: "pm@example.test" }), "pm@example.test");
  assert.equal(db.calls.length, 1, "asked once, then skipped for a while");
  assert.equal(alertEmailColumnUsable(Date.now() + 11 * 60 * 1000), true, "asked again after 10 minutes");
  assert.equal(isMissingAlertEmailColumn(new Error("Unknown field `alertEmail` for select statement on model `User`")), true);
  assert.equal(isMissingAlertEmailColumn(new Error("connection refused")), false);
  __resetAlertEmailForTests();
});

test("alert email: other database errors fall back without switching the lookup off", async () => {
  __resetAlertEmailForTests();
  const db = { user: { findUnique: async () => { throw new Error("connection refused"); } } };
  assert.equal(await resolveAlertEmail(db, { id: "pm1", email: "pm@example.test" }), "pm@example.test");
  assert.equal(alertEmailColumnUsable(), true);
});

test("AI PM alerts: email goes to the manager's alert email; WhatsApp is unchanged", () => {
  const contacts = { teamPhones: [], teamEmails: ["team@example.test"], copyTeam: false };
  const person = { id: "pm1", fullName: "Priya Sharma", email: "pm@example.test", alertEmail: "alerts@example.test", phoneNumber: "9876500000" };
  const email = alertTargets({ channel: "EMAIL", person, source: "project_manager", contacts });
  assert.equal(email.primary.address, "alerts@example.test");
  assert.equal(email.primary.masked, "a***@example.test");
  const plain = alertTargets({ channel: "EMAIL", person: { ...person, alertEmail: null }, source: "project_manager", contacts });
  assert.equal(plain.primary.address, "pm@example.test");
  const whatsapp = alertTargets({ channel: "WHATSAPP", person, source: "project_manager", contacts });
  assert.equal(whatsapp.primary.address, "919876500000");
});

test("morning summary: the email goes to the manager's alert email", async () => {
  __resetAlertEmailForTests();
  const sent = [];
  const users = [{ id: "pm1", fullName: "Priya Sharma", email: "pm@example.test", alertEmail: "alerts@example.test", phoneNumber: null, phone: null, status: "ACTIVE", role: "PROJECT_MANAGER", roles: [] }];
  const db = {
    user: { findMany: async () => users, findUnique: async ({ where }) => users.find((row) => row.id === where.id) || null },
    notification: { findFirst: async () => null },
  };
  const summary = createPmMorningSummary({
    db,
    loadHealth: async () => [
      {
        manager: { id: "pm1" },
        project: { id: "p1", title: "Shop website", managerId: "pm1" },
        health: { status: "STUCK", reason: "Waiting on the client for 3 days.", waitingOn: "CLIENT", daysWaiting: 3 },
      },
    ],
    notifyInApp: async () => true,
    sendEmail: async (payload) => sent.push(payload),
    now: () => new Date("2027-01-02T03:00:00.000Z"),
    logger: { info() {}, warn() {}, error() {} },
  });
  const result = await summary.run();
  assert.equal(result.failed, 0);
  assert.equal(result.sent, 1);
  assert.equal(sent[0].to, "alerts@example.test");
});

test("WhatsApp live project: the email to the manager goes to the manager's alert email", async () => {
  __resetAlertEmailForTests();
  const emails = [];
  const pm = { id: "pm1", fullName: "Priya Sharma", email: "pm@example.test", alertEmail: "alerts@example.test", role: "PROJECT_MANAGER", roles: ["PROJECT_MANAGER"], status: "ACTIVE" };
  const { alertEmail, ...withoutAlert } = pm;
  const prisma = {
    project: { findUnique: async ({ where }) => (where.id === "p1" ? { id: "p1", managerId: "pm1" } : null) },
    aiPmProject: { findUnique: async () => null },
    // The usual user lookups do not select alertEmail; only the alert email read does.
    user: { findUnique: async ({ where, select }) => (where.id !== "pm1" ? null : select?.alertEmail ? { alertEmail } : { ...withoutAlert }), findFirst: async () => null },
  };
  const desk = createLiveProjectDesk({ prisma, logger: { info() {}, warn() {}, error() {} }, sendEmail: async (payload) => (emails.push(payload), true) });
  const sent = await desk.alertManager({ project: { projectId: "p1", role: "CLIENT", title: "Shop website" }, fromName: "A client", text: "Is the home page ready?" });
  assert.equal(sent.ok, true);
  assert.equal(emails[0].to, "alerts@example.test");
});
