// Round 3 (agent A): tasks go to their lead role, the AI PM follows Catalance's own task record, the client
// is never told "on track" while a task is past its due date, and a late work alert closes only when the
// task is done or its date moves. The REAL engine, composer and messenger on the Test lab's in-memory world
// (decision-world.mjs): no database, no network.
// Run from backend/: node --test src/modules/ai-pm/__tests__/task-routing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { at, makeDecisionWorld, MON } from "./decision-world.mjs";
import { createComposer, ON_TRACK_RE } from "../composer.js";
import { aiPmMessageCatalog } from "../brain/messages.js";
import { checkOutgoing } from "../guard.js";

const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
const FALSE_OK = /on track|as planned|on schedule|is going on/i;

/** The website project, its SOP giving part 1 to the client and part 4 to the project manager (SOP editor), started on Monday. */
const roleWorld = async ({ clientMessageMode = "AUTO" } = {}) => {
  const w = await makeDecisionWorld({ roles: "byPart" });
  w.setTime(at(MON, 10));
  w.aiProjectId = (await w.engine.startProject(w.people.project.id, { userId: w.people.pm.id, clientMessageMode })).aiProjectId;
  return w;
};
const orderOf = (w, task) => w.phases().find((phase) => phase.id === task.phaseId)?.order;
const byKey = (w, key) => w.tasks().find((task) => task.sopTaskKey === key);
const project = (w) => w.world.project.rows.find((row) => row.id === w.people.project.id);
const clientSays = async (w, content) => {
  const message = await w.world.chatMessage.create({
    data: { conversationId: w.people.conversation.id, senderId: w.people.client.id, senderName: w.people.client.fullName, senderRole: "CLIENT", role: "user", content, createdAt: w.now() },
  });
  return w.engine.handleEvent(w.aiProjectId, { type: "chat_message", messageId: message.id });
};
const sentTo = (w, toRole, kind) => w.outbox({ toRole, kind });

// ---------------------------------------------------------------------------------------------
// Problem 2: each task goes to its lead role
// ---------------------------------------------------------------------------------------------

test("lead roles from the SOP editor: client steps wait on the client, PM steps on the project manager, the rest on the expert; the client is asked for its own steps", async () => {
  const w = await roleWorld();
  for (const task of w.tasks()) {
    const order = orderOf(w, task);
    const want = order === 1 ? "CLIENT" : order === 4 ? "CATALANCE" : "FREELANCER";
    assert.equal(task.waitingOn, want, `${task.sopTaskKey} ${task.title}`);
  }
  // The client's own steps go to the client (the existing request for files and access, in the welcome).
  const welcome = sentTo(w, "CLIENT", "KICKOFF")[0];
  assert.match(welcome.body, /1\. Access to your hosting and domain/);
  assert.match(welcome.body, /Your input on "Review client proposal and define website sitemap"\./);
  assert.match(welcome.body, /Your input on "Finalize technical requirements and project timeline"\./);
  // The expert is told what the client was asked, and gets none of the client's or the project manager's steps.
  const kickoff = sentTo(w, "FREELANCER", "KICKOFF")[0];
  assert.match(kickoff.body, /I have asked Priya to share/);
  assert.doesNotMatch(kickoff.body, /^\s*\d+\. /m, "no numbered task: phase 1 is the client's");
  for (const key of ["4-w13", "4-w15"]) assert.ok(!w.outbox().some((row) => row.body.includes(byKey(w, key).title)), `${key} is sent to nobody`);
});

test("without roles in the SOP every step stays the expert's (the AI PM's old routing)", async () => {
  const w = await makeDecisionWorld({ roles: false });
  w.setTime(at(MON, 10));
  w.aiProjectId = (await w.engine.startProject(w.people.project.id, { userId: w.people.pm.id })).aiProjectId;
  for (const task of w.tasks()) {
    // Steps that need the client's files wait for them (the files request that was there before round 3).
    const want = task.status === "BLOCKED" ? "CLIENT" : "FREELANCER";
    assert.equal(task.waitingOn, want, `${task.sopTaskKey} ${task.title}`);
  }
  assert.deepEqual(w.tasks().filter((task) => task.status === "BLOCKED").map((task) => task.sopTaskKey), ["1-w1", "1-w3"]);
  for (const key of ["1-w2", "1-w4", "4-w13", "4-w15"]) assert.equal(w.tasks().find((task) => task.sopTaskKey === key).waitingOn, "FREELANCER", key);
  const kickoff = sentTo(w, "FREELANCER", "KICKOFF")[0];
  assert.match(kickoff.body, /^\s*1\. /m, "the expert gets the part 1 steps");
  assert.ok(!sentTo(w, "CLIENT", "KICKOFF")[0].body.includes("Your input on"), "the client is not asked for the expert's steps");
});

