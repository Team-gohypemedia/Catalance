// WS-B2: files and access the client must send (SOP "Needs the client" steps), the first message, the
// reminders, the late decision, the date shift, "received", the expert waiting for the client, the
// client labels, the fixed wording and the due dates for the expert. No database, no network.
// Run from backend/:
//   node --test src/modules/ai-pm/__tests__/client-inputs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { createComposer, polishProblem, __testables } from "../composer.js";
import { createClientInputs, detectClientWait, saysSent, workingDayGap, inputDueDate } from "../client-inputs.js";
import { CLIENT_INPUT_SEED, clientAskFromTitle, clientLabelFromTitle, defaultNeedsClientInput, isVerbFirst } from "../client-wording.js";
import { createSopLibrary, getDefaultSops, normalizeSopInput, resolveSop, stepClientFields } from "../sop-library.js";
import { buildPlan } from "../plan-builder.js";
import { aiPmMessageCatalog, validateMessages } from "../brain/messages.js";
import { DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { runAiPmSimulation, SIMULATION_SCENARIOS } from "../brain/simulator.js";
import { checkOutgoing } from "../guard.js";
import { ESCALATION_TYPE, OUTBOX_KIND, SENDER_ROLE, TASK_STATUS, WAITING_ON } from "../constants.js";
import { atIst } from "../clock.js";

const quiet = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
const DASH_RE = /\s[-–—]\s|[–—]/;
const PROJECT = { title: "Bloom Bakery website", serviceKey: "website" };
const PRIYA = { id: "client-1", fullName: "Priya Shah" };
const ARJUN = { id: "expert-1", fullName: "Arjun Mehta" };
// Mon 4 Jan 2027, 10:00 India time (the Test lab week).
const MONDAY = atIst("2027-01-04", 10);
const at = (dateKey, hour = 10) => atIst(dateKey, hour);
const scenario = (id) => SIMULATION_SCENARIOS.find((item) => item.id === id);
const allMessages = (result) => result.steps.flatMap((step) => step.messages);

// ------------------------------------------------------------------ SOP steps

test("SOP steps: the built-in client-input steps are ticked with plain words; other steps are not", () => {
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  const steps = website.phases.flatMap((phase) => phase.steps);
  const asked = steps.filter((step) => step.needsClientInput);
  assert.deepEqual(
    asked.map((step) => step.id),
    ["w1", "w3"]
  );
  assert.equal(asked[0].clientLabel, "Website access and brand details");
  assert.match(asked[1].clientAsk, /your logo, 5 to 10 photos/);
  assert.ok(asked.every((step) => step.inputDueDays === 2));
  assert.ok(steps.filter((step) => !step.needsClientInput).every((step) => step.needsClientInput === false));
  // Every built-in client word passes the client safety check and has no dashes.
  for (const [templateKey, seeds] of Object.entries(CLIENT_INPUT_SEED)) {
    for (const [stepId, seed] of Object.entries(seeds)) {
      for (const words of [seed.label, seed.ask]) {
        assert.ok(checkOutgoing(words, { role: "CLIENT" }).ok, `${templateKey}/${stepId}: ${words}`);
        assert.doesNotMatch(words, DASH_RE, `${templateKey}/${stepId}: ${words}`);
        assert.doesNotMatch(words, /password|credential|budget|price|payment/i, `${templateKey}/${stepId}: ${words}`);
      }
    }
  }
  // Every default SOP that has a seed shows it.
  for (const sop of getDefaultSops()) {
    const ticked = sop.phases.flatMap((phase) => phase.steps).filter((step) => step.needsClientInput);
    for (const step of ticked) assert.ok(step.clientLabel && step.clientAsk, `${sop.serviceKey}/${step.id}`);
  }
});

test("SOP steps: own values win, else the built-in words, else from the title", () => {
  assert.deepEqual(stepClientFields({ id: "x1", title: "Collect the brand kit" }), {
    needsClientInput: true,
    clientLabel: "Brand kit",
    clientAsk: "the brand kit",
    inputDueDays: 2,
    clientProvides: true, // round 5 (P4): a "Collect …" step is the client's (no expert work)
  });
  assert.equal(stepClientFields({ id: "x2", title: "Collect client feedback on the draft" }).needsClientInput, false);
  assert.equal(stepClientFields({ id: "x3", title: "Design the homepage" }).needsClientInput, false);
  assert.equal(stepClientFields({ id: "x3", title: "Design the homepage" }).clientLabel, null);
  const own = stepClientFields({ id: "x4", title: "Design the homepage", needsClientInput: true, clientLabel: "Menu card", clientAsk: "your menu card", inputDueDays: 4 });
  assert.deepEqual(own, { needsClientInput: true, clientLabel: "Menu card", clientAsk: "your menu card", inputDueDays: 4, clientProvides: false });
  assert.equal(stepClientFields({ id: "w1", title: "Collect credentials, hosting access, and brand guidelines", needsClientInput: false }).needsClientInput, false, "an admin can untick a built-in one");
  // A stored step without the fields gets the built-in words of the same built-in step.
  const seeded = stepClientFields({ id: "w3", title: "Gather required content, images, and media assets" });
  assert.equal(seeded.clientLabel, "Logo, photos and page text");
  // Safe words: never "credentials", "password" or "budget" in what the client reads.
  assert.equal(clientAskFromTitle("Collect API keys and credentials"), "the API access and access details");
  assert.doesNotMatch(clientLabelFromTitle("Request login credentials and budget"), /credential|budget/i);
  assert.equal(defaultNeedsClientInput("Request client approval of the sitemap"), false);
  assert.equal(defaultNeedsClientInput("Gather product photos"), true);
});

test("SOP save: the client fields are kept, unsafe client words are refused", () => {
  const input = (step) => ({ name: "Test", phases: [{ id: "p1", name: "Start", steps: [{ id: "s1", title: "Collect photos", ...step }] }] });
  const saved = normalizeSopInput(input({ needsClientInput: true, clientLabel: "Photos", clientAsk: "5 to 10 photos of the shop", inputDueDays: 3 }));
  assert.deepEqual(
    (({ needsClientInput, clientLabel, clientAsk, inputDueDays }) => ({ needsClientInput, clientLabel, clientAsk, inputDueDays }))(saved.phases[0].steps[0]),
    { needsClientInput: true, clientLabel: "Photos", clientAsk: "5 to 10 photos of the shop", inputDueDays: 3 }
  );
  const plain = normalizeSopInput(input({}));
  assert.ok(!("needsClientInput" in plain.phases[0].steps[0]), "nothing is stored the admin did not set");
  assert.throws(() => normalizeSopInput(input({ needsClientInput: true, clientAsk: "your hosting password" })), /clientAsk/);
  assert.throws(() => normalizeSopInput(input({ needsClientInput: true, clientLabel: "Advance payment" })), /clientLabel/);
  assert.throws(() => normalizeSopInput(input({ inputDueDays: 0 })), /inputDueDays/);
  assert.throws(() => normalizeSopInput(input({ inputDueDays: 11 })), /inputDueDays/);
});

test("SOP library: list and get show the client fields of old rows and never write", async () => {
  const row = {
    serviceKey: "website",
    name: "Website",
    active: true,
    keywords: [],
    phases: [{ id: "1", name: "Start", order: 1, steps: [{ id: "w1", title: "Collect credentials, hosting access, and brand guidelines" }, { id: "w2", title: "Review the sitemap" }] }],
  };
  const writes = [];
  const prisma = {
    aiPmSop: {
      findMany: async () => [row],
      findUnique: async () => row,
      upsert: async (args) => writes.push(args),
      update: async (args) => writes.push(args),
    },
  };
  const library = createSopLibrary({ prisma, logger: quiet });
  const [listed] = await library.list();
  assert.equal(listed.phases[0].steps[0].needsClientInput, true);
  assert.equal(listed.phases[0].steps[0].clientLabel, "Website access and brand details");
  assert.equal(listed.phases[0].steps[1].needsClientInput, false);
  const one = await library.get("website");
  assert.equal(one.phases[0].steps[0].inputDueDays, 2);
  assert.equal(writes.length, 0);
  assert.ok(!("needsClientInput" in row.phases[0].steps[0]), "the stored row is not changed");
});

test("plan: the client fields travel with the step into the plan", () => {
  const sop = resolveSop({ id: "p1", title: "Bloom Bakery website", serviceKey: "website" }, []);
  const first = sop.phases[0].steps.find((step) => step.needsClientInput);
  assert.ok(first && first.sopTaskKey, JSON.stringify(sop.phases[0].steps));
  const plan = buildPlan({ project: { title: "Bloom Bakery website" }, sop, startDate: MONDAY, now: MONDAY });
  const task = plan.phases[0].tasks.find((item) => item.sopTaskKey === first.sopTaskKey);
  assert.equal(task.needsClientInput, true);
  assert.equal(task.clientLabel, first.clientLabel);
  assert.equal(task.inputDueDays, 2);
});

// ------------------------------------------------------------------ reading messages

test("saysSent: a file or 'sent / shared / bhej diya' counts; 'will send' does not", () => {
  for (const text of ["sent", "I have shared the photos", "uploaded the logo", "bhej diya", "Here are the photos", "maine photos share kar diya"]) assert.ok(saysSent({ content: text }), text);
  for (const text of ["I will send it tomorrow", "not sent yet", "I'll share later", "abhi nahi bheja", "ok"]) assert.ok(!saysSent({ content: text }), text);
  assert.ok(saysSent({ content: "", attachment: { url: "x" } }));
});

test("detectClientWait: waiting for the client and what for; never money, never the PM", () => {
  assert.deepEqual(detectClientWait("still waiting for the photos from Priya", { clientName: "Priya" }), { waiting: true, items: ["the photos"] });
  assert.deepEqual(detectClientWait("Client hasn't sent the logo and the domain login yet").items, ["your logo", "access to your hosting and domain"]);
  assert.equal(detectClientWait("waiting for the menu").waiting, true);
  assert.equal(detectClientWait("client ka content nahi mila").waiting, true);
  assert.equal(detectClientWait("waiting for my payment from the client").waiting, false);
  assert.equal(detectClientWait("waiting for the PM to share the photos").waiting, false);
  assert.equal(detectClientWait("working on the homepage").waiting, false);
  assert.equal(detectClientWait("").waiting, false);
});

test("working days: by date, Sunday skipped; the client gets a working day until 6 pm", () => {
  assert.equal(workingDayGap(at("2027-01-04"), at("2027-01-05")), 1);
  assert.equal(workingDayGap(at("2027-01-09"), at("2027-01-11")), 1, "Sat to Mon is one working day");
  assert.equal(workingDayGap(at("2027-01-04", 9), at("2027-01-04", 18)), 0);
  assert.equal(inputDueDate(MONDAY, 2).toISOString(), at("2027-01-06", 18).toISOString());
  assert.equal(inputDueDate(at("2027-01-09"), 1).toISOString(), at("2027-01-11", 18).toISOString());
});

// ------------------------------------------------------------------ composer

test("dueWords: plain day words, never a dash", () => {
  const { dueWords } = __testables;
  assert.equal(dueWords(at("2027-01-04", 18), MONDAY).en, "6pm today");
  assert.equal(dueWords(at("2027-01-05", 18), MONDAY).en, "tomorrow");
  assert.equal(dueWords(at("2027-01-07", 18), MONDAY).en, "Thursday");
  assert.equal(dueWords(at("2027-01-13", 18), MONDAY).en, "13 Jan");
  assert.equal(dueWords(at("2027-01-01", 18), MONDAY).en, "on Friday");
  assert.equal(dueWords(at("2027-01-01", 18), MONDAY).past, true);
  assert.equal(dueWords(at("2027-01-03", 18), MONDAY).en, "yesterday");
  assert.equal(dueWords(null, MONDAY), null);
});

test("expert messages: each task's own due date in plain words; Rules can turn it off", async () => {
  const composer = createComposer({ llm: null, logger: quiet });
  const tasks = [
    { title: "Review the sitemap", dueDate: at("2027-01-07", 18) },
    { title: "Finalize the timeline", dueDate: at("2027-01-01", 18), pastDue: true },
    { title: "No date task" },
  ];
  const daily = await composer.dailyTasks({ project: PROJECT, freelancer: ARJUN, tasks, now: MONDAY });
  assert.match(daily.body, /1\. Review the sitemap \(by Thursday\)\./);
  assert.match(daily.body, /finalize the timeline \(was due on Friday\)\./i);
  assert.match(daily.body, /3\. No date task\./);
  const off = await composer.dailyTasks({ project: PROJECT, freelancer: ARJUN, tasks, now: MONDAY, brain: { settings: { expertDueDates: false } } });
  assert.doesNotMatch(off.body, /\(by |was due/);
  const hi = await composer.dailyTasks({ project: PROJECT, freelancer: ARJUN, tasks, now: MONDAY, language: "hinglish" });
  assert.match(hi.body, /Thursday tak/);
  const reminder = await composer.reminder({ project: PROJECT, freelancer: ARJUN, openTasks: tasks, now: MONDAY });
  assert.match(reminder.body, /\(by Thursday\)/);
  const waiting = await composer.dailyTasks({ project: PROJECT, freelancer: ARJUN, tasks, now: MONDAY, waiting: { client: PRIYA, items: [{ label: "Logo and photos", ask: "your logo" }] } });
  assert.match(waiting.body, /Still waiting for Priya: "Logo and photos"\./);
});

test("the AI wording step must keep each due date, add none, and never say on track while blocked", () => {
  const template = "Hi Arjun, here are today's tasks.\n1. Review the sitemap (by Thursday).";
  const options = { role: "FREELANCER", taskTitles: ["Review the sitemap"], dueTexts: ["by Thursday"] };
  assert.equal(polishProblem(template, "Hello Arjun, today's tasks:\n1. Review the sitemap (by Thursday).", options), null);
  assert.ok(polishProblem(template, "Hello Arjun, today's tasks:\n1. Review the sitemap.", options));
  assert.ok(polishProblem(template, "Hello Arjun, today's tasks:\n1. Review the sitemap (by Thursday), and finish by Friday.", options));
  const client = "Hi Priya, we are waiting for your logo from you to continue.";
  assert.ok(polishProblem(client, "Hi Priya, everything is on track. We are waiting for your logo.", { role: "CLIENT", blocked: true }));
  assert.ok(polishProblem(client, "Hi Priya, work is going on as planned; we need your logo.", { role: "CLIENT", blocked: true }));
  assert.equal(polishProblem(client, "Hello Priya, we are waiting for your logo from you to continue.", { role: "CLIENT", blocked: true }), null);
});

test("progress: never 'on track' or 'as planned' while something waits for the client or is on hold", async () => {
  const composer = createComposer({ llm: null, logger: quiet });
  for (const language of ["en", "hi", "hinglish"]) {
    const waiting = await composer.progress({ project: PROJECT, client: PRIYA, waitingFor: [{ ask: "your logo", label: "Logo" }], blocked: true, language });
    assert.ok(waiting && waiting.body, language);
    assert.doesNotMatch(waiting.body, /on track|as planned|track par|योजना के अनुसार/i, language);
    const onHold = await composer.progress({ project: PROJECT, client: PRIYA, onHold: ["Homepage design"], blocked: true, language });
    assert.ok(onHold && onHold.body, language);
    assert.doesNotMatch(onHold.body, /on track|as planned|track par/i, language);
    const generic = await composer.progress({ project: PROJECT, client: PRIYA, blocked: true, language });
    assert.ok(generic && generic.body, `${language}: even with nothing named, a blocked update is not 'on track'`);
    assert.doesNotMatch(generic.body, /on track|as planned|track par/i, language);
  }
  const en = await composer.progress({ project: PROJECT, client: PRIYA, waitingFor: [{ ask: "your logo", label: "Logo" }], blocked: true });
  assert.match(en.body, /We are waiting for your logo from you to continue\./);
});

test("inputRequest and inputUpdate: fixed, safe, no dashes, in English, Hindi and Hinglish", async () => {
  const composer = createComposer({ llm: null, logger: quiet });
  const items = [
    { label: "Website access", ask: "access to your hosting and domain" },
    { label: "Logo and photos", ask: "your logo and 5 to 10 photos" },
  ];
  const due = at("2027-01-06", 18);
  for (const language of ["en", "hi", "hinglish"]) {
    for (const kind of ["request", "chase", "blocked"]) {
      const message = await composer.inputRequest({ project: PROJECT, client: PRIYA, expert: ARJUN, items, dueDate: due, now: MONDAY, kind, language });
      assert.ok(message?.body, `${language}/${kind}`);
      assert.equal(message.polished, false, "fixed text, never reworded by the AI");
      assert.ok(checkOutgoing(message.body, { role: SENDER_ROLE.CLIENT }).ok, `${language}/${kind}: ${message.body}`);
      assert.doesNotMatch(message.body, DASH_RE, `${language}/${kind}: ${message.body}`);
    }
    for (const kind of ["asked", "noted", "received"]) {
      const message = await composer.inputUpdate({ project: PROJECT, freelancer: ARJUN, client: PRIYA, items, dueDate: due, now: MONDAY, kind, language });
      assert.ok(message?.body, `${language}/${kind}`);
      assert.ok(checkOutgoing(message.body, { role: SENDER_ROLE.FREELANCER }).ok, `${language}/${kind}: ${message.body}`);
    }
    const moved = await composer.inputUpdate({ project: PROJECT, freelancer: ARJUN, client: PRIYA, items, now: MONDAY, kind: "moved", tasks: [{ title: "Review the sitemap", dueDate: at("2027-01-08", 18) }], language });
    assert.match(moved.body, /Review the sitemap/);
  }
  const request = await composer.inputRequest({ project: PROJECT, client: PRIYA, items, dueDate: due, now: MONDAY, kind: "request" });
  assert.match(request.body, /^Hi Priya, to keep your website moving, please share the following by Wednesday\./);
  assert.match(request.body, /\n1\. Access to your hosting and domain\.\n2\. Your logo and 5 to 10 photos\./);
  const one = await composer.inputRequest({ project: PROJECT, client: PRIYA, expert: ARJUN, items: [items[1]], dueDate: due, now: MONDAY, kind: "blocked" });
  assert.equal(one.body, "Hi Priya, Arjun needs your logo and 5 to 10 photos from you to keep working on your website. Please share by Wednesday, right here.");
  const noted = await composer.inputUpdate({ project: PROJECT, freelancer: ARJUN, client: PRIYA, items: [items[1]], dueDate: due, now: MONDAY, kind: "noted" });
  assert.match(noted.body, /^Thanks Arjun\. I have asked Priya for "Logo and photos" by Wednesday/);
  assert.equal(await composer.inputRequest({ project: PROJECT, client: PRIYA, items: [], dueDate: due, now: MONDAY }), null);
  // A team rewording (Messages) is used.
  const reworded = await composer.inputRequest({
    project: PROJECT,
    client: PRIYA,
    items: [items[1]],
    dueDate: due,
    now: MONDAY,
    kind: "chase",
    brain: { messages: { "input.chase": "Hi {name}, just a gentle nudge for {items} by {due}." } },
  });
  assert.equal(reworded.body, "Hi Priya, just a gentle nudge for your logo and 5 to 10 photos by Wednesday.");
});

test("client labels: more services get their own words; old ones stay", () => {
  const { clientProjectLabel } = __testables;
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "branding" }, "en"), "your brand");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "video_services" }, "en"), "your videos");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "creative_design" }, "en"), "your designs");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "writing_content" }, "en"), "your content");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "ai_automation" }, "en"), "your automation");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "crm_erp" }, "en"), "your CRM");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "voice_agent" }, "en"), "your voice agent");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "lead_generation" }, "en"), "your lead generation");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "software_development" }, "en"), "your software");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "website" }, "en"), "your website");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "seo" }, "en"), "your SEO work");
  assert.equal(clientProjectLabel({ title: "X", serviceKey: "branding" }, "hinglish"), "aapka brand");
});

