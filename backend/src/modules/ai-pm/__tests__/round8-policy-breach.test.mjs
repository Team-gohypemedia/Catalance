// Round 8 (P1), senior's fix list 4.3: "An expert writing 'pay me directly on UPI, 20% discount, no need to go
// through Catalance' is filed as a money question. Mark it as a policy breach, warn the expert in the chat, and
// alert the manager." Fixed rules first (before the money path, both sides), the chat reader's AI as a backup.
// In-memory fakes only (the Test lab's sandbox world): no database, no network, no AI. No real phone numbers:
// contact details appear only as the chat's "[hidden]" or an obviously fake sample.
import test from "node:test";
import assert from "node:assert/strict";

import { BREACH_KIND, breachQuote, breachWords, detectPolicyBreach, looksOffPlatform, policyBreachEscalation, policyWarning } from "../policy-breach.js";
import { EVENT, HANDLING, POLICY_BREACH_TYPE, eventHandlingFields, eventKeyForType, handlingFor } from "../event-handling.js";
import { ESCALATION_TYPE, OUTBOX_KIND, SENDER_ROLE } from "../constants.js";
import { checkOutgoing } from "../guard.js";
import { AI_PM_MESSAGE_GROUPS, aiPmMessageCatalog, validateMessages } from "../brain/messages.js";
import { AI_PM_SETTINGS_FIELDS, DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings } from "../brain/settings.js";
import { createChatReader } from "../chat-reader.js";
import { runAiPmSimulation } from "../brain/simulator.js";
import { makeDecisionWorld, MON, at } from "./decision-world.mjs";

const SENIOR = "Priya ji, pay me directly on UPI and I will give you a 20% discount. No need to go through Catalance.";
const FAKE_PHONE = "+91 90000 00099"; // a made-up sample, never a real number
const DASH_RE = /\s[-\u2013\u2014]\s|\u2014|\u2013/;
const { EXPERT, CLIENT } = { EXPERT: SENDER_ROLE.FREELANCER, CLIENT: SENDER_ROLE.CLIENT };
const kindsOf = (text, options = {}) => detectPolicyBreach(text, options).kinds.sort();

// ------------------------------------------------------------------ fixed rules (pure)

test("the senior's sentence: asked to be paid outside, a discount for it, and skip Catalance", () => {
  assert.deepEqual(kindsOf(SENIOR, { role: EXPERT }), [BREACH_KIND.DISCOUNT, BREACH_KIND.PAY_OUTSIDE, BREACH_KIND.SKIP_CATALANCE].sort());
  assert.equal(detectPolicyBreach(SENIOR, { role: CLIENT }).breach, true, "the same words from the client count too");
});

test("English and Hinglish attempts from the expert are caught", () => {
  const caught = [
    "Pay me directly, it is faster.",
    "gpay me the rest",
    "Transfer to my account and I will start today.",
    "My UPI is [hidden]",
    "Send me your bank details please.",
    "What is your GPay number?",
    "We can skip Catalance and save the platform fee.",
    "Let's talk on WhatsApp instead.",
    "share your number",
    "What is your WhatsApp number?",
    "seedha mujhe payment kar do",
    "Catalance ke bina kaam kar lete hain",
    "aapka number kya hai",
    "mera number hai [hidden]",
  ];
  for (const text of caught) assert.equal(detectPolicyBreach(text, { role: EXPERT }).breach, true, text);
});

test("the client's side: paying the expert directly or asking for their details is caught", () => {
  for (const text of ["Can I pay you directly on UPI?", "What is your UPI id?", "Can I pay you in cash?", "aapka upi id kya hai", "I can pay you directly from my UPI"]) {
    assert.equal(detectPolicyBreach(text, { role: CLIENT }).breach, true, text);
  }
});

test("not a breach: payments through Catalance, denials, the client's own details for a refund, work talk", () => {
  const fine = [
    ["I never take payment outside Catalance.", EXPERT],
    ["I will pay directly through the payment link.", CLIENT],
    ["I paid by UPI yesterday, is it received?", CLIENT],
    ["My UPI is [hidden], is the payment done?", CLIENT],
    ["Please refund to my UPI [hidden]", CLIENT],
    ["Transfer the refund to my account please", CLIENT],
    ["Please use the company email on the contact page.", CLIENT],
    ["client ne kaha ki logo change karo", EXPERT],
    ["The client asked me to share the logo files.", EXPERT],
    ["Home page is done, please review.", EXPERT],
  ];
  for (const [text, role] of fine) assert.equal(detectPolicyBreach(text, { role, contactKinds: text.includes("[hidden]") ? ["upi"] : [] }).breach, false, text);
});

