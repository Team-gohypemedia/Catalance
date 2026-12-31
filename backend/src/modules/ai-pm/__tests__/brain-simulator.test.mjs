// Test lab (brain/simulator.js + brain/sandbox-world.js): the REAL engine on a sample project in memory.
// No database, no network, no real messages. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/brain-simulator.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";

import { runAiPmSimulation, SIMULATION_SCENARIOS, SIMULATION_LIMITS, listSimulationServices } from "../brain/simulator.js";
import { everyEventTo } from "../event-handling.js";
import { createSandboxPrisma } from "../brain/sandbox-world.js";
import { createComposer } from "../composer.js";

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const scenario = (id) => SIMULATION_SCENARIOS.find((item) => item.id === id);
const lastStep = (result) => result.steps[result.steps.length - 1];
// Round 5 (P2): tests of the manager's alerts run with every event set to "The manager" (Rules → Who handles each event).
const MANAGER = { settings: everyEventTo("manager") };
const allMessages = (result) => result.steps.flatMap((step) => step.messages);
const NOT_READ_WARNING = /does not read the training yet/;

const FAQ = {
  id: "faq_preview",
  question: "Can I see the work before it goes live?",
  answer: "Yes. Every part is shared with you as a preview link first, and nothing goes live until you approve it.",
};

/**
 * A fake LLM routed by what it is asked (like e2e-db createFakeLlm): classifies chat messages, rewords
 * messages a little ("Hi" → "Hello", so a polished message is visible) and answers only from what the
 * prompt gives it (the FAQ answer when the prompt carries it, the agreed work for "which pages").
 */
const createFakeLlm = () => {
  const calls = { tag: 0, polish: 0, answer: 0, other: 0 };
  const complete = async ({ messages } = {}) => {
    const system = String(messages?.[0]?.content || "");
    const user = String(messages?.[messages.length - 1]?.content || "");
    const everything = (messages || []).map((message) => String(message?.content || "")).join("\n");
    if (system.includes("You classify chat messages")) {
      calls.tag += 1;
      const data = JSON.parse(user.slice(user.indexOf("<<<DATA") + 7, user.lastIndexOf("DATA>>>")).trim());
      const results = data.messages.map(({ i, role, scopeCandidate, text }) => {
        if (role === "CLIENT" && scopeCandidate) return { i, type: "SCOPE_CHANGE", isOutsideScope: true, confidence: 0.9, summary: "Wants something new." };
        if (text.includes("?")) return { i, type: "QUESTION", needsAnswer: true, confidence: 0.9, summary: "Asks a question." };
        // A client saying they sent the files is information, not a change (as a real AI reads it).
        if (role === "CLIENT" && /\b(?:sent|shared|uploaded)\b/i.test(text)) return { i, type: "OTHER", confidence: 0.8, summary: "Sent the files." };
        if (role === "CLIENT") return { i, type: "CHANGE_REQUEST", isOutsideScope: false, confidence: 0.85, summary: text.slice(0, 80) };
        return { i, type: "OTHER", confidence: 0.7, summary: "Other." };
      });
      return { content: JSON.stringify({ results }) };
    }
    if (user.includes("<question>")) {
      calls.answer += 1;
      const question = user.slice(user.indexOf("<question>"), user.indexOf("</question>"));
      if (/goes live/i.test(question) && everything.includes("preview link")) return { content: JSON.stringify({ answerable: true, answer: FAQ.answer }) };
      if (/pages/i.test(question) && /agreed work includes/i.test(everything)) {
        return { content: JSON.stringify({ answerable: true, answer: "The agreed work includes a home page, about page, menu page, gallery and contact form." }) };
      }
      return { content: JSON.stringify({ answerable: false }) };
    }
    if (user.includes("<message>")) {
      calls.polish += 1;
      const start = user.indexOf("<message>") + "<message>".length;
      const template = user.slice(start, user.lastIndexOf("</message>")).trim();
      return { content: JSON.stringify({ text: template.replace(/^Hi /, "Hello ") }) };
    }
    calls.other += 1;
    return { content: "{}" };
  };
  return { complete, calls };
};

const MESSAGE_STATUSES = new Set(["SENT", "DRAFT", "QUEUED", "BLOCKED"]);
const AT_RE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{2}:\d{2}$/;

/** The SimulationResult contract (brain/README.md "Test lab"). */
const assertContractShape = (result, label = "") => {
  const where = (path) => `${label} ${path}`;
  assert.equal(typeof result.project?.title, "string", where("project.title"));
  assert.equal(typeof result.project.serviceKey, "string", where("project.serviceKey"));
  assert.equal(typeof result.project.serviceName, "string", where("project.serviceName"));
  assert.ok(Array.isArray(result.project.phases) && result.project.phases.length > 0, where("project.phases"));
  for (const phase of result.project.phases) {
    assert.equal(typeof phase.name, "string", where("phase.name"));
    assert.equal(typeof phase.status, "string", where("phase.status"));
    assert.ok(Array.isArray(phase.tasks), where("phase.tasks"));
    for (const task of phase.tasks) {
      assert.equal(typeof task.title, "string", where("task.title"));
      assert.equal(typeof task.status, "string", where("task.status"));
    }
  }
  assert.equal(typeof result.usedAi, "boolean", where("usedAi"));
  assert.ok(Array.isArray(result.warnings) && result.warnings.every((item) => typeof item === "string"), where("warnings"));
  assert.ok(Array.isArray(result.steps) && result.steps.length > 0, where("steps"));
  result.steps.forEach((step, index) => {
    assert.equal(step.index, index, where("step.index"));
    assert.equal(typeof step.label, "string", where("step.label"));
    assert.match(step.at, AT_RE, where("step.at"));
    assert.ok(["system", "client", "expert"].includes(step.actor), where("step.actor"));
    if (step.actor !== "system" && step.text !== undefined) assert.equal(typeof step.text, "string", where("step.text"));
    for (const message of step.messages) {
      assert.ok(["CLIENT", "FREELANCER", "PM"].includes(message.to), where(`message.to ${message.to}`));
      assert.ok(message.toName === null || typeof message.toName === "string", where("message.toName"));
      assert.equal(typeof message.kind, "string", where("message.kind"));
      assert.ok(message.subject === null || typeof message.subject === "string", where("message.subject"));
      assert.ok(typeof message.body === "string" && message.body.length > 0, where("message.body"));
      assert.ok(Array.isArray(message.channels), where("message.channels"));
      assert.ok(MESSAGE_STATUSES.has(message.status), where(`message.status ${message.status}`));
      assert.equal(typeof message.polished, "boolean", where("message.polished"));
      assert.ok(message.language === null || typeof message.language === "string", where("message.language"));
      assert.ok(message.trace === null || (typeof message.trace === "object" && !Array.isArray(message.trace)), where("message.trace"));
    }
    for (const escalation of step.escalations) {
      for (const key of ["type", "title", "whatHappened", "decisionNeeded"]) assert.equal(typeof escalation[key], "string", where(`escalation.${key}`));
    }
    for (const read of step.reads) {
      assert.ok(["client", "expert", "team"].includes(read.actor), where("read.actor"));
      assert.equal(typeof read.text, "string", where("read.text"));
      assert.equal(typeof read.type, "string", where("read.type"));
      assert.ok(read.confidence === null || typeof read.confidence === "number", where("read.confidence"));
      assert.ok(read.summary === null || typeof read.summary === "string", where("read.summary"));
    }
    assert.ok(Array.isArray(step.changes) && step.changes.every((item) => typeof item === "string"), where("step.changes"));
  });
};