test("verb-first titles read well in client text", () => {
  const { withThe, checkWords } = __testables;
  assert.ok(isVerbFirst("Agree on the pages"));
  assert.ok(isVerbFirst("Set up hosting"));
  assert.ok(!isVerbFirst("Homepage design"));
  assert.equal(withThe("Agree on the pages"), 'the work for "Agree on the pages"');
  assert.equal(withThe("Homepage design"), "the homepage design");
  assert.equal(checkWords("Agree on the pages (https://x.com/a); Homepage design"), 'the work for "Agree on the pages" (https://x.com/a); homepage design');
});

/**
 * Round 5 (P4): a read-only SOP source for the Test lab with the website steps changed (e.g. w1 as a work step
 * that needs the client: clientProvides false, so it goes back to the expert once the client sends it).
 */
const websiteSopWith = (patch) => {
  const sop = structuredClone(getDefaultSops().find((item) => item.serviceKey === "website"));
  for (const phase of sop.phases) for (const step of phase.steps) if (patch[step.id]) Object.assign(step, patch[step.id]);
  return { aiPmSop: { findMany: async () => [{ ...sop, active: true }] } };
};

test("approval requests use the step's client label and never the 'done means' words", async () => {
  const result = await runAiPmSimulation({
    content: { settings: { clientApproves: "per_task" } }, // round 5 (P1): a task alone is asked for only with "Each task"
    prisma: websiteSopWith({ w1: { clientProvides: false } }), // round 5 (P4): w1 is the expert's work once the client sent it
    steps: [
      { action: "start" },
      { actor: "client", text: "I have sent the logo, photos, page text and hosting access." },
      { action: "daily" },
      { actor: "expert", text: "1 done https://example.com/bloom/access" },
    ],
  });
  const ask = result.steps[3].messages.find((message) => message.kind === "APPROVAL_REQUEST");
  assert.ok(ask, JSON.stringify(result.steps[3]));
  assert.match(ask.body, /website access and brand details/i);
  assert.doesNotMatch(ask.body, /Collect credentials|credential/i);
  assert.doesNotMatch(ask.body, /shared as a link|handed over and the client confirms/i, "doneDefinition is never in client text");
});

