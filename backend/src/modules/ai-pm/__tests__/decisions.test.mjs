// Decisions (WS-C): late work grouped per project, decision buttons, bulk close, date notices and the
// button catalog, on the REAL engine and messenger over the Test lab's in-memory world (no database).
// Run from backend/: node --test src/modules/ai-pm/__tests__/decisions.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { at, makeDecisionWorld, MON } from "./decision-world.mjs";
import { actionsFor, ACTIONS_BY_TYPE, checkPmText, DECISION_ACTIONS, decisionLink, longDate, maskPhone } from "../decisions.js";
import { istDateKey } from "../clock.js";

const THU = "2027-01-07";
const PM = "sandbox_pm";

/** Started world with the first two open tasks due Monday 18:00 (two working days late on Thursday). */
const lateWorld = async (options = {}) => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start(options);
  const [t1, t2] = w.activeTasks();
  t1.dueDate = at(MON, 18);
  t2.dueDate = at(MON, 18);
  w.setTime(at(THU, 12));
  return { w, t1, t2 };
};

const rejects = async (promise, statusCode, pattern) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.statusCode, statusCode, error.message);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
};

// ---------------------------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------------------------

test("buttons: every kind lists known buttons, Close is always there, Rules hide the optional ones", () => {
  for (const [type, names] of Object.entries(ACTIONS_BY_TYPE)) {
    for (const name of names) assert.ok(DECISION_ACTIONS[name], `${type}: unknown button ${name}`);
    assert.ok(names.includes("close"), `${type} has no Close`);
  }
  assert.deepEqual(actionsFor("WORK_SLIPPING", {}), ["move_date", "tell_client", "message_expert", "call_expert", "replace_expert", "take_over", "close"]);
  assert.deepEqual(actionsFor("WORK_SLIPPING", { showCallExpert: false, showReplaceExpert: false }), ["move_date", "tell_client", "message_expert", "take_over", "close"]);
  assert.deepEqual(actionsFor("MONEY", { showRefund: false }), ["reply_client", "close"]);
  assert.equal(actionsFor("EXPERT_TAKEOVER", {})[0], "take_over");
  assert.deepEqual(actionsFor("SOMETHING_NEW", {}), ["close"]);
  assert.deepEqual(actionsFor(null, {}), ["close"]);
});

test("links, dates and masked phone numbers", () => {
  assert.equal(decisionLink("changeExpert", { projectId: "p1" }), "/project-manager/projects/p1?changeExpert=1");
  assert.equal(decisionLink("changeExpert", { projectId: "p1", isAdmin: true }), "/admin/projects/p1?changeExpert=1");
  assert.equal(decisionLink("refund", { projectId: "p1", isAdmin: true }), "/admin/projects/p1?refund=1");
  assert.equal(longDate(at("2027-01-08", 18)), "Friday 8 January");
  assert.equal(maskPhone("919000000002"), "91********02");
  assert.equal(maskPhone("123"), "****");
});

test("a project manager's own words: contact details and secrets are stopped, prices and dates are fine", () => {
  assert.equal(checkPmText("  ").ok, false);
  assert.equal(checkPmText("x".repeat(2001)).ok, false);
  assert.match(checkPmText("Call me on +91 98765 43210").error, /phone numbers/);
  assert.match(checkPmText("Mail me at someone@example.com").error, /email/);
  assert.match(checkPmText("Message me on wa.me/919876543210").error, /chat app/);
  assert.match(checkPmText("The password is hunter2", "CLIENT").error || "", /passwords|safety/);
  const price = checkPmText("We can add the gallery for Rs 5,000 and it will be ready by 2027-01-15.");
  assert.equal(price.ok, true, price.error);
  assert.equal(checkPmText("Your refund is being processed by our team.").ok, true);
  assert.equal(checkPmText("Thanks!\r\n\r\n\r\n\r\nSee you").text, "Thanks!\n\nSee you");
});