/** A stand-in for the real Prisma client: reads are answered (and counted), any write throws. */
const makeReadOnlyPrisma = ({ sops = [], failReads = false } = {}) => {
  const reads = [];
  const writes = [];
  const READ_METHODS = new Set(["findMany", "findFirst", "findUnique", "findFirstOrThrow", "findUniqueOrThrow", "count", "aggregate", "groupBy"]);
  const model = (name) =>
    new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== "string" || method === "then") return undefined;
          return async () => {
            if (!READ_METHODS.has(method)) {
              writes.push(`${name}.${method}`);
              throw new Error(`The Test lab tried to write to the real database: ${name}.${method}`);
            }
            reads.push(`${name}.${method}`);
            if (failReads) throw new Error("database is down");
            if (name === "aiPmSop" && method === "findMany") return structuredClone(sops);
            return method === "findMany" ? [] : method === "count" ? 0 : null;
          };
        },
      }
    );
  const prisma = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key !== "string" || key === "then") return undefined;
        if (key.startsWith("$")) {
          return async () => {
            writes.push(key);
            throw new Error(`The Test lab called the real database: ${key}`);
          };
        }
        return model(key);
      },
    }
  );
  return { prisma, reads, writes };
};

const TEAM_WEBSITE_SOP = {
  serviceKey: "website",
  name: "Website (team version)",
  active: true,
  keywords: ["website"],
  phases: [
    {
      id: "1",
      name: "Design",
      order: 1,
      steps: [
        { id: "d1", title: "Home page design", doneDefinition: "The home page design is shared as a link", typicalDays: 2 },
        { id: "d2", title: "Menu page design", doneDefinition: "The menu page design is shared as a link", typicalDays: 2 },
      ],
    },
    {
      id: "2",
      name: "Build",
      order: 2,
      steps: [{ id: "b1", title: "Build all pages", doneDefinition: "All pages work on a test link", typicalDays: 4 }],
    },
  ],
};

// ---------------------------------------------------------------------------------------------
// Scenarios and the contract
// ---------------------------------------------------------------------------------------------

test("SIMULATION_SCENARIOS: ready scripts with plain titles, starting with start", () => {
  assert.ok(SIMULATION_SCENARIOS.length >= 6 && SIMULATION_SCENARIOS.length <= 20); // WS-D: more ready scripts (payment point, final handover)
  const ids = SIMULATION_SCENARIOS.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const item of SIMULATION_SCENARIOS) {
    assert.match(item.id, /^[a-z0-9-]+$/);
    assert.ok(item.title && item.title.length < 40, item.id);
    assert.ok(item.description && item.description.length > 40, item.id);
    // WS-E: a script may also begin with the client's first payment ("pay": the AI starts before the hire).
    assert.ok(["start", "pay"].includes(item.steps[0].action) && Object.keys(item.steps[0]).length === 1, item.id);
    assert.ok(item.steps.length <= SIMULATION_LIMITS.maxSteps);
    for (const step of item.steps) {
      // WS-C: "evening" is the evening check (the same evening alert about a silent expert).
      assert.ok(["start", "pay", "hire", "daily", "followup", "evening", "approve"].includes(step.action) || (["client", "expert"].includes(step.actor) && step.text), `${item.id}: ${JSON.stringify(step)}`);
    }
  }
  assert.ok(Object.isFrozen(SIMULATION_SCENARIOS) && Object.isFrozen(SIMULATION_SCENARIOS[0].steps));
});

test("every scenario runs without the AI and returns the contract shape", async (t) => {
  const started = Date.now();
  for (const item of SIMULATION_SCENARIOS) {
    const result = await runAiPmSimulation({ steps: item.steps });
    assertContractShape(result, item.id);
    assert.equal(result.usedAi, false);
    assert.equal(result.steps.length, item.steps.length, `${item.id}: every step ran`);
    assert.ok(result.steps.every((step) => !step.problem), `${item.id}: ${JSON.stringify(result.steps.map((step) => step.problem).filter(Boolean))}`);
    assert.ok(result.warnings.some((warning) => /The AI was off for this test/.test(warning)));
    assert.ok(result.warnings.some((warning) => /Links are not opened/.test(warning)));
    assert.equal(result.project.title, "Bloom Bakery website");
  }
  t.diagnostic(`all ${SIMULATION_SCENARIOS.length} scenarios without the AI: ${Date.now() - started} ms`);
});