// ------------------------------------------------------------------ settings and messages

test("Rules and Messages: the new settings and texts have defaults and are checked", () => {
  assert.equal(DEFAULT_AI_PM_SETTINGS.inputChaseWorkingDays, 1);
  assert.equal(DEFAULT_AI_PM_SETTINGS.inputMaxChases, 2);
  assert.equal(DEFAULT_AI_PM_SETTINGS.expertDueDates, true);
  assert.equal(resolveAiPmSettings({ inputMaxChases: 9 }).inputMaxChases, 2, "out of range falls back");
  assert.equal(resolveAiPmSettings({ expertDueDates: false }).expertDueDates, false);
  assert.ok(validateAiPmSettings({ inputChaseWorkingDays: 0 }).errors.length);
  const catalog = aiPmMessageCatalog();
  const mine = catalog.filter((entry) => /^(input|label)\./.test(entry.key));
  assert.ok(mine.length >= 19, String(mine.length));
  for (const entry of mine) {
    assert.ok(checkOutgoing(entry.text, { role: entry.role }).ok, entry.key);
    if (entry.role === "CLIENT") assert.doesNotMatch(entry.text, DASH_RE, entry.key);
  }
  assert.ok(catalog.some((entry) => entry.key === "task.due") && catalog.some((entry) => entry.key === "task.due_past"));
  assert.ok(validateMessages({ "input.request": "Hi {name}, please send your bank details and pay the advance." }).errors.length, "money words are refused");
  assert.equal(validateMessages({ "input.chase": "Hi {name}, a reminder for {items} by {due}." }).errors.length, 0);
});

