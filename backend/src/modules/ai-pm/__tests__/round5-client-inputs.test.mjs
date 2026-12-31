// Round 5 (P4): "CLIENT INPUTS NEVER BECOME EXPERT TASKS". A collection step (the step IS getting something
// from the client: "Get the logo and photos from the client", the SOP's "The client provides it (no expert
// work)") goes only to the client and is done when the client sends it; the expert never gets it. A work step
// that needs an input goes back to the expert once it arrives. One thing is asked for once. Pure functions and
// the real engine on the Test lab's in-memory world: no database, no network, no AI.
// Run from backend/: node --test src/modules/ai-pm/__tests__/round5-client-inputs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { clientLabelFromTitle, defaultClientProvides, isCollectionTitle } from "../client-wording.js";
import { createClientInputs, clientWaitsForExpert } from "../client-inputs.js";
import { getDefaultSops, normalizeSopInput, stepClientFields } from "../sop-library.js";
import { LEAD_ROLE, leadRoleOfTask, withLeadRoles } from "../task-roles.js";
import { createComposer } from "../composer.js";
import { resolveAiPmSettings } from "../brain/settings.js";
import { runAiPmSimulation } from "../brain/simulator.js";
import { OUTBOX_KIND, SENDER_ROLE, TASK_STATUS, WAITING_ON } from "../constants.js";
import { atIst } from "../clock.js";

const quiet = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
const MONDAY = atIst("2027-01-04", 10);
const at = (dateKey, hour = 10) => atIst(dateKey, hour);
const AUTO = { settings: { newProjectClientMode: "AUTO" } };
const COLLECTION_TITLES = /Collect credentials|Gather required content/;

// ------------------------------------------------------------------ the words

test("collection titles: 'Get … from the client' and the usual collect words are the client's; work steps are not", () => {
  assert.equal(isCollectionTitle("Get logo, brand colours and photos from the client"), true);
  assert.equal(clientLabelFromTitle("Get logo, brand colours and photos from the client"), "Logo, brand colours and photos");
  for (const title of ["Collect credentials, hosting access, and brand guidelines", "Request website access, GMB access, and analytics logins", "Ask the client for the menu", "Receive the product photos from the customer", "Gather product photos"]) {
    assert.equal(isCollectionTitle(title), true, title);
  }
  for (const title of ["Get logo approved", "Design the homepage", "Request client approval of the sitemap", "Collect client feedback on the draft", "Receive and approve the final edit", "Receive remaining 50% of the UGC content", "Get the server ready for launch"]) {
    assert.equal(isCollectionTitle(title), false, title);
  }
  assert.equal(defaultClientProvides("Get logo, brand colours and photos from the client"), true);
});

test("SOP steps: a 'Get … from the client' step needs the client and is the client's own; the admin decides", () => {
  const fields = stepClientFields({ id: "x1", title: "Get logo, brand colours and photos from the client" });
  assert.equal(fields.needsClientInput, true);
  assert.equal(fields.clientProvides, true);
  assert.equal(fields.clientLabel, "Logo, brand colours and photos");
  assert.equal(stepClientFields({ id: "x1", title: "Get logo, brand colours and photos from the client", clientProvides: false }).clientProvides, false, "the admin unticks it");
  assert.equal(stepClientFields({ id: "x2", title: "Design the homepage", needsClientInput: true, clientProvides: true }).clientProvides, true, "the admin ticks it");
  assert.equal(stepClientFields({ id: "x3", title: "Get logo from the client", needsClientInput: false }).clientProvides, false, "never without Needs the client");
  // Built-in input steps are collection steps; the website's work steps are not.
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  const provided = website.phases.flatMap((phase) => phase.steps).filter((step) => step.clientProvides).map((step) => step.id);
  assert.deepEqual(provided, ["w1", "w3"]);
  // Saved with the SOP only when the admin set it.
  const saved = normalizeSopInput({ name: "Test", phases: [{ id: "p1", name: "Start", steps: [{ id: "s1", title: "Collect photos", needsClientInput: true, clientProvides: false }] }] });
  assert.equal(saved.phases[0].steps[0].clientProvides, false);
  const plain = normalizeSopInput({ name: "Test", phases: [{ id: "p1", name: "Start", steps: [{ id: "s1", title: "Collect photos" }] }] });
  assert.ok(!("clientProvides" in plain.phases[0].steps[0]));
});