test("every scenario runs with a (fake) AI routed by prompt", async (t) => {
  const started = Date.now();
  for (const item of SIMULATION_SCENARIOS) {
    const llm = createFakeLlm();
    const result = await runAiPmSimulation({ steps: item.steps, useAi: true, llm });
    assertContractShape(result, item.id);
    assert.equal(result.usedAi, true);
    assert.ok(result.steps.every((step) => !step.problem), item.id);
    assert.ok(!result.warnings.some((warning) => /The AI was off/.test(warning)));
    assert.ok(llm.calls.polish > 0, `${item.id}: the wording step asked the AI`);
    assert.ok(allMessages(result).some((message) => message.polished), `${item.id}: a polished message is shown as polished`);
  }
  t.diagnostic(`all ${SIMULATION_SCENARIOS.length} scenarios with the fake AI: ${Date.now() - started} ms`);
});

test("useAi without an AI client runs on the fixed wording and says so", async () => {
  const result = await runAiPmSimulation({ steps: scenario("first-day").steps, useAi: true, llm: null });
  assert.equal(result.usedAi, false);
  assert.ok(result.warnings.some((warning) => /not set up on this server/.test(warning)));
});

// ---------------------------------------------------------------------------------------------
// What the AI does
// ---------------------------------------------------------------------------------------------

test("start: the expert's welcome is sent, the client's waits as a draft (setting AUTO sends it)", async () => {
  const result = await runAiPmSimulation({ steps: [{ action: "start" }] });
  const [start] = result.steps;
  assert.equal(start.at, "Mon 10:00");
  assert.equal(start.actor, "system");
  const expert = start.messages.find((message) => message.kind === "KICKOFF" && message.to === "FREELANCER");
  const client = start.messages.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT");
  assert.equal(expert.status, "SENT");
  assert.equal(expert.toName, "Arjun Mehta");
  assert.match(expert.body, /^Hi Arjun, /);
  assert.deepEqual(expert.channels, ["CHAT", "WHATSAPP", "EMAIL"]);
  assert.equal(client.status, "DRAFT");
  assert.equal(client.toName, "Priya Sharma");
  assert.match(client.body, /your website/);
  assert.ok(start.changes[0].startsWith("The plan was made from the Website steps"));
  assert.ok(start.changes.some((change) => /Phase “Onboarding & Requirements” has started/.test(change)));

  const auto = await runAiPmSimulation({ content: { settings: { newProjectClientMode: "AUTO" } }, steps: [{ action: "start" }] });
  assert.equal(auto.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "CLIENT").status, "SENT");
});

test("a team-reworded daily intro (content.messages) appears in the morning message", async (t) => {
  const intro = "Good morning {name}! Your list for {project} today:";
  const content = { messages: { "daily.intro": intro } };
  const probe = await createComposer({ llm: null, logger: { warn() {} } }).dailyTasks({
    project: { title: "Bloom Bakery website" },
    freelancer: { fullName: "Arjun Mehta" },
    tasks: [{ title: "Home page design" }],
    brain: content,
  });
  if (!String(probe?.body || "").includes("Good morning Arjun!")) {
    t.skip("composer.js does not use the team's reworded messages yet (the brain argument has not landed)");
    return;
  }
  const result = await runAiPmSimulation({ content, steps: scenario("first-day").steps });
  if (result.warnings.some((warning) => NOT_READ_WARNING.test(warning))) {
    t.skip("engine.js does not read the training yet (deps.getBrain has not landed)");
    return;
  }
  const daily = result.steps[1].messages.find((message) => message.kind === "DAILY_TASKS");
  assert.ok(daily.body.startsWith("Good morning Arjun! Your list for the Bloom Bakery website today:"), daily.body);
  if (daily.trace?.overrides) assert.ok(daily.trace.overrides.includes("daily.intro"));
});

// WS-B1: the client always gets the fixed holding reply for what the AI does not answer. Round 5 (P5): with Rules
// "The AI answers payment questions" (on by default) the payment part is answered from the plan with fixed texts;
// the discount still goes to a person. With the rule off, the whole message goes to a person as before.
test("a money question: the payment part is answered from the plan, the discount goes to a person as MONEY", async () => {
  for (const useAi of [false, true]) {
    const result = await runAiPmSimulation({ content: MANAGER, steps: scenario("client-money").steps, useAi, llm: useAi ? createFakeLlm() : null });
    const step = lastStep(result);
    assert.deepEqual(step.reads.map((read) => read.type), ["MONEY"]);
    const decision = step.escalations.find((escalation) => escalation.type === "MONEY");
    assert.ok(decision, `useAi=${useAi}`);
    const toClient = step.messages.filter((message) => message.to === "CLIENT");
    assert.deepEqual(toClient.map((message) => message.kind), ["MONEY_ANSWER", "HOLDING"], "the plan's answer, then the holding reply for the discount");
    assert.match(toClient[0].body, /The next payment, ₹[\d,]+ \+ ₹[\d,]+ GST = ₹[\d,]+, is due/);
    assert.equal(toClient[0].status, "SENT", "a fixed payment text: sent even though client messages are drafts in the Test lab");
    assert.ok(!/discount/i.test(toClient[0].body), "the discount is never answered");
    assert.match(toClient[1].body, /^Good question\. Our team will reply about payments shortly \(Mon to Sat, 9am to 9pm\)\.$/);
    assert.equal(toClient[1].status, "SENT", "sent even though client messages are drafts in the Test lab");
    assert.ok(!allMessages(result).some((message) => message.kind === "ANSWER"));
    const alert = step.messages.find((message) => message.kind === "ESCALATION");
    assert.equal(alert.to, "PM");
    // Round 3: alerts to the PM are grouped per project, so the alert waits 2 minutes in the queue.
    assert.equal(alert.status, "QUEUED");
  }
  // Rules "The AI answers payment questions" off: only the holding reply, as before round 5.
  const off = await runAiPmSimulation({ content: { settings: { ...MANAGER.settings, moneyAnswers: false } }, steps: scenario("client-money").steps });
  const offStep = lastStep(off);
  assert.deepEqual(offStep.messages.filter((message) => message.to === "CLIENT").map((message) => message.kind), ["HOLDING"]);
  assert.ok(offStep.escalations.some((escalation) => escalation.type === "MONEY"));
});

