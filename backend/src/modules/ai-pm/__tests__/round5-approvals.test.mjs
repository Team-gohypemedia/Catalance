// Round 5 (P1): one approval per part, "I have sent everything" is never an approval, the fixed and locked
// approval line, the handover switch and the logins line, one clear morning message, the client's own words
// in change tasks.
//
// The sandbox database (brain/sandbox-world.js), the website SOP, a made-up Razorpay behind the real link
// service (brain/sandbox-payments.js), the real chat reader without AI (fixed rules; a test may force a tag)
// and a messenger that follows the WS-A contract. No database, no network, no AI.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/round5-approvals.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader, isApprovalText } from "../chat-reader.js";
import { saysSent } from "../client-inputs.js";
import { buildPlan, createPlanStore } from "../plan-builder.js";
import { createSopLibrary, getDefaultSops } from "../sop-library.js";
import { atIst } from "../clock.js";
import { checkOutgoing } from "../guard.js";
import { FIXED_TEXT_KINDS, MONEY_OK_KINDS, __testables as messengerTestables } from "../messenger.js";
import { createSandboxPrisma, seedSandboxProject } from "../brain/sandbox-world.js";
import { createSandboxPayments, preparePaymentPlan, SANDBOX_REVIEWS_URL } from "../brain/sandbox-payments.js";
import { validateContent } from "../brain/content.js";
import { isMessageLocked } from "../brain/messages.js";
import { resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { changeTaskTitle } from "../client-replies.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const WEEK = { mon: "2027-01-04", tue: "2027-01-05", wed: "2027-01-06", thu: "2027-01-07" };
const PART_DONE = (part) => [1, 2, 3, 4].map((n) => `${n} done https://example.com/bloom/part${part}-task${n}`).join("\n");
const REPLY_LINE = "Reply APPROVED, or tell us what to change.";
const EARLY = "Noted. You will get one approval for the whole part when it is ready.";

/** `forceTag(content)` → a tag type the reader must give this message (to test the engine's own rules). */
const makeWorld = async ({ rules = {}, clientMode = "DRAFT", forceTag = () => null } = {}) => {
  let current = atIst(WEEK.mon, 9, 55);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  // Every step is the expert's (approvals and payments are what is tested here, not task routing).
  const customSop = {
    phases: website.phases.map((phase) => ({ id: String(phase.id), name: phase.name })),
    tasks: website.phases.flatMap((phase) => phase.steps.map((step) => ({ id: String(step.id), title: step.title, phase: String(phase.id), assignedRole: "FREELANCER" }))),
  };
  const people = await seedSandboxProject(world, { title: "Bloom Bakery website", serviceKey: "website", serviceName: "Website", description: "A website", deliverables: ["Home"], customSop, hiredAt: atIst(WEEK.mon, 9, 0) });
  await preparePaymentPlan(world, { projectId: people.project.id, proposalId: people.proposal.id, serviceKey: "website", serviceName: "Website" });
  const payments = createSandboxPayments({ world, now, projectId: people.project.id });

  const messenger = {
    enqueue: async (aiProject, { kind, toRole, toUserId, subject, body, channels, dedupeKey }) => {
      const fresh = await world.aiPmProject.findUnique({ where: { id: aiProject.id } });
      if (fresh.status === "PAUSED" || fresh.status === "STOPPED") return { skipped: "paused" };
      if (fresh.takeoverById) return { skipped: "takeover" };
      if (dedupeKey) {
        const dup = await world.aiPmOutbox.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey } });
        if (dup) return { outbox: dup, status: dup.status, duplicate: true };
      }
      const check = toRole === "PM" ? { ok: true, reasons: [] } : checkOutgoing(`${subject || ""}\n${body}`, { role: toRole, allowMoney: MONEY_OK_KINDS.has(kind) });
      const draft = !FIXED_TEXT_KINDS.has(kind) && ((toRole === "CLIENT" && fresh.clientMessageMode === "DRAFT") || (toRole === "FREELANCER" && fresh.freelancerMessageMode === "DRAFT"));
      const status = !check.ok ? "BLOCKED" : draft ? "DRAFT" : "SENT";
      const row = await world.aiPmOutbox.create({ data: { aiProjectId: aiProject.id, kind, toRole, toUserId, subject, body, channels: channels || [], dedupeKey, status, sentAt: status === "SENT" ? now() : null, error: check.ok ? null : check.reasons.join(", ") } });
      return { outbox: row, status, ...(check.ok ? {} : { reasons: check.reasons }) };
    },
    sendDraft: async () => ({ ok: false }),
    discard: async () => ({ ok: false }),
    flushDue: async () => ({ sent: 0 }),
  };

  const reader = createChatReader({ prisma: world, llm: null, logger: quiet });
  const chatReader = {
    ...reader,
    tagMessages: async (aiProject, messages, options) => {
      const tags = (await reader.tagMessages(aiProject, messages, options)) || [];
      return tags.map((tag) => {
        const message = messages.find((item) => item.id === tag?.messageId);
        const forced = message ? forceTag(String(message.content || "")) : null;
        return forced ? { ...tag, type: forced, confidence: 0.95 } : tag;
      });
    },
  };

  const engine = createAiPmEngine({
    prisma: world,
    llm: null,
    now,
    logger: quiet,
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [website] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader,
    verifier: { verify: async () => ({ result: "VERIFIED", note: "checked (test)", checkedAt: now() }) },
    composer: createComposer({ llm: null, logger: quiet }),
    messenger,
    notifyUser: async () => null,
    debounceMs: 0,
    payments: payments.service,
    getReviewsUrl: async () => SANDBOX_REVIEWS_URL,
    getBrain: async () => ({ settings: rules }),
  });

  let aiProjectId = null;
  const at = (dayKey, hour, minute = 0) => {
    current = atIst(dayKey, hour, minute);
  };
  const later = (minutes = 10) => {
    current = new Date(current.getTime() + minutes * 60 * 1000);
  };
  const say = async (who, content) => {
    later();
    const person = who === "client" ? people.client : people.expert;
    const message = await world.chatMessage.create({ data: { conversationId: people.conversation.id, senderId: person.id, senderName: person.fullName, senderRole: who === "client" ? "CLIENT" : "FREELANCER", role: "user", content, createdAt: now() } });
    return engine.handleEvent(aiProjectId, { type: "chat_message", messageId: message.id });
  };
  const w = {
    world,
    engine,
    people,
    payments,
    at,
    later,
    say,
    get id() {
      return aiProjectId;
    },
    start: async () => {
      at(WEEK.mon, 10);
      aiProjectId = (await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode: clientMode })).aiProjectId;
      await say("client", "I have sent the logo, photos, page text and hosting access.");
      return aiProjectId;
    },
    daily: async (dayKey) => {
      at(dayKey, 10);
      return engine.runDaily(aiProjectId, { trigger: "test" });
    },
    pay: async () => {
      later();
      return payments.pay(engine, aiProjectId);
    },
    phases: () => world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).sort((a, b) => a.order - b.order),
    tasksOf: (phase) => world.aiPmTask.rows.filter((row) => row.phaseId === phase.id).sort((a, b) => a.order - b.order),
    outbox: (filter = {}) => world.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && Object.entries(filter).every(([key, value]) => row[key] === value)),
    aiProject: () => world.aiPmProject.rows.find((row) => row.id === aiProjectId),
  };
  return w;
};

