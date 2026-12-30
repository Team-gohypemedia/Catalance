// WS-A: alert contacts (contacts.js), the new Rules control types, the AI model picker and the guard's
// allowMoney option. Pure functions and in-memory fakes only: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import {
  PM_SOURCE,
  alertContactsOf,
  alertTargets,
  checkEmailList,
  checkPhoneList,
  checkUserId,
  isWhatsappNumber,
  listAlertStaff,
  maskEmail,
  maskPhone,
  plainDeliveryReason,
  plainRowReasons,
  resolvePmPerson,
  whatsappDigits,
} from "../contacts.js";
import { AI_MODEL_CHOICES, aiModelOptions, modelInUse, withLiveModel, withModel } from "../model-picker.js";
import { AI_PM_SETTINGS_FIELDS, AI_PM_SETTINGS_GROUPS, DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { checkOutgoing } from "../guard.js";
import { teachAiPm } from "../brain/teach.js";
import { FIXED_TEXT_KINDS, MONEY_OK_KINDS, guardOptionsFor } from "../messenger.js";

// ------------------------------------------------------------------ numbers and emails

test("contacts: WhatsApp numbers are normalised and masked, emails masked", () => {
  assert.equal(whatsappDigits("98828 58703"), "919882858703");
  assert.equal(whatsappDigits("09882858703"), "919882858703");
  assert.equal(whatsappDigits("+91 98828-58703"), "919882858703");
  assert.equal(whatsappDigits("447700900123"), "447700900123");
  assert.equal(isWhatsappNumber("12345"), false);
  assert.equal(isWhatsappNumber("9882858703"), true);
  assert.equal(maskPhone("918882858703"), "91******8703");
  assert.equal(maskPhone(""), "");
  assert.equal(maskEmail("swarn@gmail.com"), "s***@gmail.com");
});

test("contacts: team lists are checked, deduplicated and capped at 5, errors name the rule", () => {
  assert.deepEqual(checkPhoneList(["9882858703", "+91 98828 58703", "447700900123"]), { ok: true, value: ["919882858703", "447700900123"] });
  const bad = checkPhoneList(["12"]);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^"Team WhatsApp numbers": "12" is not a WhatsApp number/);
  assert.equal(checkPhoneList(["9000000001", "9000000002", "9000000003", "9000000004", "9000000005", "9000000006"]).ok, false);
  assert.deepEqual(checkPhoneList(""), { ok: true, value: [] });
  assert.equal(checkPhoneList("9882858703").ok, false, "a list, not one string");

  assert.deepEqual(checkEmailList(["Team@Catalance.in", "team@catalance.in", "ops@catalance.in"]), { ok: true, value: ["team@catalance.in", "ops@catalance.in"] });
  assert.match(checkEmailList(["not-an-email"]).error, /^"Team emails": "not-an-email" is not an email address/);

  assert.deepEqual(checkUserId(""), { ok: true, value: "" });
  assert.deepEqual(checkUserId("user_123"), { ok: true, value: "user_123" });
  assert.equal(checkUserId("bad id!").ok, false);
});

test("contacts: alertContactsOf drops invalid stored values and defaults copyTeam to off", () => {
  assert.deepEqual(alertContactsOf(null), { defaultPmId: null, teamPhones: [], teamEmails: [], copyTeam: false });
  assert.deepEqual(alertContactsOf({ alertDefaultPmId: "u1", alertTeamPhones: ["9882858703"], alertTeamEmails: ["a@b.in"], alertCopyTeam: true }), {
    defaultPmId: "u1",
    teamPhones: ["919882858703"],
    teamEmails: ["a@b.in"],
    copyTeam: true,
  });
});

// ------------------------------------------------------------------ who gets a PM alert

const peoplePrisma = ({ managerId = null, users = [] } = {}) => ({
  project: { findUnique: async () => ({ managerId }) },
  user: {
    findUnique: async ({ where }) => users.find((user) => user.id === where.id) || null,
    findFirst: async ({ where }) =>
      users.filter((user) => user.role === where.role).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0] || null,
  },
});