test("an FAQ in the training answers a matching client question", async (t) => {
  const content = { faqs: [FAQ] };
  const steps = [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Can I see the website before it goes live?" }];
  const probe = await createComposer({ llm: createFakeLlm(), logger: { warn() {} } }).answer({
    project: { title: "Bloom Bakery website" },
    person: { fullName: "Priya Sharma" },
    question: "Can I see the website before it goes live?",
    role: "CLIENT",
    context: { sources: ["The project has 4 phases."] },
    brain: content,
  });
  if (!String(probe?.body || "").includes("preview link")) {
    t.skip("composer.js does not use the training's FAQs for answers yet (knowledge support has not landed)");
    return;
  }
  const result = await runAiPmSimulation({ content, steps, useAi: true, llm: createFakeLlm() });
  if (result.warnings.some((warning) => NOT_READ_WARNING.test(warning))) {
    t.skip("engine.js does not read the training yet (deps.getBrain has not landed)");
    return;
  }
  const step = lastStep(result);
  const answer = step.messages.find((message) => message.kind === "ANSWER");
  assert.ok(answer, `an answer was written: ${JSON.stringify(step)}`);
  assert.equal(answer.to, "CLIENT");
  assert.equal(answer.status, "DRAFT");
  assert.match(answer.body, /preview link/);
  assert.ok(!step.escalations.length, "no person needed");
  if (answer.trace?.knowledge) assert.ok(answer.trace.knowledge.some((item) => item.type === "faq" && item.id === FAQ.id));
});

test("the project details answer a question when the AI is on; with it off the question goes to a person", async () => {
  const on = await runAiPmSimulation({ steps: scenario("client-question").steps, useAi: true, llm: createFakeLlm() });
  const answer = lastStep(on).messages.find((message) => message.kind === "ANSWER");
  assert.ok(answer);
  assert.match(answer.body, /home page, about page, menu page/);

  const off = await runAiPmSimulation({ steps: scenario("client-question").steps });
  const step = lastStep(off);
  assert.equal(step.reads[0].type, "QUESTION");
  if (!step.messages.some((message) => message.kind === "ANSWER")) assert.ok(step.escalations.some((escalation) => escalation.type === "UNCLEAR"));
});

// Round 5 (P1): the client approving task by task is Rules → Client approves "Each task" (the default is once for each part).
const PER_TASK = { settings: { clientApproves: "per_task" } };

test("expert finishes a task: link checked, client asked, Approve completes it", async () => {
  const result = await runAiPmSimulation({ content: PER_TASK, steps: scenario("expert-finishes-task").steps });
  const [, daily, done, approve, nextDay] = result.steps;
  assert.equal(daily.at, "Tue 10:00");
  assert.equal(done.at, "Tue 10:10");
  assert.equal(done.actor, "expert");
  assert.equal(done.reads[0].type, "STATUS_REPLY");
  assert.ok(done.changes.includes("“Review client proposal and define website sitemap” is now done (link checked) and waits for the client's review"), done.changes.join(" | "));
  const ask = done.messages.find((message) => message.kind === "APPROVAL_REQUEST");
  assert.equal(ask.to, "CLIENT");
  assert.equal(ask.status, "DRAFT");
  assert.match(ask.body, /https:\/\/example\.com\/bloom\/task1/);
  assert.equal(approve.actor, "client");
  assert.ok(approve.changes.includes("“Review client proposal and define website sitemap” is approved by the client and complete"));
  assert.equal(nextDay.at, "Wed 10:00");
  const list = nextDay.messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.ok(!/sitemap/i.test(list), "a finished task is not sent again");
  const task = result.project.phases[0].tasks.find((item) => /sitemap/.test(item.title));
  assert.equal(task.status, "COMPLETED");
});

test("round 5: once for each part (the default): a finished task is not put to the client, Approve waits for the whole part", async () => {
  const result = await runAiPmSimulation({ steps: scenario("expert-finishes-task").steps });
  const [, , done, approve, nextDay] = result.steps;
  assert.ok(done.changes.some((change) => /sitemap” is now done \(link checked\)/.test(change)), done.changes.join(" | "));
  assert.equal(done.messages.filter((message) => message.kind === "APPROVAL_REQUEST").length, 0, "no approval request for one task");
  assert.equal(approve.problem, undefined);
  assert.ok(approve.changes.some((change) => /approves once for the whole part/.test(change)), approve.changes.join(" | "));
  assert.ok(!approve.changes.some((change) => /approved by the client and complete/.test(change)));
  const list = nextDay.messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.ok(!/sitemap/i.test(list), "a finished task is not sent again");
  const task = result.project.phases[0].tasks.find((item) => /sitemap/.test(item.title));
  assert.equal(task.status, "VERIFIED", "finished and checked, completed with its part");
  assert.ok(!result.warnings.some((warning) => /did not go through/.test(warning)), result.warnings.join(" | "));
});

// WS-B2 (intended change): the website's first part has steps that need the client (access, logo and
// photos), so the client sends them first; then the expert's list has all four tasks again.
test("a whole part done: waits for approval, Approve approves it, the next part starts", async () => {
  const steps = [
    { action: "start" },
    { actor: "client", text: "I have sent the logo, photos, page text and hosting access." },
    { action: "daily" },
    { actor: "expert", text: "1 done https://example.com/bloom/access\n2 done https://example.com/bloom/sitemap\n3 done https://example.com/bloom/content\n4 done https://example.com/bloom/plan" },
    { action: "approve" },
    { action: "daily" },
  ];
  const result = await runAiPmSimulation({ steps });
  const [, sent, , done, approve, nextDay] = result.steps;
  assert.ok(sent.messages.some((message) => message.kind === "NOTE" && message.to === "FREELANCER" && /has shared/.test(message.body)), "the expert is told at once");
  assert.ok(done.changes.includes("Phase “Onboarding & Requirements” is waiting for the client's approval"), done.changes.join(" | "));
  assert.ok(done.messages.some((message) => message.kind === "APPROVAL_REQUEST" && message.to === "CLIENT"));
  assert.ok(approve.changes.some((change) => /Phase “Onboarding & Requirements” is approved by the client/.test(change)));
  assert.ok(approve.changes.some((change) => /Phase “Core Execution & 50% Delivery” has started/.test(change)));
  // WS-D: Rules "Project manager confirms each approval" is off by default: the approval completes the part.
  assert.ok(!approve.escalations.some((escalation) => escalation.type === "PHASE_READY"));
  assert.ok(approve.changes.includes("Phase “Onboarding & Requirements” is approved by the client and complete in Catalance"), approve.changes.join(" | "));
  // WS-D: the next part's tasks go to the expert right after the approval; the next morning they are carried over.
  assert.match(approve.messages.find((message) => message.kind === "DAILY_TASKS").body, /Setup development environment/);
  assert.match(nextDay.messages.find((message) => message.kind === "DAILY_TASKS").body, /setup development environment/i);
  assert.equal(result.project.phases[0].status, "APPROVED");
  assert.equal(result.project.phases[1].status, "IN_PROGRESS");
});

// WS-B2 (intended change): waiting for the client is not a blocker for a person any more. The client is
// asked directly with a date, the expert is told, and nobody is told the work is on track.
test("expert is stuck waiting for the client: the client is asked with a date, no person yet, never 'on track'", async () => {
  const result = await runAiPmSimulation({ steps: scenario("expert-stuck").steps });
  const step = result.steps[2];
  assert.equal(step.reads[0].type, "BLOCKER");
  assert.ok(!step.escalations.length, `no person yet: ${JSON.stringify(step.escalations)}`);
  const ask = step.messages.find((message) => message.kind === "INPUT_REQUEST");
  assert.ok(ask, JSON.stringify(step.messages));
  assert.equal(ask.to, "CLIENT");
  assert.ok(MESSAGE_STATUSES.has(ask.status));
  assert.match(ask.body, /needs the menu from you/);
  assert.match(ask.body, /by tomorrow/);
  const note = step.messages.find((message) => message.kind === "NOTE" && message.to === "FREELANCER");
  assert.match(note.body, /I have asked Priya for "Menu" by tomorrow/);
  const nextDay = lastStep(result);
  assert.ok(!nextDay.messages.some((message) => message.kind === "INPUT_REQUEST"), "not asked twice");
  // The client hears every morning: the daily update, or (when nothing moved) the reminder for what is still missing.
  const update = nextDay.messages.find((message) => message.kind === "PROGRESS") || nextDay.messages.find((message) => message.kind === "INPUT_CHASE");
  assert.ok(update, "the client still hears from us");
  assert.doesNotMatch(update.body, /on track|as planned/i);
  assert.match(update.body, /waiting for .*the menu from you|still need .*the menu/);
  for (const message of allMessages(result).filter((item) => item.to === "CLIENT" && item.kind === "PROGRESS")) assert.doesNotMatch(message.body, /on track|as planned/i);
});

test("first day: the website client is asked for access, logo and photos with a date; the expert is told", async () => {
  const result = await runAiPmSimulation({ steps: scenario("first-day").steps });
  const start = result.steps[0];
  const ask = start.messages.find((message) => message.kind === "INPUT_REQUEST");
  assert.ok(ask, JSON.stringify(start.messages.map((message) => message.kind)));
  assert.equal(ask.to, "CLIENT");
  assert.match(ask.body, /by Wednesday/);
  assert.match(ask.body, /1\. Access to your hosting and domain/);
  assert.match(ask.body, /2\. Your logo, 5 to 10 photos and the text for each page/);
  const kickoff = start.messages.find((message) => message.kind === "KICKOFF" && message.to === "FREELANCER");
  assert.match(kickoff.body, /I have asked Priya to share "Website access and brand details" and "Logo, photos and page text" by Wednesday/);
  // round 6 (R2): the website is now sold at its own price row ("2 to 3 weeks"), so the first part is tighter.
  assert.match(kickoff.body, /\(by Wednesday\)/, "the expert sees the due dates");
  assert.match(kickoff.body, /\(by Friday\)/, "the expert sees the due dates");
  const waiting = result.project.phases[0].tasks.filter((task) => task.waitingForClient);
  assert.equal(waiting.length, 2);
  assert.ok(waiting.every((task) => task.statusText === "Waiting for the client"));
  assert.ok(result.project.phases[0].tasks.every((task) => typeof task.dueText === "string" && task.dueText));
});

test("first day: a social media client is asked for page access and brand files", async () => {
  const services = await listSimulationServices();
  const social = services.find((service) => /social/i.test(service.key));
  assert.ok(social, JSON.stringify(services));
  const result = await runAiPmSimulation({ serviceKey: social.key, steps: scenario("first-day").steps });
  assert.equal(result.project.serviceKey, social.key);
  const ask = result.steps[0].messages.find((message) => message.kind === "INPUT_REQUEST");
  assert.ok(ask, JSON.stringify(result.steps[0].messages.map((message) => message.kind)));
  assert.equal(ask.to, "CLIENT");
  assert.match(ask.body, /access to your social media pages/);
  assert.match(ask.body, /by Wednesday/);
  assert.doesNotMatch(ask.body, /password|credential|budget/i);
  const kickoff = result.steps[0].messages.find((message) => message.kind === "KICKOFF" && message.to === "FREELANCER");
  assert.match(kickoff.body, /I have asked Priya to share "Social page access and brand files" by Wednesday/);
});

test("client wants something new: no task, a person decides", async () => {
  for (const useAi of [false, true]) {
    const result = await runAiPmSimulation({ steps: scenario("client-new-feature").steps, useAi, llm: useAi ? createFakeLlm() : null });
    const step = lastStep(result);
    assert.ok(step.escalations.some((escalation) => escalation.type === "SCOPE_CHANGE"), `useAi=${useAi}`);
    assert.ok(!step.changes.some((change) => /New task/.test(change)));
    // WS-B1: a holding reply, no promise ("may be new" without AI, "not in your plan" when the AI judged it).
    const toClient = step.messages.filter((message) => message.to === "CLIENT");
    assert.deepEqual(toClient.map((message) => message.kind), ["HOLDING"], `useAi=${useAi}`);
    assert.match(toClient[0].body, useAi ? /^Good idea\. This isn't in your current plan\. Our team will share the price shortly\.$/ : /^Good idea\. Our team will check whether this is in your current plan/);
  }
});

// WS-B1: the client's exact words, sent to the expert and confirmed to the client right away; 2 rounds
// included by default; the old sitemap is not put to the client for approval again.
test("client asks for changes: a change task in the client's words, change round 1, first in the next list", async () => {
  const result = await runAiPmSimulation({ steps: scenario("client-changes").steps });
  const change = result.steps[3];
  assert.equal(change.reads[0].type, "CHANGE_REQUEST");
  assert.ok(
    change.changes.includes("New task for the expert: “Change: Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story” (a change the client asked for)"),
    change.changes.join(" | ")
  );
  // Round 4: no limit on change rounds by default.
  assert.ok(change.changes.includes("Phase “Onboarding & Requirements”: change 1 (no limit)"), change.changes.join(" | "));
  const confirm = change.messages.find((message) => message.kind === "CHANGE_CONFIRM");
  assert.equal(confirm.to, "CLIENT");
  assert.equal(confirm.status, "SENT");
  assert.doesNotMatch(confirm.body, /round/);
  assert.match(confirm.body, /Gallery before the Menu page and rename About to Our Story/);
  const toExpert = change.messages.find((message) => message.kind === "CHANGE_TASK");
  assert.equal(toExpert.to, "FREELANCER");
  assert.match(toExpert.body, /The client's words: "Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story"/);
  const next = lastStep(result);
  const list = next.messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.match(list.split("\n").find((line) => /^1\./.test(line)), /Client change: please change the sitemap: put the Gallery before the Menu page and rename About to Our Story/);
  assert.ok(result.project.phases[0].tasks.some((task) => task.isChangeRequest));
  // WS-B2: on a morning with only a reminder for the client's files, that reminder replaces the daily update.
  const update = next.messages.find((message) => message.kind === "PROGRESS");
  if (update) assert.ok(!/sitemap/i.test(update.body), `the old sitemap is not put up for approval again: ${update.body}`);
  assert.ok(!next.messages.some((message) => message.kind === "APPROVAL_REQUEST"));
});

// WS-C: reminder at 15:00, alert the same evening (19:00), firm reminder after 48 hours, takeover and a
// note to the client after 72 hours (was: reminder at 17:00, alert a working day later).
test("silent expert: reminder at 15:00, alert the same evening, firm reminder, then takeover", async () => {
  const result = await runAiPmSimulation({ content: MANAGER, steps: scenario("silent-expert").steps });
  assert.deepEqual(result.steps.map((step) => step.at), ["Mon 10:00", "Tue 10:00", "Tue 15:00", "Tue 19:00", "Wed 10:00", "Thu 10:00", "Fri 10:00"]);
  assert.match(result.steps[3].label, /Evening check \(19:00\)/);
  assert.ok(result.steps[2].messages.some((message) => message.kind === "REMINDER" && message.to === "FREELANCER"));
  assert.ok(!result.steps[2].escalations.some((escalation) => escalation.type === "FREELANCER_SILENT"));
  const alert = result.steps[3].escalations.find((escalation) => escalation.type === "FREELANCER_SILENT");
  assert.ok(alert, "the same evening");
  assert.match(alert.whatHappened, /afternoon reminder/);
  assert.ok(result.steps[3].messages.some((message) => message.kind === "ESCALATION" && message.to === "PM"));
  assert.ok(!result.steps[4].escalations.length, "no second alert the next morning");
  const firm = result.steps[5].messages.find((message) => message.kind === "REMINDER" && message.to === "FREELANCER");
  assert.ok(firm, "firm reminder after 48 hours");
  assert.match(firm.body, /have not heard from you/);
  assert.ok(result.steps[5].messages.some((message) => message.kind === "NOTE" && message.to === "PM"), "the project manager is told");
  const takeover = lastStep(result).escalations.find((escalation) => escalation.type === "EXPERT_TAKEOVER");
  assert.ok(takeover, "takeover after 72 hours");
  const notice = lastStep(result).messages.find((message) => message.kind === "DELAY_NOTICE" && message.to === "CLIENT");
  assert.ok(notice, "the client is told");
  assert.match(notice.body, /we're on it/i);
  assert.doesNotMatch(notice.body, /expert|freelancer|late|silent/i, "no blame");
});

test("silent expert: a reply before the evening means no alert", async () => {
  const steps = [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "Working on the sitemap now, will share it by evening." }, { action: "evening" }];
  const result = await runAiPmSimulation({ steps });
  assert.ok(!result.steps.some((step) => step.escalations.some((escalation) => escalation.type === "FREELANCER_SILENT")));
});

test("Hinglish client: with language auto, the client's update is in Hinglish", async (t) => {
  const result = await runAiPmSimulation({ content: { settings: { language: "auto" } }, steps: scenario("hinglish-client").steps });
  if (result.warnings.some((warning) => NOT_READ_WARNING.test(warning))) {
    t.skip("engine.js does not read the training yet (deps.getBrain has not landed), so language auto cannot work");
    return;
  }
  // The client's morning message: the daily update, or the reminder for the files (WS-B2) when nothing moved.
  const morning = (step) => step.messages.find((message) => message.to === "CLIENT" && ["PROGRESS", "INPUT_CHASE"].includes(message.kind));
  const update = morning(lastStep(result));
  assert.equal(update.language, "hinglish", update.body);
  const english = await runAiPmSimulation({ steps: scenario("hinglish-client").steps });
  assert.equal(morning(lastStep(english)).language, "en");
});

test("the morning and afternoon runs follow the hours in Rules", async () => {
  const result = await runAiPmSimulation({ content: { settings: { dailyRunHour: 11, followupHour: 16 } }, steps: [{ action: "start" }, { action: "daily" }, { action: "followup" }, { action: "daily" }] });
  assert.deepEqual(result.steps.map((step) => step.at), ["Mon 10:00", "Mon 11:00", "Mon 16:00", "Tue 11:00"]);
});

// ---------------------------------------------------------------------------------------------
// Services, the real database (read only), the network
// ---------------------------------------------------------------------------------------------

test("services: website is the default; another service gets its own plan and sample title", async () => {
  const services = await listSimulationServices();
  assert.equal(services[0].key, "website");
  assert.ok(services.some((service) => service.key === "seo"));

  const seo = await runAiPmSimulation({ serviceKey: "seo", steps: [{ action: "start" }] });
  assert.equal(seo.project.serviceKey, "seo");
  assert.equal(seo.project.title, "Bloom Bakery SEO");
  assert.match(seo.project.phases[0].tasks[0].title, /website access, GMB access/);
  assert.match(seo.steps[0].messages.find((message) => message.to === "CLIENT").body, /your SEO work/);

  const titled = await runAiPmSimulation({ serviceKey: "seo", projectTitle: "  Sharma Dental clinic  ", steps: [{ action: "start" }] });
  assert.equal(titled.project.title, "Sharma Dental clinic");
  assert.match(titled.project.phases[0].tasks[0].title, /GMB access/, "the plan follows the chosen service, not the title");

  const unknown = await runAiPmSimulation({ serviceKey: "no_such_service", steps: [{ action: "start" }] });
  assert.equal(unknown.project.serviceKey, "website");
  assert.ok(unknown.warnings.some((warning) => /no active SOP for "no_such_service"/.test(warning)));
});

test("the real prisma is only read: DB SOPs win, nothing is ever written", async () => {
  const db = makeReadOnlyPrisma({ sops: [TEAM_WEBSITE_SOP] });
  const result = await runAiPmSimulation({
    prisma: db.prisma,
    content: PER_TASK,
    steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "Home page design is done, here is the link https://example.com/home" }, { action: "approve" }],
  });
  assert.equal(result.project.serviceName, "Website (team version)");
  assert.deepEqual(result.project.phases.map((phase) => phase.name), ["Design", "Build"]);
  assert.ok(result.steps[2].changes.includes("“Home page design” is now done (link checked) and waits for the client's review"), result.steps[2].changes.join(" | "));
  assert.ok(result.steps[3].changes.includes("“Home page design” is approved by the client and complete"));
  assert.deepEqual(await listSimulationServices({ prisma: db.prisma }).then((list) => list[0]), { key: "website", name: "Website (team version)" });

  for (const item of SIMULATION_SCENARIOS) {
    await runAiPmSimulation({ prisma: db.prisma, steps: item.steps });
    await runAiPmSimulation({ prisma: db.prisma, steps: item.steps, useAi: true, llm: createFakeLlm() });
  }
  assert.deepEqual(db.writes, [], "no write and no raw call on the real database");
  assert.ok(db.reads.length > 0 && db.reads.every((read) => read === "aiPmSop.findMany"), `only the SOP list is read: ${[...new Set(db.reads)]}`);

  const down = makeReadOnlyPrisma({ failReads: true });
  const fallback = await runAiPmSimulation({ prisma: down.prisma, steps: [{ action: "start" }] });
  assert.equal(fallback.project.serviceName, "Website");
  assert.ok(fallback.warnings.some((warning) => /could not be read from the database/.test(warning)));
  assert.deepEqual(down.writes, []);
});

test("no network: no fetch and no DNS lookup, with or without the AI", async (t) => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalLookup = dns.promises.lookup;
  const originalCallbackLookup = dns.lookup;
  globalThis.fetch = async (url) => {
    calls.push(`fetch ${url}`);
    throw new Error("network is off in this test");
  };
  dns.promises.lookup = async (host) => {
    calls.push(`dns ${host}`);
    throw new Error("network is off in this test");
  };
  dns.lookup = (host, ...rest) => {
    calls.push(`dns ${host}`);
    const callback = rest.find((item) => typeof item === "function");
    callback?.(new Error("network is off in this test"));
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    dns.promises.lookup = originalLookup;
    dns.lookup = originalCallbackLookup;
  });
  const linky = [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "Sitemap done https://www.figma.com/file/abc and http://localhost:3000/x" }];
  for (const steps of [...SIMULATION_SCENARIOS.map((item) => item.steps), linky]) {
    await runAiPmSimulation({ steps });
    await runAiPmSimulation({ steps, useAi: true, llm: createFakeLlm() });
  }
  assert.deepEqual(calls, []);
});