// ---------------------------------------------------------------------------------------------
// Late work: one decision per project
// ---------------------------------------------------------------------------------------------

test("late work: one decision per project listing the late tasks, refreshed, and closed when nothing is late", async () => {
  const { w, t1, t2 } = await lateWorld();
  await w.engine.sweep();
  let late = w.escalations("WORK_SLIPPING");
  assert.equal(late.length, 1);
  assert.equal(late[0].dedupeKey, `late:project:${w.aiProjectId}`);
  assert.match(late[0].title, /^Work is late on Bloom Bakery website \(2 tasks\)$/);
  assert.ok(late[0].whatHappened.includes(t1.title) && late[0].whatHappened.includes(t2.title));
  assert.match(late[0].whatHappened, /2 working days ago/);
  assert.equal(w.outbox({ kind: "ESCALATION" }).filter((row) => String(row.dedupeKey).includes("late:project")).length, 1, "one alert to the PM");
  assert.equal(w.escalations().filter((row) => /^late:(?!project:)/.test(row.dedupeKey)).length, 0, "no per-task decisions any more");

  w.setTime(at(THU, 12, 15));
  await w.engine.sweep();
  assert.equal(w.escalations("WORK_SLIPPING").length, 1, "no second decision");

  w.world.aiPmTask.rows.find((row) => row.id === t1.id).status = "COMPLETED";
  w.setTime(at(THU, 12, 30));
  await w.engine.sweep();
  late = w.escalations("WORK_SLIPPING");
  assert.equal(late.length, 1);
  assert.match(late[0].title, /\(1 task\)$/);
  assert.equal(late[0].relatedTaskId, t2.id);

  w.world.aiPmTask.rows.find((row) => row.id === t2.id).status = "COMPLETED";
  w.setTime(at(THU, 12, 45));
  await w.engine.sweep();
  late = w.escalations("WORK_SLIPPING");
  assert.equal(late.length, 1);
  assert.equal(late[0].status, "RESOLVED");
  assert.equal(late[0].pmDecision, "auto_closed");
  assert.equal(late[0].pmInstruction, "Nothing is late any more.");
});

test("late work: tasks of a part that is not running yet do not count; a new late task after a close raises a new decision", async () => {
  const { w, t1, t2 } = await lateWorld();
  const pending = w.phases().find((phase) => phase.status === "PENDING");
  const later = w.tasks().find((task) => task.phaseId === pending.id);
  later.dueDate = at(MON, 18);
  w.world.aiPmTask.rows.find((row) => row.id === t1.id).status = "COMPLETED";
  w.world.aiPmTask.rows.find((row) => row.id === t2.id).status = "COMPLETED";
  await w.engine.sweep();
  assert.equal(w.escalations("WORK_SLIPPING").length, 0, "only IN_PROGRESS / AWAITING_APPROVAL parts count");

  const [t3] = w.activeTasks();
  t3.dueDate = at(MON, 18);
  w.setTime(at(THU, 13));
  await w.engine.sweep();
  const first = w.open("WORK_SLIPPING");
  assert.equal(first.length, 1);
  await w.engine.bulkResolveEscalations([first[0].id], { userId: PM });
  w.setTime(at(THU, 13, 15));
  await w.engine.sweep();
  assert.equal(w.open("WORK_SLIPPING").length, 0, "the PM closed it and nothing new is late");

  const [t4] = w.activeTasks().filter((task) => task.id !== t3.id);
  t4.dueDate = at(MON, 18);
  w.setTime(at(THU, 13, 30));
  await w.engine.sweep();
  const again = w.open("WORK_SLIPPING");
  assert.equal(again.length, 1, "new lateness: a new decision");
  assert.equal(again[0].dedupeKey, `late:project:${w.aiProjectId}:${THU}`);
});