const USERS = [
  { id: "mgr", fullName: "Swarn", phoneNumber: "9882858703", email: "swarn@x.in", status: "ACTIVE", role: "PROJECT_MANAGER" },
  { id: "aipm", fullName: "Pooja", phoneNumber: null, email: "pooja@x.in", status: "ACTIVE", role: "PROJECT_MANAGER" },
  { id: "def", fullName: "Default", phoneNumber: "9000000009", email: "def@x.in", status: "ACTIVE", role: "PROJECT_MANAGER" },
  { id: "gone", fullName: "Gone", phoneNumber: "9000000008", email: "gone@x.in", status: "SUSPENDED", role: "PROJECT_MANAGER" },
  { id: "admin", fullName: "Admin", phoneNumber: null, email: "admin@x.in", status: "ACTIVE", role: "ADMIN", createdAt: 1 },
];

test("resolvePmPerson: project manager, then the AI's human PM, then the Rules default, then the oldest admin", async () => {
  const aiProject = { id: "ai1", projectId: "p1", humanPmId: "aipm", settings: {} };
  let who = await resolvePmPerson({ prisma: peoplePrisma({ managerId: "mgr", users: USERS }), aiProject, rules: { alertDefaultPmId: "def" } });
  assert.equal(who.user.id, "mgr");
  assert.equal(who.source, PM_SOURCE.PROJECT_MANAGER);

  who = await resolvePmPerson({ prisma: peoplePrisma({ users: USERS }), aiProject, rules: { alertDefaultPmId: "def" } });
  assert.equal(who.user.id, "aipm");
  assert.equal(who.source, PM_SOURCE.AI_PM);

  // The AI's human PM was only the admin fallback at start: the Rules default comes first.
  const fallback = { ...aiProject, humanPmId: "admin", settings: { humanPmFallback: true } };
  who = await resolvePmPerson({ prisma: peoplePrisma({ users: USERS }), aiProject: fallback, rules: { alertDefaultPmId: "def" } });
  assert.equal(who.user.id, "def");
  assert.equal(who.source, PM_SOURCE.DEFAULT_PM);

  // An inactive default is skipped.
  who = await resolvePmPerson({ prisma: peoplePrisma({ users: USERS }), aiProject: fallback, rules: { alertDefaultPmId: "gone" } });
  assert.equal(who.user.id, "admin");
  assert.equal(who.source, PM_SOURCE.ADMIN);

  who = await resolvePmPerson({ prisma: peoplePrisma({ users: USERS }), aiProject: { id: "ai2", projectId: "p2", humanPmId: null }, rules: null });
  assert.equal(who.user.id, "admin");

  who = await resolvePmPerson({ prisma: { project: { findUnique: async () => { throw new Error("db down"); } } }, aiProject, rules: null });
  assert.equal(who.user, null, "never throws");
});

test("alertTargets: the person first, team numbers as fallback or copy, masked", () => {
  const contacts = alertContactsOf({ alertTeamPhones: ["9000000001", "9882858703"], alertTeamEmails: ["ops@x.in"], alertCopyTeam: false });
  const person = USERS[0];
  const wa = alertTargets({ channel: "WHATSAPP", person, source: PM_SOURCE.PROJECT_MANAGER, contacts });
  assert.equal(wa.primary.address, "919882858703");
  assert.equal(wa.primary.masked, "91******8703");
  assert.equal(wa.primary.key, "user:mgr");
  assert.deepEqual(
    wa.team.map((target) => target.address),
    ["919000000001"],
    "the person's own number is not repeated as a team number"
  );
  const noPhone = alertTargets({ channel: "WHATSAPP", person: USERS[1], source: PM_SOURCE.AI_PM, contacts });
  assert.equal(noPhone.primary, null);
  assert.equal(noPhone.team.length, 2);
  const mail = alertTargets({ channel: "EMAIL", person, source: PM_SOURCE.PROJECT_MANAGER, contacts });
  assert.equal(mail.primary.masked, "s***@x.in");
  assert.equal(mail.team[0].team, true);
});

test("listAlertStaff: names and has WhatsApp / email only, never the numbers", async () => {
  const prisma = {
    user: {
      findMany: async () => [
        { id: "u1", fullName: "Swarn", phoneNumber: "9882858703", email: "swarn@x.in", role: "PROJECT_MANAGER", roles: [] },
        { id: "u2", fullName: "", phoneNumber: null, email: null, role: "ADMIN", roles: [] },
      ],
    },
  };
  const staff = await listAlertStaff({ prisma });
  assert.deepEqual(staff, [
    { value: "u1", label: "Swarn", role: "PROJECT_MANAGER", hasWhatsapp: true, hasEmail: true },
    { value: "u2", label: "Unnamed", role: "ADMIN", hasWhatsapp: false, hasEmail: false },
  ]);
  assert.ok(!JSON.stringify(staff).includes("9882858703"));
  assert.deepEqual(await listAlertStaff({ prisma: { user: { findMany: async () => { throw new Error("x"); } } } }), []);
});