test("lead roles: a collection step is led by the client (the project manager keeps the steps they lead)", () => {
  const meta = new Map([["1-w3", { clientProvides: true }], ["4-w13", { clientProvides: true }]]);
  assert.equal(leadRoleOfTask({ sopTaskKey: "1-w3", title: "Gather required content" }, null, meta), LEAD_ROLE.CLIENT);
  assert.equal(leadRoleOfTask({ sopTaskKey: "1-w3", title: "Gather required content" }, null, null), LEAD_ROLE.EXPERT, "without the SOP meta: as before");
  assert.equal(leadRoleOfTask({ sopTaskKey: "1-w4", title: "Finalize technical requirements" }, null, meta), LEAD_ROLE.EXPERT);
  const roles = new Map([["4-w13", LEAD_ROLE.PM]]);
  assert.equal(leadRoleOfTask({ sopTaskKey: "4-w13", title: "Collect the testing sign-off" }, roles, meta), LEAD_ROLE.PM);
  const plan = withLeadRoles({ phases: [{ tasks: [{ sopTaskKey: "1-w3", title: "Gather", clientProvides: true }, { sopTaskKey: "1-w4", title: "Finalize" }] }] }, null);
  assert.deepEqual(plan.phases[0].tasks.map((task) => task.leadRole), [LEAD_ROLE.CLIENT, LEAD_ROLE.EXPERT]);
});

// ------------------------------------------------------------------ the engine (Test lab)

test("start: the expert's welcome has no collection step; the client is asked for them once", async () => {
  const result = await runAiPmSimulation({ content: AUTO, steps: [{ action: "start" }, { action: "daily" }] });
  const kickoff = result.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "FREELANCER");
  assert.doesNotMatch(kickoff.body, COLLECTION_TITLES);
  const welcome = result.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT");
  assert.match(welcome.body, /1\. Access to your hosting and domain/);
  const list = result.steps[1].messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.doesNotMatch(list, COLLECTION_TITLES);
  assert.match(list, /Still waiting for Priya/);
});

test("the client sends everything: the collection steps are done, never the expert's, nothing is approved", async () => {
  const result = await runAiPmSimulation({
    content: AUTO,
    steps: [{ action: "start" }, { actor: "client", text: "I have sent the logo, photos, page text and hosting access." }, { action: "daily" }, { action: "daily" }],
  });
  const tasks = result.project.phases[0].tasks;
  for (const title of ["Collect credentials", "Gather required content"]) {
    const task = tasks.find((item) => item.title.startsWith(title));
    assert.equal(task.status, TASK_STATUS.COMPLETED, title);
  }
  assert.equal(result.project.phases[0].status, "IN_PROGRESS", "the part is not approved by it");
  const expertTexts = result.steps.flatMap((step) => step.messages).filter((message) => message.to === "FREELANCER" && ["KICKOFF", "DAILY_TASKS"].includes(message.kind));
  for (const message of expertTexts) assert.doesNotMatch(message.body, COLLECTION_TITLES, message.body);
  const later = result.steps[3].messages.filter((message) => message.to === "CLIENT" && ["INPUT_REQUEST", "INPUT_CHASE"].includes(message.kind));
  assert.equal(later.length, 0, "what was sent is never asked for again");
});

test("paid before an expert is hired: on the hire the expert's first tasks have no collection step", async () => {
  const result = await runAiPmSimulation({ content: AUTO, steps: [{ action: "pay" }, { action: "hire" }] });
  const welcome = result.steps[1].messages.find((message) => message.to === "FREELANCER" && /KICKOFF|WELCOME|EXPERT_JOINED/.test(message.kind));
  assert.ok(welcome, JSON.stringify(result.steps[1].messages.map((message) => [message.to, message.kind])));
  assert.doesNotMatch(welcome.body, COLLECTION_TITLES);
});

// ------------------------------------------------------------------ the module with fakes: one record for one thing