test("late work: the old one-per-task decisions are tidied once and folded into the project's decision quietly", async () => {
  const { w, t1 } = await lateWorld();
  const done = w.activeTasks()[3];
  w.world.aiPmTask.rows.find((row) => row.id === done.id).status = "COMPLETED";
  const phase = w.activePhase();
  const old1 = await w.addDecision({ type: "WORK_SLIPPING", dedupeKey: `late:${t1.id}`, relatedTaskId: t1.id });
  const oldDone = await w.addDecision({ type: "WORK_SLIPPING", dedupeKey: `late:${done.id}`, relatedTaskId: done.id });
  const oldPace = await w.addDecision({ type: "WORK_SLIPPING", dedupeKey: `pace:${phase.id}`, relatedPhaseId: phase.id });
  await w.engine.sweep();

  const byId = (id) => w.escalations().find((row) => row.id === id);
  assert.equal(byId(old1.id).status, "RESOLVED");
  assert.equal(byId(old1.id).pmInstruction, "Folded into one late work decision for the project.");
  assert.equal(byId(oldDone.id).pmInstruction, "The task is done.");
  assert.equal(byId(oldPace.id).pmDecision, "auto_closed");
  const current = w.open("WORK_SLIPPING");
  assert.equal(current.length, 1);
  assert.equal(current[0].dedupeKey, `late:project:${w.aiProjectId}`);
  assert.equal(w.outbox({ kind: "ESCALATION" }).filter((row) => String(row.dedupeKey).includes("late:project")).length, 0, "the PM already knew: no second alert");
});

// ---------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------

test("move the date: late tasks move, the client gets a short note, the decision closes and is logged", async () => {
  const { w, t1, t2 } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  const result = await w.engine.escalationAction(late.id, { action: "move_date", date: "2027-01-11" }, { userId: PM });
  assert.equal(result.closed, true);
  assert.deepEqual([...result.moved.tasks].sort(), [t1.id, t2.id].sort());
  for (const id of [t1.id, t2.id]) assert.equal(istDateKey(w.tasks().find((task) => task.id === id).dueDate), "2027-01-11");
  const row = w.escalations().find((item) => item.id === late.id);
  assert.equal(row.status, "RESOLVED");
  assert.equal(row.pmDecision, "move_date");
  assert.match(row.pmInstruction, /Moved 2 tasks to Monday 11 January/);
  const notice = w.outbox({ kind: "DELAY_NOTICE", toRole: "CLIENT" });
  assert.equal(notice.length, 1);
  assert.match(notice[0].body, /will now be ready by Monday 11 January/);
  assert.doesNotMatch(notice[0].body, /expert|freelancer|late|silent|—|–/i);
  assert.equal(result.clientNotice.status, "SENT");
  assert.ok(w.runLogs().some((log) => log.kind === "MANUAL" && log.trigger === `decision:move_date:${late.id}`));
});

test("move the date: Sunday, past days, closed decisions, other managers and unknown buttons are refused", async () => {
  const { w } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  await rejects(w.engine.escalationAction(late.id, { action: "move_date", date: "2027-01-10" }, { userId: PM }), 400, /working day/);
  await rejects(w.engine.escalationAction(late.id, { action: "move_date", date: "2027-01-02" }, { userId: PM }), 400, /today or a later day/);
  await rejects(w.engine.escalationAction(late.id, { action: "move_date" }, { userId: PM }), 400, /pick the new date/);
  await rejects(w.engine.escalationAction(late.id, { action: "fly_away" }, { userId: PM }), 400, /not known/);
  await rejects(w.engine.escalationAction(late.id, { action: "approve_round" }, { userId: PM }), 400, /not offered/);
  await rejects(w.engine.escalationAction(late.id, { action: "move_date", date: "2027-01-11" }, { userId: "other_pm" }), 403);
  await rejects(w.engine.escalationAction("missing", { action: "close" }, { userId: PM }), 404);
  await w.engine.escalationAction(late.id, { action: "move_date", date: "2027-01-11", tellClient: false }, { userId: PM });
  assert.equal(w.outbox({ kind: "DELAY_NOTICE" }).length, 0, "tellClient false: no note");
  await rejects(w.engine.escalationAction(late.id, { action: "close" }, { userId: PM }), 409);
});