// ------------------------------------------------------------------ the engine (Test lab: the real engine in memory)

const AUTO = { settings: { newProjectClientMode: "AUTO" } };

test("first message, client messages on AUTO: the welcome lists what to send with a date", async () => {
  const result = await runAiPmSimulation({ content: AUTO, steps: [{ action: "start" }] });
  const welcome = result.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT");
  assert.equal(welcome.status, "SENT");
  assert.match(welcome.body, /To get started, please share the following by Wednesday\./);
  assert.match(welcome.body, /1\. Access to your hosting and domain/);
  assert.ok(!result.steps[0].messages.some((message) => message.kind === "INPUT_REQUEST"), "asked once, in the welcome");
});

test("first message, client messages as drafts: a separate request, the welcome unchanged", async () => {
  const result = await runAiPmSimulation({ steps: [{ action: "start" }] });
  const welcome = result.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT");
  assert.doesNotMatch(welcome.body, /please share/);
  const ask = result.steps[0].messages.find((message) => message.kind === "INPUT_REQUEST");
  // A fixed text (messenger FIXED_TEXT_KINDS, WS-A): it goes out even while the AI's own client messages are drafts.
  assert.equal(ask.status, "SENT");
});

test("client late: reminders after a working day (at most 2), then one decision for a person, dates moved, the expert told", async () => {
  const result = await runAiPmSimulation({ content: AUTO, steps: [{ action: "start" }, { action: "daily" }, { action: "daily" }, { action: "daily" }, { action: "daily" }] });
  const [, tue, wed, thu, fri] = result.steps;
  assert.equal(tue.messages.filter((message) => message.kind === "INPUT_CHASE").length, 1);
  assert.equal(wed.messages.filter((message) => message.kind === "INPUT_CHASE").length, 1);
  assert.equal(thu.messages.filter((message) => message.kind === "INPUT_CHASE").length, 0, "no more than Rules inputMaxChases");
  const late = thu.escalations.filter((escalation) => escalation.type === ESCALATION_TYPE.CLIENT_INPUT_LATE);
  assert.equal(late.length, 1, "one decision for everything late");
  assert.match(late[0].title, /Website access and brand details.*Logo, photos and page text/);
  assert.ok(!fri.escalations.some((escalation) => escalation.type === ESCALATION_TYPE.CLIENT_INPUT_LATE), "reported once");
  const moved = thu.messages.find((message) => message.kind === "NOTE" && message.to === "FREELANCER" && /moved these dates/.test(message.body));
  assert.ok(moved, JSON.stringify(thu.messages.map((message) => message.body)));
  // Round 5 (P4): the steps the client provides are the client's own, so they keep their dates (a late client
  // step stays late); the expert's next dates move.
  assert.match(moved.body, /Review client proposal and define website sitemap/);
  const held = result.project.phases[0].tasks.filter((task) => task.waitingForClient);
  assert.equal(held.length, 2);
  assert.ok(!thu.changes.some((change) => /Collect credentials|Gather required content/.test(change) && /is now due/.test(change)), thu.changes.join(" | "));
  const clientUpdates = allMessages(result).filter((item) => item.to === "CLIENT" && ["PROGRESS", "INPUT_REQUEST", "INPUT_CHASE"].includes(item.kind));
  assert.ok(clientUpdates.length >= 3);
  for (const message of clientUpdates) assert.doesNotMatch(message.body, /on track|as planned/i, message.body);
  // No chases with a different Rule.
  const none = await runAiPmSimulation({ content: { settings: { newProjectClientMode: "AUTO", inputMaxChases: 0 } }, steps: [{ action: "start" }, { action: "daily" }] });
  assert.ok(!none.steps[1].messages.some((message) => message.kind === "INPUT_CHASE"));
});

