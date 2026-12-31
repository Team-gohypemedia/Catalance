import test from "node:test";
import assert from "node:assert/strict";

import {
  SUMMARY_TTL_MS,
  buildFactsLine,
  buildFactsProblemLine,
  buildSummaryPrompt,
  checkSummaryLine,
  createChatSummaryService,
  summaryMessageText,
  summarySources,
} from "../chat-summary.js";

// A Health object as project-health.js (agent B) returns it; only the fields the summary reads.
const health = (overrides = {}) => ({
  status: "STUCK",
  reason: "The client has not replied for 3 days.",
  waitingOn: "CLIENT",
  waitingSince: "2026-12-28T10:00:00.000Z",
  daysWaiting: 3,
  tasks: { total: 10, done: 4, late: 2 },
  lateTasks: [{ title: "Home page design", dueDate: "2026-12-29T00:00:00.000Z", role: "EXPERT" }],
  progressPercent: 40,
  openIssues: { disputes: 0, decisions: 1, total: 1 },
  decisionsWaiting: 1,
  silent: null,
  ...overrides,
});

// ------------------------------------------------------------------ line 1

test("line 1 is built from the facts only", () => {
  assert.equal(buildFactsLine(health()), "Stuck: waiting on the client for 3 days, 2 late tasks, 1 open issue.");
  assert.equal(
    buildFactsLine(health({ status: "ON_TRACK", waitingOn: "EXPERT", daysWaiting: 0, tasks: { late: 0 }, lateTasks: [], openIssues: { total: 0 } })),
    "On track: waiting on the expert since today, no late tasks, no open issues."
  );
  assert.equal(
    buildFactsLine(health({ status: "PAUSED", waitingOn: "NONE", daysWaiting: 0, tasks: { late: 1 }, openIssues: { total: 3 } })),
    "Paused: not waiting on anyone, 1 late task, 3 open issues."
  );
  assert.equal(buildFactsLine(health({ status: "LATE", waitingOn: "PM", daysWaiting: 1 })), "Late: waiting on the project manager for 1 day, 2 late tasks, 1 open issue.");
  assert.equal(buildFactsLine({}), "Status not known: not waiting on anyone, no late tasks, no open issues.");
});

test("line 2 from the facts: the most pressing problem first", () => {
  assert.equal(
    buildFactsProblemLine(health({ silent: { flagged: true, party: "CLIENT", days: 7 } })),
    "The client has gone silent: no activity for 7 days."
  );
  assert.equal(buildFactsProblemLine(health()), "\"Home page design\" is past its due date and waits on the expert.");
  assert.equal(buildFactsProblemLine(health({ lateTasks: [], openIssues: { disputes: 1, decisions: 0, total: 1 } })), "A dispute is open and needs to be settled.");
  assert.equal(buildFactsProblemLine(health({ lateTasks: [] })), "An AI decision is waiting for the project manager.");
  assert.equal(
    buildFactsProblemLine(health({ lateTasks: [], openIssues: { total: 0 }, decisionsWaiting: 0 })),
    "The project has been waiting on the client for 3 days."
  );
  assert.equal(
    buildFactsProblemLine(health({ lateTasks: [], openIssues: { total: 0 }, decisionsWaiting: 0, daysWaiting: 1, reason: "Work is moving." })),
    "Work is moving."
  );
  assert.equal(buildFactsProblemLine({ status: "ON_TRACK" }), "Nothing is blocking the work right now.");
  const long = buildFactsProblemLine({ reason: "word ".repeat(80) });
  assert.ok(long.length <= 160 && long.endsWith("."));
});

// ------------------------------------------------------------------ the AI guard

const sources = summarySources([
  "Summary: Stuck: waiting on the client for 3 days, 2 late tasks, 1 open issue.",
  'Late tasks: "Home page design"',
  "Client: Rohit Verma",
  "Expert: Ravi",
  "Client I sent the logo on 28 Dec",
  "AI project manager Please share the hosting access",
]);

test("the guard accepts a plain sentence that only uses the facts and the messages", () => {
  for (const line of [
    "The client has not shared hosting access for 3 days, so Ravi cannot finish the Home page design.",
    "Rohit is waiting for the logo review.",
    "Nothing is blocking the work; the expert is working on the plan.",
  ]) {
    const verdict = checkSummaryLine(line, sources);
    assert.equal(verdict.ok, true, `${line} → ${verdict.reasons}`);
  }
  assert.equal(checkSummaryLine('  "Rohit is waiting for the logo review."  ', sources).text, "Rohit is waiting for the logo review.");
});

test("the guard rejects made-up numbers, dates and names, promises, money and long or many sentences", () => {
  const cases = [
    ["The client has been silent for 5 days.", "unknown_number"],
    ["The expert missed the deadline on 14 January.", "unknown_date"],
    ["The logo is due on Friday.", "unknown_date"],
    ["The expert should send it tomorrow.", "unknown_date"],
    ["Suresh has not replied to the client.", "unknown_name"],
    ["The expert will finish the Home page design.", "promise"],
    ["We'll sort out the hosting access.", "promise"],
    ["The client has not paid the second part.", "money_or_unsafe"],
    ["The client wants a refund for the logo.", "money_or_unsafe"],
    ["The client is asking about ₹ for the logo.", "money_or_unsafe"],
    ["The client is waiting. The expert is silent.", "more_than_one_sentence"],
    [`The client is waiting ${"and waiting ".repeat(20)}.`, "too_long"],
    ["", "empty"],
  ];
  for (const [line, reason] of cases) {
    const verdict = checkSummaryLine(line, sources);
    assert.equal(verdict.ok, false, line);
    assert.ok(verdict.reasons.includes(reason), `${line} → ${verdict.reasons}`);
  }
  // A date that the messages do have is fine.
  assert.equal(checkSummaryLine("The client sent the logo on 28 Dec.", sources).ok, true);
});