test("plain reasons: no_phone points to the profile and the team numbers", () => {
  assert.match(plainDeliveryReason({ channel: "WHATSAPP", ok: false, error: "no_phone", recipient: { name: "Swarn" } }), /^No WhatsApp number for Swarn\. Add it to their profile or set a team number in AI PM Control → Rules\.$/);
  assert.match(plainDeliveryReason({ channel: "WHATSAPP", ok: false, error: "no_phone" }, { role: "CLIENT" }), /No WhatsApp number for the client\. Add it to their profile\./);
  assert.match(plainDeliveryReason({ channel: "EMAIL", ok: false, error: "not_sent" }, { name: "Pooja" }), /did not accept the email to Pooja/);
  assert.match(plainDeliveryReason({ channel: "WHATSAPP", ok: false, error: "window_closed; template: rejected", to: "91******8703" }, { name: "Swarn" }), /last 24 hours/);
  const reasons = plainRowReasons({
    toRole: "PM",
    status: "PARTIAL",
    deliveries: [
      { channel: "WHATSAPP", ok: false, error: "no_phone" },
      { channel: "EMAIL", ok: true },
    ],
  }, { name: "Swarn" });
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /No WhatsApp number for Swarn/);
});

// ------------------------------------------------------------------ Rules: new controls

test("Rules: alert contacts, drafts waiting, past due and the AI model are settings with safe defaults", () => {
  const keys = ["alertDefaultPmId", "alertTeamPhones", "alertTeamEmails", "alertCopyTeam", "draftAlertHours", "pastDueAlerts", "aiModel"];
  for (const key of keys) assert.ok(AI_PM_SETTINGS_FIELDS.some((field) => field.key === key), key);
  assert.ok(AI_PM_SETTINGS_GROUPS.some((group) => group.id === "alerts"));
  assert.equal(DEFAULT_AI_PM_SETTINGS.alertCopyTeam, false);
  assert.equal(DEFAULT_AI_PM_SETTINGS.draftAlertHours, 2);
  assert.equal(DEFAULT_AI_PM_SETTINGS.pastDueAlerts, true);
  assert.equal(DEFAULT_AI_PM_SETTINGS.aiModel, "");
  assert.deepEqual(DEFAULT_AI_PM_SETTINGS.alertTeamPhones, []);

  const ok = validateAiPmSettings({ alertDefaultPmId: "u1", alertTeamPhones: ["9882858703"], alertTeamEmails: ["ops@x.in"], aiModel: "openai/gpt-4o", draftAlertHours: 4 });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.stored, { alertDefaultPmId: "u1", alertTeamPhones: ["919882858703"], alertTeamEmails: ["ops@x.in"], aiModel: "openai/gpt-4o", draftAlertHours: 4 });

  const bad = validateAiPmSettings({ alertTeamPhones: ["123"], aiModel: "someone/else", draftAlertHours: 99 });
  assert.equal(bad.errors.length, 3);
  assert.ok(bad.errors.every((error) => error.startsWith('"')), "errors start with the rule's label (the page maps them to the Rules tab)");

  const resolved = resolveAiPmSettings({ alertTeamPhones: ["123"], aiModel: "someone/else" });
  assert.deepEqual(resolved.alertTeamPhones, [], "an invalid stored value falls back to the default");
  assert.equal(resolved.aiModel, "");
});

// ------------------------------------------------------------------ AI model picker