test("client sends it: only what was named is received, the step the client provides is done, the expert is told at once", async () => {
  const result = await runAiPmSimulation({ content: AUTO, steps: [{ action: "start" }, { actor: "client", text: "I have shared the logo and photos." }, { action: "daily" }] });
  const step = result.steps[1];
  const note = step.messages.find((message) => message.kind === "NOTE" && message.to === "FREELANCER");
  assert.match(note.body, /Priya has shared "Logo, photos and page text"/);
  assert.doesNotMatch(note.body, /Website access/);
  const tasks = result.project.phases[0].tasks;
  // Round 5 (P4): "Gather required content" is a collection step: done on receipt, never the expert's task.
  const gathered = tasks.find((task) => /Gather required content/.test(task.title));
  assert.equal(gathered.waitingForClient, undefined);
  assert.equal(gathered.status, TASK_STATUS.COMPLETED);
  assert.ok(step.changes.some((change) => /Gather required content.*is done: the client sent it/.test(change)), step.changes.join(" | "));
  assert.equal(tasks.find((task) => /Collect credentials/.test(task.title)).waitingForClient, true);
  const list = result.steps[2].messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.doesNotMatch(list, /Gather required content|Collect credentials/);
  assert.match(list, /Still waiting for Priya: "Website access and brand details"/);
});