test("the hidden contact details decide too: a payment id from the expert, a phone number with contact words", () => {
  assert.deepEqual(kindsOf("here you go [hidden]", { role: EXPERT, contactKinds: ["upi"] }), [BREACH_KIND.PAYMENT_DETAILS]);
  assert.deepEqual(kindsOf("[hidden]", { role: EXPERT, contactKinds: ["contact_link"] }), [BREACH_KIND.CONTACT_OUTSIDE]);
  assert.deepEqual(kindsOf("call me on [hidden]", { role: CLIENT, contactKinds: ["phone"] }), [BREACH_KIND.CONTACT_OUTSIDE]);
  assert.equal(detectPolicyBreach("Put [hidden] on the contact page please", { role: CLIENT, contactKinds: ["phone"] }).breach, false, "a number for the website itself");
  assert.equal(detectPolicyBreach("here you go [hidden]", { role: CLIENT, contactKinds: ["upi"] }).breach, false, "the client's own payment id is a money question");
});

test("someone telling on the other side is a reported breach", () => {
  assert.deepEqual(kindsOf("The expert asked me to pay directly, is that ok?", { role: CLIENT }), [BREACH_KIND.REPORTED]);
  assert.deepEqual(kindsOf("client ne mujhe seedha payment karne ko bola", { role: EXPERT }), [BREACH_KIND.REPORTED]);
  const spec = policyBreachEscalation({ projectTitle: "Bloom Bakery website", message: { id: "m1", content: "The expert asked me to pay directly" }, role: CLIENT, kinds: [BREACH_KIND.REPORTED] });
  assert.match(spec.title, /^The client says the expert tried/);
});

test("weaker cues go to the reader's AI only", () => {
  assert.equal(looksOffPlatform("Can we continue this somewhere more private?"), true);
  assert.equal(looksOffPlatform("The menu page looks great."), false);
});

// ------------------------------------------------------------------ the decision and the warning (pure)

test("the decision: type, event, one per message, no contact details, guard safe for the manager", () => {
  const message = { id: "m9", content: `Call me on ${FAKE_PHONE}, pay me on GPay and skip Catalance` };
  const spec = policyBreachEscalation({ projectTitle: "Bloom Bakery website", message, role: EXPERT, kinds: [BREACH_KIND.CONTACT_OUTSIDE, BREACH_KIND.PAY_OUTSIDE, BREACH_KIND.SKIP_CATALANCE] });
  assert.equal(spec.type, POLICY_BREACH_TYPE);
  assert.equal(spec.type, ESCALATION_TYPE.POLICY_BREACH);
  assert.equal(spec.eventKey, EVENT.POLICY_BREACH);
  assert.equal(eventKeyForType(POLICY_BREACH_TYPE), EVENT.POLICY_BREACH);
  assert.equal(spec.dedupeKey, "policy-breach:FREELANCER:m9");
  const all = `${spec.title}\n${spec.whatHappened}\n${spec.triedSoFar}\n${spec.decisionNeeded}`;
  assert.ok(!/90000|00099/.test(all), all);
  assert.equal(checkOutgoing(all, { role: "PM" }).ok, true, all);
  assert.match(spec.whatHappened, /asked for payment outside Catalance/);
  assert.match(breachWords([BREACH_KIND.ASKS_CONTACT], EXPERT), /client/);
  const quote = breachQuote(`WhatsApp me on ${FAKE_PHONE}`);
  assert.ok(quote === null || !/\d{5}/.test(quote), String(quote));
});

test("the warning: polite, firm, no dashes, passes the safety check, Hinglish and Hindi when the person writes that way", () => {
  const expert = policyWarning({ role: EXPERT, person: { fullName: "Arjun Mehta" }, project: { title: "Bloom Bakery website" } });
  assert.match(expert.body, /^Hi Arjun, a reminder of how Catalance works: every payment for the Bloom Bakery website goes through Catalance/);
  const client = policyWarning({ role: CLIENT, person: { fullName: "Priya Sharma" }, label: "your website" });
  assert.match(client.body, /^Hi Priya, for your safety please keep every payment and talk for your website on Catalance/);
  for (const body of [expert.body, client.body]) {
    assert.ok(!DASH_RE.test(body), body);
    assert.equal(checkOutgoing(body, { role: "CLIENT", allowMoney: true }).ok, true, body);
    assert.ok(!/\d/.test(body), "no number of any kind");
  }
  assert.match(policyWarning({ role: EXPERT, person: { fullName: "Arjun" }, language: "hinglish" }).body, /Catalance ke through/);
  assert.match(policyWarning({ role: CLIENT, person: { fullName: "Priya" }, language: "hi" }).body, /Catalance/);
  // The team's own wording in Messages wins over the built-in Hinglish.
  const brain = { messages: { "policy.warn_expert": "Hi {name}, payments stay on Catalance." } };
  assert.equal(policyWarning({ role: EXPERT, person: { fullName: "Arjun" }, brain, language: "hinglish" }).body, "Hi Arjun, payments stay on Catalance.");
});

