// WS-A: the messenger's alert delivery (PM addressed at send time, team numbers and emails, masked
// recipients), retry of failed messages, test projects, fixed texts in draft mode and the money-ok
// kinds. In-memory fakes only (messenger-fakes.mjs): no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import { createMessenger } from "../messenger.js";
import { createFakePrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";

const WORK_TIME = new Date("2026-12-22T05:30:00Z"); // Tue 11:00 IST
const NIGHT_TIME = new Date("2026-12-22T16:30:00Z"); // Tue 22:00 IST

const setup = ({ rules = {}, failPhones = [], failEmails = [], isTestProject = null, clock = WORK_TIME } = {}) => {
  const prisma = createFakePrisma();
  const world = seedProject(prisma);
  const calls = { whatsapp: [], email: [], notify: [] };
  const state = { rules: { ...rules }, failPhones: new Set(failPhones), failEmails: new Set(failEmails), now: clock };
  const messenger = createMessenger({
    prisma,
    now: () => state.now,
    logger: quietLogger,
    sendWhatsapp: async (phone, message) => {
      calls.whatsapp.push({ phone, message });
      return state.failPhones.has(phone) ? { ok: false, error: "meta_error" } : { ok: true, id: `wamid.${calls.whatsapp.length}` };
    },
    sendEmail: async (payload) => {
      calls.email.push(payload);
      return !state.failEmails.has(payload.to);
    },
    notifyUser: async (userId, payload) => calls.notify.push({ userId, payload }),
    getRules: async () => state.rules,
    isTestProject,
    // Round 3: PM alerts are grouped by default (round3-pm-alerts.test.mjs); these tests check the
    // addressing of each row, so every PM row is sent at once here.
    pmAlertGrouping: false,
  });
  return { prisma, messenger, calls, state, ...world };
};

const pmAlert = (messenger, aiProject, extra = {}) =>
  messenger.enqueue(aiProject, { kind: "ESCALATION", toRole: "PM", subject: "[Catalance AI PM] Work running late", body: "The home page is two days late.", ...extra });

test("PM alert: addressed when sent to the project's current project manager, masked, humanPmId follows", async () => {
  const { prisma, messenger, calls, aiProject, project } = setup();
  const manager = { id: "mgr_1", fullName: "Swarn", phoneNumber: "98828 58703", email: "swarn@catalance.in", phone: null };
  prisma.tables.user.push(manager);
  project.managerId = manager.id;
  prisma.tables.project[0].managerId = manager.id;

  const result = await pmAlert(messenger, aiProject);
  assert.equal(result.status, "SENT");
  assert.deepEqual(calls.whatsapp.map((call) => call.phone), ["919882858703"]);
  assert.deepEqual(calls.email.map((call) => call.to), ["swarn@catalance.in"]);
  const row = prisma.tables.aiPmOutbox[0];
  assert.equal(row.toUserId, "mgr_1", "the outbox records who it went to");
  const wa = row.deliveries.find((delivery) => delivery.channel === "WHATSAPP");
  assert.equal(wa.to, "91******8703");
  assert.deepEqual(wa.recipient, { userId: "mgr_1", name: "Swarn", source: "project_manager", team: false });
  assert.ok(!JSON.stringify(row.deliveries).includes("9882858703"), "no full number in the log");
  assert.equal(prisma.tables.aiPmProject[0].humanPmId, "mgr_1", "humanPmId follows Project.managerId");
  assert.equal(calls.notify[0].userId, "mgr_1");
});

test("PM alert: no WhatsApp number goes to the team numbers instead; without team numbers it says no_phone", async () => {
  const noTeam = setup();
  noTeam.pm.phoneNumber = null;
  const first = await pmAlert(noTeam.messenger, noTeam.aiProject);
  assert.equal(first.status, "PARTIAL", "email went, WhatsApp did not: never shown as sent");
  const failed = noTeam.prisma.tables.aiPmOutbox[0].deliveries.find((delivery) => delivery.channel === "WHATSAPP");
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "no_phone");
  assert.equal(failed.recipient.name, "Priya PM");

  const team = setup({ rules: { alertTeamPhones: ["9000000001"], alertTeamEmails: ["ops@catalance.in"] } });
  team.pm.phoneNumber = null;
  const second = await pmAlert(team.messenger, team.aiProject);
  assert.equal(second.status, "SENT");
  assert.deepEqual(team.calls.whatsapp.map((call) => call.phone), ["919000000001"]);
  assert.deepEqual(team.calls.email.map((call) => call.to), [team.pm.email], "the PM has an email: the team email is not used");
  const wa = team.prisma.tables.aiPmOutbox[0].deliveries.find((delivery) => delivery.channel === "WHATSAPP");
  assert.equal(wa.instead, "no_phone");
  assert.equal(wa.recipient.team, true);
  assert.equal(wa.to, "91******0001");
});

