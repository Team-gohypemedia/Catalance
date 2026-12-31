// WS-E: kickoff at payment ("waiting for expert" mode), the expert joining on hire (same chat, brief, files,
// due dates from the hire), the 48-hour no-expert offer, changing the expert, the start hooks and the scheduler
// retry. The REAL engine, composer, messenger, plan builder and SOP library on the Test lab's in-memory world
// (brain/sandbox-world.js): no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader } from "../chat-reader.js";
import { createMessenger } from "../messenger.js";
import { buildPlan, createPlanStore } from "../plan-builder.js";
import { createSopLibrary, getDefaultSops } from "../sop-library.js";
import { atIst, workingDaysBetween } from "../clock.js";
import { checkOutgoing } from "../guard.js";
import { emptyContent } from "../brain/content.js";
import { aiPmMessageCatalog, SAMPLE_VARS, fillPlaceholders } from "../brain/messages.js";
import { resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { createSandboxPrisma, seedSandboxProject, SANDBOX_PEOPLE } from "../brain/sandbox-world.js";
import { registerAiPmStartHooks } from "../start-hooks.js";
import { AI_PM_SCHEDULES, startAiPmScheduler } from "../scheduler.js";
import { briefLinesFor, expertJoinBlock, isWaitingForExpert, sharedFileNames } from "../expert-handoff.js";
import { createAiPmTexts } from "../brain/messages.js";

const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
const MONDAY = "2027-01-04"; // a Monday, India time
const HOUR = 60 * 60 * 1000;
// Round 3: tasks go to their lead role (SOP assignedRole, else phase 1 = client, phase 4 = PM). A test about the
// expert's own loop uses the website steps with every step marked as the expert's.
const EXPERT_LED_WEBSITE = (() => {
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  return {
    phases: website.phases.map((phase) => ({ id: String(phase.id), name: phase.name })),
    tasks: website.phases.flatMap((phase) => phase.steps.map((step) => ({ id: String(step.id), title: step.title, phase: String(phase.id), assignedRole: "FREELANCER" }))),
  };
})();
const PID = "sandbox_project";
const CLIENT = SANDBOX_PEOPLE.client.id;
const EXPERT = SANDBOX_PEOPLE.expert.id;

const makeLab = async ({ settings = {}, hired = false, isTestProject = async () => false, planStoreFails = 0, keepCanonicalChat = false, customSop = null } = {}) => {
  let current = atIst(MONDAY, 10);
  const clock = { now: () => new Date(current), set: (value) => (current = new Date(value)), add: (ms) => (current = new Date(current.getTime() + ms)) };
  const world = createSandboxPrisma({ now: clock.now });
  const people = await seedSandboxProject(world, {
    title: "Bloom Bakery website",
    serviceKey: "website",
    serviceName: "Website",
    description: "A website for Bloom Bakery in Pune. The budget is Rs 20000 in total. It needs a menu with photos.",
    deliverables: ["Home page", "Menu page", "Contact form"],
    hiredAt: atIst(MONDAY, 9),
    ...(customSop ? { customSop } : {}),
  });
  if (!hired) {
    await world.proposal.update({ where: { id: people.proposal.id }, data: { status: "PENDING" } });
    if (!keepCanonicalChat) {
      // Before a hire the website has no expert chat yet: the client chat is project:<projectId>.
      await world.chatConversation.update({ where: { id: people.conversation.id }, data: { service: `project:${PID}` } });
    }
  }
  const realStore = createPlanStore({ prisma: world, now: clock.now });
  let failures = planStoreFails;
  const planStore = {
    ...realStore,
    savePlan: async (...args) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("plan store down");
      }
      return realStore.savePlan(...args);
    },
  };
  const brain = { ...emptyContent(), settings: { newProjectClientMode: "AUTO", ...settings } };
  const engine = createAiPmEngine({
    prisma: world,
    now: clock.now,
    logger: quiet,
    sopLibrary: createSopLibrary({ prisma: world, logger: quiet }),
    buildPlan,
    planStore,
    chatReader: createChatReader({ prisma: world, llm: null, logger: quiet }),
    verifier: { verify: async () => ({ verification: "VERIFIED", note: "ok" }) },
    composer: createComposer({ llm: null, logger: quiet }),
    messenger: createMessenger({
      prisma: world,
      now: clock.now,
      logger: quiet,
      sendWhatsapp: async () => ({ ok: true, id: "wa" }),
      sendWhatsappTemplate: async () => ({ delivered: true, messageId: "tpl" }),
      sendEmail: async () => true,
      notifyUser: async () => null,
      emitChat: async () => {},
    }),
    debounceMs: 0,
    getBrain: async () => brain,
    isTestProject,
  });
  const outbox = (where = {}) => world.aiPmOutbox.rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value));
  const ai = () => world.aiPmProject.rows.find((row) => row.projectId === PID) || null;
  return { world, people, engine, clock, outbox, ai };
};