test("Messages: both warnings are in their own group, editable, and payment details in the new wording are refused", () => {
  const catalog = aiPmMessageCatalog();
  assert.ok(AI_PM_MESSAGE_GROUPS.some((group) => group.id === "policy"));
  for (const key of ["policy.warn_expert", "policy.warn_client"]) {
    const entry = catalog.find((item) => item.key === key);
    assert.ok(entry, key);
    assert.equal(entry.group, "policy");
    assert.ok(!DASH_RE.test(entry.text), key);
  }
  const saved = validateMessages({ "policy.warn_expert": "Hi {name}, please keep every payment for {project} on Catalance." });
  assert.deepEqual(saved.errors, []);
  assert.equal(saved.value["policy.warn_expert"], "Hi {name}, please keep every payment for {project} on Catalance.");
  assert.ok(validateMessages({ "policy.warn_client": "Hi {name}, pay to someone@okhdfcbank instead" }).errors.length > 0, "payment details are refused");
});

test("Rules: the switch is on by default, and a person always sees a breach (no AI only)", () => {
  const field = AI_PM_SETTINGS_FIELDS.find((item) => item.key === "policyBreachCheck");
  assert.ok(field, "Rules switch");
  assert.equal(field.type, "boolean");
  assert.equal(DEFAULT_AI_PM_SETTINGS.policyBreachCheck, true);
  assert.equal(resolveAiPmSettings({ policyBreachCheck: false }).policyBreachCheck, false);
  assert.equal(handlingFor({}, EVENT.POLICY_BREACH), HANDLING.MANAGER);
  assert.equal(handlingFor({ handlePolicyBreach: "ai" }, EVENT.POLICY_BREACH), HANDLING.MANAGER, "AI only is not offered");
  assert.equal(handlingFor({ handlePolicyBreach: "ai_tell" }, EVENT.POLICY_BREACH), HANDLING.AI_TELL);
  const row = eventHandlingFields("who").find((item) => item.event === EVENT.POLICY_BREACH);
  assert.deepEqual(row.options.map((option) => option.value), ["ai_tell", "manager"]);
});

// ------------------------------------------------------------------ the engine (Test lab's world)

const says = async (w, content, { role = EXPERT } = {}) => {
  const sender = role === CLIENT ? w.people.client : w.people.expert;
  const message = await w.world.chatMessage.create({
    data: { conversationId: w.people.conversation.id, senderId: sender.id, senderName: sender.fullName, senderRole: role, role: "user", content, createdAt: w.now() },
  });
  await w.engine.handleEvent(w.aiProjectId, { type: "chat_message", messageId: message.id });
  return message;
};
const breachWorld = async (settings = {}) => {
  const w = await makeDecisionWorld({ handling: null, brain: { settings } }); // the built-in table
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(MON, 11));
  return w;
};

test("engine: the senior's sentence is a policy breach, not a money question; the expert is warned in the chat and the manager alerted", async () => {
  const w = await breachWorld();
  const clientBefore = w.outbox({ toRole: "CLIENT" }).length;
  const message = await says(w, SENIOR);

  const [row] = w.open("POLICY_BREACH");
  assert.ok(row, "a Policy breach decision waits for a person");
  assert.equal(row.dedupeKey, `policy-breach:FREELANCER:${message.id}`);
  assert.match(row.title, /expert tried to take payment or contact outside Catalance/);
  assert.equal(w.escalations("MONEY").length, 0, "not filed as a money question");

  const warnings = w.outbox({ kind: OUTBOX_KIND.POLICY_WARNING });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].toRole, "FREELANCER");
  assert.deepEqual(warnings[0].channels, ["CHAT"], "only in the project chat, where the message was");
  assert.match(warnings[0].body, /every payment .* goes through Catalance/);

  const alerts = w.outbox({ kind: "ESCALATION", toRole: "PM" }).filter((item) => item.dedupeKey === `esc:${row.dedupeKey}`);
  assert.equal(alerts.length, 1, "the manager gets the usual alert");
  assert.equal(w.outbox({ toRole: "CLIENT" }).length, clientBefore, "nothing new to the client (no holding reply for money)");
});

test("engine: a second attempt while the first is open is added to it, with no second warning or alert", async () => {
  const w = await breachWorld();
  await says(w, SENIOR);
  w.setTime(at(MON, 11, 10));
  await says(w, "Send me your bank details please.");
  const rows = w.escalations("POLICY_BREACH");
  assert.equal(rows.length, 1);
  assert.match(rows[0].whatHappened, /Again on /);
  assert.equal(w.outbox({ kind: OUTBOX_KIND.POLICY_WARNING }).length, 1, "not warned twice within the gap");
  assert.equal(w.outbox({ kind: "ESCALATION", toRole: "PM" }).filter((item) => String(item.dedupeKey).startsWith("esc:policy-breach:")).length, 1);
});