test("PM alert: a failed message to the person falls back to the team; 'copy the team' sends to both", async () => {
  const fallback = setup({ rules: { alertTeamPhones: ["9000000001"] } });
  fallback.state.failPhones.add("919222222221");
  const sent = await pmAlert(fallback.messenger, fallback.aiProject);
  assert.equal(sent.status, "PARTIAL", "the person did not get it, the team did");
  assert.deepEqual(fallback.calls.whatsapp.map((call) => call.phone), ["919222222221", "919000000001"]);
  assert.equal(fallback.prisma.tables.aiPmOutbox[0].deliveries.find((delivery) => delivery.fallback)?.ok, true);

  const copy = setup({ rules: { alertTeamPhones: ["9000000001"], alertTeamEmails: ["ops@catalance.in"], alertCopyTeam: true } });
  const both = await pmAlert(copy.messenger, copy.aiProject);
  assert.equal(both.status, "SENT");
  assert.deepEqual(copy.calls.whatsapp.map((call) => call.phone), ["919222222221", "919000000001"]);
  assert.deepEqual(copy.calls.email.map((call) => call.to), [copy.pm.email, "ops@catalance.in"]);
});

test("retry: only the failed channels go again, nobody gets a copy twice, the PM is addressed again", async () => {
  const { prisma, messenger, calls, state, pm, aiProject } = setup();
  pm.phoneNumber = null;
  await pmAlert(messenger, aiProject);
  const row = prisma.tables.aiPmOutbox[0];
  assert.equal(row.status, "PARTIAL");
  const sentAt = row.sentAt;

  state.rules = { alertTeamPhones: ["9000000001"] };
  const retried = await messenger.retry(row.id, { userId: "admin_1" });
  assert.equal(retried.ok, true);
  assert.equal(retried.status, "SENT");
  assert.equal(retried.previousStatus, "PARTIAL");
  assert.equal(calls.email.length, 1, "the email that worked is not sent again");
  assert.deepEqual(calls.whatsapp.map((call) => call.phone), ["919000000001"]);
  assert.equal(prisma.tables.aiPmOutbox[0].sentAt, sentAt, "the first send time is kept");
  assert.equal(calls.notify.length, 1, "no second in-app notification");

  const again = await messenger.retry(row.id, { userId: "admin_1" });
  assert.equal(again.error, "not_failed");
});

test("retry with 'copy the team': the person who got it is skipped, the failed team number is retried", async () => {
  const { prisma, messenger, calls, state, aiProject } = setup({ rules: { alertTeamPhones: ["9000000001"], alertCopyTeam: true }, failPhones: ["919000000001"] });
  await pmAlert(messenger, aiProject, { channels: ["WHATSAPP"] });
  assert.equal(prisma.tables.aiPmOutbox[0].status, "PARTIAL");
  state.failPhones.clear();
  const retried = await messenger.retry(prisma.tables.aiPmOutbox[0].id);
  assert.equal(retried.status, "SENT");
  assert.deepEqual(calls.whatsapp.map((call) => call.phone), ["919222222221", "919000000001", "919000000001"], "the PM got exactly one");
});

test("retry: client messages get the failed channel again with a masked recipient; a paused project waits", async () => {
  const { prisma, messenger, calls, state, client, aiProject } = setup({ failPhones: ["919876500001"] });
  const result = await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Today's update: the menu page works on mobile." });
  assert.equal(result.status, "PARTIAL");
  const row = prisma.tables.aiPmOutbox[0];
  const wa = row.deliveries.find((delivery) => delivery.channel === "WHATSAPP");
  assert.equal(wa.to, "91******0001");
  assert.equal(row.deliveries.find((delivery) => delivery.channel === "EMAIL").to, `m***@example.com`);
  assert.equal(client.id, row.toUserId);

  prisma.tables.aiPmProject[0].status = "PAUSED";
  assert.deepEqual(await messenger.retry(row.id), { ok: false, skipped: "paused" });
  prisma.tables.aiPmProject[0].status = "ACTIVE";

  state.failPhones.clear();
  const chatsBefore = prisma.tables.chatMessage.length;
  const retried = await messenger.retry(row.id);
  assert.equal(retried.status, "SENT");
  assert.equal(prisma.tables.chatMessage.length, chatsBefore, "the chat copy is not repeated");
  assert.equal(calls.email.length, 1);
  assert.equal(prisma.tables.aiPmOutbox[0].deliveries.find((delivery) => delivery.channel === "WHATSAPP" && delivery.ok).retry, true);
});

test("retry: an edited text is used only while nothing went out (FAILED); the guard runs again", async () => {
  const { prisma, messenger } = setup({ failPhones: ["919876500001"], failEmails: ["meera1@example.com"] });
  const aiProject = prisma.tables.aiPmProject[0];
  const result = await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Today's update.", channels: ["WHATSAPP", "EMAIL"] });
  assert.equal(result.status, "FAILED");
  const id = prisma.tables.aiPmOutbox[0].id;
  const blocked = await messenger.retry(id, { body: "The total is ₹25,000." });
  assert.equal(blocked.error, "blocked");
  assert.equal(prisma.tables.aiPmOutbox[0].body, "Today's update.", "a blocked edit is not saved");
  const edited = await messenger.retry(id, { body: "Today's update: the menu page is ready." });
  assert.equal(edited.status, "FAILED");
  assert.equal(prisma.tables.aiPmOutbox[0].body, "Today's update: the menu page is ready.");
});

