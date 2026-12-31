// GET /api/pm/me/alert-setup and PUT /api/pm/me/whatsapp (round 3, agent E): the number only ever
// masked, a project manager is sent to an admin (the number is a login identifier), an admin may save
// their own Indian mobile number unless another account has it. Fake database; no network.
import test from "node:test";
import assert from "node:assert/strict";

import { ASK_ADMIN, alertSetupOf, canSaveOwnNumber, createPmAlertSetupHandlers } from "../pm-alert-setup.controller.js";

const users = () => [
  { id: "pm1", role: "PROJECT_MANAGER", roles: [], email: "priya@example.com", phoneNumber: null, phone: null },
  { id: "pm2", role: "PROJECT_MANAGER", roles: [], email: "pooja@example.com", phoneNumber: "+91 98111 22233", phone: null },
  { id: "admin1", role: "ADMIN", roles: [], email: "", phoneNumber: null, phone: null },
  { id: "client9", role: "CLIENT", roles: [], email: "c@example.com", phoneNumber: "919876543210", phone: "919876543210" },
];

const fakeDb = (rows) => ({
  rows,
  user: {
    findUnique: async ({ where }) => {
      const row = rows.find((user) => user.id === where.id);
      return row ? { ...row } : null;
    },
    findMany: async ({ where }) =>
      rows
        .filter((user) => user.id !== where.id.not)
        .filter((user) => where.OR.some((cond) => String(user[Object.keys(cond)[0]] ?? "").includes(Object.values(cond)[0].contains)))
        .map((user) => ({ id: user.id, phoneNumber: user.phoneNumber, phone: user.phone })),
    update: async ({ where, data }) => {
      const row = rows.find((user) => user.id === where.id);
      Object.assign(row, data);
      return { ...row };
    },
  },
});

const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

const setup = () => {
  const db = fakeDb(users());
  const logs = [];
  const handlers = createPmAlertSetupHandlers({ getDb: async () => db, logger: { info: (...args) => logs.push(args.join(" ")) } });
  return { db, logs, ...handlers };
};

test("alert setup: a PM without a number is told to ask an admin; the number is never shown in full", async () => {
  const { getAlertSetup } = setup();
  const none = await invoke(getAlertSetup, { user: { id: "pm1" } });
  assert.equal(none.statusCode, 200);
  assert.deepEqual(none.body, { data: { whatsapp: { hasNumber: false, masked: null }, email: { hasEmail: true }, canSaveNumber: false, howToFix: ASK_ADMIN } });

  const has = await invoke(getAlertSetup, { user: { sub: "pm2" } });
  assert.deepEqual(has.body.data.whatsapp, { hasNumber: true, masked: "91******2233" });
  assert.equal(has.body.data.howToFix, null);
  assert.ok(!JSON.stringify(has.body).includes("98111"), "never the full number");

  const admin = await invoke(getAlertSetup, { user: { id: "admin1" } });
  assert.equal(admin.body.data.canSaveNumber, true);
  assert.equal(admin.body.data.email.hasEmail, false);
  assert.equal(admin.body.data.howToFix, "Add your WhatsApp number to get project alerts");

  assert.equal((await invoke(getAlertSetup, { user: {} })).statusCode, 401);
  assert.equal((await invoke(getAlertSetup, { user: { id: "nobody" } })).statusCode, 404);
});

test("save: a project manager cannot save a number (login identifier): 403 with the admin hint, nothing saved", async () => {
  const { db, updateWhatsapp } = setup();
  const res = await invoke(updateWhatsapp, { user: { id: "pm1" }, body: { phone: "+91 98765 43211" } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.message, `${ASK_ADMIN}.`);
  assert.deepEqual(res.body.data, { hasNumber: false, masked: null });
  assert.equal(db.rows.find((user) => user.id === "pm1").phoneNumber, null);
  assert.equal(canSaveOwnNumber({ role: "PROJECT_MANAGER", roles: ["ADMIN"] }), true);
  assert.equal(canSaveOwnNumber({ role: "PROJECT_MANAGER" }), false);
});

test("save: an admin saves their own Indian mobile number, stored as +91 and 10 digits, masked in the answer and the log", async () => {
  const { db, logs, updateWhatsapp } = setup();
  const res = await invoke(updateWhatsapp, { user: { id: "admin1" }, body: { phone: "098765-43219" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, { hasNumber: true, masked: "91******3219" });
  assert.match(res.body.message, /^Saved\./);
  const saved = db.rows.find((user) => user.id === "admin1");
  assert.equal(saved.phoneNumber, "+919876543219");
  assert.equal(saved.phone, "+919876543219");
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes("91******3219") && !logs[0].includes("9876543219"), "masked in the log");
  assert.ok(!JSON.stringify(res.body).includes("9876543219"));
});

test("save: a wrong number is refused (400) and a number on another account is refused (409)", async () => {
  const { db, updateWhatsapp } = setup();
  for (const phone of ["", "12345", "+1 415 555 0100", "5876543210", "98765 43210 1"]) {
    const res = await invoke(updateWhatsapp, { user: { id: "admin1" }, body: { phone } });
    assert.equal(res.statusCode, 400, phone);
    assert.match(res.body.message, /^Enter an Indian mobile number/);
  }
  const taken = await invoke(updateWhatsapp, { user: { id: "admin1" }, body: { phone: "9876543210" } });
  assert.equal(taken.statusCode, 409);
  assert.match(taken.body.message, /already used by another account/);
  assert.ok(!taken.body.message.includes("9876543210"));
  assert.equal(db.rows.find((user) => user.id === "admin1").phoneNumber, null);
});

test("alertSetupOf: masked number and email flag only", () => {
  assert.deepEqual(alertSetupOf({ role: "PROJECT_MANAGER", phone: "9876543210", email: "x@y.in" }), {
    whatsapp: { hasNumber: true, masked: "91******3210" },
    email: { hasEmail: true },
    canSaveNumber: false,
    howToFix: null,
  });
});
