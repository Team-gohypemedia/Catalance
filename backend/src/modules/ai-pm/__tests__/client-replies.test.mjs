// WS-B1: replies to the client while a person decides, change requests, rework, multi-part questions
// and the "waiting on the client" reader contract. Fakes and the in-memory Test lab only: no database,
// no network, no real messages. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/client-replies.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  HOLD,
  applyChangeRoundSwitch,
  askableParts,
  carryFacts,
  changeConfirm,
  changeForExpert,
  changeHoldsPhase,
  changeHoldsTask,
  changeTaskTitle,
  countSameFeedback,
  countsAsRound,
  holdingReply,
  hoursText,
  linkedOriginalsOf,
  refundEscalation,
  rememberChange,
  retitleChange,
  ruleAnswerFor,
  splitMessageParts,
  takeCarriedFacts,
  wantsReply,
  withHeld,
} from "../client-replies.js";
import { createChatReader, isMoneyMessage, isRefundRequest, looksLikeRequest, parseStatusReply, waitingOnClientOf } from "../chat-reader.js";
import { checkOutgoing } from "../guard.js";
import { FIXED_TEXT_KINDS, MONEY_OK_KINDS, createMessenger } from "../messenger.js";
import { ESCALATION_TYPE, MAX_REVISION_ROUNDS, OUTBOX_KIND, RUN_KIND, TAG_TYPE } from "../constants.js";
import { DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings } from "../brain/settings.js";
import { aiPmMessageCatalog, validateMessages } from "../brain/messages.js";
import { SIMULATION_SCENARIOS, runAiPmSimulation } from "../brain/simulator.js";
import { createComposer } from "../composer.js";
import { createAiPmRouter } from "../router.js";
import { errorHandler } from "../../../middlewares/error-handler.js";
import { createFakePrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PROJECT = { title: "Bloom Bakery website" };
const DASH_RE = /\s[-–—]\s|—|–/;
const scenario = (id) => SIMULATION_SCENARIOS.find((item) => item.id === id);
const lastStep = (result) => result.steps[result.steps.length - 1];
const toClient = (step) => step.messages.filter((message) => message.to === "CLIENT");
const EXPERT_DONE = scenario("expert-finishes-task").steps[2].text;

// ------------------------------------------------------------------ settings, kinds, catalog

test("Rules and kinds: 2 change rounds by default, the WS-B1 fields, the new outbox kinds and decision type", () => {
  assert.equal(MAX_REVISION_ROUNDS, 2);
  // Round 4: "No limit" (0) by default, under a new key so a number saved before is not used.
  assert.equal(DEFAULT_AI_PM_SETTINGS.changeRoundsLimit, 0);
  assert.equal(DEFAULT_AI_PM_SETTINGS.holdingReplies, true);
  assert.equal(DEFAULT_AI_PM_SETTINGS.holdingReplyGapMinutes, 60);
  assert.equal(DEFAULT_AI_PM_SETTINGS.sendChangesRightAway, true);
  assert.equal(DEFAULT_AI_PM_SETTINGS.reworkRoundsBeforeAlert, 3);
  assert.equal(resolveAiPmSettings({ holdingReplyGapMinutes: 5 }).holdingReplyGapMinutes, 60, "below the minimum falls back");
  assert.equal(OUTBOX_KIND.HOLDING, "HOLDING");
  assert.equal(OUTBOX_KIND.CHANGE_CONFIRM, "CHANGE_CONFIRM");
  assert.equal(ESCALATION_TYPE.REFUND_REQUEST, "REFUND_REQUEST");
  for (const kind of ["HOLDING", "CHANGE_CONFIRM", "INPUT_REQUEST", "INPUT_CHASE", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "THANKS", "DELAY_NOTICE"]) {
    assert.ok(FIXED_TEXT_KINDS.has(kind), kind);
  }
  // PM_REPLY: a person wrote it (WS-C). Round 5 (P5): MONEY_ANSWER and EXTRA_WORK are fixed texts with amounts from code.
  // Round 8 (P1): POLICY_WARNING is a fixed text that names the payment apps it warns about (no amounts).
  assert.deepEqual([...MONEY_OK_KINDS].sort(), ["EXTRA_WORK", "HANDOVER", "HOLDING", "MONEY_ANSWER", "PAYMENT_REMINDER", "PAYMENT_REQUEST", "PM_REPLY", "POLICY_WARNING"]);
});

test("Messages: the hold.* and change.* texts are in the catalog, pass the safety check and have no dashes", () => {
  const catalog = aiPmMessageCatalog();
  const keys = ["hold.money", "hold.new_request", "hold.maybe_new", "hold.unknown", "hold.refund", "change.confirm", "change.rework_confirm", "change.over_limit", "change.expert_round", "change.expert_extra", "change.expert_rework", "change.expert_words"];
  for (const key of keys) {
    const entry = catalog.find((item) => item.key === key);
    assert.ok(entry, key);
    assert.ok(!DASH_RE.test(entry.text), `${key}: ${entry.text}`);
  }
  assert.equal(catalog.find((item) => item.key === "hold.money").group, "holding");
  assert.equal(catalog.find((item) => item.key === "change.confirm").group, "changes");
  // The team may reword a holding text and name payments; other client texts still may not.
  const ok = validateMessages({ "hold.money": "Thanks! Our team will reply about the payment soon ({hours})." });
  assert.deepEqual(ok.errors, []);
  const refused = validateMessages({ "hold.unknown": "Our team will reply about the payment soon." });
  assert.equal(refused.errors.length, 1);
});

test("guard allowMoney skips only the payment-word and amount rules (CONTRACT owner WS-D)", () => {
  assert.equal(checkOutgoing("Our team will reply about payments shortly.", { role: "CLIENT" }).ok, false);
  assert.equal(checkOutgoing("Our team will reply about payments shortly.", { role: "CLIENT", allowMoney: true }).ok, true);
  assert.equal(checkOutgoing("Your total is ₹25,000.", { role: "CLIENT" }).ok, false, "amounts are stopped without allowMoney");
  assert.equal(checkOutgoing("Your total is ₹25,000.", { role: "CLIENT", allowMoney: true }).ok, true, "payment texts name the amount computed by code");
  assert.equal(checkOutgoing("The expert payout is ₹10,000.", { role: "CLIENT", allowMoney: true }).ok, false, "payout words are still stopped");
  assert.equal(checkOutgoing("Our commission is 50%.", { role: "CLIENT", allowMoney: true }).ok, false, "commission words are still stopped");
  assert.equal(checkOutgoing("The password is hunter2", { role: "CLIENT", allowMoney: true }).ok, false, "secrets are still stopped");
});

test("messenger: fixed texts go out even in DRAFT mode; HOLDING may name payments, an ANSWER may not", async () => {
  const clock = new Date("2026-12-22T05:30:00Z"); // Tue 11:00 IST
  const prisma = createFakePrisma({ clock: () => clock });
  const { aiProject } = seedProject(prisma, { aiProject: { clientMessageMode: "DRAFT" } });
  const messenger = createMessenger({
    prisma,
    now: () => clock,
    logger: quietLogger,
    sendWhatsapp: async () => ({ ok: true, id: "wamid.1" }),
    sendEmail: async () => true,
    notifyUser: async () => null,
    emitChat: async () => null,
  });
  const hold = await messenger.enqueue(aiProject, { kind: "HOLDING", toRole: "CLIENT", body: "Good question. Our team will reply about payments shortly.", dedupeKey: "hold:m1" });
  assert.notEqual(hold.status, "DRAFT");
  assert.notEqual(hold.status, "BLOCKED");
  const confirm = await messenger.enqueue(aiProject, { kind: "CHANGE_CONFIRM", toRole: "CLIENT", body: "Noted. Your change was sent to the expert.", dedupeKey: "change-confirm:m2" });
  assert.notEqual(confirm.status, "DRAFT");
  const progress = await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Hi Meera, today's update.", dedupeKey: "progress:x" });
  assert.equal(progress.status, "DRAFT", "other client messages still wait for a person");
  const answer = await messenger.enqueue(aiProject, { kind: "ANSWER", toRole: "CLIENT", body: "Our team will reply about payments shortly.", dedupeKey: "answer:m3" });
  assert.equal(answer.status, "BLOCKED");
});

// ------------------------------------------------------------------ the fixed texts

test("holding replies: each kind, the hours from Rules, Hinglish and Hindi built in, safe for the client", () => {
  const rules = { workStartHour: 10, workEndHour: 19, maxRevisionRounds: 2 };
  assert.equal(hoursText(rules), "Mon to Sat, 10am to 7pm");
  assert.equal(hoursText(rules, "hinglish"), "Mon se Sat, 10am se 7pm");
  const money = holdingReply({ kind: HOLD.MONEY, project: PROJECT, rules });
  assert.equal(money.body, "Good question. Our team will reply about payments shortly (Mon to Sat, 10am to 7pm).");
  assert.equal(money.subject, "Bloom Bakery website: we got your message");
  assert.equal(money.polished, false);
  assert.equal(holdingReply({ kind: HOLD.NEW_REQUEST, project: PROJECT, rules }).body, "Good idea. This isn't in your current plan. Our team will share the price shortly.");
  assert.equal(holdingReply({ kind: HOLD.UNKNOWN, project: PROJECT, rules }).body, "Let me check with the team and get back to you today.");
  assert.match(holdingReply({ kind: HOLD.REFUND, project: PROJECT, rules }).body, /^Noted\. I've passed this to your Catalance project manager/);
  assert.match(holdingReply({ kind: HOLD.OVER_LIMIT, project: PROJECT, rules, max: 2 }).body, /already used its 2 included change rounds/);
  for (const language of ["en", "hinglish", "hi"]) {
    for (const kind of Object.values(HOLD)) {
      const reply = holdingReply({ kind, project: PROJECT, rules, language, max: 2 });
      assert.equal(reply.language, language);
      assert.ok(!/\{[a-z]+\}/i.test(reply.body), `${kind}/${language}: ${reply.body}`);
      assert.ok(!DASH_RE.test(reply.body), `${kind}/${language}: ${reply.body}`);
      assert.ok(checkOutgoing(reply.body, { role: "CLIENT", allowMoney: true }).ok, `${kind}/${language}: ${reply.body}`);
    }
  }
  assert.match(holdingReply({ kind: HOLD.MONEY, project: PROJECT, rules, language: "hinglish" }).body, /^Achha sawal hai\. Payment ke baare mein/);
  // The team's wording wins, in every language.
  const brain = { messages: { "hold.unknown": "Thanks, I'll ask the team and reply today." } };
  assert.equal(holdingReply({ kind: HOLD.UNKNOWN, project: PROJECT, rules, brain, language: "hinglish" }).body, "Thanks, I'll ask the team and reply today.");
  assert.deepEqual(holdingReply({ kind: HOLD.UNKNOWN, project: PROJECT, rules, brain }).trace.overrides, ["hold.unknown"]);
});

test("change confirmation and the expert's change: the client's words in quotes, money words never quoted", () => {
  const words = "[via WhatsApp] Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story.";
  const confirm = changeConfirm({ project: PROJECT, round: 1, max: 2, words });
  assert.equal(confirm.body, 'Noted. Your change was sent to the expert: "Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story". I\'ll share the new version with you when it is ready.');
  assert.equal(confirm.subject, "Bloom Bakery website: your change is noted");
  assert.match(changeConfirm({ project: PROJECT, words: "the menu is missing", rework: true }).body, /This is a fix, not a new change\./);
  assert.equal(checkOutgoing("Show the project price on the home page", { role: "CLIENT" }).ok, false);
  const priced = changeConfirm({ project: PROJECT, round: 1, max: 2, words: "Show the project price on the home page" });
  assert.ok(checkOutgoing(priced.body, { role: "CLIENT" }).ok, priced.body);
  assert.match(priced.body, /expert: as written in your message\./);
  assert.match(changeConfirm({ project: PROJECT, round: 1, max: 2, words: "menu badlo", language: "hinglish" }).body, /^Noted\. Aapka change expert ko bhej diya hai/);

  const expert = changeForExpert({ project: PROJECT, freelancer: { fullName: "Arjun Mehta" }, round: 1, max: 2, words, about: "Define website sitemap", number: 5 });
  assert.deepEqual(expert.body.split("\n"), [
    "Hi Arjun, the client asked for a change on the Bloom Bakery website. Please do it first.",
    'The client\'s words: "Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story"',
    "It is about: Define website sitemap.",
    'When it is ready, reply here with "5 done" and the link to the new version.',
  ]);
  assert.match(changeForExpert({ project: PROJECT, freelancer: { fullName: "Arjun" }, words: "x y", rework: true }).body, /This is rework, not a new change round\./);
  assert.match(changeForExpert({ project: PROJECT, freelancer: { fullName: "Arjun" }, words: "x y", extra: true }).body, /^Hi Arjun, Catalance approved an extra change/);
  const pay = changeForExpert({ project: PROJECT, freelancer: { fullName: "Arjun" }, round: 2, max: 2, words: "Put our budget plans on the pricing page" });
  assert.ok(checkOutgoing(pay.body, { role: "FREELANCER" }).ok, pay.body);
  assert.match(pay.body, /The client's words: please see the client's message in the project chat/);
});

test("change task titles keep the client's exact words (redacted, at most 300 characters)", () => {
  assert.equal(changeTaskTitle({ summary: "Make the logo bigger", content: "Please make the logo bigger" }), "Change: Please make the logo bigger");
  // Round 5 (P1): the client's own words only, never the AI's summary in front of them.
  assert.equal(
    changeTaskTitle({ summary: "Sitemap order", content: "Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story." }),
    "Change: Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story"
  );
  assert.equal(changeTaskTitle({ summary: "Client requests to make the logo bigger", content: "" }), "Change: Make the logo bigger", "a summary stands in only without words, never as narration");
  assert.equal(changeTaskTitle({ content: "[via WhatsApp] bigger logo please", kind: "REWORK" }), "Fix to match the client's feedback: bigger logo please");
  assert.match(changeTaskTitle({ content: "one more round please", kind: "EXTRA" }), /^Extra change \(approved by Catalance\): one more round please$/);
  assert.ok(!/25,000/.test(changeTaskTitle({ content: "Add the ₹25,000 package to the pricing page" })));
  assert.equal(changeTaskTitle({ content: "Show the project price on the home page" }), "Change: see the client's message in the project chat", "never stops the expert's task list");
  const long = changeTaskTitle({ content: "word ".repeat(200) });
  assert.ok(long.length <= 300, String(long.length));
  assert.equal(retitleChange("Change: bigger logo", "REWORK"), "Fix to match the client's feedback: bigger logo");
  assert.equal(retitleChange("Fix to match the client's feedback: bigger logo", "ROUND"), "Change: bigger logo");
  assert.equal(countsAsRound({ isChangeRequest: true, revisionRound: 1, title: "Change: x" }), true);
  assert.equal(countsAsRound({ isChangeRequest: true, revisionRound: null, title: "Extra change (approved by Catalance): x" }), true);
  assert.equal(countsAsRound({ isChangeRequest: true, revisionRound: null, title: "Fix to match the client's feedback: x" }), false);
});

// ------------------------------------------------------------------ messages with several parts

test("multi-part messages: split, greeting and small talk dropped, wishes count as parts", () => {
  assert.deepEqual(splitMessageParts("Hi, website mein kaun kaun se pages honge? Mujhe pehle design dekhna hai."), ["website mein kaun kaun se pages honge?", "Mujhe pehle design dekhna hai."]);
  assert.deepEqual(splitMessageParts("Hello Arjun!\nWhich pages are included?\nThanks"), ["Which pages are included?"]);
  assert.deepEqual(askableParts("When is the design ready? I love the colours."), ["When is the design ready?"]);
  assert.deepEqual(askableParts("ok"), []);
  assert.ok(wantsReply("I want to see the design first."));
  assert.ok(!wantsReply("The colours look nice."));
});

test("fixed answers: what is included, and seeing the work first", () => {
  const deliverables = ["Home page", "Menu page", "Contact form"];
  assert.equal(ruleAnswerFor("Which pages are included?", { deliverables }), "The agreed work includes: Home page, Menu page and Contact form.");
  assert.equal(ruleAnswerFor("website mein kaun kaun se pages honge?", { deliverables, language: "hinglish" }), "Tay kaam mein ye shaamil hai: Home page, Menu page aur Contact form.");
  assert.match(ruleAnswerFor("Mujhe pehle design dekhna hai.", { language: "hinglish" }), /^Haan\. Design ready hote hi main pehle aapko yahan dikhaunga/);
  assert.match(ruleAnswerFor("Can I see the logo before it goes live?"), /^Yes\. When the logo is ready, I'll share it with you here first/);
  assert.equal(ruleAnswerFor("Can you add a new page?", { deliverables }), null, "a request for more is not answered");
  assert.equal(ruleAnswerFor("Which pages are included?", { deliverables: [] }), null);
  assert.equal(ruleAnswerFor("Who will host it after launch?", { deliverables }), null);
});

test("composer.answer: every part of a message in one reply; unanswered parts are listed", async () => {
  const composer = createComposer({ llm: null, logger: quiet });
  const context = { deliverables: ["Home page", "Gallery"], sources: [] };
  const both = await composer.answer({ project: PROJECT, person: { fullName: "Priya Sharma" }, question: "x", parts: ["Which pages are included?", "Can I see the design first?"], context });
  assert.equal(both.body, "Hi Priya, The agreed work includes: Home page and Gallery. Yes. When the design is ready, I'll share it with you here first, so you can check it and approve it or tell us what to change.");
  assert.deepEqual(both.trace.unanswered, []);
  const half = await composer.answer({ project: PROJECT, person: { fullName: "Priya" }, question: "x", parts: ["Which pages are included?", "Who will host it after launch?"], context });
  assert.deepEqual(half.trace.unanswered, ["Who will host it after launch?"]);
  assert.equal(await composer.answer({ project: PROJECT, person: { fullName: "Priya" }, question: "x", parts: ["Who hosts it?", "Who pays the domain?"], context }), null);
  // One AI call for the parts the FAQs and facts did not answer.
  const asked = [];
  const llm = {
    complete: async ({ messages }) => {
      asked.push(messages[1].content);
      return { content: JSON.stringify({ parts: [{ i: 1, answerable: true, answer: "The site is hosted on your own hosting account." }] }) };
    },
  };
  const ai = createComposer({ llm, logger: quiet });
  const answered = await ai.answer({ project: PROJECT, person: { fullName: "Priya" }, question: "x", parts: ["Which pages are included?", "Who will host it?"], context: { ...context, sources: ["The hosting is on the client's account."] } });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /<parts>\n0\. Which pages are included\?\n1\. Who will host it\?\n<\/parts>/);
  assert.match(answered.body, /The agreed work includes: Home page and Gallery\. The site is hosted on your own hosting account\.$/);
  // One question, no AI: the fixed answer instead of nothing.
  const single = await composer.answer({ project: PROJECT, person: { fullName: "Priya" }, question: "Which pages are included in my website?", context });
  assert.equal(single.body, "Hi Priya, The agreed work includes: Home page and Gallery.");
});

// ------------------------------------------------------------------ the reader

test("reader: 'kitne/kitna' alone is not money; refunds and cancels are told apart", async () => {
  const reader = createChatReader({ prisma: {}, llm: null, logger: quiet });
  const tag = async (content, senderRole = "CLIENT") => (await reader.tagMessages({ id: "a1" }, [{ id: `m-${content}`, senderRole, content }], { openTasks: [] }))[0];
  assert.equal((await tag("pages kitne honge?")).type, TAG_TYPE.QUESTION);
  assert.equal((await tag("kitni der lagegi?")).type, TAG_TYPE.QUESTION);
  assert.equal((await tag("kitna paisa lagega?")).type, TAG_TYPE.MONEY);
  assert.equal((await tag("mere paise wapas karo")).type, TAG_TYPE.MONEY);
  assert.ok(isMoneyMessage("Can I get a discount?"));
  assert.ok(!isMoneyMessage("pages kitne honge?"));
  assert.ok(isRefundRequest("mere paise wapas karo"));
  assert.ok(isRefundRequest("I want to cancel the project"));
  assert.ok(isRefundRequest("Can I get a refund?"));
  assert.ok(!isRefundRequest("When do I pay the next installment?"));
  assert.ok(!isRefundRequest("please cancel the gallery page idea"));
  assert.ok(looksLikeRequest("[via WhatsApp] please send me the file"));
  assert.ok(!looksLikeRequest("ok thanks"));
});

test("reader contract for WS-B2: the expert waits on the client (tags and not-done status replies)", async () => {
  assert.deepEqual(waitingOnClientOf("Still waiting for the photos and logo from the client"), { waitingOnClient: true, waitingFor: "photos and logo" });
  assert.deepEqual(waitingOnClientOf("I'm stuck, need the hosting login from the client"), { waitingOnClient: true, waitingFor: "access and login" });
  assert.deepEqual(waitingOnClientOf("waiting for the Catalance team to reply"), { waitingOnClient: false, waitingFor: null });
  assert.deepEqual(waitingOnClientOf("Done, here is the link"), { waitingOnClient: false, waitingFor: null });
  const reader = createChatReader({ prisma: {}, llm: null, logger: quiet });
  const [blocker] = await reader.tagMessages({ id: "a1" }, [{ id: "m1", senderRole: "FREELANCER", content: "I'm stuck on the content, still waiting for the photos from Priya ma'am." }], { openTasks: [] });
  assert.equal(blocker.type, TAG_TYPE.BLOCKER);
  assert.equal(blocker.waitingOnClient, true);
  assert.equal(blocker.waitingFor, "photos and content");
  const [question] = await reader.tagMessages({ id: "a1" }, [{ id: "m2", senderRole: "CLIENT", content: "When will the photos be needed?" }], { openTasks: [] });
  assert.equal(question.waitingOnClient, undefined, "client messages never carry it");
  const replies = parseStatusReply("1 done https://x.com 2 not done, waiting for the logo from the client", [
    { id: "t1", index: 1, title: "Home page" },
    { id: "t2", index: 2, title: "Header" },
  ]);
  assert.equal(replies.find((item) => item.taskId === "t2").waitingOnClient, true);
  assert.equal(replies.find((item) => item.taskId === "t2").waitingFor, "logo");
  assert.equal(replies.find((item) => item.taskId === "t1").waitingOnClient, undefined);
});

// ------------------------------------------------------------------ holds, feedback, facts, decisions

test("open changes keep items out of approval requests; the approved change completes the work it changed", () => {
  const tasks = [
    { id: "orig", phaseId: "ph1", status: "VERIFIED", isChangeRequest: false },
    { id: "other", phaseId: "ph1", status: "VERIFIED", isChangeRequest: false },
    { id: "chg", phaseId: "ph1", status: "TODO", isChangeRequest: true, revisionRound: 1 },
  ];
  const settings = {};
  rememberChange(settings, tasks[2], { of: "orig", wholePhase: false, kind: "ROUND", messageId: "m1" });
  const ctx = { tasks, settings };
  assert.equal(changeHoldsTask(ctx, tasks[0]), true, "the work being changed");
  assert.equal(changeHoldsTask(ctx, tasks[1]), false, "other work in the part");
  assert.equal(changeHoldsPhase(ctx, { id: "ph1" }), true);
  tasks[2].status = "VERIFIED";
  assert.equal(changeHoldsTask(ctx, tasks[0]), true, "the client approves the changed version, not the old one");
  assert.equal(changeHoldsPhase(ctx, { id: "ph1" }), false);
  assert.deepEqual(linkedOriginalsOf(ctx, tasks[2]).map((task) => task.id), ["orig"]);
  tasks[2].status = "COMPLETED";
  assert.equal(changeHoldsTask(ctx, tasks[0]), false);
  // A change made before this release (no link saved) holds its whole part.
  const old = { tasks: [tasks[1], { id: "c2", phaseId: "ph1", status: "IN_PROGRESS", isChangeRequest: true }], settings: {} };
  assert.equal(changeHoldsTask(old, tasks[1]), true);
  // A change past the included rounds that waits for the PM holds the part too.
  assert.equal(changeHoldsPhase({ tasks: [], settings: { pendingChangeRequests: { k: { phaseId: "ph2" } } } }, { id: "ph2" }), true);
});

test("the same feedback is counted; decisions say a holding reply was sent; refund decisions", () => {
  const settings = {};
  assert.equal(countSameFeedback(settings, { phaseId: "ph1", content: "The sitemap is missing the Gallery page" }), 1);
  assert.equal(countSameFeedback(settings, { phaseId: "ph1", content: "Still missing the gallery page in the sitemap!" }), 2);
  assert.equal(countSameFeedback(settings, { phaseId: "ph1", content: "Colours are too dark" }), 1);
  assert.equal(countSameFeedback(settings, { phaseId: "ph2", content: "The sitemap is missing the Gallery page" }), 1, "per part");
  const spec = { type: "MONEY", triedSoFar: "The AI did not answer." };
  assert.deepEqual(withHeld(spec, { skipped: "paused" }), { ...spec, needsPerson: true }, "no holding reply: same text, still needs a person");
  assert.equal(withHeld(spec, { status: "SENT" }).triedSoFar, "Sent the client a short holding reply (a person will reply). The AI did not answer.");
  const refund = refundEscalation({ projectTitle: "Site", message: { id: "m9", content: "Refund my ₹20,000 now" }, held: true });
  assert.equal(refund.type, "REFUND_REQUEST");
  assert.equal(refund.dedupeKey, "refund:m9");
  assert.ok(!/20,000/.test(refund.whatHappened));
});

test("facts of event runs are kept for the next daily update, without duplicates", () => {
  const settings = { carriedFacts: ["A is approved and done."] };
  const ctx = { run: { kind: RUN_KIND.EVENT }, settings, moved: ["A is approved and done.", "\"B\" is ready for your review.", "C is approved."] };
  carryFacts(ctx, { skip: ['"B" is ready for your review.'] });
  assert.deepEqual(settings.carriedFacts, ["A is approved and done.", "C is approved."]);
  assert.deepEqual(ctx.moved, []);
  const daily = { run: { kind: RUN_KIND.DAILY }, settings, moved: ["D"] };
  carryFacts(daily);
  assert.deepEqual(daily.moved, ["D"], "the daily run uses its own facts");
  assert.deepEqual(takeCarriedFacts(settings), ["A is approved and done.", "C is approved."]);
  assert.equal("carriedFacts" in settings, false);
  assert.deepEqual(takeCarriedFacts({}), []);
});

// ------------------------------------------------------------------ "new round" ↔ "rework" (the PM decides)

const fakeStore = (rows) => {
  const tables = { aiPmTask: rows.tasks, aiPmPhase: rows.phases, aiPmProject: rows.projects };
  const matches = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
  const model = (name) => ({
    findFirst: async ({ where }) => tables[name].find((row) => matches(row, where)) || null,
    findUnique: async ({ where }) => tables[name].find((row) => matches(row, where)) || null,
    findMany: async ({ where }) => tables[name].filter((row) => matches(row, where)),
    update: async ({ where, data }) => {
      const row = tables[name].find((item) => matches(item, where));
      Object.assign(row, data);
      return { ...row };
    },
  });
  return { aiPmTask: model("aiPmTask"), aiPmPhase: model("aiPmPhase"), aiPmProject: model("aiPmProject") };
};

test("applyChangeRoundSwitch: rework gives the round back and renumbers; a round past the limit is an extra round", async () => {
  const rows = {
    phases: [{ id: "ph1", aiProjectId: "a1", revisionRounds: 2 }],
    projects: [{ id: "a1", settings: { keep: true } }],
    tasks: [
      { id: "c1", aiProjectId: "a1", phaseId: "ph1", isChangeRequest: true, revisionRound: 1, title: "Change: bigger logo" },
      { id: "c2", aiProjectId: "a1", phaseId: "ph1", isChangeRequest: true, revisionRound: 2, title: "Change: new colour" },
      { id: "t1", aiProjectId: "a1", phaseId: "ph1", isChangeRequest: false, revisionRound: null, title: "Home page" },
    ],
  };
  const prisma = fakeStore(rows);
  const first = await applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "c1", countsAsRound: false, maxRounds: 2, userId: "pm_1" });
  assert.equal(first.countsAsRound, false);
  assert.equal(rows.tasks[0].revisionRound, null);
  assert.equal(rows.tasks[0].title, "Fix to match the client's feedback: bigger logo");
  assert.equal(rows.tasks[1].revisionRound, 1, "the later round moves down");
  assert.equal(rows.phases[0].revisionRounds, 1);
  assert.equal(rows.projects[0].settings.keep, true);
  assert.equal(rows.projects[0].settings.changeTasks.c1.kind, "REWORK");
  assert.equal(rows.projects[0].settings.reworkRounds.ph1, 1);
  assert.match(first.change.why, /rework/);
  assert.equal((await applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "c1", countsAsRound: false })).unchanged, true);
  await applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "c1", countsAsRound: true, maxRounds: 2 });
  assert.equal(rows.tasks[0].revisionRound, 2);
  assert.equal(rows.tasks[0].title, "Change: bigger logo");
  assert.equal(rows.phases[0].revisionRounds, 2);
  assert.equal(rows.projects[0].settings.reworkRounds.ph1, 0);
  await applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "c1", countsAsRound: false, maxRounds: 2 });
  await applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "c1", countsAsRound: true, maxRounds: 1 });
  assert.equal(rows.tasks[0].revisionRound, null);
  assert.match(rows.tasks[0].title, /^Extra change \(approved by Catalance\): bigger logo$/);
  await assert.rejects(() => applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "t1", countsAsRound: false }), (error) => error.statusCode === 400);
  await assert.rejects(() => applyChangeRoundSwitch({ prisma, aiProjectId: "a1", taskId: "nope", countsAsRound: false }), (error) => error.statusCode === 404);
});