test("test project: nothing to its client or expert (enqueue, drafts, queue, retry), alerts to the team still go", async () => {
  const { prisma, messenger, calls, aiProject, project } = setup({ isTestProject: async (projectId) => projectId === "p_1" });
  assert.equal(project.id, "p_1");
  assert.deepEqual(await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Hello" }), { skipped: "test_project" });
  assert.deepEqual(await messenger.enqueue(aiProject, { kind: "DAILY_TASKS", toRole: "FREELANCER", body: "1. Fix the menu" }), { skipped: "test_project" });
  assert.equal(prisma.tables.aiPmOutbox.length, 0);
  const alert = await pmAlert(messenger, aiProject);
  assert.equal(alert.status, "SENT");

  // Rows made before the project became a test project stay unsent.
  prisma.tables.aiPmOutbox.push(
    { id: "draft_1", aiProjectId: aiProject.id, kind: "PROGRESS", toRole: "CLIENT", body: "Hi", status: "DRAFT", channels: ["EMAIL"], deliveries: [] },
    { id: "queued_1", aiProjectId: aiProject.id, kind: "PROGRESS", toRole: "CLIENT", body: "Hi", status: "QUEUED", channels: ["EMAIL"], scheduledFor: null, deliveries: [] },
    { id: "failed_1", aiProjectId: aiProject.id, kind: "PROGRESS", toRole: "CLIENT", body: "Hi", status: "FAILED", channels: ["EMAIL"], deliveries: [{ channel: "EMAIL", ok: false, error: "not_sent" }] }
  );
  const emailsBefore = calls.email.length;
  assert.equal((await messenger.sendDraft("draft_1")).error, "test_project");
  const flushed = await messenger.flushDue();
  assert.equal(flushed.skipped, 1);
  assert.equal((await messenger.retry("failed_1")).error, "test_project");
  assert.equal(calls.email.length, emailsBefore);

  const mirror = setup();
  mirror.prisma.tables.aiPmProject[0].settings = { isTest: true };
  assert.deepEqual(await mirror.messenger.enqueue(mirror.aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Hello" }), { skipped: "test_project" }, "the settings mirror is honoured too");
});

test("fixed texts go out in client draft mode; other client messages still wait for a person", async () => {
  const { prisma, messenger } = setup();
  prisma.tables.aiPmProject[0].clientMessageMode = "DRAFT";
  const aiProject = prisma.tables.aiPmProject[0];
  const thanks = await messenger.enqueue(aiProject, { kind: "THANKS", toRole: "CLIENT", body: "Thank you for approving the design. We start the next part now." });
  assert.equal(thanks.status, "SENT");
  const progress = await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Today's update." });
  assert.equal(progress.status, "DRAFT");
});

test("money-ok kinds may name payments; the same words in other kinds are blocked", async () => {
  const { messenger, aiProject } = setup();
  const text = "Your advance payment link is ready: https://rzp.io/l/abc123";
  const request = await messenger.enqueue(aiProject, { kind: "PAYMENT_REQUEST", toRole: "CLIENT", body: text });
  assert.notEqual(request.status, "BLOCKED");
  const note = await messenger.enqueue(aiProject, { kind: "NOTE", toRole: "CLIENT", body: text });
  assert.equal(note.status, "BLOCKED");
});

test("client messages at night still wait for working hours (unchanged)", async () => {
  const { messenger, aiProject } = setup({ clock: NIGHT_TIME });
  const result = await messenger.enqueue(aiProject, { kind: "THANKS", toRole: "CLIENT", body: "Thank you." });
  assert.equal(result.status, "QUEUED");
});

test("sendAlertTest: the default PM and every team contact, with plain per-channel results", async () => {
  const { prisma, messenger, calls } = setup();
  prisma.tables.user.push({ id: "def_1", fullName: "Swarn", phoneNumber: "9882858703", email: "swarn@catalance.in", phone: null });
  const result = await messenger.sendAlertTest({ rules: { alertDefaultPmId: "def_1", alertTeamPhones: ["9000000001"], alertTeamEmails: ["ops@catalance.in"] } });
  assert.deepEqual(result.person, { id: "def_1", name: "Swarn" });
  assert.deepEqual(calls.whatsapp.map((call) => call.phone), ["919882858703", "919000000001"]);
  assert.deepEqual(calls.email.map((call) => call.to), ["swarn@catalance.in", "ops@catalance.in"]);
  assert.equal(result.deliveries.length, 4);
  assert.ok(result.deliveries.every((delivery) => delivery.ok && delivery.to && !String(delivery.to).includes("9882858703")));
  assert.equal(prisma.tables.aiPmOutbox.length, 0, "a test alert is not an outbox row");

  const nobody = await messenger.sendAlertTest({ rules: {} });
  assert.deepEqual(
    nobody.deliveries.map((delivery) => delivery.error),
    ["no_phone", "no_email"]
  );
});