test("model picker: options, fixed model, live model, never breaks without a key", async () => {
  const options = aiModelOptions("openai/gpt-4o-mini");
  assert.deepEqual(options[0], { value: "", label: "Server default (openai/gpt-4o-mini)" });
  assert.deepEqual(options.slice(1).map((option) => option.value), [...AI_MODEL_CHOICES]);

  const calls = [];
  const llm = { model: "server", complete: async (args) => (calls.push(args), { content: "ok" }) };
  await withModel(llm, "openai/gpt-4.1").complete({ messages: [] });
  await withModel(llm, "openai/gpt-4.1").complete({ messages: [], model: "own/model" });
  assert.equal(calls[0].model, "openai/gpt-4.1");
  assert.equal(calls[1].model, "own/model", "a call's own model wins");
  assert.equal(withModel(llm, ""), llm, "no pick: unchanged");
  assert.equal(withModel(null, "openai/gpt-4o"), null, "no AI key: still no client");

  let pick = "openai/gpt-4o";
  const live = withLiveModel(llm, async () => pick);
  await live.complete({ messages: [] });
  pick = "";
  await live.complete({ messages: [] });
  const failing = withLiveModel(llm, async () => {
    throw new Error("store down");
  });
  await failing.complete({ messages: [] });
  assert.equal(calls[2].model, "openai/gpt-4o");
  assert.equal(calls[3].model, undefined, "server default");
  assert.equal(calls[4].model, undefined, "a failing read falls back to the server default");
  assert.equal(withLiveModel(null, async () => "x"), null);

  assert.equal(modelInUse({ aiModel: "openai/gpt-4o" }, "server"), "openai/gpt-4o");
  assert.equal(modelInUse({ aiModel: "" }, "server"), "server");
  assert.equal(modelInUse(null, ""), null);
});

// ------------------------------------------------------------------ guard allowMoney (CONTRACT, owner WS-D)

test("guard: allowMoney lets payment texts through for MONEY_OK_KINDS only; secrets still blocked", () => {
  // Amounts are WS-D's part of the contract (not asserted here); payment words are what allowMoney opens.
  const text = "Your advance payment link is ready. Pay here: https://rzp.io/l/abc123";
  assert.equal(checkOutgoing(text, { role: "CLIENT" }).ok, false);
  assert.equal(checkOutgoing(text, { role: "CLIENT", allowMoney: true }).ok, true);
  assert.equal(checkOutgoing("Your OTP 1234 is valid", { role: "CLIENT", allowMoney: true }).ok, false, "secrets are never allowed");
  assert.equal(checkOutgoing("We will replace the freelancer.", { role: "CLIENT", allowMoney: true }).ok, false, "expert changes are not money");

  assert.ok(MONEY_OK_KINDS.has("PAYMENT_REQUEST") && MONEY_OK_KINDS.has("HOLDING") && MONEY_OK_KINDS.has("HANDOVER"));
  assert.ok(!MONEY_OK_KINDS.has("THANKS"));
  for (const kind of ["HOLDING", "CHANGE_CONFIRM", "INPUT_REQUEST", "INPUT_CHASE", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "THANKS", "DELAY_NOTICE"]) {
    assert.ok(FIXED_TEXT_KINDS.has(kind), kind);
  }
  assert.deepEqual(guardOptionsFor("PAYMENT_REMINDER", "CLIENT"), { role: "CLIENT", allowMoney: true });
  assert.deepEqual(guardOptionsFor("PROGRESS", "CLIENT"), { role: "CLIENT" });
});

// ------------------------------------------------------------------ AI helper (Teach tab)

test("AI helper: alert contacts are never sent to the AI, and it cannot change them", async () => {
  let payload = "";
  const llm = {
    complete: async ({ messages }) => {
      payload = messages[1].content;
      return {
        content: JSON.stringify({
          summary: "Changed",
          operations: [
            { op: "setSetting", key: "alertTeamPhones", value: ["911111111111"] },
            { op: "setSetting", key: "draftAlertHours", value: 3 },
          ],
        }),
      };
    },
  };
  const content = { instructions: "", faqs: [], notes: [], services: {}, messages: {}, settings: { alertTeamPhones: ["919882858703"], alertTeamEmails: ["ops@x.in"], alertDefaultPmId: "u1" } };
  const result = await teachAiPm({ llm, request: "Alert after 3 hours", content });
  assert.ok(!payload.includes("9882858703") && !payload.includes("ops@x.in") && !payload.includes("alertDefaultPmId"), "no contacts in the payload");
  assert.ok(payload.includes("draftAlertHours"));
  assert.deepEqual(result.content.settings.alertTeamPhones, ["919882858703"], "unchanged");
  assert.equal(result.content.settings.draftAlertHours, 3);
  assert.ok(result.errors.some((error) => /not a rule that can be changed here/.test(error)));
});
