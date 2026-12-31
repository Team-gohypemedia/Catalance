// PM morning summary (round 3, agent E): content, one message per manager on every channel, nothing
// when nothing is stuck, late or waiting, never twice on one IST date, admins only for their projects.
// project-health.js (agent B) is replaced by a fake loadHealth; no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import { HOME_PATH, SUMMARY_TYPE, buildSummaryMessage, createPmMorningSummary, summarizeForManager, summaryLine } from "../pm-morning-summary.js";

const NINE_AM = new Date("2026-12-31T03:30:00Z"); // Thu 09:00 IST

const health = (overrides = {}) => ({
  status: "ON_TRACK",
  reason: "",
  waitingOn: "NONE",
  waitingSince: null,
  daysWaiting: 0,
  tasks: { total: 10, done: 4, late: 0 },
  lateTasks: [],
  progressPercent: 40,
  endDate: null,
  openIssues: { disputes: 0, decisions: 0, total: 0 },
  decisionsWaiting: 0,
  drafts: 0,
  silent: null,
  managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Priya" },
  ...overrides,
});

const row = (id, title, managerId, overrides) => ({ project: { id, title, managerId }, manager: managerId ? { id: managerId, name: "x" } : null, health: health(overrides) });

const ROWS = [
  row("p1", "Go hype Media", "pm1", { status: "STUCK", waitingOn: "CLIENT", daysWaiting: 3, tasks: { total: 8, done: 6, late: 2 } }),
  row("p2", "Bakery app", "pm1", { status: "LATE", waitingOn: "EXPERT", daysWaiting: 1, tasks: { total: 5, done: 1, late: 1 } }),
  row("p3", "Cleclo website", "pm1", { status: "ON_TRACK", waitingOn: "PM", daysWaiting: 0, decisionsWaiting: 1 }),
  row("p4", "Quiet shop", "pm1", { status: "ON_TRACK" }),
  row("p5", "Paused thing", "pm1", { status: "PAUSED", waitingOn: "CLIENT", daysWaiting: 30 }),
  row("p6", "Old stuck", "pm1", { status: "STUCK", waitingOn: "EXPERT", daysWaiting: 9 }),
  row("p7", "Admin's own", "admin1", { status: "LATE", tasks: { total: 3, done: 0, late: 3 }, reason: "3 tasks are past their due date." }),
  row("p8", "All fine", "pm2", { status: "ON_TRACK" }),
  row("p9", "Someone else's", "pm3", { status: "STUCK", waitingOn: "CLIENT", daysWaiting: 2 }),
];

const USERS = [
  { id: "pm1", fullName: "Priya Sharma", email: "priya@example.com", phoneNumber: "+91 98765 43210", phone: null, status: "ACTIVE", role: "PROJECT_MANAGER", roles: [] },
  { id: "admin1", fullName: "Ravi Admin", email: "ravi@example.com", phoneNumber: null, phone: null, status: "ACTIVE", role: "ADMIN", roles: [] },
  { id: "pm2", fullName: "Pooja", email: "pooja@example.com", phoneNumber: "9811111111", phone: null, status: "ACTIVE", role: "PROJECT_MANAGER", roles: [] },
  { id: "pm3", fullName: "Gone PM", email: "gone@example.com", phoneNumber: null, phone: null, status: "SUSPENDED", role: "PROJECT_MANAGER", roles: [] },
];

const fakeDb = (notices) => ({
  user: { findMany: async ({ where }) => USERS.filter((user) => where.id.in.includes(user.id)).map((user) => ({ ...user })) },
  notification: {
    findFirst: async ({ where }) => notices.find((notice) => notice.userId === where.userId && notice.type === where.type && notice.createdAt >= where.createdAt.gte) || null,
  },
});