test("the expert's list and reminders hold only expert steps; no silent-expert alert while only the client's steps are open", async () => {
  const w = await roleWorld();
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  assert.equal(sentTo(w, "FREELANCER", "DAILY_TASKS").length, 0, "nothing for the expert in phase 1");
  assert.equal(sentTo(w, "CLIENT", "INPUT_CHASE").length, 1, "the client is reminded of its own steps");
  w.setTime(at(TUE, 15));
  await w.engine.runFollowUp(w.aiProjectId);
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
  assert.equal(sentTo(w, "FREELANCER", "REMINDER").length, 0);
  assert.equal(w.escalations("FREELANCER_SILENT").length, 0, "the expert has no open steps of their own");
});

test("PM-lead steps are sent to nobody: a part the PM leads gives the expert no list and the client no request", async () => {
  const w = await roleWorld();
  for (const phase of w.phases()) phase.status = phase.order === 4 ? "IN_PROGRESS" : "APPROVED";
  for (const task of w.tasks()) if (orderOf(w, task) < 4) Object.assign(task, { status: "COMPLETED", waitingOn: "NONE" });
  const before = w.outbox().length;
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
  const after = w.outbox().slice(before);
  assert.ok(!after.some((row) => row.kind === "DAILY_TASKS"), JSON.stringify(after.map((row) => row.kind)));
  for (const task of w.tasks().filter((item) => orderOf(w, item) === 4)) {
    assert.equal(task.waitingOn, "CATALANCE");
    assert.equal(task.status, "TODO");
    assert.ok(!after.some((row) => row.toRole !== "PM" && row.body.includes(task.title)), `${task.title} went to nobody`);
  }
  assert.equal(w.escalations("FREELANCER_SILENT").length, 0);
});

test("running projects: the daily run corrects who a task waits on from the SOP (no migration)", async () => {
  const w = await roleWorld();
  Object.assign(byKey(w, "2-w5"), { waitingOn: "CLIENT" });
  Object.assign(byKey(w, "4-w13"), { waitingOn: "FREELANCER" });
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  assert.equal(byKey(w, "2-w5").waitingOn, "FREELANCER");
  assert.equal(byKey(w, "4-w13").waitingOn, "CATALANCE");
  const changes = w.runLogs().flatMap((log) => log.changes || []);
  assert.ok(changes.some((change) => /the SOP says the project manager leads this task/.test(change.why || "")), "logged");
});

test("the client sends a client-led step: a step the client provides is done at once; another client step follows Catalance's tick", async () => {
  const w = await roleWorld();
  w.setTime(at(MON, 11));
  await clientSays(w, "I have shared the hosting access and the brand colours.");
  const w1 = byKey(w, "1-w1");
  // Round 5 (P4): "Collect credentials, hosting access, and brand guidelines" is a step the client provides
  // (a collection step): it is done when the client sends it, with no expert work and nothing approved.
  assert.deepEqual([w1.status, w1.waitingOn], ["COMPLETED", "NONE"], "the client's part is done");
  assert.equal(byKey(w, "1-w3").status, "BLOCKED", "only what was named");
  const note = sentTo(w, "FREELANCER", "NOTE").at(-1);
  assert.match(note.body, /Priya has shared "Website access and brand details"/);
  assert.notEqual(w.phases()[0].status, "APPROVED", "nothing is approved by it");

  // A client-led step that is not a collection (the client's input on the sitemap): the project manager ticks
  // it done in Catalance and the AI follows before its next run.
  project(w).completedTasks = ["1-w2"];
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  assert.deepEqual([byKey(w, "1-w2").status, byKey(w, "1-w2").waitingOn], ["VERIFIED", "CLIENT"], "done but not verified waits on the client");
  project(w).verifiedTasks = ["1-w2"];
  w.setTime(at(TUE, 12));
  await w.engine.sweep();
  assert.deepEqual([byKey(w, "1-w2").status, byKey(w, "1-w2").waitingOn], ["COMPLETED", "NONE"]);

  // Every phase 1 step verified in Catalance: the part waits for the client's approval; the AI never approves it.
  project(w).verifiedTasks = ["1-w1", "1-w2", "1-w3", "1-w4"];
  w.setTime(at(TUE, 12, 30));
  await w.engine.sweep();
  assert.equal(w.phases()[0].status, "AWAITING_APPROVAL");
  assert.deepEqual(project(w).verifiedTasks, ["1-w1", "1-w2", "1-w3", "1-w4"], "the AI does not write Catalance's record here");
});

// ---------------------------------------------------------------------------------------------
// Problem 3: one task list with Catalance
// ---------------------------------------------------------------------------------------------