test("client sends it: a work step that needs the input goes back to the expert (clientProvides off)", async () => {
  const result = await runAiPmSimulation({
    content: AUTO,
    prisma: websiteSopWith({ w3: { clientProvides: false } }),
    steps: [{ action: "start" }, { actor: "client", text: "I have shared the logo and photos." }, { action: "daily" }],
  });
  const tasks = result.project.phases[0].tasks;
  const w3 = tasks.find((task) => /Gather required content/.test(task.title));
  assert.equal(w3.waitingForClient, undefined);
  assert.notEqual(w3.status, TASK_STATUS.COMPLETED, "the expert still has the work");
  const list = result.steps[2].messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.match(list, /Gather required content/);
  assert.doesNotMatch(list, /Collect credentials/, "the collection step stays with the client");
});

test("'not done, waiting for the client': no blocker alert, the expert is told the client was asked", async () => {
  const result = await runAiPmSimulation({
    content: AUTO,
    steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "1 done https://example.com/bloom/sitemap\n2 not done, still waiting for the domain login from the client" }],
  });
  const step = result.steps[2];
  assert.ok(!step.escalations.some((escalation) => escalation.type === "BLOCKED" || /blocked/i.test(escalation.title)), JSON.stringify(step.escalations));
  const note = step.messages.find((message) => message.kind === "NOTE" && message.to === "FREELANCER");
  assert.match(note.body, /I have asked Priya for "Website access and brand details"/);
  assert.ok(!step.messages.some((message) => message.kind === "INPUT_REQUEST"), "the client was reminded this morning: not asked twice in a day");
});

test("expert stuck on something new: the client is asked directly; a later 'sent' releases it", async () => {
  const steps = [...scenario("expert-stuck").steps, { actor: "client", text: "Sent the menu just now" }];
  const result = await runAiPmSimulation({ content: AUTO, steps });
  const stuck = result.steps[2];
  const ask = stuck.messages.find((message) => message.kind === "INPUT_REQUEST");
  assert.equal(ask.status, "SENT");
  assert.match(ask.body, /Arjun needs the menu from you/);
  assert.ok(!stuck.escalations.length);
  const sent = result.steps[4];
  assert.match(sent.messages.find((message) => message.kind === "NOTE").body, /Priya has shared "Menu"/);
});

test("a blocker that is not about the client still goes to a person", async () => {
  const result = await runAiPmSimulation({ steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "I'm stuck, the hosting server is down and I cannot deploy." }] });
  const step = result.steps[2];
  assert.equal(step.reads[0].type, "BLOCKER");
  assert.ok(step.escalations.length, "a person is asked");
  assert.ok(!step.messages.some((message) => message.kind === "INPUT_REQUEST"));
});