const firstListedTask = (w) => {
  const list = w.outbox({ kind: "DAILY_TASKS" }).at(-1);
  const title = /\n1\. (?:Carried over: )?([^(\n]+?)(?: \(by [^)]*\))?\.\n/i.exec(list?.body || "")?.[1] || "";
  return w.world.aiPmTask.rows.find((row) => row.aiProjectId === w.id && row.title.toLowerCase() === title.trim().toLowerCase());
};

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------
test("Rules: Client approves once for each part, the morning message has every part, no handover offer (defaults, checked)", () => {
  const rules = resolveAiPmSettings(null);
  assert.equal(rules.clientApproves, "per_phase");
  assert.deepEqual(rules.morningIncludes, ["INPUTS", "PAYMENT", "PROGRESS"]);
  assert.equal(rules.handoverOffer, false);
  assert.deepEqual(validateAiPmSettings({ clientApproves: "per_task", morningIncludes: ["payment"], handoverOffer: true }).stored, { clientApproves: "per_task", morningIncludes: ["PAYMENT"], handoverOffer: true });
  assert.ok(validateAiPmSettings({ clientApproves: "sometimes" }).errors.length);
  assert.ok(validateAiPmSettings({ morningIncludes: [] }).errors.length, "at least one part");
});

// ---------------------------------------------------------------------------------------------
// One approval per part
// ---------------------------------------------------------------------------------------------
test("once for each part: one message with every link and one Approve; it completes the part, sends the 40% link, and ends with the handover", async () => {
  const w = await makeWorld();
  await w.start();
  await w.daily(WEEK.tue);
  await w.say("expert", PART_DONE(1));
  const asks = w.outbox({ kind: "APPROVAL_REQUEST" });
  assert.equal(asks.length, 1, "one ask for the whole part, none for each task");
  // Every checked piece with its own link (steps the client provided have no link of their own).
  assert.match(asks[0].body, /Please look at each piece here:\n1\. [^\n]+: https:\/\/example\.com\/bloom\/part1-task\d\n2\. [^\n]+: https:\/\/example\.com\/bloom\/part1-task\d\n/);
  const links = asks[0].body.match(/https:\/\/\S+/g);
  assert.equal(new Set(links).size, links.length, "each link once");
  assert.ok(links.every((link) => /part1-task\d$/.test(link)), links.join(" "));
  assert.ok(links.length >= 2);
  assert.ok(asks[0].body.endsWith(`\n${REPLY_LINE}`), asks[0].body);
  assert.equal(w.phases()[0].status, "AWAITING_APPROVAL");

  await w.say("client", "APPROVED");
  assert.equal(w.phases()[0].status, "APPROVED");
  assert.ok(w.tasksOf(w.phases()[0]).every((task) => task.status === "COMPLETED"), "the whole part's tasks are done");

  await w.say("expert", PART_DONE(2));
  assert.equal(w.outbox({ kind: "APPROVAL_REQUEST" }).length, 2);
  await w.say("client", "approved");
  assert.equal(w.phases()[1].status, "APPROVED");
  const [link] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.ok(link, "the payment link after the part");
  assert.equal(link.status, "SENT");
  assert.match(link.body, /https?:\/\//);

  await w.pay();
  await w.say("expert", PART_DONE(3));
  await w.say("client", "Approved, thank you");
  await w.pay();
  await w.say("expert", PART_DONE(4));
  await w.say("client", "APPROVED");
  const [handover] = w.outbox({ kind: "HANDOVER", toRole: "CLIENT" });
  assert.ok(handover, "the handover goes out");
  assert.match(handover.body, /Your final files and links:/);
  assert.match(handover.body, /A short guide:/);
  assert.match(handover.body, /Your logins and access are shared with you in the project chat on Catalance\. For your safety they are never sent on WhatsApp or email\./);
  assert.ok(handover.body.includes(SANDBOX_REVIEWS_URL));
  assert.doesNotMatch(handover.body, /Need help with/, "no offer of another service by default");
  assert.doesNotMatch(handover.body, /password\s*[:=]/i);
  assert.equal(w.aiProject().status, "DELIVERED");
});

test("once for each part: an approval before the part is ready gets one fixed reply and changes nothing; the button too", async () => {
  const w = await makeWorld();
  await w.start();
  await w.daily(WEEK.tue);
  const task = firstListedTask(w);
  assert.ok(task, "the first task of the morning list");
  await w.say("expert", "1 done https://example.com/bloom/one");
  assert.equal(w.world.aiPmTask.rows.find((row) => row.id === task.id).status, "VERIFIED");
  assert.equal(w.outbox({ kind: "APPROVAL_REQUEST" }).length, 0, "no ask for one task");

  await w.say("client", "approved");
  const replies = w.outbox({ kind: "HOLDING", toRole: "CLIENT" }).filter((row) => row.body === EARLY);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].status, "SENT", "a fixed text, sent even when client messages are drafts");
  assert.equal(w.world.aiPmTask.rows.find((row) => row.id === task.id).status, "VERIFIED", "the task is not completed alone");
  assert.equal(w.phases()[0].status, "IN_PROGRESS");

  await w.say("client", "yes approved");
  assert.equal(w.outbox({ kind: "HOLDING", toRole: "CLIENT" }).filter((row) => row.body === EARLY).length, 1, "said once a day");

  const pressed = await w.engine.handleEvent(w.id, { type: "client_approval", taskId: task.id, userId: w.people.client.id });
  assert.equal(pressed.approved, false);
  assert.equal(pressed.reason, "phase_not_ready");
  assert.equal(pressed.message, EARLY);
  assert.equal(w.world.aiPmTask.rows.find((row) => row.id === task.id).status, "VERIFIED");

  const record = await w.engine.getRecord(w.id, { audience: "CLIENT" });
  assert.deepEqual(record.pendingApprovals, [], "no Approve button for one task");
  const shown = record.phases.flatMap((phase) => phase.tasks).find((item) => item.id === task.id);
  assert.equal(shown.status, "Finished, you check it with the whole part");
});