test("done in Catalance is done for the AI before the morning list; the AI does not write Catalance's record", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const [t1, t2] = w.activeTasks();
  // Round 5 (P4): 1-w3 ("Gather required content") is a step the client provides, never in the expert's list;
  // the next expert task is 1-w4.
  const t3 = byKey(w, "1-w4");
  project(w).completedTasks = [t1.sopTaskKey];
  project(w).verifiedTasks = [t2.sopTaskKey];
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  assert.deepEqual([t1.status, t1.waitingOn], ["VERIFIED", "CLIENT"]);
  assert.deepEqual([t2.status, t2.waitingOn], ["COMPLETED", "NONE"]);
  const list = sentTo(w, "FREELANCER", "DAILY_TASKS").at(-1).body;
  assert.ok(!list.includes(t1.title) && !list.includes(t2.title), list);
  assert.ok(list.includes(t3.title), list);
  assert.deepEqual(project(w).completedTasks, [t1.sopTaskKey]);
  assert.deepEqual(project(w).verifiedTasks, [t2.sopTaskKey]);
});

// ---------------------------------------------------------------------------------------------
// Problem 1: never "on track" while a task is late
// ---------------------------------------------------------------------------------------------

test("a task one day past its date: the client update never says the work is going on or on track; the PM threshold is unchanged", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  // Round 5 (P4): 1-w1 is a step the client provides; the world's start says the client sent it, so the morning
  // run closes it. The expert's first task is 1-w2.
  const t1 = byKey(w, "1-w2");
  t1.dueDate = at(MON, 18);
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  const updates = sentTo(w, "CLIENT", "PROGRESS");
  assert.equal(updates.length, 1);
  assert.doesNotMatch(updates[0].body, FALSE_OK, updates[0].body);
  assert.match(updates[0].body, /Our team is checking the work/);
  assert.equal(w.escalations("WORK_SLIPPING").length, 0, "one working day late: below Rules taskLateDays, no PM alert yet");
});

test("the client asks how it is going while a task is late: the AI is told, and an 'on track' answer is never sent", async () => {
  const prompts = [];
  const llm = {
    complete: async ({ messages }) => {
      const system = String(messages?.[0]?.content || "");
      if (!system.startsWith("You answer a question about a project")) return { content: "" }; // other wording: the fixed text
      prompts.push(messages.map((message) => message.content).join("\n"));
      return { content: JSON.stringify({ answerable: true, answer: "Everything is on track and going as planned." }) };
    },
  };
  const w = await makeDecisionWorld({ composerLlm: llm });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  await clientSays(w, "How is the work going?");
  assert.match(sentTo(w, "CLIENT", "ANSWER")[0].body, /on track/, "nothing is late: the answer is sent as it is");

  const [t1] = w.activeTasks();
  t1.dueDate = at(MON, 18);
  w.setTime(at(TUE, 11));
  await clientSays(w, "How is the work going now?");
  const answer = sentTo(w, "CLIENT", "ANSWER")[1];
  assert.doesNotMatch(answer.body, ON_TRACK_RE, answer.body);
  assert.match(answer.body, /Some of the work is running behind the plan\./);
  const prompt = prompts.at(-1);
  assert.match(prompt, /never say the work is on track/);
  assert.match(prompt, /The work is behind the plan: 1 task is past the due date and not done yet\./);
  assert.match(prompt, new RegExp(`Task "${t1.title}": [^\\n]*late \\(past its due date\\)`));
});

test("composer: answers and updates never call late work on track (English, Hindi, Hinglish)", async () => {
  const composer = createComposer({ llm: null, logger: quiet });
  const project = { title: "Bloom Bakery website" };
  const person = { fullName: "Priya Sharma" };
  for (const language of ["en", "hi", "hinglish"]) {
    const late = await composer.answer({ project, person, question: "How is it going?", context: { answer: "Everything is on track.", behind: true }, language });
    assert.doesNotMatch(late.body, ON_TRACK_RE, `${language}: ${late.body}`);
    assert.ok(checkOutgoing(late.body, { role: "CLIENT" }).ok, language);
  }
  const fine = await composer.answer({ project, person, question: "How is it going?", context: { answer: "Everything is on track." } });
  assert.match(fine.body, /on track/, "only while work is late");

  // Several questions in one message: each answer is checked.
  const llm = { complete: async () => ({ content: JSON.stringify({ parts: [{ i: 0, answerable: true, answer: "The work is on schedule." }, { i: 1, answerable: true, answer: "The home page is part of the work." }] }) }) };
  const parts = await createComposer({ llm, logger: quiet }).answer({
    project,
    person,
    question: "How is it going? Is the home page included?",
    parts: ["How is it going?", "Is the home page included?"],
    context: { sources: ["The agreed work includes: Home page."], behind: true },
  });
  assert.doesNotMatch(parts.body, ON_TRACK_RE, parts.body);
  assert.match(parts.body, /running behind the plan/);
  assert.match(parts.body, /home page is part of the work/);

  // A daily update while work is late or waits: a fact line that calls it on track is left out.
  const update = await composer.progress({ project, client: person, moved: ["Work is going on as planned.", '"Home page" is ready for your review.'], blocked: true });
  assert.doesNotMatch(update.body, ON_TRACK_RE, update.body);
  assert.match(update.body, /"Home page" is ready for your review\./);

  const entry = aiPmMessageCatalog().find((item) => item.key === "answer.behind");
  assert.ok(entry, "the new text is in Messages");
  assert.ok(checkOutgoing(entry.text, { role: "CLIENT" }).ok);
  assert.doesNotMatch(entry.text, ON_TRACK_RE);
});