// ---------------------------------------------------------------------------------------------
// Limits and robustness
// ---------------------------------------------------------------------------------------------

test("limits: at most 30 steps, text cut to 1000 characters, unknown steps skipped, start added", async () => {
  const many = await runAiPmSimulation({ steps: [{ action: "start" }, ...Array.from({ length: 40 }, () => ({ action: "daily" }))] });
  assert.equal(many.steps.length, SIMULATION_LIMITS.maxSteps);
  assert.ok(many.warnings.some((warning) => /Only the first 30 steps/.test(warning)));
  assert.ok(many.steps.every((step) => !/Sun/.test(step.at)), "no run on a Sunday");

  const long = "Please change the menu colours. ".repeat(80);
  const result = await runAiPmSimulation({ steps: [{ actor: "client", text: long }, { action: "dance" }, { actor: "expert", text: "   " }, "daily", { action: "daily" }] });
  assert.equal(result.steps[0].auto, true, "a start was added");
  assert.equal(result.steps[0].label, "Start the AI (added automatically)");
  assert.equal(result.steps[1].text.length, SIMULATION_LIMITS.maxTextChars);
  assert.equal(result.steps[1].input, 0);
  assert.equal(result.steps.length, 3);
  for (const pattern of [/did not begin with "Start the AI"/, /cut to 1000 characters/, /Step 2 was not understood/, /Step 3 has no text/, /Step 4 is not a step/]) {
    assert.ok(result.warnings.some((warning) => pattern.test(warning)), `${pattern}: ${result.warnings.join(" | ")}`);
  }

  const empty = await runAiPmSimulation({});
  assert.equal(empty.steps.length, 1);
  assert.equal(empty.steps[0].auto, true);
});