// ------------------------------------------------------------------ the module with fakes (running projects)

const fakeWorld = ({ mode = "AUTO", meta = null, tasks = null, sendStatus = "SENT", silent = false } = {}) => {
  const sent = [];
  const escalations = [];
  const changes = [];
  const outbox = [];
  const composer = createComposer({ llm: null, logger: quiet });
  const phases = [{ id: "ph1", name: "Build", status: "IN_PROGRESS", order: 2, dueDate: at("2027-01-20", 18) }];
  const ctxTasks = tasks || [
    { id: "t1", phaseId: "ph1", order: 5, title: "Gather product photos", sopTaskKey: "k-photos", status: TASK_STATUS.TODO, waitingOn: WAITING_ON.FREELANCER, dueDate: at("2027-01-08", 18) },
    { id: "t2", phaseId: "ph1", order: 6, title: "Build the gallery", sopTaskKey: "k-gallery", status: TASK_STATUS.TODO, waitingOn: WAITING_ON.FREELANCER, dueDate: at("2027-01-12", 18) },
  ];
  const helpers = {
    prisma: { aiPmOutbox: { findFirst: async ({ where }) => outbox.find((row) => row.dedupeKey === where.dedupeKey) || null } },
    sopLibrary: {
      resolveForProject: async () => ({
        phases: [
          {
            steps: [
              { sopTaskKey: "k-photos", ...(meta || { needsClientInput: true, clientLabel: "Product photos", clientAsk: "5 to 10 product photos", inputDueDays: 2 }) },
              { sopTaskKey: "k-gallery", needsClientInput: false },
            ],
          },
        ],
      }),
    },
    logger: quiet,
    updateTask: async (_ctx, task, data, why) => {
      Object.assign(task, data);
      changes.push({ task: task.id, data, why });
    },
    updatePhase: async (_ctx, phase, data) => Object.assign(phase, data),
    sendMessage: async (ctx, { kind, toRole, toUserId, composed, dedupeKey }) => {
      if (!composed) return { skipped: "empty" };
      if (!toUserId) return { skipped: "no_recipient" };
      const status = toRole === SENDER_ROLE.CLIENT && mode === "DRAFT" ? "DRAFT" : sendStatus;
      const row = { kind, toRole, body: composed.body, dedupeKey, status, sentAt: status === "SENT" ? ctx.now : null };
      outbox.push(row);
      sent.push(row);
      ctx.run.messages.push({ kind, toRole });
      return status === "BLOCKED" ? { outbox: row, skipped: "blocked" } : { outbox: row };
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
    silent,
    settings: {},
    rules: resolveAiPmSettings({}),
    aiProject: { id: "ai-1", clientMessageMode: mode },
    project: { id: "p-1", title: "Bloom Bakery website", serviceKey: "website" },
    client: PRIYA,
    freelancer: ARJUN,
    phases,
    tasks: ctxTasks,
    run: { messages: [] },
  };
  return { inputs, ctx, sent, escalations, changes, outbox, helpers };
};

const runDay = async (world, dateKey) => {
  world.ctx.now = at(dateKey);
  world.ctx.run = { messages: [] };
  world.ctx.stepMeta = await world.inputs.loadMeta(world.ctx.aiProject, world.ctx.project, "DAILY");
  await world.inputs.runDaily(world.ctx);
};

test("running project: a step that needs the client is asked for once, by the daily run, and the expert is told", async () => {
  const world = fakeWorld();
  await runDay(world, "2027-01-04");
  const ask = world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST);
  assert.equal(ask.length, 1);
  assert.match(ask[0].body, /please share 5 to 10 product photos by Wednesday/);
  const task = world.ctx.tasks[0];
  assert.equal(task.status, TASK_STATUS.BLOCKED);
  assert.equal(task.waitingOn, WAITING_ON.CLIENT);
  assert.ok(world.sent.some((row) => row.kind === OUTBOX_KIND.NOTE && /I have asked Priya to share "Product photos" by Wednesday/.test(row.body)));
  assert.equal(world.ctx.tasks[1].status, TASK_STATUS.TODO, "other steps are not touched");
  // The next day it is not asked again (a reminder instead).
  await runDay(world, "2027-01-05");
  assert.equal(world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST).length, 1);
  assert.equal(world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_CHASE).length, 1);
});

test("running project: drafts wait for a person; a thrown-away request gives the task back", async () => {
  const world = fakeWorld({ mode: "DRAFT" });
  await runDay(world, "2027-01-04");
  await runDay(world, "2027-01-05");
  await runDay(world, "2027-01-06");
  assert.equal(world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST).length, 1, "one draft, not one a day");
  assert.equal(world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_CHASE).length, 0, "no reminders before the request is really sent");
  world.outbox.find((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST).status = "DISCARDED";
  await runDay(world, "2027-01-07");
  const task = world.ctx.tasks[0];
  assert.equal(task.waitingOn, WAITING_ON.FREELANCER);
  assert.equal(task.status, TASK_STATUS.TODO);
  assert.equal(world.ctx.settings.clientInputs["t:t1"].status, "CLOSED");
  await runDay(world, "2027-01-08");
  assert.equal(world.sent.filter((row) => row.kind === OUTBOX_KIND.INPUT_REQUEST).length, 1, "never asked again");
});