test("tell the client: a fixed, blame-free note even in draft mode; the decision stays open unless asked", async () => {
  const { w } = await lateWorld({ clientMessageMode: "DRAFT" });
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  const result = await w.engine.escalationAction(late.id, { action: "tell_client" }, { userId: PM });
  assert.equal(result.closed, false);
  const [note] = w.outbox({ kind: "DELAY_NOTICE" });
  assert.equal(note.status, "SENT", "a person pressed the button: the draft goes out");
  assert.match(note.body, /we're on it/i);
  assert.doesNotMatch(note.body, /expert|freelancer|late|silent/i);
  let row = w.escalations().find((item) => item.id === late.id);
  assert.equal(row.status, "OPEN");
  assert.equal(row.pmDecision, "tell_client");

  const again = await w.engine.escalationAction(late.id, { action: "tell_client", close: true }, { userId: PM });
  assert.equal(again.closed, true);
  assert.equal(again.message.duplicate, true, "same day: not sent twice");
  row = w.escalations().find((item) => item.id === late.id);
  assert.equal(row.status, "RESOLVED");
});

test("message the expert: a firm reminder to the expert", async () => {
  const { w } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  await w.engine.escalationAction(late.id, { action: "message_expert" }, { userId: PM });
  const reminder = w.outbox({ kind: "REMINDER", toRole: "FREELANCER" }).find((row) => String(row.dedupeKey).startsWith(`decision:${late.id}`));
  assert.ok(reminder);
  assert.match(reminder.body, /^Hi Arjun, we have not heard from you about the Bloom Bakery website since /);
});

test("reply to the client: plain words go out; a price goes to the chat as the project manager", async () => {
  const { w } = await lateWorld();
  const money = await w.addDecision({ type: "MONEY", title: "Client asked about money" });
  await rejects(w.engine.escalationAction(money.id, { action: "reply_client", text: "Call me on 98765 43210" }, { userId: PM }), 400, /phone numbers/);
  const plain = await w.engine.escalationAction(money.id, { action: "reply_client", text: "Thanks for asking. I will check and reply today.", close: false }, { userId: PM });
  assert.equal(plain.closed, false);
  const [reply] = w.outbox({ kind: "PM_REPLY" });
  assert.equal(reply.toRole, "CLIENT");
  assert.equal(reply.body, "Thanks for asking. I will check and reply today.");

  const priced = await w.engine.escalationAction(money.id, { action: "reply_client", text: "The extra page costs Rs 5,000. Shall we go ahead?" }, { userId: PM });
  assert.equal(priced.closed, true);
  const row = w.escalations().find((item) => item.id === money.id);
  assert.equal(row.status, "RESOLVED");
  assert.match(row.pmInstruction, /Sent to the client: "The extra page costs Rs 5,000/);
  // Today the outbox safety check stops a price to a client, so it is posted in the chat as the manager.
  // Once the messenger lets PM_REPLY carry money (WS-A, MONEY_OK_KINDS) it goes out as a normal message.
  if (priced.message.via === "chat") {
    const posted = w.chatMessages().find((message) => message.content.includes("Rs 5,000"));
    assert.equal(posted.senderRole, "PROJECT_MANAGER");
    assert.equal(posted.senderId, PM);
  } else {
    assert.equal(priced.message.status, "SENT");
  }
});

test("call the expert: shows the number, keeps the decision open, logs only a masked number", async () => {
  const { w } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  const result = await w.engine.escalationAction(late.id, { action: "call_expert" }, { userId: PM });
  assert.equal(result.phone, "+919000000002");
  assert.equal(result.tel, "tel:+919000000002");
  assert.equal(result.closed, false);
  assert.equal(w.escalations().find((item) => item.id === late.id).pmDecision, "call_expert");
  const logs = JSON.stringify(w.runLogs());
  assert.ok(logs.includes("91********02"));
  assert.ok(!logs.includes("919000000002"), "the full number is never logged");

  w.state.brain = { settings: { showCallExpert: false } };
  await rejects(w.engine.escalationAction(late.id, { action: "call_expert" }, { userId: PM }), 400, /not offered/);
});

test("replace the expert and refund open the project page windows; take over stops the AI", async () => {
  const { w } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  const replace = await w.engine.escalationAction(late.id, { action: "replace_expert" }, { userId: PM });
  assert.equal(replace.link, "/project-manager/projects/sandbox_project?changeExpert=1");
  const asAdmin = await w.engine.escalationAction(late.id, { action: "replace_expert" }, { userId: "admin_1", isAdmin: true });
  assert.equal(asAdmin.link, "/admin/projects/sandbox_project?changeExpert=1");
  const refund = await w.addDecision({ type: "REFUND_REQUEST" });
  assert.equal((await w.engine.escalationAction(refund.id, { action: "refund" }, { userId: PM })).link, "/project-manager/projects/sandbox_project?refund=1");
  assert.equal(w.escalations().find((item) => item.id === refund.id).status, "OPEN");

  const taken = await w.engine.escalationAction(late.id, { action: "take_over", note: "I will call them." }, { userId: PM });
  assert.equal(taken.takenOver, true);
  assert.equal(w.aiProject().takeoverById, PM);
  const row = w.escalations().find((item) => item.id === late.id);
  assert.equal(row.status, "RESOLVED");
  assert.equal(row.pmDecision, "take_over");
  assert.equal(row.pmInstruction, "I will call them.");

  // Taken over: the AI sends nothing, so a button's message is posted in the chat as the manager.
  const other = await w.addDecision({ type: "CLIENT_SILENT" });
  const reminded = await w.engine.escalationAction(other.id, { action: "remind_client" }, { userId: PM });
  assert.equal(reminded.message.via, "chat");
  assert.ok(w.chatMessages().some((message) => message.senderRole === "PROJECT_MANAGER" && /reminder/i.test(message.content)));
});

test("close and confirm go through the existing resolve flow and keep the button name", async () => {
  const { w } = await lateWorld();
  const other = await w.addDecision({ type: "OTHER" });
  const result = await w.engine.escalationAction(other.id, { action: "close", note: "Handled on a call." }, { userId: PM });
  assert.equal(result.closed, true);
  const row = w.escalations().find((item) => item.id === other.id);
  assert.equal(row.status, "RESOLVED");
  assert.equal(row.pmDecision, "close");
  assert.equal(row.pmInstruction, "Handled on a call.");
});

// ---------------------------------------------------------------------------------------------
// Bulk close
// ---------------------------------------------------------------------------------------------

test("bulk close: closes many at once, never a part waiting for Confirm, only for the project's manager", async () => {
  const { w } = await lateWorld();
  const a = await w.addDecision({ type: "WORK_SLIPPING" });
  const b = await w.addDecision({ type: "FREELANCER_SILENT" });
  const ready = await w.addDecision({ type: "PHASE_READY" });
  const closed = await w.addDecision({ type: "OTHER", status: "RESOLVED" });

  const denied = await w.engine.bulkResolveEscalations([a.id, b.id], { userId: "other_pm" });
  assert.deepEqual(denied.closed, []);
  assert.deepEqual(denied.skipped.map((item) => item.reason), ["not_allowed", "not_allowed"]);

  const result = await w.engine.bulkResolveEscalations([a.id, b.id, ready.id, closed.id, "missing", a.id], { userId: PM, note: "Old alerts." });
  assert.deepEqual(result.closed.sort(), [a.id, b.id].sort());
  const reasons = Object.fromEntries(result.skipped.map((item) => [item.id, item.reason]));
  assert.equal(reasons[ready.id], "needs_confirm");
  assert.equal(reasons[closed.id], "already_closed");
  assert.equal(reasons.missing, "not_found");
  for (const id of [a.id, b.id]) {
    const row = w.escalations().find((item) => item.id === id);
    assert.equal(row.status, "RESOLVED");
    assert.equal(row.pmDecision, "bulk_close");
    assert.equal(row.pmInstruction, "Old alerts.");
    assert.equal(row.resolvedById, PM);
  }
  assert.equal(w.escalations().find((item) => item.id === ready.id).status, "OPEN");
  const log = w.runLogs().find((item) => item.trigger === `bulk_close:${PM}`);
  assert.ok(log);
  assert.equal(log.changes.length, 2);
});

// ---------------------------------------------------------------------------------------------
// A date moved by hand
// ---------------------------------------------------------------------------------------------

test("a part's date moved later tells the client by default; the manager's tick and Rules decide", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const [phase] = w.phases();
  const result = await w.engine.editPhase(w.aiProjectId, phase.id, { dueDate: "2027-04-05" }, { userId: PM });
  assert.ok(result.clientNotice);
  let notes = w.outbox({ kind: "DELAY_NOTICE" });
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /^Hi Priya, a quick update on your website: the "[^"]+" part will now be ready by Monday 5 April\./);

  await w.engine.editPhase(w.aiProjectId, phase.id, { dueDate: "2027-04-06" }, { userId: PM, tellClient: false });
  await w.engine.editPhase(w.aiProjectId, phase.id, { dueDate: "2027-04-01" }, { userId: PM }); // earlier: nothing
  assert.equal(w.outbox({ kind: "DELAY_NOTICE" }).length, 1);

  w.state.brain = { settings: { tellClientWhenDateMoves: false } };
  await w.engine.editPhase(w.aiProjectId, phase.id, { dueDate: "2027-04-07" }, { userId: PM });
  assert.equal(w.outbox({ kind: "DELAY_NOTICE" }).length, 1, "Rules off: no note without a tick");
  await w.engine.editPhase(w.aiProjectId, phase.id, { dueDate: "2027-04-08", tellClient: true }, { userId: PM });
  notes = w.outbox({ kind: "DELAY_NOTICE" });
  assert.equal(notes.length, 2, "the manager's tick wins over Rules");
});