// ---------------------------------------------------------------------------------------------
// start at payment
// ---------------------------------------------------------------------------------------------

test("start at payment, WhatsApp flow (no expert yet): waiting mode, only the client is welcomed", async () => {
  const lab = await makeLab();
  const result = await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  assert.equal(result.started, true);
  assert.equal(result.waitingForExpert, true);
  const ai = lab.ai();
  assert.equal(ai.freelancerId, null);
  assert.equal(ai.proposalRef, null);
  assert.equal(ai.settings.waitingForExpert, true);
  assert.equal(ai.settings.startedBy, "payment:whatsapp");
  assert.ok(ai.settings.paidAt);
  assert.ok(isWaitingForExpert(ai));
  assert.equal(lab.outbox({ toRole: "FREELANCER" }).length, 0, "no expert message before the hire");
  const [kickoff] = lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" });
  assert.ok(kickoff, "the client gets the welcome");
  assert.match(kickoff.body, /confirming the right expert for your website/);
  // The chat goes to the project's client conversation (the one used before a hire).
  const chat = lab.world.chatMessage.rows.find((row) => row.content === kickoff.body);
  assert.equal(chat?.conversationId, lab.people.conversation.id);
  // The plan is made from the SOP and the first phase is under way.
  assert.ok(lab.world.aiPmTask.rows.length > 0);
  assert.equal(lab.world.aiPmPhase.rows.filter((row) => row.status === "IN_PROGRESS").length, 1);
});