test("the prompt carries the facts and the labelled messages, and messages lose their scope tag", () => {
  const [system, user] = buildSummaryPrompt({
    facts: ["Summary: Stuck"],
    messages: [{ senderLabel: "Client", text: summaryMessageText("[SCOPE:CLIENT]   hello\n there") }],
  });
  assert.equal(system.role, "system");
  assert.match(system.content, /160 characters/);
  assert.match(user.content, /- Summary: Stuck/);
  assert.match(user.content, /Client: hello there/);
});

// ------------------------------------------------------------------ the service and its cache

const world = ({ reply = "The client has not shared hosting access for 3 days.", llm = "fake", messages } = {}) => {
  const state = {
    now: new Date("2026-12-31T10:00:00Z"),
    aiCalls: 0,
    prompts: [],
    reply,
    messages: messages || [
      { id: "m1", createdAt: "2026-12-28T10:00:00Z", senderLabel: "AI project manager", text: "Please share the hosting access" },
      { id: "m2", createdAt: "2026-12-28T11:00:00Z", senderLabel: "Client", text: "I sent the logo on 28 Dec" },
    ],
  };
  const fakeLlm = {
    complete: async ({ messages: prompt }) => {
      state.aiCalls += 1;
      state.prompts.push(prompt);
      if (state.reply instanceof Error) throw state.reply;
      return { content: state.reply };
    },
  };
  const service = createChatSummaryService({
    loadFacts: async () => ({ project: { id: "p1", title: "Shop website" }, client: { id: "c1", name: "Rohit Verma" }, expert: { id: "e1", name: "Ravi" }, health: health() }),
    loadMessages: async () => state.messages,
    getLlm: async () => (llm === "fake" ? fakeLlm : llm),
    now: () => state.now,
    logger: { info() {}, warn() {} },
  });
  return { state, service };
};

test("line 2 comes from the AI when its sentence passes the guard", async () => {
  const { state, service } = world();
  const summary = await service.getSummary("p1");
  assert.deepEqual(summary, {
    lines: ["Stuck: waiting on the client for 3 days, 2 late tasks, 1 open issue.", "The client has not shared hosting access for 3 days."],
    source: "AI",
    generatedAt: "2026-12-31T10:00:00.000Z",
  });
  assert.equal(state.aiCalls, 1);
  // The AI read the facts and the labelled messages.
  assert.match(state.prompts[0][1].content, /Late tasks: "Home page design"/);
  assert.match(state.prompts[0][1].content, /Client: I sent the logo on 28 Dec/);
  assert.match(state.prompts[0][1].content, /Expert: Ravi/);
});

test("bad AI text, an AI error or no AI key: line 2 falls back to the facts", async () => {
  for (const setup of [
    { reply: "Suresh will pay ₹5,000 by Friday." },
    { reply: new Error("timeout") },
    { llm: null },
  ]) {
    const { service } = world(setup);
    const summary = await service.getSummary("p1");
    assert.equal(summary.source, "FACTS", JSON.stringify(setup));
    assert.deepEqual(summary.lines, [
      "Stuck: waiting on the client for 3 days, 2 late tasks, 1 open issue.",
      "\"Home page design\" is past its due date and waits on the expert.",
    ]);
  }
  // No messages: nothing for the AI to read.
  const { state, service } = world({ messages: [] });
  assert.equal((await service.getSummary("p1")).source, "FACTS");
  assert.equal(state.aiCalls, 0);
});

test("the cache: no AI call on a reload, a new one after a new message or 6 hours", async () => {
  const { state, service } = world();
  const first = await service.getSummary("p1");
  state.now = new Date(state.now.getTime() + 60 * 60 * 1000);
  const second = await service.getSummary("p1");
  assert.equal(state.aiCalls, 1);
  assert.equal(second.generatedAt, first.generatedAt);
  assert.equal(second.lines[1], first.lines[1]);

  // A new message.
  state.messages = [...state.messages, { id: "m3", createdAt: "2026-12-31T10:30:00Z", senderLabel: "Expert", text: "Waiting for access" }];
  await service.getSummary("p1");
  assert.equal(state.aiCalls, 2);

  // Six hours later with no new message.
  state.now = new Date(state.now.getTime() + SUMMARY_TTL_MS);
  await service.getSummary("p1");
  assert.equal(state.aiCalls, 3);

  // Other projects have their own entry.
  await service.getSummary("p2");
  assert.equal(state.aiCalls, 4);
  assert.equal(service.cacheSize(), 2);
});

test("the cache also remembers a rejected sentence, and two loads at once make one AI call", async () => {
  const { state, service } = world({ reply: "The expert will finish it." });
  await service.getSummary("p1");
  await service.getSummary("p1");
  assert.equal(state.aiCalls, 1);

  const fresh = world();
  await Promise.all([fresh.service.getSummary("p1"), fresh.service.getSummary("p1"), fresh.service.getSummary("p1")]);
  assert.equal(fresh.state.aiCalls, 1);
});

test("no facts for the project: no summary", async () => {
  const service = createChatSummaryService({ loadFacts: async () => null, loadMessages: async () => [] });
  assert.equal(await service.getSummary("p1"), null);
});