test("each task (Rules): today's behaviour, one ask per task and the client's approval completes it", async () => {
  const w = await makeWorld({ rules: { clientApproves: "per_task" } });
  await w.start();
  await w.daily(WEEK.tue);
  const task = firstListedTask(w);
  await w.say("expert", "1 done https://example.com/bloom/one");
  const asks = w.outbox({ kind: "APPROVAL_REQUEST" });
  assert.equal(asks.length, 1);
  assert.match(asks[0].body, /Please look at it here: https:\/\/example\.com\/bloom\/one\nReply APPROVED, or tell us what to change\.$/);
  await w.say("client", "looks good, approved");
  assert.equal(w.world.aiPmTask.rows.find((row) => row.id === task.id).status, "COMPLETED");
  assert.equal(w.outbox({ kind: "HOLDING", toRole: "CLIENT" }).filter((row) => row.body === EARLY).length, 0);
});

// ---------------------------------------------------------------------------------------------
// "I have sent everything" is never an approval
// ---------------------------------------------------------------------------------------------
test("'I have sent everything' is never an approval, even when the reader says so; 'Sent, looks good, approved' still is", async () => {
  assert.equal(saysSent({ content: "I have sent everything" }), true);
  assert.equal(isApprovalText("I have sent everything"), false);
  assert.equal(isApprovalText("Sent, looks good, approved"), true);
  assert.equal(isApprovalText("[via WhatsApp] APPROVED"), true);

  const w = await makeWorld({ forceTag: (content) => (/sent|approved/i.test(content) && !/logo, photos/.test(content) ? "APPROVAL" : null) });
  await w.start();
  await w.daily(WEEK.tue);
  await w.say("expert", PART_DONE(1));
  assert.equal(w.phases()[0].status, "AWAITING_APPROVAL");
  await w.say("client", "I have sent everything");
  assert.equal(w.phases()[0].status, "AWAITING_APPROVAL", "not approved");
  await w.say("client", "Sent, looks good, approved");
  assert.equal(w.phases()[0].status, "APPROVED");
});