test("start at payment, website flow (expert already hired): the normal start, both welcomed", async () => {
  const lab = await makeLab({ hired: true });
  const result = await lab.engine.startAtPayment(PID, { source: "payment_success", installment: 1 });
  assert.equal(result.started, true);
  assert.equal(result.waitingForExpert, false);
  assert.equal(lab.ai().freelancerId, EXPERT);
  assert.equal(lab.outbox({ toRole: "FREELANCER", kind: "KICKOFF" }).length, 1);
  assert.equal(lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" }).length, 1);
  assert.doesNotMatch(lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" })[0].body, /confirming the right expert/);
});

test("start at payment: later payments, Rules off, test projects and running AI projects are left alone", async () => {
  {
    const lab = await makeLab();
    assert.deepEqual(await lab.engine.startAtPayment(PID, { installment: 2 }), { skipped: "not_first_payment" });
    assert.equal(lab.ai(), null);
  }
  {
    const lab = await makeLab({ settings: { startAtPayment: false } });
    assert.deepEqual(await lab.engine.startAtPayment(PID, {}), { skipped: "off" });
    assert.equal(lab.ai(), null);
  }
  {
    let asked = null;
    const lab = await makeLab({ isTestProject: async ({ projectId }) => ((asked = projectId), true) });
    assert.deepEqual(await lab.engine.startAtPayment(PID, {}), { skipped: "test_project" });
    assert.equal(asked, PID);
    assert.equal(lab.ai(), null);
  }
  {
    // Never a restart: a paused (or stopped) AI project stays as it is, and a second payment event is a no-op.
    const lab = await makeLab({ hired: true });
    await lab.engine.startAtPayment(PID, {});
    const before = lab.world.aiPmOutbox.rows.length;
    assert.equal((await lab.engine.startAtPayment(PID, {})).skipped, "already_running");
    lab.ai().status = "PAUSED";
    const again = await lab.engine.startAtPayment(PID, {});
    assert.equal(again.skipped, "already_running");
    assert.equal(lab.ai().status, "PAUSED");
    assert.equal(lab.world.aiPmProject.rows.length, 1);
    assert.equal(lab.world.aiPmOutbox.rows.length, before);
  }
});

test("start at payment: the manual start still needs an expert (unchanged)", async () => {
  const lab = await makeLab();
  await assert.rejects(() => lab.engine.startProject(PID, { userId: "sandbox_pm" }), (error) => error.statusCode === 400);
  assert.equal(lab.ai(), null);
});

test("start at payment: a failed start is retried every 15 minutes, a few times", async () => {
  const lab = await makeLab({ planStoreFails: 1 });
  const first = await lab.engine.startAtPayment(PID, { source: "whatsapp" });
  assert.equal(first.started, false);
  assert.equal(lab.ai(), null);
  assert.equal((await lab.engine.retryStartAtPayment()).tried, 0, "not before 15 minutes");
  lab.clock.add(16 * 60 * 1000);
  const retry = await lab.engine.retryStartAtPayment();
  assert.equal(retry.tried, 1);
  assert.equal(retry.results[0].started, true);
  assert.ok(lab.ai());
  assert.equal((await lab.engine.retryStartAtPayment()).tried, 0, "nothing left to retry");
});

// ---------------------------------------------------------------------------------------------
// waiting mode
// ---------------------------------------------------------------------------------------------

test("waiting mode: no tasks, no daily update, no reminders and no expert or late-work checks", async () => {
  const lab = await makeLab({ settings: { noExpertRefundHours: 168 } });
  await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  const id = lab.ai().id;
  const before = lab.world.aiPmOutbox.rows.length;
  for (let day = 1; day <= 5; day += 1) {
    lab.clock.set(atIst(new Date(atIst(MONDAY, 10).getTime() + day * 24 * HOUR), 10));
    await lab.engine.runDaily(id, { trigger: "test", force: true });
    lab.clock.set(atIst(lab.clock.now(), 17));
    await lab.engine.runFollowUp(id, { trigger: "test" });
    await lab.engine.sweep();
  }
  assert.equal(lab.world.aiPmOutbox.rows.length, before, "nothing sent while waiting for the expert");
  assert.equal(lab.world.aiPmEscalation.rows.length, 0, "no silence or late-work alerts without an expert");
  // WS-B2: steps that need the client wait on the client from the first message (they were asked for the files).
  assert.ok(lab.world.aiPmTask.rows.every((task) => task.status === "TODO" || (task.status === "BLOCKED" && task.waitingOn === "CLIENT")), JSON.stringify(lab.world.aiPmTask.rows.map((task) => [task.title, task.status, task.waitingOn])));
});

test("48 hours with no expert: the fixed client text once and a refund decision for the PM", async () => {
  // Round 5 (P2): "The manager" for this event (the built-in table: AI and tell the manager, event-handling.test.mjs).
  const lab = await makeLab({ settings: { handleNoExpert: "manager" } });
  await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  lab.clock.add(47 * HOUR);
  await lab.engine.sweep();
  assert.equal(lab.outbox({ kind: "EXPERT_NOTICE" }).length, 0, "not before 48 hours");
  lab.clock.add(2 * HOUR);
  await lab.engine.sweep();
  const [notice] = lab.outbox({ kind: "EXPERT_NOTICE" });
  assert.ok(notice);
  assert.equal(notice.toRole, "CLIENT");
  assert.equal(notice.dedupeKey, "expert-none-48h");
  assert.notEqual(notice.status, "BLOCKED", "the safety check lets the fixed text through");
  assert.match(notice.body, /return your 20% in full, or wait a little longer/);
  assert.match(notice.body, /call you today/);
  const escalation = lab.world.aiPmEscalation.rows.find((row) => row.dedupeKey === "no-expert");
  assert.equal(escalation?.type, "REFUND_REQUEST");
  assert.ok(lab.outbox({ kind: "ESCALATION", toRole: "PM" }).length >= 1, "the PM is alerted");
  assert.ok(lab.ai().settings.noExpertOfferAt);
  lab.clock.add(24 * HOUR);
  await lab.engine.sweep();
  assert.equal(lab.outbox({ kind: "EXPERT_NOTICE" }).length, 1, "sent once");
  assert.equal(lab.world.aiPmEscalation.rows.length, 1);
});

test("48 hours with no expert: Rules hours are used", async () => {
  const lab = await makeLab({ settings: { noExpertRefundHours: 24 } });
  await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  lab.clock.add(25 * HOUR);
  await lab.engine.sweep();
  assert.equal(lab.outbox({ kind: "EXPERT_NOTICE" }).length, 1);
});

// ---------------------------------------------------------------------------------------------
// the expert joins on hire
// ---------------------------------------------------------------------------------------------

test("attachExpert (hire): same chat re-keyed with its history, brief and files in the welcome, due dates from the hire", async () => {
  const lab = await makeLab({ customSop: EXPERT_LED_WEBSITE });
  await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  // The client shares the logo before any expert is hired.
  await lab.world.chatMessage.create({
    data: { conversationId: lab.people.conversation.id, senderId: CLIENT, senderName: "Priya Sharma", senderRole: "CLIENT", content: "Here is our logo", attachment: { name: "bloom-logo.png", size: 1200, type: "image/png" } },
  });
  const dueBefore = new Map(lab.world.aiPmTask.rows.map((task) => [task.id, task.dueDate ? new Date(task.dueDate).getTime() : null]));
  lab.clock.set(atIst("2027-01-06", 12)); // hired on Wednesday: 2 working days after the payment
  await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "ACCEPTED" } });
  const result = await lab.engine.attachExpert(PID, EXPERT, { mode: "hire" });
  assert.equal(result.attached, true);
  assert.equal(result.mode, "hire");
  assert.equal(result.chatMoved, true);

  const ai = lab.ai();
  assert.equal(ai.freelancerId, EXPERT);
  assert.equal(ai.proposalRef, lab.people.proposal.id);
  assert.equal(ai.settings.waitingForExpert, false);
  assert.equal(ai.settings.expertHistory.at(-1).mode, "hire");

  // One conversation, now the canonical expert chat, with every earlier message in it.
  const conversations = lab.world.chatConversation.rows;
  assert.equal(conversations.length, 1);
  assert.equal(conversations[0].id, lab.people.conversation.id);
  assert.equal(conversations[0].service, `CHAT:${PID}:${CLIENT}:${EXPERT}`);

  const [welcome] = lab.outbox({ toRole: "FREELANCER", kind: "KICKOFF" });
  assert.ok(welcome, "the expert gets a welcome");
  assert.equal(welcome.dedupeKey, `kickoff:freelancer:${EXPERT}`);
  assert.notEqual(welcome.status, "BLOCKED");
  assert.match(welcome.body, /About the project, from the client:/);
  assert.match(welcome.body, /menu with photos/);
  assert.doesNotMatch(welcome.body, /Rs 20000|budget/i, "a sentence with money is left out of the brief");
  assert.match(welcome.body, /bloom-logo\.png/);
  assert.match(welcome.body, /don't ask the client for them again/);
  const note = lab.outbox({ toRole: "CLIENT", kind: "EXPERT_NOTICE" })[0];
  assert.deepEqual(note.channels, ["CHAT"]);
  assert.match(note.body, /Arjun is your expert for your website/);

  const days = workingDaysBetween(atIst(MONDAY, 10), atIst("2027-01-06", 12));
  assert.equal(days, 2);
  assert.ok(result.reanchored > 0);
  for (const task of lab.world.aiPmTask.rows) {
    const before = dueBefore.get(task.id);
    if (before) assert.ok(new Date(task.dueDate).getTime() > before, `${task.title}: due date moved`);
  }

  // From now on the normal loop runs: the next morning the expert gets tasks.
  lab.clock.set(atIst("2027-01-07", 10));
  await lab.engine.runDaily(ai.id, { trigger: "test" });
  assert.equal(lab.outbox({ toRole: "FREELANCER", kind: "DAILY_TASKS" }).length, 1);
});