test("a task's date moved later tells the client only when the manager ticks it", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const [task] = w.activeTasks();
  const quiet = await w.engine.editTask(w.aiProjectId, task.id, { dueDate: "2027-04-05" }, { userId: PM });
  assert.equal(quiet.clientNotice, undefined);
  assert.equal(w.outbox({ kind: "DELAY_NOTICE" }).length, 0);
  await w.engine.editTask(w.aiProjectId, task.id, { dueDate: "2027-04-06" }, { userId: PM, tellClient: true });
  const [note] = w.outbox({ kind: "DELAY_NOTICE" });
  assert.ok(note);
  assert.match(note.body, new RegExp(`"${task.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" will now be ready by Tuesday 6 April`));
  assert.equal(w.tasks().find((row) => row.id === task.id).title, task.title, "the edit itself is unchanged");
});

// ---------------------------------------------------------------------------------------------
// Catalog for the page
// ---------------------------------------------------------------------------------------------

test("catalog: labels, previews of the fixed texts and the buttons per kind follow Rules", async () => {
  const w = await makeDecisionWorld();
  const catalog = await w.engine.decisionActions();
  assert.equal(catalog.actions.move_date.input, "date");
  assert.match(catalog.actions.move_date.preview, /\[the new date\]/);
  assert.match(catalog.actions.tell_client.preview, /we're on it/i);
  assert.ok(catalog.actions.remind_client.previews.CLIENT_SILENT);
  assert.ok(catalog.byType.WORK_SLIPPING.includes("call_expert"));
  assert.ok(catalog.byType.PAYMENT_OVERDUE.includes("remind_client"));
  assert.deepEqual(catalog.fallback, ["close"]);
  assert.equal(catalog.rules.tellClientWhenDateMoves, true);

  w.state.brain = { settings: { showCallExpert: false, showRefund: false, tellClientWhenDateMoves: false } };
  const tuned = await w.engine.decisionActions();
  assert.ok(!tuned.byType.WORK_SLIPPING.includes("call_expert"));
  assert.ok(!tuned.byType.MONEY.includes("refund"));
  assert.equal(tuned.rules.tellClientWhenDateMoves, false);
});

// ---------------------------------------------------------------------------------------------
// Silent expert
// ---------------------------------------------------------------------------------------------

test("silent expert: the evening alert closes itself when the expert writes", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at("2027-01-05", 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  w.setTime(at("2027-01-05", 19));
  await w.engine.sweep();
  const [alert] = w.open("FREELANCER_SILENT");
  assert.ok(alert, "alert the same evening");
  assert.match(alert.dedupeKey, /^expert-silent:/);

  w.setTime(at("2027-01-05", 19, 30));
  const message = await w.world.chatMessage.create({
    data: { conversationId: w.people.conversation.id, senderId: w.people.expert.id, senderName: "Arjun Mehta", senderRole: "FREELANCER", role: "user", content: "Sorry, was travelling. Working on it now.", createdAt: w.now() },
  });
  await w.engine.handleEvent(w.aiProjectId, { type: "chat_message", messageId: message.id });
  w.setTime(at("2027-01-05", 19, 45));
  await w.engine.sweep();
  const row = w.escalations().find((item) => item.id === alert.id);
  assert.equal(row.status, "RESOLVED");
  assert.equal(row.pmInstruction, "The expert replied.");
});

test("language: a Hinglish client gets the built-in Hinglish note when Rules language is auto, unless Messages reword it", async () => {
  const { w } = await lateWorld();
  await w.engine.sweep();
  const [late] = w.open("WORK_SLIPPING");
  const aiProject = w.aiProject();
  aiProject.settings = { ...aiProject.settings, languages: { CLIENT: "hinglish" } };
  w.state.brain = { settings: { language: "auto" } };
  await w.engine.escalationAction(late.id, { action: "tell_client" }, { userId: PM });
  const [note] = w.outbox({ kind: "DELAY_NOTICE" });
  assert.match(note.body, /^Hi Priya, hum is par kaam kar rahe hain/);

  w.setTime(at("2027-01-08", 12));
  w.state.brain = { settings: { language: "auto" }, messages: { "delay.handling": "Hello {name}, our team is looking into it." } };
  await w.engine.escalationAction(late.id, { action: "tell_client" }, { userId: PM });
  const notes = w.outbox({ kind: "DELAY_NOTICE" });
  assert.equal(notes.length, 2);
  assert.equal(notes[1].body, "Hello Priya, our team is looking into it.");
});

test("set new end date: saved and run-logged, the client is told only when asked", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const delayNotes = () => w.world.aiPmOutbox.rows.filter((row) => row.kind === "DELAY_NOTICE");

  const quietly = await w.engine.setEndDate(w.aiProjectId, { date: "2027-03-01", userId: PM });
  assert.equal(quietly.endDate, "2027-03-01");
  assert.equal(quietly.clientNotice, undefined);
  assert.equal(istDateKey(w.world.aiPmProject.rows[0].endDate), "2027-03-01");
  assert.equal(delayNotes().length, 0);
  assert.ok(w.world.aiPmRunLog.rows.some((row) => (row.changes || []).some((change) => change.action === "set_end_date" && change.by === PM)));

  const told = await w.engine.setEndDate(w.aiProjectId, { date: "2027-03-08", tellClient: true, userId: PM });
  assert.ok(told.clientNotice.words);
  assert.equal(delayNotes().length, 1);
  assert.match(delayNotes()[0].body, /the whole project will now be ready by Monday 8 March/);
  assert.equal((await w.engine.setEndDate(w.aiProjectId, { date: "2027-03-08", tellClient: true, userId: PM })).unchanged, true);
  await rejects(w.engine.setEndDate(w.aiProjectId, { date: "2027-03-07", userId: PM }), 400, /working day/);
});