const setup = ({ rows = ROWS, clock = NINE_AM, runningStatuses = null } = {}) => {
  const state = { now: clock };
  const notices = [];
  const sent = { emails: [], whatsapp: [], health: [] };
  const summary = createPmMorningSummary({
    db: fakeDb(notices),
    loadHealth: async (db, scope, options) => (sent.health.push({ scope, options }), rows),
    notifyInApp: async (userId, payload) => {
      const notice = { id: `n${notices.length + 1}`, userId, createdAt: state.now, ...payload };
      notices.push(notice);
      return notice;
    },
    sendEmail: async (payload) => (sent.emails.push(payload), true),
    sendWhatsapp: async (payload) => (sent.whatsapp.push(payload), { delivered: true }),
    homeUrl: "https://catalance.in/",
    runningStatuses,
    now: () => state.now,
    logger: { log() {}, warn() {}, error() {} },
  });
  return { summary, notices, sent, state };
};

test("summaryLine: who the project waits on, for how long, and what is late", () => {
  assert.equal(summaryLine(ROWS[0]), "Go hype Media: waiting on the client for 3 days (2 tasks late)");
  assert.equal(summaryLine(ROWS[1]), "Bakery app: waiting on the expert for 1 day (1 task late)");
  assert.equal(summaryLine(ROWS[2]), "Cleclo website: waiting for your decision since today");
  assert.equal(summaryLine(ROWS[6]), "Admin's own: 3 tasks are past their due date. (3 tasks late)");
  assert.equal(
    summaryLine(row("x", "Mixed", "pm1", { status: "STUCK", waitingOn: "CLIENT", daysWaiting: 2, decisionsWaiting: 2 })),
    "Mixed: waiting on the client for 2 days (2 decisions waiting for you)"
  );
});

test("summarizeForManager: counts and the top 5, stuck first, then late, then waiting; paused left out", () => {
  const out = summarizeForManager(ROWS.filter((entry) => entry.project.managerId === "pm1"));
  assert.deepEqual(out.counts, { stuck: 2, late: 1, waiting: 1 });
  assert.deepEqual(out.lines, [
    "Old stuck: waiting on the expert for 9 days",
    "Go hype Media: waiting on the client for 3 days (2 tasks late)",
    "Bakery app: waiting on the expert for 1 day (1 task late)",
    "Cleclo website: waiting for your decision since today",
  ]);
  assert.equal(out.more, 0);
  const many = Array.from({ length: 7 }, (_, index) => row(`m${index}`, `Project ${index}`, "pm1", { status: "STUCK", waitingOn: "CLIENT", daysWaiting: index }));
  const big = summarizeForManager(many);
  assert.equal(big.lines.length, 5);
  assert.equal(big.more, 2);
  assert.match(big.lines[0], /^Project 6:/, "longest wait first");
});

test("buildSummaryMessage: counts, numbered lines, a link to Home, one line for WhatsApp", () => {
  const message = buildSummaryMessage({ name: "Priya Sharma", counts: { stuck: 2, late: 1, waiting: 1 }, lines: ["A: waiting on the client for 3 days"], more: 2, homeUrl: "https://catalance.in/" });
  assert.equal(message.title, "Your projects this morning: 2 stuck, 1 late, 1 waiting for you");
  assert.equal(
    message.body,
    "Good morning Priya. Your projects today:\nStuck: 2 · Late: 1 · Waiting for your decision: 1\n\n1. A: waiting on the client for 3 days\nAnd 2 more projects on Home.\n\nOpen Home: https://catalance.in/project-manager"
  );
  assert.match(message.html, /<a href="https:\/\/catalance\.in\/project-manager">Open Home<\/a>/);
  assert.ok(!message.whatsappLine.includes("\n"), "WhatsApp template values have no new lines");
  assert.ok(message.whatsappTitle.length <= 60);
  assert.equal(message.whatsappLine, "Stuck: 2 · Late: 1 · Waiting for your decision: 1 · 1. A: waiting on the client for 3 days");
});