test("attachExpert: idempotent, and a hire event never replaces a working expert", async () => {
  const lab = await makeLab();
  await lab.engine.startAtPayment(PID, { source: "whatsapp" });
  await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "ACCEPTED" } });
  await lab.engine.attachExpert(PID, EXPERT, { mode: "hire" });
  assert.deepEqual(await lab.engine.attachExpert(PID, EXPERT, { mode: "hire" }), { skipped: "same_expert" });
  assert.deepEqual(await lab.engine.attachExpert(PID, "someone_else", { mode: "hire" }), { skipped: "has_expert" });
  assert.equal(lab.outbox({ toRole: "FREELANCER", kind: "KICKOFF" }).length, 1);
  // A payment event after the hire (WhatsApp 20% applied at the hire) changes nothing.
  assert.equal((await lab.engine.startAtPayment(PID, { source: "payment_success" })).skipped, "already_running");
  // No AI project: nothing to attach.
  const other = await makeLab();
  assert.deepEqual(await other.engine.attachExpert(PID, EXPERT), { skipped: "not_running" });
});

test("startAtPayment on a waiting project whose expert is hired by now brings the expert in", async () => {
  const lab = await makeLab();
  await lab.engine.startAtPayment(PID, { source: "whatsapp" });
  await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "ACCEPTED" } });
  const result = await lab.engine.startAtPayment(PID, { source: "payment_success" });
  assert.equal(result.attached, true);
  assert.equal(lab.ai().freelancerId, EXPERT);
});