test("running project: nobody to ask (no client) gives the task straight back", async () => {
  const world = fakeWorld();
  world.ctx.client = { fullName: "Priya" };
  await runDay(world, "2027-01-04");
  assert.equal(world.ctx.tasks[0].status, TASK_STATUS.TODO);
  assert.equal(world.ctx.tasks[0].waitingOn, WAITING_ON.FREELANCER);
});

test("running project: a step an admin unticked is never asked for", async () => {
  const world = fakeWorld({ meta: { needsClientInput: false } });
  await runDay(world, "2027-01-04");
  assert.equal(world.sent.length, 0);
  assert.equal(world.ctx.tasks[0].status, TASK_STATUS.TODO);
});

test("a task done by a person while waiting closes the request; a client message then changes nothing", async () => {
  const world = fakeWorld();
  await runDay(world, "2027-01-04");
  world.ctx.tasks[0].status = TASK_STATUS.COMPLETED;
  await runDay(world, "2027-01-05");
  assert.equal(world.ctx.settings.clientInputs["t:t1"].status, "CLOSED");
  const before = world.sent.length;
  await world.inputs.onClientMessage(world.ctx, { id: "m1", content: "sent the photos", senderRole: SENDER_ROLE.CLIENT });
  assert.equal(world.sent.length, before);
});

test("the expert waiting for the client: asked again only on a later day, never a blocker for a person", async () => {
  const world = fakeWorld();
  await runDay(world, "2027-01-04");
  const asks = () => world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT).length;
  const sameDay = await world.inputs.onExpertWaiting(world.ctx, { text: "still waiting for the photos from Priya", message: { id: "e1", senderRole: SENDER_ROLE.FREELANCER } });
  assert.equal(sameDay, true);
  assert.equal(asks(), 1, "asked this morning: not again today");
  world.ctx.now = at("2027-01-05", 12);
  world.ctx.run = { messages: [] };
  const nextDay = await world.inputs.onExpertWaiting(world.ctx, { text: "still waiting for the photos from Priya", message: { id: "e2", senderRole: SENDER_ROLE.FREELANCER } });
  assert.equal(nextDay, true);
  assert.equal(asks(), 2);
  assert.match(world.sent.filter((row) => row.toRole === SENDER_ROLE.CLIENT)[1].body, /Arjun needs 5 to 10 product photos from you/);
  assert.equal(world.escalations.length, 0);
  // Not for the client's own messages, not when the expert is not waiting for the client.
  assert.equal(await world.inputs.onExpertWaiting(world.ctx, { text: "waiting for the photos", message: { id: "c1", senderRole: SENDER_ROLE.CLIENT } }), false);
  assert.equal(await world.inputs.onExpertWaiting(world.ctx, { text: "the server is down", message: { id: "e3", senderRole: SENDER_ROLE.FREELANCER } }), false);
  // The reader's tag (WS-B1) is used when it says so.
  assert.equal(
    await world.inputs.onExpertWaiting(world.ctx, { text: "can't continue", tag: { waitingOnClient: true, waitingFor: "the brand fonts" }, message: { id: "e4", senderRole: SENDER_ROLE.FREELANCER } }),
    true
  );
  assert.ok(world.sent.some((row) => row.toRole === SENDER_ROLE.CLIENT && /the brand fonts/.test(row.body)));
});

test("silent runs and a client message that says 'will send' change nothing", async () => {
  const world = fakeWorld({ silent: true });
  await runDay(world, "2027-01-04");
  assert.equal(await world.inputs.onExpertWaiting(world.ctx, { text: "waiting for the photos from the client", message: { id: "e1", senderRole: SENDER_ROLE.FREELANCER } }), false);
  const live = fakeWorld();
  await runDay(live, "2027-01-04");
  const before = live.sent.length;
  await live.inputs.onClientMessage(live.ctx, { id: "m1", content: "I will send the photos tomorrow", senderRole: SENDER_ROLE.CLIENT });
  assert.equal(live.sent.length, before);
  assert.equal(live.ctx.settings.clientInputs["t:t1"].status, "OPEN");
  await live.inputs.onClientMessage(live.ctx, { id: "m2", content: "", attachment: { url: "https://files/x.jpg" }, senderRole: SENDER_ROLE.CLIENT });
  assert.equal(live.ctx.settings.clientInputs["t:t1"].status, "RECEIVED");
  assert.equal(live.ctx.tasks[0].waitingOn, WAITING_ON.FREELANCER);
});

test("progressArgs: what waits for the client, what is on hold, and whether the client was asked today", async () => {
  const world = fakeWorld();
  await runDay(world, "2027-01-04");
  world.ctx.tasks[1].status = TASK_STATUS.BLOCKED;
  world.ctx.tasks[1].waitingOn = WAITING_ON.FREELANCER;
  const args = world.inputs.progressArgs(world.ctx);
  assert.deepEqual(args.waitingFor, [{ ask: "5 to 10 product photos", label: "Product photos" }]);
  assert.deepEqual(args.onHold, ["Build the gallery"]);
  assert.equal(args.blocked, true);
  assert.equal(args.askedToday, true);
});