test("a step that cannot work becomes a warning, not a crash", async () => {
  const result = await runAiPmSimulation({ steps: [{ action: "start" }, { action: "approve" }, { action: "start" }, { action: "daily" }] });
  assert.equal(result.steps.length, 4);
  assert.match(result.steps[1].problem, /Nothing was waiting for the client's approval/);
  assert.match(result.steps[2].problem, /already running/);
  assert.ok(result.warnings.some((warning) => /Step 2 .*Nothing was waiting/.test(warning)));
  assert.ok(result.steps[3].messages.some((message) => message.kind === "DAILY_TASKS"), "later steps still run");

  // An AI that fails on every call: fixed wording and rules are used, nothing crashes.
  const broken = { complete: async () => Promise.reject(new Error("AI is down")) };
  for (const item of SIMULATION_SCENARIOS) {
    const out = await runAiPmSimulation({ steps: item.steps, useAi: true, llm: broken });
    assertContractShape(out, `${item.id} (broken AI)`);
    assert.ok(allMessages(out).every((message) => !message.polished));
  }
});

test("the run stops at its time limit even when the AI never answers", async () => {
  const hanging = { complete: () => new Promise(() => {}) };
  const started = Date.now();
  const result = await runAiPmSimulation({ steps: scenario("expert-finishes-task").steps, useAi: true, llm: hanging, timeLimitMs: 300 });
  assert.ok(Date.now() - started < 3000, `stopped in ${Date.now() - started} ms`);
  assert.ok(result.steps.length < scenario("expert-finishes-task").steps.length);
  assert.ok(result.warnings.some((warning) => /time limit/.test(warning)));
  assertContractShape(result, "time limit");
});

test("the training is checked like a save: a bad value falls back, an unsafe rewording is blocked", async () => {
  const result = await runAiPmSimulation({ content: { settings: { dailyRunHour: 3 }, messages: { "daily.intro": "Hi {name}, your budget is ready" } }, steps: scenario("first-day").steps });
  assert.equal(result.steps[1].at, "Tue 10:00", "an invalid hour falls back to the default");
  // The unsafe rewording is shown as it would happen for real: stopped by the safety check, never sent.
  for (const message of allMessages(result).filter((item) => /budget/i.test(item.body))) {
    assert.equal(message.status, "BLOCKED");
    assert.match(message.blockedReason, /budget/);
  }
  if (!result.warnings.some((warning) => NOT_READ_WARNING.test(warning))) {
    assert.ok(result.steps[1].messages.some((message) => message.status === "BLOCKED"), "the reworded morning message is stopped");
    assert.ok(result.steps[1].escalations.some((escalation) => /stopped by the safety check/.test(escalation.title)));
  }
});

test("runs are independent: the same script twice at once gives the same result", async () => {
  const [a, b] = await Promise.all([runAiPmSimulation({ steps: scenario("client-changes").steps }), runAiPmSimulation({ steps: scenario("client-changes").steps })]);
  const view = (result) => result.steps.map((step) => ({ at: step.at, messages: step.messages.map((message) => [message.kind, message.to, message.status, message.body]), changes: step.changes }));
  assert.deepEqual(view(a), view(b));
});

test("sandbox prisma: filters, ordering, unique keys and unknown tables stay in memory", async () => {
  const prisma = createSandboxPrisma({ now: () => new Date("2027-01-04T04:30:00Z") });
  await prisma.aiPmOutbox.create({ data: { aiProjectId: "a", dedupeKey: "k", status: "DRAFT" } });
  await assert.rejects(prisma.aiPmOutbox.create({ data: { aiProjectId: "a", dedupeKey: "k" } }), (error) => error.code === "P2002");
  await prisma.aiPmOutbox.create({ data: { aiProjectId: "a", dedupeKey: null } });
  await prisma.aiPmOutbox.create({ data: { aiProjectId: "a", dedupeKey: null } });
  assert.equal(await prisma.aiPmOutbox.count({ where: { aiProjectId: "a" } }), 3);
  assert.equal((await prisma.aiPmOutbox.findMany({ where: { status: { in: ["QUEUED"] } } })).length, 2);
  assert.equal((await prisma.aiPmOutbox.findMany({ where: { OR: [{ status: "DRAFT" }, { dedupeKey: "zzz" }] } })).length, 1);
  await prisma.chatMessage.create({ data: { conversationId: "c", content: "x", createdAt: new Date("2027-01-04T05:00:00Z") } });
  assert.equal((await prisma.chatMessage.findMany({ where: { deleted: false, createdAt: { gt: new Date("2027-01-04T04:59:00Z") } }, select: { id: true } })).length, 1);
  await assert.rejects(prisma.aiPmTask.update({ where: { id: "missing" }, data: {} }), (error) => error.code === "P2025");
  await prisma.somethingNew.create({ data: { a: 1 } });
  assert.equal(prisma.tables.somethingNew.length, 1);
  assert.equal(prisma.then, undefined, "never a thenable");
  assert.equal(await prisma.$transaction(async (tx) => tx.aiPmOutbox.count()), 3);
});