const fakeWorld = ({ steps, tasks, client = { id: "client-1", fullName: "Priya Shah" } }) => {
  const sent = [];
  const outbox = [];
  const changes = [];
  const escalations = [];
  const composer = createComposer({ llm: null, logger: quiet });
  const helpers = {
    prisma: { aiPmOutbox: { findFirst: async ({ where }) => outbox.find((row) => row.dedupeKey === where.dedupeKey) || null } },
    sopLibrary: { resolveForProject: async () => ({ phases: [{ steps }] }) },
    logger: quiet,
    updateTask: async (_ctx, task, data, why) => {
      Object.assign(task, data);
      changes.push({ task: task.id, data, why });
    },
    updatePhase: async (_ctx, phase, data) => Object.assign(phase, data),
    sendMessage: async (ctx, { kind, toRole, toUserId, composed, dedupeKey }) => {
      if (!composed) return { skipped: "empty" };
      if (!toUserId) return { skipped: "no_recipient" };
      const row = { kind, toRole, body: composed.body, dedupeKey, status: "SENT", sentAt: ctx.now };
      outbox.push(row);
      sent.push(row);
      ctx.run.messages.push({ kind, toRole });
      return { outbox: row };
    },
    compose: async (_ctx, fn, args) => composer[fn](args),
    raiseEscalation: async (_ctx, escalation) => escalations.push(escalation),
    logChange: (_ctx, change) => changes.push(change),
    taskById: (ctx, id) => ctx.tasks.find((task) => task.id === id) || null,
    phaseById: (ctx, id) => ctx.phases.find((phase) => phase.id === id) || null,
    tasksOfPhase: (ctx, phase) => ctx.tasks.filter((task) => task.phaseId === phase.id).sort((a, b) => a.order - b.order),
  };
  const inputs = createClientInputs(helpers);
  const ctx = {
    now: MONDAY,
    silent: false,
    settings: {},
    rules: resolveAiPmSettings({}),
    aiProject: { id: "ai-r5", clientMessageMode: "AUTO" },
    project: { id: "p-r5", title: "Bloom Bakery website", serviceKey: "website" },
    client,
    freelancer: { id: "expert-1", fullName: "Arjun Mehta" },
    phases: [{ id: "ph1", name: "Build", status: "IN_PROGRESS", order: 1, dueDate: at("2027-01-20", 18) }],
    tasks,
    run: { messages: [] },
  };
  return { inputs, ctx, sent, changes, escalations, helpers };
};
const runDay = async (world, dateKey) => {
  world.ctx.now = at(dateKey);
  world.ctx.run = { messages: [] };
  world.ctx.stepMeta = await world.inputs.loadMeta(world.ctx.aiProject, world.ctx.project, "DAILY");
  await world.inputs.runDaily(world.ctx);
};
const task = (id, order, title, key) => ({ id, phaseId: "ph1", order, title, sopTaskKey: key, status: TASK_STATUS.TODO, waitingOn: WAITING_ON.FREELANCER, dueDate: at("2027-01-12", 18) });