test("run: one message per manager with something to say, on every channel; admins only for their own projects", async () => {
  const { summary, notices, sent } = setup();
  const result = await summary.run();
  assert.deepEqual(sent.health[0].scope, { all: true });
  const scoped = setup({ runningStatuses: ["IN_PROGRESS", "AWAITING_PAYMENT"] });
  await scoped.summary.run();
  assert.deepEqual(scoped.sent.health[0].scope, { all: true, statuses: ["IN_PROGRESS", "AWAITING_PAYMENT"] }, "only running projects are loaded");
  assert.equal(result.sent, 2, "Priya and the admin");
  assert.equal(result.nothingToSay, 1, "Pooja: all on track");
  assert.equal(result.managers, 3, "the suspended PM is skipped");

  const priya = notices.find((notice) => notice.userId === "pm1");
  assert.equal(priya.type, SUMMARY_TYPE);
  assert.equal(priya.title, "Your projects this morning: 2 stuck, 1 late, 1 waiting for you");
  assert.deepEqual(priya.data, { link: HOME_PATH, dateKey: "2026-12-31", counts: { stuck: 2, late: 1, waiting: 1 }, inAppOnly: true });
  assert.match(priya.message, /^Stuck: 2 · Late: 1 · Waiting for your decision: 1\n1\. Old stuck/);

  const admin = notices.find((notice) => notice.userId === "admin1");
  assert.match(admin.message, /Admin's own/);
  assert.ok(!admin.message.includes("Go hype Media") && !admin.message.includes("Someone else's"), "an admin's summary covers only the projects they manage");

  assert.equal(sent.emails.length, 2);
  const email = sent.emails.find((entry) => entry.to === "priya@example.com");
  assert.equal(email.subject, "Catalance: your projects this morning (2 stuck, 1 late, 1 waiting for you)");
  assert.ok(email.text.includes("Go hype Media: waiting on the client for 3 days (2 tasks late)"));
  assert.ok(email.text.endsWith("Open Home: https://catalance.in/project-manager"));

  assert.equal(sent.whatsapp.length, 1, "only Priya has a WhatsApp number");
  assert.equal(sent.whatsapp[0].to, "919876543210");
  assert.equal(sent.whatsapp[0].link, "project-manager");
});

test("run: never twice on one IST date (also across a restart), again the next day", async () => {
  const first = setup();
  await first.summary.run();
  assert.equal(first.notices.length, 2);
  const again = await first.summary.run();
  assert.equal(again.sent, 0);
  assert.equal(again.alreadySent, 2);
  assert.equal(first.sent.emails.length, 2);

  // A new process (restart) the same day: the in-app notice of today is the record.
  const notices = first.notices;
  const restarted = createPmMorningSummary({
    db: fakeDb(notices),
    loadHealth: async () => ROWS,
    notifyInApp: async (userId, payload) => (notices.push({ userId, createdAt: NINE_AM, ...payload }), {}),
    sendEmail: async () => {
      throw new Error("must not send");
    },
    now: () => new Date(NINE_AM.getTime() + 3 * 3600 * 1000),
    logger: { log() {}, warn() {}, error() {} },
  });
  assert.equal((await restarted.run()).alreadySent, 2);
  assert.equal(notices.length, 2);

  first.state.now = new Date(NINE_AM.getTime() + 24 * 3600 * 1000);
  assert.equal((await first.summary.run()).sent, 2, "the next day's summary goes");
  assert.equal(first.notices.length, 4);
});

test("run: nothing at all when nothing is stuck, late or waiting; a health failure sends nothing", async () => {
  const calm = setup({ rows: [row("p1", "Fine", "pm1", { status: "ON_TRACK" }), row("p2", "Done", "pm1", { status: "FINISHED" })] });
  const result = await calm.summary.run();
  assert.equal(result.sent, 0);
  assert.equal(calm.notices.length + calm.sent.emails.length + calm.sent.whatsapp.length, 0);

  const notices = [];
  const broken = createPmMorningSummary({
    db: fakeDb(notices),
    loadHealth: async () => {
      throw new Error("down");
    },
    notifyInApp: async () => notices.push(1),
    logger: { log() {}, warn() {}, error() {} },
  });
  assert.equal((await broken.run()).failed, 1);
  assert.equal(notices.length, 0);
});

test("run: when the in-app notice cannot be written, nothing else is sent (no double send on the next try)", async () => {
  const emails = [];
  const summary = createPmMorningSummary({
    db: fakeDb([]),
    loadHealth: async () => ROWS,
    notifyInApp: async () => {
      throw new Error("db down");
    },
    sendEmail: async (payload) => (emails.push(payload), true),
    now: () => NINE_AM,
    logger: { log() {}, warn() {}, error() {} },
  });
  const result = await summary.run();
  assert.equal(result.failed, 2);
  assert.equal(emails.length, 0);
});