test("router: PATCH task { countsAsRound } goes through the engine; other fields still go to the plan", async () => {
  const calls = [];
  const data = {
    user: [{ id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM One" }],
    project: [{ id: "p1", title: "Website", status: "IN_PROGRESS", managerId: "pm1", ownerId: "c1" }],
    aiPmProject: [{ id: "a1", projectId: "p1", humanPmId: "pm1", status: "ACTIVE" }],
    aiPmTask: [{ id: "t1", aiProjectId: "a1", phaseId: "ph1", status: "TODO" }],
  };
  const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => (value && typeof value === "object" && !Array.isArray(value) ? true : row[key] === value));
  const relate = (table, row) => (row && table === "aiPmProject" ? { ...row, project: data.project.find((p) => p.id === row.projectId) || null } : row ? { ...row } : row);
  const model = (table) => ({
    findUnique: async ({ where }) => relate(table, data[table].find((row) => matches(row, where)) || null),
    findFirst: async ({ where }) => relate(table, data[table].find((row) => matches(row, where)) || null),
    findMany: async ({ where } = {}) => data[table].filter((row) => matches(row, where)).map((row) => relate(table, row)),
  });
  const prisma = Object.fromEntries(Object.keys(data).map((table) => [table, model(table)]));
  const engine = { setChangeTaskRound: async (...args) => (calls.push(["setChangeTaskRound", ...args]), { countsAsRound: args[2].countsAsRound }) };
  const planStore = { applyEdit: async (...args) => (calls.push(["applyEdit", ...args]), { ok: true }) };
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => prisma,
      getEngine: () => engine,
      getSopLibrary: () => ({}),
      getPlanStore: () => planStore,
      authenticate: (req, _res, next) => {
        req.user = { id: "pm1", sub: "pm1" };
        next();
      },
      env: { AI_PM_ENABLED: "true" },
    })
  );
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/ai-pm/projects/p1/tasks/t1`;
    const patch = (body) => fetch(base, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const only = await patch({ countsAsRound: false });
    assert.equal(only.status, 200, await only.clone().text());
    assert.deepEqual(calls, [["setChangeTaskRound", "a1", "t1", { countsAsRound: false }, { userId: "pm1" }]]);
    calls.length = 0;
    assert.equal((await patch({ countsAsRound: true, title: "Change: new words" })).status, 200);
    assert.deepEqual(calls.map((item) => item[0]), ["setChangeTaskRound", "applyEdit"]);
    assert.deepEqual(calls[1][2], { taskId: "t1", patch: { title: "Change: new words" } }, "countsAsRound is not a plan field");
    assert.equal((await patch({ countsAsRound: "yes" })).status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ------------------------------------------------------------------ the real engine (Test lab)

test("Test lab: money gets the holding reply once an hour; a refund is a Refund request; holding replies can be switched off", async () => {
  const steps = [
    { action: "start" },
    { action: "daily" },
    { actor: "client", text: "When do I need to pay the next installment?" },
    { actor: "client", text: "And can I get a discount if I refer a friend?" },
    { actor: "client", text: "I want a refund, please cancel the project" },
  ];
  // Round 5 (P5): with Rules "The AI answers payment questions" off, every money message goes to a person as before.
  const result = await runAiPmSimulation({ content: { settings: { moneyAnswers: false } }, steps });
  const [first, second, refund] = result.steps.slice(2);
  assert.deepEqual(toClient(first).map((message) => message.kind), ["HOLDING"]);
  assert.deepEqual(toClient(second), [], "the same holding reply is not sent twice within the hour");
  assert.ok(second.escalations.some((escalation) => escalation.type === "MONEY"), "the decision is still raised");
  assert.ok(refund.escalations.some((escalation) => escalation.type === "REFUND_REQUEST"));
  assert.match(toClient(refund)[0].body, /^Noted\. I've passed this to your Catalance project manager/);
  assert.match(refund.escalations.find((escalation) => escalation.type === "REFUND_REQUEST").triedSoFar, /holding reply/);

  const off = await runAiPmSimulation({ content: { settings: { holdingReplies: false, moneyAnswers: false } }, steps: steps.slice(0, 3) });
  assert.deepEqual(toClient(lastStep(off)), []);
  assert.ok(lastStep(off).escalations.some((escalation) => escalation.type === "MONEY"));

  // On (the default): the payment question is answered from the plan, the discount gets the holding reply.
  const on = await runAiPmSimulation({ steps });
  const [answered, discount, refundOn] = on.steps.slice(2);
  assert.deepEqual(toClient(answered).map((message) => message.kind), ["MONEY_ANSWER"]);
  assert.ok(!answered.escalations.some((escalation) => escalation.type === "MONEY"), "nothing for a person: the plan answered it");
  assert.deepEqual(toClient(discount).map((message) => message.kind), ["HOLDING"]);
  assert.ok(discount.escalations.some((escalation) => escalation.type === "MONEY"));
  assert.ok(refundOn.escalations.some((escalation) => escalation.type === "REFUND_REQUEST"), "a refund always goes to a person");
});

test("Test lab: a question the AI cannot answer and an unclear request get 'let me check', and one decision", async () => {
  const result = await runAiPmSimulation({
    steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Who will host the website after launch?" }, { actor: "client", text: "please send me the thing asap" }],
  });
  const [question, unclear] = result.steps.slice(2);
  assert.deepEqual(toClient(question).map((message) => [message.kind, message.body]), [["HOLDING", "Let me check with the team and get back to you today."]]);
  assert.equal(question.escalations.filter((escalation) => escalation.type === "UNCLEAR").length, 1);
  assert.equal(unclear.reads[0].type, "OTHER");
  assert.ok(unclear.escalations.some((escalation) => escalation.type === "UNCLEAR"), "a low-confidence request is no longer dropped");
  assert.deepEqual(toClient(unclear), [], "the 'let me check' reply went out a few minutes ago");
});

test("Test lab: a message with two questions gets both answered, in Hinglish when the client writes Hinglish", async () => {
  const hinglish = await runAiPmSimulation({ content: { settings: { language: "auto" } }, steps: scenario("hinglish-client").steps });
  const asked = hinglish.steps[2];
  const [answer] = toClient(asked);
  assert.equal(answer.kind, "ANSWER");
  assert.equal(answer.language, "hinglish");
  assert.match(answer.body, /Tay kaam mein ye shaamil hai: Home page, About page, Menu page, Gallery aur Contact form\./);
  assert.match(answer.body, /Design ready hote hi main pehle aapko yahan dikhaunga/);
  assert.deepEqual(asked.escalations, []);

  // AUTO mode: the part nobody could answer gets the "let me check" line and one decision.
  const auto = await runAiPmSimulation({
    content: { settings: { newProjectClientMode: "AUTO" } },
    steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Which pages are included in my website? And who will host it after launch?" }],
  });
  const step = lastStep(auto);
  const [reply] = toClient(step);
  assert.equal(reply.kind, "ANSWER");
  assert.match(reply.body, /The agreed work includes: Home page, About page, Menu page, Gallery and Contact form\.\n\nLet me check with the team and get back to you today\.$/);
  const [decision] = step.escalations;
  assert.equal(decision.type, "UNCLEAR");
  assert.match(decision.whatHappened, /could not answer: "And who will host it after launch\?"/);

  // DRAFT mode (Test lab default): the answer waits for a person, "let me check" goes out now.
  const draft = await runAiPmSimulation({ steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Which pages are included in my website? And who will host it after launch?" }] });
  assert.deepEqual(toClient(lastStep(draft)).map((message) => [message.kind, message.status]), [["ANSWER", "DRAFT"], ["HOLDING", "SENT"]]);
});

test("Test lab: no approval request or reminder for work the client asked to change", async () => {
  const result = await runAiPmSimulation({
    steps: [
      { action: "start" },
      { action: "daily" },
      { actor: "expert", text: EXPERT_DONE },
      { action: "daily" },
      { actor: "client", text: "Please change the sitemap: put the Gallery before the Menu page." },
      { action: "followup" },
    ],
  });
  const update = result.steps[3].messages.find((message) => message.kind === "PROGRESS");
  assert.match(update.body, /sitemap/, "before the change, the update asks the client to look at it");
  const followup = lastStep(result);
  assert.ok(!followup.messages.some((message) => message.to === "CLIENT"), "no reminder to approve the old sitemap");
  const task = result.project.phases[0].tasks.find((item) => /define website sitemap/.test(item.title));
  assert.equal(task.status, "VERIFIED");
});

test("Test lab: rework uses no change round; the same feedback a 3rd time goes to a person", async () => {
  const result = await runAiPmSimulation({
    steps: [
      { action: "start" },
      { action: "daily" },
      { actor: "expert", text: EXPERT_DONE },
      { actor: "client", text: "This is not what I asked for, the sitemap is missing the Gallery page." },
      { actor: "client", text: "Not what I asked for. The sitemap is missing the Gallery page." },
      { actor: "client", text: "Still not what I asked for: the sitemap is missing the Gallery page!" },
    ],
  });
  const [first, , third] = result.steps.slice(3);
  assert.equal(first.reads[0].type, "QUALITY");
  assert.ok(first.changes.some((change) => /^New task for the expert: “Fix to match the client's feedback: This is not what I asked for/.test(change)), first.changes.join(" | "));
  assert.ok(!first.changes.some((change) => /change round/.test(change)), "no change round used");
  assert.match(toClient(first)[0].body, /This is a fix, not a new change\./);
  assert.ok(first.messages.some((message) => message.kind === "CHANGE_TASK" && /This is rework, not a new change round/.test(message.body)));
  assert.ok(!first.escalations.some((escalation) => escalation.type === "QUALITY"), "the first feedback needs no decision");
  assert.ok(third.escalations.some((escalation) => escalation.type === "QUALITY" && /3 times/.test(escalation.whatHappened)));
  assert.equal(third.changes.filter((change) => /New task/.test(change)).length, 0);
  assert.deepEqual(toClient(third).map((message) => message.kind), ["HOLDING"]);
});

test("Test lab: a fact of a chat event (a button approval) reaches the next daily update", async () => {
  const result = await runAiPmSimulation({ content: { settings: { clientApproves: "per_task" } }, steps: scenario("expert-finishes-task").steps });
  const update = lastStep(result).messages.find((message) => message.kind === "PROGRESS");
  assert.match(update.body, /"Review client proposal and define website sitemap" is approved and done\./);
  // Round 5 (P1): once for each part (the default): the next update says the task is finished, nothing to approve yet.
  const perPart = await runAiPmSimulation({ steps: scenario("expert-finishes-task").steps });
  const next = lastStep(perPart).messages.find((message) => message.kind === "PROGRESS");
  assert.match(next.body, /"Review client proposal and define website sitemap" is finished\. You will check it with the rest of this part\./);
  assert.doesNotMatch(next.body, /ready for your review|approved and done/);
});

test("Test lab: past the included rounds, the client hears a person checks it and nothing asks for approval meanwhile", async () => {
  const result = await runAiPmSimulation({
    content: { settings: { changeRoundsLimit: 1 } },
    steps: [
      { action: "start" },
      { action: "daily" },
      { actor: "client", text: "Please make the logo on the home page bigger." },
      { actor: "client", text: "Please change the colours of the header as well." },
    ],
  });
  const over = lastStep(result);
  assert.ok(over.escalations.some((escalation) => escalation.type === "FOURTH_REVISION" && /holding reply/.test(escalation.triedSoFar)));
  assert.match(toClient(over).find((message) => message.kind === "HOLDING").body, /already used its 1 included change rounds/);
  assert.equal(over.changes.filter((change) => /New task/.test(change)).length, 0);
});