// ---------------------------------------------------------------------------------------------
// change the expert
// ---------------------------------------------------------------------------------------------

test("attachExpert (change): the new expert joins the same chat with the work done; silence alerts close", async () => {
  const lab = await makeLab({ hired: true });
  await lab.engine.startAtPayment(PID, { source: "payment_success" });
  const ai = lab.ai();
  const [firstTask] = lab.world.aiPmTask.rows;
  firstTask.status = "COMPLETED";
  ai.settings = { ...ai.settings, lastReminderAt: lab.clock.now().toISOString(), languages: { FREELANCER: "hi" } };
  await lab.world.aiPmEscalation.create({ data: { aiProjectId: ai.id, type: "FREELANCER_SILENT", title: "Silent", whatHappened: "x", decisionNeeded: "y", dedupeKey: "silent:1" } });
  await lab.world.aiPmEscalation.create({ data: { aiProjectId: ai.id, type: "WORK_SLIPPING", title: "Late", whatHappened: "x", decisionNeeded: "y", dedupeKey: "late:1" } });
  const next = { id: "sandbox_expert_2", fullName: "Neha Rao", email: "neha@example.com", phoneNumber: "+91 90000 00009", phone: null, role: "FREELANCER" };
  await lab.world.user.create({ data: next });
  await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "REPLACED" } });
  const proposal = await lab.world.proposal.create({ data: { projectId: PID, freelancerId: next.id, status: "ACCEPTED" } });
  lab.clock.add(2 * HOUR);

  const result = await lab.engine.attachExpert(PID, next.id, { mode: "change", userId: "sandbox_pm", reason: "The expert stopped replying" });
  assert.equal(result.mode, "change");
  assert.equal(result.previousFreelancerId, EXPERT);
  assert.equal(result.closedEscalations, 1);
  const after = lab.ai();
  assert.equal(after.freelancerId, next.id);
  assert.equal(after.proposalRef, proposal.id);
  assert.equal(after.settings.lastReminderAt, undefined, "silence checks start fresh");
  assert.equal(after.settings.languages?.FREELANCER, undefined);
  assert.equal(after.settings.expertHistory.at(-1).reason, "The expert stopped replying");
  assert.equal(lab.world.aiPmEscalation.rows.find((row) => row.dedupeKey === "silent:1").status, "RESOLVED");
  assert.equal(lab.world.aiPmEscalation.rows.find((row) => row.dedupeKey === "late:1").status, "OPEN", "late work stays open");
  // Same conversation, now keyed to the new expert.
  assert.equal(lab.world.chatConversation.rows.length, 1);
  assert.equal(lab.world.chatConversation.rows[0].service, `CHAT:${PID}:${CLIENT}:${next.id}`);
  const welcome = lab.outbox({ toRole: "FREELANCER", toUserId: next.id, kind: "KICKOFF" })[0];
  assert.ok(welcome);
  assert.match(welcome.body, /You are picking up the Bloom Bakery website/);
  assert.match(welcome.body, /Already done on this project:\n1\. /);
  assert.notEqual(welcome.status, "BLOCKED");
  const note = lab.outbox({ toRole: "CLIENT", kind: "EXPERT_NOTICE" })[0];
  assert.match(note.body, /Neha is now working on your website/);
  assert.notEqual(note.status, "BLOCKED");
});

// ---------------------------------------------------------------------------------------------
// texts, settings and helpers
// ---------------------------------------------------------------------------------------------