test("one record: a collection step and a work step that need the same thing are asked once and received together", async () => {
  const world = fakeWorld({
    steps: [
      { sopTaskKey: "k-get", needsClientInput: true, clientProvides: true, clientLabel: "Logo and photos", clientAsk: "your logo and 5 to 10 photos", inputDueDays: 2 },
      { sopTaskKey: "k-gallery", needsClientInput: true, clientProvides: false, clientLabel: "Logo and photos", clientAsk: "your logo and 5 to 10 photos", inputDueDays: 2 },
    ],
    tasks: [task("t1", 1, "Get the logo and photos from the client", "k-get"), task("t2", 2, "Build the gallery with the photos", "k-gallery")],
  });
  await runDay(world, "2027-01-04");
  const asks = world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST);
  assert.equal(asks.length, 1, "asked once");
  assert.equal((asks[0].body.match(/logo and 5 to 10 photos/g) || []).length, 1, asks[0].body);
  assert.deepEqual(world.ctx.tasks.map((item) => [item.status, item.waitingOn]), [
    [TASK_STATUS.BLOCKED, WAITING_ON.CLIENT],
    [TASK_STATUS.BLOCKED, WAITING_ON.CLIENT],
  ]);
  assert.equal(world.ctx.settings.clientInputs["t:t2"].sameAs, "t:t1", "the work step rides on the collection request");
  // The next day: one reminder for one thing.
  await runDay(world, "2027-01-05");
  const chases = world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_CHASE);
  assert.equal(chases.length, 1);
  assert.equal((chases[0].body.match(/logo/gi) || []).length, 1, chases[0].body);
  // The client sends it: the collection step is done, the work step goes to the expert.
  world.ctx.now = at("2027-01-05", 15);
  world.ctx.run = { messages: [] };
  await world.inputs.onClientMessage(world.ctx, { id: "m1", content: "I have sent the logo and the photos", senderRole: SENDER_ROLE.CLIENT });
  const [collection, work] = world.ctx.tasks;
  assert.deepEqual([collection.status, collection.waitingOn], [TASK_STATUS.COMPLETED, WAITING_ON.NONE]);
  assert.equal(work.status === TASK_STATUS.TODO || work.status === TASK_STATUS.IN_PROGRESS, true, work.status);
  assert.equal(work.waitingOn, WAITING_ON.FREELANCER);
  assert.equal(world.ctx.settings.clientInputs["t:t2"].status, "RECEIVED");
  // Nothing is asked again on the next days.
  const before = world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT).length;
  await runDay(world, "2027-01-06");
  await runDay(world, "2027-01-07");
  assert.equal(world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT).length, before);
});

test("one record: the expert asking for something the client already sent is told once, not a new request", async () => {
  const world = fakeWorld({
    steps: [{ sopTaskKey: "k-get", needsClientInput: true, clientProvides: true, clientLabel: "Product photos", clientAsk: "5 to 10 product photos", inputDueDays: 2 }],
    tasks: [task("t1", 1, "Get the product photos from the client", "k-get"), task("t2", 2, "Edit the product photos", "k-edit")],
  });
  await runDay(world, "2027-01-04");
  await world.inputs.onClientMessage(world.ctx, { id: "m1", content: "sent the product photos", senderRole: SENDER_ROLE.CLIENT });
  assert.equal(world.ctx.tasks[0].status, TASK_STATUS.COMPLETED);
  const clientAsks = () => world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT && [OUTBOX_KIND.INPUT_REQUEST, OUTBOX_KIND.INPUT_CHASE].includes(row.kind)).length;
  const before = clientAsks();
  world.ctx.now = at("2027-01-05", 12);
  world.ctx.run = { messages: [] };
  const first = await world.inputs.onExpertWaiting(world.ctx, { text: "still waiting for the product photos from Priya", message: { id: "e1", senderRole: SENDER_ROLE.FREELANCER } });
  assert.equal(first, true);
  assert.equal(clientAsks(), before, "the client is not asked twice");
  const told = world.sent.filter((row) => row.toRole === SENDER_ROLE.FREELANCER && /product photos/i.test(row.body)).at(-1);
  assert.ok(told, "the expert is told it was shared");
  // A second time it is not the AI's to answer again (the normal blocker path decides).
  const second = await world.inputs.onExpertWaiting(world.ctx, { text: "still waiting for the product photos from Priya", message: { id: "e2", senderRole: SENDER_ROLE.FREELANCER } });
  assert.equal(second, false);
  assert.equal(clientAsks(), before);
});

test("running project: a step the client provides that was sent before round 5 (back with the expert) is closed, dates unchanged", async () => {
  const steps = [{ sopTaskKey: "k-get", needsClientInput: true, clientProvides: true, clientLabel: "Logo", clientAsk: "your logo", inputDueDays: 2 }];
  const old = { ...task("t1", 1, "Get the logo from the client", "k-get"), status: TASK_STATUS.IN_PROGRESS };
  const reported = { ...task("t2", 2, "Get the logo from the client", "k-get"), status: TASK_STATUS.CLAIMED_DONE };
  const world = fakeWorld({ steps, tasks: [old, reported] });
  world.ctx.settings.clientInputs = {
    "t:t1": { id: "t:t1", taskId: "t1", status: "RECEIVED", label: "Logo", ask: "your logo" },
    "t:t2": { id: "t:t2", taskId: "t2", status: "RECEIVED", label: "Logo", ask: "your logo" },
  };
  const dates = world.ctx.tasks.map((item) => item.dueDate.getTime());
  await runDay(world, "2027-01-04");
  assert.deepEqual([old.status, old.waitingOn], [TASK_STATUS.COMPLETED, WAITING_ON.NONE]);
  assert.equal(world.ctx.settings.clientInputs["t:t1"].closedTask, true);
  assert.equal(reported.status, TASK_STATUS.CLAIMED_DONE, "work the expert reported stays for a person");
  assert.deepEqual(world.ctx.tasks.map((item) => item.dueDate.getTime()), dates, "no date changes");
  assert.equal(world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT).length, 0, "nothing asked again");
});