// ---------------------------------------------------------------------------------------------
// Problem 4: a late work alert closes only when the task is done or its date moves
// ---------------------------------------------------------------------------------------------

/** Two tasks due Monday 18:00, two working days late on Thursday: the late work decision is open. */
const lateWorld = async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const [t1, t2] = w.activeTasks();
  t1.dueDate = at(MON, 18);
  t2.dueDate = at(MON, 18);
  w.setTime(at(THU, 12));
  await w.engine.sweep();
  assert.equal(w.open("WORK_SLIPPING").length, 1);
  return { w, t1, t2 };
};

test("late work: approving the part with steps still open, or raising Rules taskLateDays, does not close the alert", async () => {
  const { w, t1, t2 } = await lateWorld();
  w.activePhase().status = "APPROVED"; // the part is approved while both tasks are still To do
  w.setTime(at(THU, 12, 15));
  await w.engine.sweep();
  let [late] = w.open("WORK_SLIPPING");
  assert.ok(late, "still open after the approval");
  assert.match(late.title, /\(2 tasks\)$/);

  w.state.brain = { settings: { taskLateDays: 10 } };
  w.setTime(at(THU, 12, 30));
  await w.engine.sweep();
  [late] = w.open("WORK_SLIPPING");
  assert.ok(late, "still open after Rules changed");
  assert.ok(late.whatHappened.includes(t1.title) && late.whatHappened.includes(t2.title));
});

test("late work: the alert closes only when the task is done or its date moves", async () => {
  const { w, t1, t2 } = await lateWorld();
  w.activePhase().status = "APPROVED";
  t1.status = "COMPLETED";
  w.setTime(at(THU, 12, 15));
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  assert.match(late.title, /\(1 task\)$/, "the done task leaves the list");
  t2.dueDate = at("2027-01-12", 18); // the date moved
  w.setTime(at(THU, 12, 30));
  await w.engine.sweep();
  assert.equal(w.open("WORK_SLIPPING").length, 0);
  const closed = w.escalations("WORK_SLIPPING")[0];
  assert.deepEqual([closed.status, closed.pmDecision, closed.pmInstruction], ["RESOLVED", "auto_closed", "Nothing is late any more."]);
});

test("late work: an old one-per-task decision of a step still late in an approved part is folded, never closed as 'no longer late'", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const [t1] = w.activeTasks();
  t1.dueDate = at(MON, 18);
  w.activePhase().status = "APPROVED";
  const old = await w.addDecision({ type: "WORK_SLIPPING", dedupeKey: `late:${t1.id}`, relatedTaskId: t1.id });
  w.setTime(at(WED, 12));
  await w.engine.sweep();
  const row = w.escalations().find((item) => item.id === old.id);
  assert.equal(row.pmInstruction, "Folded into one late work decision for the project.");
  const [current] = w.open("WORK_SLIPPING");
  assert.ok(current && current.whatHappened.includes(t1.title), "the step is still listed as late");
});

// ---------------------------------------------------------------------------------------------
// Take-over: the AI stops talking to the client and the expert, but the PM still gets its alerts
// ---------------------------------------------------------------------------------------------

test("take-over: an alert the engine raises still reaches the PM; nothing goes to the client or the expert", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  await w.engine.takeOver(w.aiProjectId, { userId: w.people.pm.id });
  const before = w.outbox().length;
  w.setTime(at(MON, 11));
  await clientSays(w, "I want a refund of my money, please.");
  assert.equal(w.open("REFUND_REQUEST").length, 1);
  const after = w.outbox().slice(before);
  assert.deepEqual(after.map((row) => [row.kind, row.toRole]), [["ESCALATION", "PM"]], "no holding reply to the client during a take-over");
  assert.equal(after[0].status, "QUEUED", "PM alerts are grouped per project for 2 minutes");
  const log = w.runLogs().flatMap((row) => row.messages || []);
  assert.ok(!log.some((entry) => entry.toRole === "PM" && entry.skipped === "takeover"), "the engine does not drop the PM alert");
  w.setTime(at(MON, 11, 5));
  await w.engine.messenger.flushPmAlerts();
  assert.equal(w.outbox().find((row) => row.id === after[0].id).status, "SENT");
});