test("expert texts: plain, no dashes, pass the safety check; Rules have Save-able defaults", () => {
  const mine = aiPmMessageCatalog().filter((entry) => entry.group === "expert");
  assert.ok(mine.length >= 10);
  for (const entry of mine) {
    const filled = fillPlaceholders(entry.text, SAMPLE_VARS);
    assert.ok(!/\{[a-z]+\}/i.test(filled), `${entry.key}: every placeholder has a sample`);
    const roles = entry.role === "ANY" ? ["CLIENT", "FREELANCER"] : [entry.role];
    for (const role of roles) assert.ok(checkOutgoing(filled, { role }).ok, `${entry.key} passes the safety check for ${role}`);
    if (entry.role === "CLIENT") assert.ok(!/ [-–—] /.test(entry.text), `${entry.key}: no dashes in client texts`);
    assert.ok(!/freelanc/i.test(entry.text), entry.key);
  }
  const rules = resolveAiPmSettings(null);
  assert.equal(rules.startAtPayment, true);
  assert.equal(rules.noExpertRefundHours, 48);
  assert.deepEqual(validateAiPmSettings({ startAtPayment: false, noExpertRefundHours: 72 }).stored, { startAtPayment: false, noExpertRefundHours: 72 });
  assert.equal(validateAiPmSettings({ noExpertRefundHours: 2 }).errors.length, 1);
});

test("helpers: brief lines skip unsafe sentences, file names are de-duplicated, the join block", () => {
  const lines = briefLinesFor({ description: "A cafe site. Our budget is 25k. Login password is abc123.", featuresDeliverables: ["Menu", { title: "Booking form" }] });
  assert.deepEqual(lines, ["A cafe site.", "What to deliver: Menu, Booking form."]);
  assert.deepEqual(
    sharedFileNames([{ attachment: { name: "a.png" } }, { attachment: { name: "a.png" } }, { deleted: true, attachment: { name: "b.pdf" } }, { attachment: null }, { attachment: { name: "c.pdf" } }]),
    ["a.png", "c.pdf"]
  );
  const t = createAiPmTexts({});
  const block = expertJoinBlock({ t, project: { title: "Cafe site" }, briefLines: ["A cafe site."], doneTitles: ["Sitemap"], files: ["a.png"], change: true });
  assert.match(block, /^You are picking up the Cafe site/);
  assert.match(block, /Already done on this project:\n1\. Sitemap/);
  assert.match(block, /Files the client already shared in this chat: a\.png\./);
});

// ---------------------------------------------------------------------------------------------
// hooks and scheduler
// ---------------------------------------------------------------------------------------------

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("start hooks: first payment and WhatsApp 20% start the AI, a hire brings the expert in, all in the background", async () => {
  const calls = [];
  let release;
  const slow = new Promise((resolve) => (release = resolve));
  const engine = {
    startAtPayment: async (...args) => {
      calls.push(["startAtPayment", ...args]);
      await slow;
      return { started: true };
    },
    attachExpert: async (...args) => {
      calls.push(["attachExpert", ...args]);
      return { attached: true };
    },
  };
  const registered = {};
  const off = registerAiPmStartHooks({
    engine,
    registerPaymentHook: (fn) => ((registered.payment = fn), () => (registered.payment = null)),
    onPrepaymentPaid: (fn) => ((registered.paid = fn), () => (registered.paid = null)),
    registerProposalHook: (name, fn) => ((registered.proposal = { name, fn }), () => (registered.proposal = null)),
    logger: quiet,
  });
  assert.equal(registered.proposal.name, "ai-pm-expert-joins");

  // The hook returns at once even when the AI work is slow (a payment is never held up).
  await registered.payment({ projectId: "p1", installmentSequence: 1 });
  await registered.payment({ projectId: "p1", installmentSequence: 2 });
  const paidAt = new Date("2027-01-04T05:00:00Z");
  await registered.paid({ prepayment: { projectId: "p2", installment: 1, paidAt } });
  await registered.paid({ prepayment: { projectId: "p3", installment: 2 } });
  await registered.proposal.fn({ type: "proposal.status_changed", toStatus: "ACCEPTED", projectId: "p2", freelancerId: "f9" });
  await registered.proposal.fn({ type: "proposal.status_changed", toStatus: "REJECTED", projectId: "p2", freelancerId: "f8" });
  await registered.proposal.fn({ type: "proposal.created", toStatus: "PENDING", projectId: "p2", freelancerId: "f7" });
  await flush();
  assert.deepEqual(calls, [
    ["startAtPayment", "p1", { source: "payment_success", installment: 1 }],
    ["startAtPayment", "p2", { source: "whatsapp", paidAt, installment: 1 }],
    ["attachExpert", "p2", "f9", { mode: "hire", trigger: "proposal_accepted" }],
  ]);
  release();
  off();
  assert.equal(registered.payment, null);
  assert.equal(registered.paid, null);
  assert.equal(registered.proposal, null);
});