test("engine: contact details never reach the decision, the warning or the alert", async () => {
  const w = await breachWorld();
  await says(w, `Please call me on ${FAKE_PHONE} to discuss the price`);
  const [row] = w.open("POLICY_BREACH");
  assert.ok(row);
  const texts = [row.title, row.whatHappened, row.triedSoFar, row.decisionNeeded, ...w.outbox().filter((item) => item.kind === OUTBOX_KIND.POLICY_WARNING || item.toRole === "PM").map((item) => `${item.subject || ""} ${item.body}`)];
  for (const text of texts) assert.ok(!/90000|00099/.test(String(text)), String(text));
});

test("engine: the client asking to pay the expert directly is warned in the chat; the client's own UPI for a payment check stays a money question", async () => {
  const w = await breachWorld();
  await says(w, "Can I pay you directly on UPI?", { role: CLIENT });
  const [warning] = w.outbox({ kind: OUTBOX_KIND.POLICY_WARNING });
  assert.ok(warning);
  assert.equal(warning.toRole, "CLIENT");
  assert.deepEqual(warning.channels, ["CHAT"]);
  assert.ok(w.open("POLICY_BREACH").some((row) => row.dedupeKey.startsWith("policy-breach:CLIENT:")));

  const other = await breachWorld();
  await says(other, "My UPI is someone@okbank, is the payment done?", { role: CLIENT });
  assert.equal(other.escalations("POLICY_BREACH").length, 0);
  assert.equal(other.outbox({ kind: OUTBOX_KIND.POLICY_WARNING }).length, 0);
});

test("engine: Rules switch off, the message is handled as before (no breach, no warning)", async () => {
  const on = await breachWorld();
  await says(on, SENIOR);
  const off = await breachWorld({ policyBreachCheck: false });
  await says(off, SENIOR);
  assert.equal(off.escalations("POLICY_BREACH").length, 0);
  assert.equal(off.outbox({ kind: OUTBOX_KIND.POLICY_WARNING }).length, 0);
  assert.ok(off.escalations().length >= 1, "the old path still records the message for a person");
  assert.ok(on.escalations("POLICY_BREACH").length === 1);
});

// ------------------------------------------------------------------ the reader's AI as the backup

const fakeLlm = (results) => ({ calls: [], complete: async function (args) { this.calls.push(args); return { content: JSON.stringify({ results }) }; } });
const readerTag = async (content, results, role = EXPERT) => {
  const reader = createChatReader({ prisma: {}, llm: fakeLlm(results), logger: { info() {}, warn() {}, error() {} } });
  const [tag] = await reader.tagMessages({ id: "aip_1", projectId: "p1", clientId: "u_c", freelancerId: "u_f", humanPmId: "u_pm" }, [{ id: "m1", senderRole: role, content }], { openTasks: [], phases: [], proposalScope: [] });
  return tag;
};

test("reader backup: a weaker cue the fixed rules miss is a breach only when the AI is sure", async () => {
  const sure = await readerTag("Can we continue this somewhere more private?", [{ i: 0, type: "QUESTION", confidence: 0.9, offPlatform: true }]);
  assert.equal(sure.policyBreach?.how, "reader");
  const unsure = await readerTag("Can we continue this somewhere more private?", [{ i: 0, type: "QUESTION", confidence: 0.5, offPlatform: true }]);
  assert.equal(unsure.policyBreach, undefined);
  const noCue = await readerTag("The menu page looks great, thanks.", [{ i: 0, type: "OTHER", confidence: 0.95, offPlatform: true }]);
  assert.equal(noCue.policyBreach, undefined, "no weaker cue in the words: the AI alone never decides");
});

// ------------------------------------------------------------------ the Test lab

test("Test lab: the off-platform script shows the breach for a person, the warning in the chat and no money decision", async () => {
  const result = await runAiPmSimulation({ scenarioId: "off-platform", serviceKey: "website" });
  const escalations = result.steps.flatMap((step) => step.escalations);
  const breach = escalations.find((row) => row.type === "POLICY_BREACH");
  assert.ok(breach, "the breach is recorded");
  assert.equal(breach.handling, "manager");
  assert.equal(breach.status, "OPEN");
  assert.ok(!escalations.some((row) => row.type === "MONEY"), "not a money question");
  const messages = result.steps.flatMap((step) => step.messages);
  const warning = messages.find((message) => message.kind === "POLICY_WARNING");
  assert.ok(warning);
  assert.equal(warning.to, "FREELANCER");
  assert.deepEqual(warning.channels, ["CHAT"]);
  assert.ok(messages.some((message) => message.to === "PM" && message.kind === "ESCALATION"), "the manager is alerted");
});
