// Round 5 (P2): AI PM Control → Rules → Who handles each event, and "the client or expert asks for a
// person". In-memory fakes only (the Test lab's sandbox world, ws-a fakes): no database, no network, no AI.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_HANDLING,
  EVENT,
  EVENT_KEYS,
  EVENT_LABELS,
  HANDLED_BY_AI,
  HANDLING,
  INFO_NOTICE_TYPE,
  createEventGate,
  decideHandling,
  eventHandlingFields,
  eventKeyForType,
  everyEventTo,
  handlingFor,
  handlingOfRow,
  isHandledByAi,
  settingKeyFor,
} from "../event-handling.js";
import { asksForPerson, personReply, personRequestEscalation, routePersonRequest } from "../person-request.js";
import { AI_PM_SETTINGS_FIELDS, AI_PM_SETTINGS_GROUPS, resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { isPinnedPmAlert } from "../messenger.js";
import { checkOutgoing } from "../guard.js";
import { createAiPmOps } from "../ops-alerts.js";
import { runAiPmSimulation, SIMULATION_SCENARIOS } from "../brain/simulator.js";
import { makeDecisionWorld, MON, at } from "./decision-world.mjs";
import { createWsAPrisma, quiet } from "./ws-a-fakes.mjs";

const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";

// ------------------------------------------------------------------ the table itself

test("handlingFor: built-in defaults (a person for refunds, disputes and requests for a person; the AI for the rest)", () => {
  assert.equal(handlingFor({}, EVENT.REFUND), HANDLING.MANAGER);
  assert.equal(handlingFor({}, EVENT.DISPUTE), HANDLING.MANAGER);
  assert.equal(handlingFor({}, EVENT.ASKS_FOR_PERSON), HANDLING.MANAGER);
  for (const key of ["expert_quiet", "firm_reminder", "expert_silent", "client_files_late", "client_silent", "work_slipping", "past_end_date", "payment_overdue", "money_question", "outside_plan", "quality"]) {
    assert.equal(handlingFor(null, key), HANDLING.AI, key);
  }
  for (const key of ["unclear", "handling_error", "safety_block", "blocker", "other", "no_expert"]) assert.equal(handlingFor(undefined, key), HANDLING.AI_TELL, key);
  assert.equal(handlingFor({}, "not_an_event"), HANDLING.MANAGER, "an unknown event keeps today's behaviour");
  assert.equal(Object.keys(DEFAULT_HANDLING).length, EVENT_KEYS.length);
  assert.ok(EVENT_KEYS.every((key) => EVENT_LABELS[key]), "every event has a label");
});

test("handlingFor: Rules overrides, and a person always sees refunds, disputes, requests for a person and no expert", () => {
  assert.equal(handlingFor({ handleExpertQuiet: "manager" }, EVENT.EXPERT_QUIET), HANDLING.MANAGER);
  assert.equal(handlingFor({ handleExpertQuiet: "ai_tell" }, EVENT.EXPERT_QUIET), HANDLING.AI_TELL);
  assert.equal(handlingFor({ handleExpertQuiet: "nonsense" }, EVENT.EXPERT_QUIET), HANDLING.AI, "a bad value falls back to the default");
  assert.equal(handlingFor({ handleRefund: "ai" }, EVENT.REFUND), HANDLING.MANAGER, "AI only is not offered for refunds");
  assert.equal(handlingFor({ handleRefund: "ai_tell" }, EVENT.REFUND), HANDLING.AI_TELL);
  assert.equal(handlingFor({ handleAsksForPerson: "ai" }, EVENT.ASKS_FOR_PERSON), HANDLING.MANAGER);
  assert.equal(handlingFor({ handleNoExpert: "ai" }, EVENT.NO_EXPERT), HANDLING.AI_TELL);
  assert.equal(handlingFor({ handleDispute: "ai" }, EVENT.DISPUTE), HANDLING.MANAGER);
});

test("event keys: array and named entries, setting keys, everyEventTo", () => {
  assert.ok(Array.isArray(EVENT_KEYS));
  assert.equal(EVENT_KEYS.REFUND, "refund");
  assert.ok(EVENT_KEYS.includes("asks_for_person"));
  assert.equal(EVENT.ASKS_FOR_PERSON, "asks_for_person");
  assert.equal(settingKeyFor("asks_for_person"), "handleAsksForPerson");
  assert.equal(settingKeyFor("expert_quiet"), "handleExpertQuiet");
  const all = everyEventTo("ai");
  assert.equal(all.handleExpertQuiet, "ai");
  assert.equal(all.handleRefund, "manager", "not offered: keeps the default");
  assert.equal(all.handleNoExpert, "ai_tell");
  assert.ok(Object.values(everyEventTo("manager")).every((value) => value === "manager"));
});

test("eventKeyForType: one event per decision type, the dedupe key splits shared types", () => {
  assert.equal(eventKeyForType("FREELANCER_SILENT"), EVENT.EXPERT_QUIET);
  assert.equal(eventKeyForType("EXPERT_TAKEOVER"), EVENT.EXPERT_SILENT);
  assert.equal(eventKeyForType("CLIENT_INPUT_LATE"), EVENT.CLIENT_FILES_LATE);
  assert.equal(eventKeyForType("CLIENT_SILENT"), EVENT.CLIENT_SILENT);
  assert.equal(eventKeyForType("WORK_SLIPPING"), EVENT.WORK_SLIPPING);
  assert.equal(eventKeyForType("PROJECT_PAST_DUE"), EVENT.PAST_END_DATE);
  assert.equal(eventKeyForType("PAYMENT_OVERDUE"), EVENT.PAYMENT_OVERDUE);
  assert.equal(eventKeyForType("MONEY"), EVENT.MONEY_QUESTION);
  assert.equal(eventKeyForType("SCOPE_CHANGE"), EVENT.OUTSIDE_PLAN);
  assert.equal(eventKeyForType("FOURTH_REVISION"), EVENT.OUTSIDE_PLAN);
  assert.equal(eventKeyForType("QUALITY"), EVENT.QUALITY);
  assert.equal(eventKeyForType("REFUND_REQUEST", { dedupeKey: "refund:m1" }), EVENT.REFUND);
  assert.equal(eventKeyForType("REFUND_REQUEST", { dedupeKey: "no-expert:p1" }), EVENT.NO_EXPERT);
  assert.equal(eventKeyForType("DISPUTE"), EVENT.DISPUTE);
  assert.equal(eventKeyForType("PERSON_REQUEST"), EVENT.ASKS_FOR_PERSON);
  assert.equal(eventKeyForType("UNCLEAR", { dedupeKey: "error:m1" }), EVENT.HANDLING_ERROR);
  assert.equal(eventKeyForType("UNCLEAR", { dedupeKey: "unclear:m1" }), EVENT.UNCLEAR);
  assert.equal(eventKeyForType("OTHER", { dedupeKey: "blocked:o1" }), EVENT.SAFETY_BLOCK);
  assert.equal(eventKeyForType("OTHER", { dedupeKey: "blocker:m1" }), EVENT.BLOCKER);
  assert.equal(eventKeyForType("OTHER", { dedupeKey: "month:overdue:2027-02" }), EVENT.PAYMENT_OVERDUE);
  assert.equal(eventKeyForType("OTHER", { dedupeKey: "something" }), EVENT.OTHER);
  assert.equal(eventKeyForType("OTHER", { eventKey: "refund" }), EVENT.REFUND, "spec.eventKey wins");
  for (const type of ["PHASE_READY", "DRAFTS_WAITING", "ALERT_FAILED", "NEW_THING"]) assert.equal(eventKeyForType(type), null, type);
});

test("decideHandling: forced mode, the floor for a client who was promised a person, types outside the table", () => {
  assert.deepEqual(decideHandling({}, { type: "FREELANCER_SILENT", dedupeKey: "expert-silent:x" }), { eventKey: "expert_quiet", handling: "ai", floored: false });
  const held = decideHandling({}, { type: "MONEY", triedSoFar: "Sent the client a short holding reply (a person will reply). Nothing else." });
  assert.deepEqual(held, { eventKey: "money_question", handling: "ai_tell", floored: true });
  assert.equal(decideHandling({}, { type: "MONEY", promisedPerson: true }).handling, "ai_tell");
  assert.equal(decideHandling({ handleMoneyQuestion: "manager" }, { type: "MONEY", promisedPerson: true }).handling, "manager", "the floor never lowers");
  assert.equal(decideHandling({}, { type: "MONEY", handling: "manager" }).handling, "manager", "a caller can force a mode");
  assert.equal(decideHandling({}, { type: "REFUND_REQUEST", dedupeKey: "refund:m1" }).handling, "manager");
  assert.equal(decideHandling({}, { type: "DISPUTE" }).handling, "manager");
  assert.equal(decideHandling({}, { type: "PHASE_READY" }).handling, "manager", "not in the table: as before");
  assert.equal(handlingOfRow({}, { type: "FREELANCER_SILENT", pmDecision: HANDLED_BY_AI }), "ai");
  assert.equal(handlingOfRow({}, { type: "REFUND_REQUEST", dedupeKey: "refund:m1" }), "manager");
  assert.equal(isHandledByAi({ pmDecision: "ai_handled" }), true);
});

test("Rules: the Who handles each event group, one choice per event, saved through the usual validation", () => {
  const group = AI_PM_SETTINGS_GROUPS.find((entry) => entry.id === "who");
  assert.ok(group, "group shown in Rules");
  assert.doesNotMatch(group.description, /[\u2013\u2014]/, "no dashes as punctuation");
  const fields = AI_PM_SETTINGS_FIELDS.filter((field) => field.group === "who");
  assert.equal(fields.length, EVENT_KEYS.length);
  assert.ok(fields.every((field) => field.type === "choice" && field.options.length >= 2));
  assert.deepEqual(
    fields.find((field) => field.key === "handleRefund").options.map((option) => option.value),
    ["ai_tell", "manager"]
  );
  assert.deepEqual(eventHandlingFields().map((field) => field.key), fields.map((field) => field.key));
  const resolved = resolveAiPmSettings({});
  assert.equal(resolved.handleExpertQuiet, "ai");
  assert.equal(resolved.handleAsksForPerson, "manager");
  assert.equal(resolveAiPmSettings({ handleRefund: "ai" }).handleRefund, "manager", "a stored bad value falls back");
  const saved = validateAiPmSettings({ handleExpertQuiet: "manager", handleClientFilesLate: "ai_tell" });
  assert.deepEqual(saved.errors, []);
  assert.deepEqual(saved.stored, { handleExpertQuiet: "manager", handleClientFilesLate: "ai_tell" });
  assert.equal(validateAiPmSettings({ handleRefund: "ai" }).errors.length, 1, "AI only is refused for refunds");
  assert.equal(validateAiPmSettings({ handleExpertQuiet: "robot" }).errors.length, 1);
});

// ------------------------------------------------------------------ the gate in the engine

const expertSilentEvening = async (w) => {
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
};
const pmAlerts = (w) => w.outbox().filter((row) => row.toRole === "PM");
const infoNotices = (w) => w.captured.notifications.filter(([, notice]) => notice?.type === INFO_NOTICE_TYPE);

test("gate, default (AI only): the silent expert's evening alert is recorded as handled by the AI and reaches nobody", async () => {
  const w = await makeDecisionWorld({ handling: null });
  await expertSilentEvening(w);
  const rows = w.escalations("FREELANCER_SILENT");
  assert.equal(rows.length, 1, "the row is still written (dedupe, history, Test lab)");
  assert.equal(rows[0].status, "RESOLVED");
  assert.equal(rows[0].pmDecision, HANDLED_BY_AI);
  assert.match(rows[0].pmInstruction, /Handled by the AI alone/);
  assert.equal(pmAlerts(w).length, 0, "no WhatsApp or email to the manager");
  assert.equal(infoNotices(w).length, 0, "no in-app notice either");
  const tasks = w.outbox({ kind: "DAILY_TASKS", toRole: "FREELANCER" });
  assert.ok(tasks.length >= 1, "the AI's own messages to the expert carry on");

  // Dedupe still works: the next check finds the closed row and raises nothing.
  w.setTime(at(TUE, 19, 30));
  await w.engine.sweep();
  assert.equal(w.escalations("FREELANCER_SILENT").length, 1);
});

test("gate, AI and tell the manager: the decision stays open and the manager gets one in-app notice, no WhatsApp", async () => {
  const w = await makeDecisionWorld({ handling: null, brain: { settings: { handleExpertQuiet: "ai_tell" } } });
  await expertSilentEvening(w);
  const [row] = w.open("FREELANCER_SILENT");
  assert.ok(row, "open in the dashboard");
  assert.equal(pmAlerts(w).length, 0, "no outbox message to the manager");
  const notices = infoNotices(w);
  assert.equal(notices.length, 1);
  const [userId, notice] = notices[0];
  assert.equal(userId, w.people.pm.id);
  assert.match(notice.title, /^For your information: Expert has not replied/);
  assert.equal(notice.data.inAppOnly, true);
  assert.equal(notice.data.escalationId, row.id);
  assert.equal(notice.data.link, `project-manager/projects/${w.people.project.id}`);

  // Auto-close keeps working on the open row.
  w.setTime(at(TUE, 19, 30));
  const message = await w.world.chatMessage.create({
    data: { conversationId: w.people.conversation.id, senderId: w.people.expert.id, senderName: "Test Expert", senderRole: "FREELANCER", role: "user", content: "Sorry, I was out. Working on it now.", createdAt: w.now() },
  });
  await w.engine.handleEvent(w.aiProjectId, { type: "chat_message", messageId: message.id });
  w.setTime(at(TUE, 19, 45));
  await w.engine.sweep();
  assert.equal(w.escalations().find((item) => item.id === row.id).status, "RESOLVED");
});

test("gate, the manager: today's alert on WhatsApp and email", async () => {
  const w = await makeDecisionWorld({ handling: null, brain: { settings: { handleExpertQuiet: "manager" } } });
  await expertSilentEvening(w);
  const [row] = w.open("FREELANCER_SILENT");
  assert.ok(row);
  assert.equal(w.outbox({ kind: "ESCALATION", toRole: "PM" }).length, 1);
  assert.equal(infoNotices(w).length, 0);
});

const firmReminderWorld = async (settings) => {
  const w = await makeDecisionWorld({ handling: null, brain: { settings } });
  await expertSilentEvening(w);
  for (const day of [WED, THU]) {
    w.setTime(at(day, 10));
    await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
    await w.engine.sweep();
  }
  const firm = w.outbox({ kind: "REMINDER", toRole: "FREELANCER" }).find((row) => String(row.dedupeKey).startsWith("expert-firm:"));
  assert.ok(firm, "the expert always gets the firm reminder");
  return w;
};

test("firm reminder: the manager's note follows the table (AI only: none, AI and tell: in-app, the manager: the note)", async () => {
  const quietWorld = await firmReminderWorld({});
  assert.equal(quietWorld.outbox({ kind: "NOTE", toRole: "PM" }).length, 0, "default: nobody is told");
  assert.equal(pmAlerts(quietWorld).length, 0);

  const told = await firmReminderWorld({ handleFirmReminder: "ai_tell" });
  assert.equal(told.outbox({ kind: "NOTE", toRole: "PM" }).length, 0);
  const notice = infoNotices(told).find(([, item]) => item.data.event === EVENT.FIRM_REMINDER);
  assert.ok(notice, "an in-app notice");
  assert.match(notice[1].title, /Expert still silent/);

  const manager = await firmReminderWorld({ handleFirmReminder: "manager" });
  assert.equal(manager.outbox({ kind: "NOTE", toRole: "PM" }).length, 1, "the note as before");
});

test("open decisions stay open when an event is switched to AI only (the takeover does not close them)", async () => {
  const w = await makeDecisionWorld({ handling: null, brain: { settings: { handleExpertQuiet: "manager" } } });
  await expertSilentEvening(w);
  const [old] = w.open("FREELANCER_SILENT");
  assert.ok(old, "raised for the manager under the old rules");
  const alertsBefore = pmAlerts(w).length;
  w.state.brain = { settings: {} }; // the built-in table from now on
  for (const day of [WED, THU, "2027-01-08"]) {
    w.setTime(at(day, 10));
    await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
    await w.engine.sweep();
  }
  const [takeover] = w.escalations("EXPERT_TAKEOVER");
  assert.ok(takeover, "the takeover is recorded");
  // Round 5 (P3, lead decision): with the offer of a new expert off, nothing replaces the expert, so "AI only"
  // on the takeover becomes "AI and tell the manager": the row stays open with one in-app notice (no WhatsApp).
  assert.notEqual(takeover.pmDecision, HANDLED_BY_AI);
  assert.equal(takeover.status, "OPEN");
  assert.ok(infoNotices(w).length >= 1, "the manager gets an in-app notice");
  // "New rules now, keep open ones": the older open alert is not folded into a takeover the AI handles.
  const oldNow = w.escalations().find((row) => row.id === old.id);
  assert.equal(oldNow.status, "OPEN", "the decision opened under the old rules stays open");
  assert.notEqual(oldNow.pmDecision, "auto_closed");
  assert.equal(pmAlerts(w).length, alertsBefore, "nothing new reaches the manager");
  assert.ok(w.outbox({ kind: "DELAY_NOTICE", toRole: "CLIENT" }).length >= 1, "the client is still told the project is looked after");
});

// ------------------------------------------------------------------ the Test lab: the failures to fix

const PM_MESSAGE = (message) => message.to === "PM" || message.toRole === "PM";

test("silent expert scenario with the built-in table: no message ever reaches a person", async () => {
  const scenario = SIMULATION_SCENARIOS.find((item) => item.id === "silent-expert");
  const result = await runAiPmSimulation({ steps: scenario.steps });
  const alert = result.steps[3].escalations.find((escalation) => escalation.type === "FREELANCER_SILENT");
  assert.ok(alert, "the event is still recorded the same evening");
  for (const step of result.steps) assert.deepEqual(step.messages.filter(PM_MESSAGE), [], `${step.at}: nothing to the manager`);
  const firm = result.steps[5].messages.find((message) => message.kind === "REMINDER" && message.to === "FREELANCER");
  assert.ok(firm, "the AI still sends the firm reminder");
  const notice = result.steps[result.steps.length - 1].messages.find((message) => message.kind === "DELAY_NOTICE" && message.to === "CLIENT");
  assert.ok(notice, "and still tells the client the project is looked after");
});

test("client files late with the built-in table: recorded, the AI keeps reminding, no person is alerted", async () => {
  const steps = [{ action: "start" }, { action: "daily" }, { action: "daily" }, { action: "daily" }, { action: "daily" }];
  const result = await runAiPmSimulation({ content: { settings: { newProjectClientMode: "AUTO" } }, steps });
  const late = result.steps.find((step) => step.escalations.some((escalation) => escalation.type === "CLIENT_INPUT_LATE"));
  assert.ok(late, "the late files are recorded");
  const row = late.escalations.find((escalation) => escalation.type === "CLIENT_INPUT_LATE");
  assert.equal(decideHandling({}, row).handling, "ai");
  for (const step of result.steps) assert.deepEqual(step.messages.filter(PM_MESSAGE), [], `${step.at}: nothing to the manager`);
});

// ------------------------------------------------------------------ refunds and requests for a person

const clientSays = async (w, content, { role = "CLIENT", minute = 0 } = {}) => {
  const sender = role === "CLIENT" ? w.people.client : w.people.expert;
  const message = await w.world.chatMessage.create({
    data: { conversationId: w.people.conversation.id, senderId: sender.id, senderName: sender.fullName, senderRole: role, role: "user", content, createdAt: w.now() },
  });
  await w.engine.handleEvent(w.aiProjectId, { type: "chat_message", messageId: message.id });
  return message;
};

test("a refund request still reaches the manager with the built-in table", async () => {
  const w = await makeDecisionWorld({ handling: null });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  await clientSays(w, "I want a refund, please cancel the project.");
  const [row] = w.open("REFUND_REQUEST");
  assert.ok(row, "open for the manager");
  assert.equal(w.outbox({ kind: "ESCALATION", toRole: "PM" }).length, 1, "WhatsApp and email alert");
});

test("the client asks for a person: fixed reply, one decision and an alert to the project's manager", async () => {
  const w = await makeDecisionWorld({ handling: null });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  const message = await clientSays(w, "Please call me");
  const [row] = w.open("PERSON_REQUEST");
  assert.ok(row);
  assert.equal(row.dedupeKey, `person:CLIENT:${message.id}`);
  const [alert] = w.outbox({ kind: "PERSON_ALERT" });
  assert.ok(alert, "alert to a person");
  assert.equal(alert.toRole, "PM");
  assert.equal(alert.toUserId, w.people.pm.id, "no service map: the project's own manager");
  assert.equal(isPinnedPmAlert(alert), true);
  const [reply] = w.outbox({ kind: "HOLDING", toRole: "CLIENT" });
  assert.ok(reply, "the client gets the fixed reply");
  assert.match(reply.body, /project manager/i);
  assert.equal(w.outbox({ kind: "ESCALATION" }).length, 0, "only the person alert");

  // A second ask while the first is open: no second alert, no second reply within the gap.
  w.setTime(at(MON, 11, 10));
  await clientSays(w, "Hello? I want to talk to a manager.");
  assert.equal(w.escalations("PERSON_REQUEST").length, 1);
  assert.equal(w.outbox({ kind: "PERSON_ALERT" }).length, 1);
  assert.equal(w.outbox({ kind: "HOLDING", toRole: "CLIENT" }).length, 1);
});

test("a request for a person goes to the manager set for the project's service first", async () => {
  const w = await makeDecisionWorld({ handling: null });
  await w.world.whatsAppBotSetting.create({ data: { key: "pm_per_service", value: { map: { svc_web: "other_pm" } } } });
  await w.world.service.create({ data: { id: "svc_web", slug: "website", name: "Website", active: true } });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  await clientSays(w, "Mujhe manager se baat karni hai");
  const [alert] = w.outbox({ kind: "PERSON_ALERT" });
  assert.ok(alert);
  assert.equal(alert.toUserId, "other_pm");
  assert.match(w.open("PERSON_REQUEST")[0].triedSoFar, /the manager set for the project's service/);
});

test("the expert asks for a person: the expert gets the expert's reply", async () => {
  const w = await makeDecisionWorld({ handling: null });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  await clientSays(w, "I need to speak to the project manager about this task.", { role: "FREELANCER" });
  assert.equal(w.open("PERSON_REQUEST").length, 1);
  const [reply] = w.outbox({ kind: "HOLDING", toRole: "FREELANCER" });
  assert.ok(reply);
  assert.equal(w.outbox({ kind: "HOLDING", toRole: "CLIENT" }).length, 0);
});

test("routing order: service map, then the project's manager, then the AI's manager, then the default manager, then an admin", async () => {
  const users = [
    { id: "svc_pm", fullName: "Service Lead", role: "PROJECT_MANAGER", status: "ACTIVE" },
    { id: "proj_pm", fullName: "Project Lead", role: "PROJECT_MANAGER", status: "ACTIVE" },
    { id: "ai_pm", fullName: "AI Lead", role: "PROJECT_MANAGER", status: "ACTIVE" },
    { id: "def_pm", fullName: "Default Lead", role: "PROJECT_MANAGER", status: "ACTIVE" },
    { id: "admin_x", fullName: "Admin X", role: "ADMIN", roles: ["ADMIN"], status: "ACTIVE" },
  ];
  const db = (projectManager = "proj_pm") =>
    createWsAPrisma({ data: { user: users, project: [{ id: "p1", title: "Shop site", managerId: projectManager, serviceKey: "website" }] } });
  const aiProject = (humanPmId = "ai_pm") => ({ id: "a1", projectId: "p1", humanPmId, project: { id: "p1", managerId: null } });
  const mapped = async () => ({ serviceId: "svc_web", managerId: "svc_pm" });

  let route = await routePersonRequest({ prisma: db(), aiProject: aiProject(), project: { id: "p1", serviceKey: "website" }, rules: {}, findMapped: mapped });
  assert.deepEqual([route.user.id, route.source], ["svc_pm", "service_manager"]);
  route = await routePersonRequest({ prisma: db(), aiProject: aiProject(), project: { id: "p1" }, rules: {}, findMapped: async () => null });
  assert.equal(route.user.id, "proj_pm");
  route = await routePersonRequest({ prisma: db(null), aiProject: aiProject(), project: { id: "p1" }, rules: {}, findMapped: async () => null });
  assert.equal(route.user.id, "ai_pm");
  route = await routePersonRequest({ prisma: db(null), aiProject: aiProject(null), project: { id: "p1" }, rules: { alertDefaultPmId: "def_pm" }, findMapped: async () => null });
  assert.equal(route.user.id, "def_pm");
  route = await routePersonRequest({ prisma: db(null), aiProject: aiProject(null), project: { id: "p1" }, rules: {}, findMapped: async () => null });
  assert.equal(route.user.id, "admin_x");
  route = await routePersonRequest({ prisma: db(), aiProject: aiProject(), project: { id: "p1" }, rules: {}, findMapped: async () => ({ managerId: "gone" }) });
  assert.equal(route.user.id, "proj_pm", "a mapped manager who no longer exists is skipped");
  route = await routePersonRequest({ prisma: db(), aiProject: aiProject(), project: { id: "p1" }, rules: {}, findMapped: async () => { throw new Error("no map"); } });
  assert.equal(route.user.id, "proj_pm", "a map that cannot be read is skipped");
});

test("asksForPerson: English, Hinglish and Hindi asks; not questions about the bot or refusals", () => {
  const yes = [
    "I want to talk to a real person",
    "Can I speak to your manager?",
    "connect me to someone from Catalance",
    "please escalate this",
    "Call me",
    "Please call me back",
    "Can someone call me today?",
    "manager se baat karni hai",
    "kisi insaan se baat karao",
    "mujhe call karo",
    "मुझे किसी इंसान से बात करनी है",
    "I don't want to talk to a bot",
  ];
  const no = [
    "Are you a real person?",
    "No need to call me, the update is fine",
    "call mat karo, message is fine",
    "I'll talk to my team and get back",
    "Please connect me with the developer",
    "The homepage looks great, approved",
    "",
  ];
  for (const text of yes) assert.equal(asksForPerson(text), true, text);
  for (const text of no) assert.equal(asksForPerson(text), false, text);
  assert.equal(asksForPerson("call me", { role: "FREELANCER" }), false, "an expert's 'call me' usually means the client");
  assert.equal(asksForPerson("I need to speak to the manager", { role: "FREELANCER" }), true);
});

test("person request: the fixed replies pass the safety check; the decision promises a person", () => {
  for (const role of ["CLIENT", "FREELANCER"]) {
    for (const language of ["en", "hinglish", "hi"]) {
      const reply = personReply({ role, project: { title: "Shop site" }, rules: {}, language });
      assert.ok(reply.body.length > 20, `${role} ${language}`);
      assert.equal(checkOutgoing(reply.body, { role }).ok, true, `${role} ${language}: ${reply.body}`);
    }
  }
  const spec = personRequestEscalation({ projectTitle: "Shop site", message: { id: "m1", senderRole: "CLIENT", content: "call me" }, routed: { user: { id: "u1", fullName: "Lead" }, source: "service_manager" } });
  assert.equal(spec.type, "PERSON_REQUEST");
  assert.equal(spec.alertUserId, "u1");
  assert.equal(decideHandling({ handleAsksForPerson: "ai" }, spec).handling, "manager");
  assert.equal(decideHandling({ handleAsksForPerson: "ai_tell" }, spec).handling, "ai_tell");
});

test("messenger: a person alert is pinned to its person and never grouped", () => {
  assert.equal(isPinnedPmAlert({ kind: "PERSON_ALERT", toRole: "PM", toUserId: "u1" }), true);
  assert.equal(isPinnedPmAlert({ kind: "PERSON_ALERT", toRole: "PM", toUserId: null }), false);
  assert.equal(isPinnedPmAlert({ kind: "ESCALATION", toRole: "PM", toUserId: "u1" }), false);
});

// ------------------------------------------------------------------ ops checks (silent projects, past due)

const opsWorld = (rules = {}) => {
  const notices = [];
  const enqueued = [];
  const prisma = createWsAPrisma({
    clock: () => new Date("2026-12-22T05:30:00Z"),
    data: {
      user: [{ id: "pm_a", fullName: "Lead A", role: "PROJECT_MANAGER", status: "ACTIVE" }],
      project: [{ id: "p1", title: "Shop site", managerId: "pm_a", ownerId: "c1" }],
      aiPmProject: [{ id: "a1", projectId: "p1", status: "ACTIVE", humanPmId: "pm_a", settings: {}, clientMessageMode: "AUTO" }],
    },
  });
  const ops = createAiPmOps({
    prisma,
    messenger: { enqueue: async (aiProject, message) => (enqueued.push(message), { status: "SENT", outbox: { id: `o${enqueued.length}` } }) },
    getRules: async () => rules,
    now: () => new Date("2026-12-22T05:30:00Z"),
    logger: quiet,
    notifyUser: async (userId, notice) => notices.push([userId, notice]),
  });
  return { prisma, ops, notices, enqueued, aiProject: { ...prisma.tables.aiPmProject[0], project: { id: "p1", title: "Shop site", managerId: "pm_a" } } };
};
const silentSpec = { type: "FREELANCER_SILENT", dedupeKey: "silent-project:p1:EXPERT:2026-12-18", title: "The expert has gone quiet", whatHappened: "No reply for 3 days.", decisionNeeded: "Call the expert." };

test("ops decisions (silent projects): AI only by default, the manager or a notice when Rules say so", async () => {
  const quietOps = opsWorld();
  const result = await quietOps.ops.raiseDecision(quietOps.aiProject, silentSpec, { alert: true });
  assert.equal(result.created, true);
  assert.equal(result.handling, "ai");
  assert.equal(result.row.status, "RESOLVED");
  assert.equal(result.row.pmDecision, HANDLED_BY_AI);
  assert.equal(quietOps.enqueued.length, 0);
  assert.equal(quietOps.notices.length, 0);
  const again = await quietOps.ops.raiseDecision(quietOps.aiProject, silentSpec, { alert: true });
  assert.equal(again.created, false, "deduped on the same silence period");

  const told = opsWorld({ handleExpertQuiet: "ai_tell" });
  const toldResult = await told.ops.raiseDecision(told.aiProject, silentSpec, { alert: true });
  assert.equal(toldResult.row.status, "OPEN");
  assert.equal(told.enqueued.length, 0);
  assert.equal(told.notices.length, 1);
  assert.equal(told.notices[0][0], "pm_a");

  const manager = opsWorld({ handleExpertQuiet: "manager" });
  const managerResult = await manager.ops.raiseDecision(manager.aiProject, silentSpec, { alert: true });
  assert.equal(managerResult.row.status, "OPEN");
  assert.equal(manager.enqueued.length, 1);
  assert.equal(manager.enqueued[0].kind, "ESCALATION");

  const ready = opsWorld();
  await ready.ops.raiseDecision(ready.aiProject, { ...silentSpec, type: "DRAFTS_WAITING", dedupeKey: "drafts:a1" }, { alert: true });
  assert.equal(ready.enqueued.length, 1, "a type outside the table alerts as before");
});

test("event gate: the in-app notice never throws and goes to the given person", async () => {
  const sent = [];
  const gate = createEventGate({ prisma: createWsAPrisma({ data: {} }), notifyUser: async (...args) => sent.push(args), logger: quiet });
  const told = await gate.tellManager({ aiProject: { id: "a1", projectId: "p1" }, row: { id: "e1", type: "UNCLEAR", title: "Unclear message", whatHappened: "x" }, userId: "u9" });
  assert.deepEqual(told, { notified: true, userId: "u9" });
  assert.equal(sent[0][1].data.event, "unclear");
  const broken = createEventGate({ prisma: {}, notifyUser: async () => { throw new Error("down"); }, logger: quiet });
  assert.deepEqual(await broken.tellManager({ aiProject: { id: "a1" }, row: { id: "e1" }, userId: "u9" }), { notified: false, userId: null });
  const none = createEventGate({ prisma: {}, notifyUser: null, logger: quiet });
  assert.equal((await none.tellManager({ aiProject: { id: "a1" }, row: { id: "e1" } })).notified, false);
});

// ------------------------------------------------------------------ lead fix: a handed-off client message never closes unseen

test("lead: a client message the AI handed to a person works as 'AI and tell' on 'AI only', even with no holding reply", async () => {
  const { withHeld } = await import("../client-replies.js");
  const { moneyEscalation, scopeEscalation } = await import("../escalations.js");
  const message = { id: "m-lead-1", content: "Can I get a discount on the next payment?" };
  // Defaults: money_question and outside_plan are "ai".
  assert.equal(handlingFor({}, EVENT.MONEY_QUESTION), HANDLING.AI);
  assert.equal(handlingFor({}, EVENT.OUTSIDE_PLAN), HANDLING.AI);

  // A holding reply went out a few minutes ago for another message, so none was sent for this one.
  const discount = withHeld(moneyEscalation({ projectTitle: "Site", message }), { skipped: "holding_sent_recently" });
  assert.deepEqual(decideHandling({}, discount), { eventKey: EVENT.MONEY_QUESTION, handling: HANDLING.AI_TELL, floored: true });

  // Rules holding replies off (no reply at all), extra-work pricing off: new work still reaches the dashboard.
  const newWork = withHeld(scopeEscalation({ projectTitle: "Site", message: { id: "m-lead-2", content: "Please also add a blog" } }), null);
  assert.equal(decideHandling({}, newWork).handling, HANDLING.AI_TELL);

  // The manager setting is kept as it is, and a forced mode still wins.
  assert.equal(decideHandling({ [settingKeyFor(EVENT.MONEY_QUESTION)]: HANDLING.MANAGER }, discount).handling, HANDLING.MANAGER);
  assert.equal(decideHandling({}, { ...newWork, handling: HANDLING.MANAGER }).handling, HANDLING.MANAGER);
  // Something the AI really handled (no withHeld) still closes as AI only.
  assert.equal(decideHandling({}, moneyEscalation({ projectTitle: "Site", message })).handling, HANDLING.AI);
});