test("isCollection: only a step the client provides (never a change request or a step the project manager leads)", async () => {
  const world = fakeWorld({
    steps: [
      { sopTaskKey: "k-get", needsClientInput: true, clientProvides: true, clientLabel: "Logo", clientAsk: "your logo", inputDueDays: 2 },
      { sopTaskKey: "k-work", needsClientInput: true, clientProvides: false, clientLabel: "Logo", clientAsk: "your logo", inputDueDays: 2 },
    ],
    tasks: [task("t1", 1, "Get the logo from the client", "k-get"), task("t2", 2, "Put the logo on the site", "k-work")],
  });
  world.ctx.stepMeta = await world.inputs.loadMeta(world.ctx.aiProject, world.ctx.project, "DAILY");
  assert.equal(world.inputs.isCollection(world.ctx, world.ctx.tasks[0]), true);
  assert.equal(world.inputs.isCollection(world.ctx, world.ctx.tasks[1]), false);
  assert.equal(world.inputs.isCollection(world.ctx, { ...world.ctx.tasks[0], isChangeRequest: true }), false);
});

// ------------------------------------------------------------------ the expert's project page

test("expert's page: steps waiting for the client, the client's own steps and what the client sent", () => {
  const tasks = [
    { id: "a", order: 1, sopTaskKey: "1-w1", title: "Collect credentials, hosting access, and brand guidelines", status: "BLOCKED", waitingOn: "CLIENT", dueDate: "2027-01-06T12:30:00.000Z" },
    { id: "b", order: 2, sopTaskKey: "1-w2", title: "Review client proposal and define website sitemap", status: "TODO", waitingOn: "FREELANCER" },
    { id: "c", order: 3, sopTaskKey: "1-w3", title: "Gather required content, images, and media assets", status: "COMPLETED", waitingOn: "NONE" },
    { id: "d", order: 4, sopTaskKey: "1-w4", title: "Get the menu from the client", status: "TODO", waitingOn: "CLIENT" },
    { id: "e", order: 5, sopTaskKey: null, title: "Change: new colours", status: "BLOCKED", waitingOn: "CLIENT", isChangeRequest: true },
    { id: "f", order: 6, sopTaskKey: "2-w5", title: "Fix the gallery", status: "BLOCKED", waitingOn: "CLIENT", isChangeRequest: true },
  ];
  const settings = {
    clientInputs: {
      "t:a": { id: "t:a", status: "OPEN", label: "Website access and brand details", dueAt: "2027-01-06T12:30:00.000Z" },
      "t:c": { id: "t:c", status: "RECEIVED", label: "Logo, photos and page text", closedTask: true },
      "t:x": { id: "t:x", status: "OPEN", label: "Never shown: no such task" },
    },
  };
  assert.deepEqual(clientWaitsForExpert({ tasks, settings }), [
    { key: "1-w1", state: "waiting", label: "Website access and brand details", dueDate: "2027-01-06T12:30:00.000Z" },
    { key: "1-w3", state: "received", label: "Logo, photos and page text", dueDate: null },
    { key: "1-w4", state: "client", label: "Get the menu", dueDate: null },
  ]);
  assert.deepEqual(clientWaitsForExpert({}), []);
  assert.deepEqual(clientWaitsForExpert({ tasks, settings: null }).map((item) => item.state), ["waiting", "client"], "without the record nothing reads as sent");
});