// ---------------------------------------------------------------------------------------------
// The handover switch
// ---------------------------------------------------------------------------------------------
test("handover: Rules 'Offer another service at handover' on adds the offer", async () => {
  const w = await makeWorld({ rules: { handoverOffer: true } });
  await w.start();
  await w.daily(WEEK.tue);
  for (const part of [1, 2, 3, 4]) {
    await w.say("expert", PART_DONE(part));
    await w.say("client", "APPROVED");
    if (part >= 2 && part <= 3) await w.pay();
  }
  const [handover] = w.outbox({ kind: "HANDOVER", toRole: "CLIENT" });
  assert.ok(handover);
  assert.match(handover.body, /Need help with SEO for your new website next\?/);
  assert.match(handover.body, /Your logins and access are shared with you in the project chat/);
});

// ---------------------------------------------------------------------------------------------
// One clear morning message
// ---------------------------------------------------------------------------------------------
const toUnpaidLink = async (w) => {
  await w.start();
  await w.daily(WEEK.tue);
  await w.say("expert", PART_DONE(1));
  await w.say("client", "APPROVED");
  await w.say("expert", PART_DONE(2));
  await w.say("client", "APPROVED");
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 1);
};

test("morning: the payment reminder and the work update are one message, the pay link first; counters and keys kept", async () => {
  const w = await makeWorld({ clientMode: "AUTO" });
  await toUnpaidLink(w);
  await w.daily(WEEK.wed);
  const today = w.outbox({ toRole: "CLIENT" }).filter((row) => new Date(row.createdAt) >= atIst(WEEK.wed, 9));
  const morning = today.filter((row) => ["PAYMENT_REMINDER", "PROGRESS", "INPUT_REQUEST", "INPUT_CHASE"].includes(row.kind));
  assert.equal(morning.length, 1, JSON.stringify(morning.map((row) => [row.kind, row.dedupeKey])));
  const [one] = morning;
  assert.equal(one.kind, "PAYMENT_REMINDER", "the first part's kind: a fixed money text");
  assert.equal(one.dedupeKey, `morning:${WEEK.wed}`);
  assert.equal(one.status, "SENT");
  const [payPart, ...rest] = one.body.split("\n\n");
  assert.match(payPart, /https?:\/\//, "the payment part, with its link, comes first");
  assert.ok(rest.join("\n\n").startsWith("Hi Priya, today's update"), one.body);
  const reminders = w.aiProject().settings.payments.reminders;
  assert.equal(Object.values(reminders).flat().length, 1, "the reminder is counted once");
  // A second run of the same day sends nothing again.
  await w.engine.runDaily(w.id, { trigger: "test", force: true });
  assert.equal(w.outbox({ toRole: "CLIENT" }).filter((row) => new Date(row.createdAt) >= atIst(WEEK.wed, 9) && ["PAYMENT_REMINDER", "PROGRESS"].includes(row.kind)).length, 1);
});

test("morning in draft mode: the payment reminder still goes out at once; the work update waits as its own draft", async () => {
  const w = await makeWorld({ clientMode: "DRAFT" });
  await toUnpaidLink(w);
  await w.daily(WEEK.wed);
  const today = (kind) => w.outbox({ toRole: "CLIENT", kind }).filter((row) => new Date(row.createdAt) >= atIst(WEEK.wed, 9));
  const [reminder] = today("PAYMENT_REMINDER");
  assert.ok(reminder);
  assert.equal(reminder.status, "SENT");
  assert.match(reminder.dedupeKey, /^pay:remind:/, "alone: its own key, exactly as before");
  const [update] = today("PROGRESS");
  assert.ok(update);
  assert.equal(update.status, "DRAFT");
});

test("morning: only the ticked parts are merged (Rules), the rest goes on its own", async () => {
  const w = await makeWorld({ clientMode: "AUTO", rules: { morningIncludes: ["PROGRESS", "INPUTS"] } });
  await toUnpaidLink(w);
  await w.daily(WEEK.wed);
  const today = (kind) => w.outbox({ toRole: "CLIENT", kind }).filter((row) => new Date(row.createdAt) >= atIst(WEEK.wed, 9));
  assert.equal(today("PAYMENT_REMINDER").length, 1);
  assert.match(today("PAYMENT_REMINDER")[0].dedupeKey, /^pay:remind:/);
  assert.equal(today("PROGRESS").length, 1);
});

test("morning: no 'ready for your review' for work the client asked to change", async () => {
  const w = await makeWorld({ clientMode: "AUTO", rules: { clientApproves: "per_task" } });
  await w.start();
  await w.daily(WEEK.tue);
  await w.say("expert", "1 done https://example.com/bloom/one");
  await w.say("client", "Please change the sitemap: put the Gallery before the Menu page.");
  await w.daily(WEEK.wed);
  const update = w.outbox({ toRole: "CLIENT", kind: "PROGRESS" }).filter((row) => new Date(row.createdAt) >= atIst(WEEK.wed, 9));
  for (const row of update) assert.doesNotMatch(row.body, /ready for your review/i, row.body);
});

test("WhatsApp template text: a text that must be shortened keeps its links whole, the pay link first", () => {
  const { templateLine } = messengerTestables;
  const pay = "https://rzp.io/l/made-up-1";
  const long = `Hi Priya, please pay here: ${pay}\n\n${"Today's update on your website. ".repeat(20)}`;
  const line = templateLine(long, 480);
  assert.ok(line.length <= 480);
  assert.ok(line.includes(pay));
  const later = templateLine(`${"Today's update on your website. ".repeat(20)}\nPay here: ${pay}`, 480);
  assert.ok(later.startsWith(pay), later.slice(0, 60));
  assert.equal(templateLine("Short text https://a.example/x"), "Short text https://a.example/x");
});

// ---------------------------------------------------------------------------------------------
// The fixed approval line and Lock
// ---------------------------------------------------------------------------------------------
const recordingLlm = () => {
  const calls = [];
  return { calls, complete: async (request) => (calls.push(request), { content: JSON.stringify({ text: "Hello there, reworded by the AI." }) }) };
};

test("Lock: the approval line is locked by default; a message using a locked text is never reworded by the AI", async () => {
  assert.equal(isMessageLocked(null, "approval.reply"), true);
  assert.equal(isMessageLocked({ messageLocks: { "approval.reply": false } }, "approval.reply"), false);
  assert.equal(isMessageLocked({ messageLocks: { "daily.intro": true } }, "daily.intro"), true);
  const saved = validateContent({ messageLocks: { "daily.intro": true, "approval.reply": true, "no.such.key": true, "subject.daily": true, "progress.none": "yes" } }).value;
  assert.deepEqual(saved.messageLocks, { "daily.intro": true }, "only known keys that differ from the built-in lock");
  assert.equal("messageLocks" in validateContent({}).value, false);

  const project = { title: "Bloom Bakery website", serviceKey: "website" };
  const llm = recordingLlm();
  const composer = createComposer({ llm, logger: quiet });
  const ask = await composer.approvalRequest({ project, client: { fullName: "Priya" }, item: { name: "Home page", link: "https://example.com/home" } });
  assert.equal(llm.calls.length, 0, "never sent to the AI");
  assert.equal(ask.polished, false);
  assert.deepEqual(ask.trace.locked, ["approval.reply"]);
  assert.ok(ask.body.endsWith(REPLY_LINE));

  const unlocked = await composer.approvalRequest({ project, client: { fullName: "Priya" }, item: { name: "Home page", link: "https://example.com/home" }, brain: { messageLocks: { "approval.reply": false } } });
  assert.equal(llm.calls.length, 1, "unlocked: the AI may word it again");
  assert.equal(unlocked.trace.locked, undefined);

  const tasks = [{ title: "Fix the menu page" }];
  const freelancer = { fullName: "Arjun" };
  await composer.dailyTasks({ project, freelancer, tasks });
  const callsBefore = llm.calls.length;
  const locked = await composer.dailyTasks({ project, freelancer, tasks, brain: { messageLocks: { "daily.intro": true } } });
  assert.equal(llm.calls.length, callsBefore, "a locked sentence keeps the whole message as written");
  assert.deepEqual(locked.trace.locked, ["daily.intro"]);

  // A locked sentence the team reworded in English: Hindi readers get the built-in translation (no AI translation).
  const hindi = await composer.approvalRequest({ project, client: { fullName: "Priya" }, item: {}, language: "hi", brain: { messages: { "approval.reply": "Type APPROVED to approve." } } });
  assert.ok(hindi.body.endsWith("मंज़ूर हो तो APPROVED लिखें, या बताएं क्या बदलना है।"), hindi.body);
});

test("change tasks carry the client's own words, never the AI's retelling", () => {
  assert.equal(changeTaskTitle({ summary: "Client requests a bigger logo", content: "Make the logo bigger please" }), "Change: Make the logo bigger please");
  assert.equal(changeTaskTitle({ summary: "Client wants to make the logo bigger", content: "" }), "Change: Make the logo bigger");
});