// round 5 (P3): the client chooses the expert (WhatsApp cards or the website), and WhatsApp files reach the expert.
test("client welcome while no expert: WhatsApp says how to choose on WhatsApp, the website links the proposal page", async () => {
  {
    const lab = await makeLab();
    await lab.world.whatsAppLead.create({ data: { id: "lead_1", projectId: PID, phone: "919000000001", stage: "experts", createdAt: atIst(MONDAY, 9) } });
    await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
    const [kickoff] = lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" });
    assert.match(kickoff.body, /tap Send request on the ones you like, or tap Let us choose/);
    assert.doesNotMatch(kickoff.body, /confirming the right expert/);
  }
  {
    const lab = await makeLab();
    await lab.world.whatsAppLead.create({ data: { id: "lead_2", projectId: PID, phone: "919000000001", stage: "sent", createdAt: atIst(MONDAY, 9) } });
    await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
    assert.match(lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" })[0].body, /confirming the right expert/, "requests already out: the line as before");
  }
  {
    const lab = await makeLab();
    await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "REJECTED" } }); // no request yet
    await lab.engine.startAtPayment(PID, { source: "payment_success", paidAt: lab.clock.now() });
    const [kickoff] = lab.outbox({ toRole: "CLIENT", kind: "KICKOFF" });
    assert.match(kickoff.body, /choose the expert for your website and send requests here: https:\/\/catalance\.in\/client\/proposal\?projectId=sandbox_project&action=view/);
  }
});

test("files the client sent on WhatsApp before the hire: the expert is told and the project manager gets a note", async () => {
  const lab = await makeLab({ customSop: EXPERT_LED_WEBSITE });
  await lab.world.whatsAppLead.create({ data: { id: "lead_3", projectId: PID, phone: "919000000001", stage: "experts", createdAt: atIst(MONDAY, 8) } });
  for (const [id, messageType, direction] of [["m1", "image", "INBOUND"], ["m2", "document", "INBOUND"], ["m3", "text", "INBOUND"], ["m4", "image", "OUTBOUND"]]) {
    await lab.world.whatsAppMessage.create({ data: { id, fromPhone: direction === "INBOUND" ? "919000000001" : "910000000000", direction, messageType, createdAt: atIst(MONDAY, 9) } });
  }
  await lab.engine.startAtPayment(PID, { source: "whatsapp", paidAt: lab.clock.now() });
  lab.clock.set(atIst("2027-01-05", 12));
  await lab.world.proposal.update({ where: { id: lab.people.proposal.id }, data: { status: "ACCEPTED" } });
  await lab.engine.attachExpert(PID, EXPERT, { mode: "hire" });
  const [welcome] = lab.outbox({ toRole: "FREELANCER", kind: "KICKOFF" });
  assert.match(welcome.body, /The client also sent 2 files on WhatsApp before you joined/);
  const notes = lab.outbox({ toRole: "PM", kind: "NOTE" }).filter((row) => String(row.dedupeKey).startsWith("whatsapp-files:"));
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /sent 2 pictures or documents to the Catalance WhatsApp number/);
});

test("scheduler: the auto-start tick retries failed payment starts even with auto-start off", async () => {
  const jobs = [];
  const cron = { schedule: (expression, fn, options) => (jobs.push({ expression, fn, options }), { stop() {} }) };
  let retries = 0;
  let autoStarts = 0;
  const engine = {
    runDailyAll: async () => [],
    runFollowUpAll: async () => [],
    sweep: async () => [],
    autoStart: async () => ((autoStarts += 1), { started: 0, failed: 0, waiting: 0, results: [] }),
    retryStartAtPayment: async () => ((retries += 1), { tried: 0 }),
  };
  const handle = await startAiPmScheduler(engine, { cronImpl: cron, logger: quiet, env: {} });
  try {
    await jobs.find((job) => job.expression === AI_PM_SCHEDULES.autoStart).fn();
    assert.equal(retries, 1);
    assert.equal(autoStarts, 0, "the old mass auto-start stays off");
  } finally {
    handle.stop();
  }
});
