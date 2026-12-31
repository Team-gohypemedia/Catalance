// Round 3 (agent E): alerts to the project manager. Grouping per project (one WhatsApp and one email
// listing every item), urgent items not held by the window, the in-app notice replaced per project,
// a takeover that still lets PM alerts through, ALERT_FAILED for a PARTIAL alert with no WhatsApp number,
// phone validation and masking, and the scheduler's every-minute PM alerts job. In-memory fakes only.
import test from "node:test";
import assert from "node:assert/strict";

import { PM_ALERT_GROUPING, buildPmGroupMessage, createMessenger, isUrgentPmAlert, pmItemTitle } from "../messenger.js";
import { OPS_ESCALATION_TYPE, createAiPmOps, isNoPhonePartial } from "../ops-alerts.js";
import { maskPhone, maskedPhoneOf, normalizeIndianMobile } from "../contacts.js";
import { AI_PM_SCHEDULES, startAiPmScheduler } from "../scheduler.js";
import { matchWhere, createFakePrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";
import { createWsAPrisma, quiet } from "./ws-a-fakes.mjs";

const T0 = new Date("2026-12-30T12:30:00Z"); // Wed 18:00 IST
const MIN = 60 * 1000;
const at = (minutes) => new Date(T0.getTime() + minutes * MIN);

/** A bell table like the real one (index.js notifyUser writes a notification row). */
const notificationModel = (rows, clock) => ({
  rows,
  findMany: async ({ where = {}, orderBy, take } = {}) => {
    const list = rows.filter((row) => matchWhere(row, where));
    if (orderBy?.createdAt === "desc") list.sort((a, b) => b.createdAt - a.createdAt);
    return (take ? list.slice(0, take) : list).map((row) => ({ ...row }));
  },
  deleteMany: async ({ where = {} } = {}) => {
    const ids = new Set(where.id?.in || []);
    let count = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (ids.has(rows[i].id)) {
        rows.splice(i, 1);
        count += 1;
      }
    }
    return { count };
  },
  create: async ({ data }) => {
    const row = { id: `n_${rows.length + 1}_${Math.random().toString(36).slice(2, 6)}`, createdAt: clock(), read: false, ...data };
    rows.push(row);
    return row;
  },
});

const setup = ({ aiProject = {}, title = "Go hype Media" } = {}) => {
  const state = { now: T0 };
  const prisma = createFakePrisma({ clock: () => state.now });
  const world = seedProject(prisma, { title, aiProject });
  const notices = [];
  prisma.notification = notificationModel(notices, () => state.now);
  const calls = { whatsapp: [], template: [], email: [] };
  const messenger = createMessenger({
    prisma,
    now: () => state.now,
    logger: quietLogger,
    sendWhatsapp: async (phone, message) => (calls.whatsapp.push({ phone, message }), { ok: true, id: `wamid.${calls.whatsapp.length}` }),
    sendWhatsappTemplate: async (payload) => (calls.template.push(payload), { delivered: true }),
    sendEmail: async (payload) => (calls.email.push(payload), true),
    notifyUser: (userId, payload) => prisma.notification.create({ data: { userId, type: payload.type, title: payload.title, message: payload.message, data: payload.data } }),
  });
  const setNow = (value) => (state.now = value);
  return { prisma, messenger, calls, notices, setNow, ...world };
};

const alert = (messenger, aiProject, title, extra = {}) =>
  messenger.enqueue(aiProject, {
    kind: "ESCALATION",
    toRole: "PM",
    subject: `[Catalance AI PM] ${title}`,
    body: `Project: Go hype Media\nWhat happened: ${title}.\nDecision needed: please look at it.`,
    dedupeKey: `esc:${title}`,
    ...extra,
  });

const pmRows = (prisma) => prisma.tables.aiPmOutbox.filter((row) => row.toRole === "PM");

// ------------------------------------------------------------------ grouping

test("grouping: 4 alerts in one run give 1 WhatsApp and 1 email listing the 4 items", async () => {
  const { prisma, messenger, calls, notices, setNow, aiProject, pm } = setup();
  const titles = ["Client messages are waiting for your check", "The project is past its end date", "Expert has not replied on Go hype Media", "The client asked for a fourth change round"];
  for (const [index, title] of titles.entries()) {
    setNow(new Date(T0.getTime() + index * 1000)); // the same run: seconds apart
    const result = await alert(messenger, aiProject, title);
    assert.equal(result.status, "QUEUED");
    assert.equal(result.grouped, true);
  }
  assert.equal(calls.whatsapp.length + calls.email.length, 0, "nothing goes out during the run");

  setNow(at(1));
  assert.equal((await messenger.flushPmAlerts()).sent, 0, "still gathering");
  setNow(at(2));
  const summary = await messenger.flushPmAlerts();
  assert.equal(summary.sent, 4);
  assert.equal(summary.projects, 1);

  assert.equal(calls.whatsapp.length, 1, "one WhatsApp");
  assert.equal(calls.email.length, 1, "one email");
  const whatsapp = calls.whatsapp[0].message.text.body;
  assert.match(whatsapp, /^Catalance AI PM: 4 things need you on Go hype Media/);
  for (const title of titles) assert.ok(whatsapp.includes(title), `WhatsApp lists "${title}"`);
  const email = calls.email[0];
  assert.equal(email.subject, "[Catalance AI PM] 4 things need you on Go hype Media");
  assert.equal(email.to, pm.email);
  for (const title of titles) assert.ok(email.text.includes(title) && email.html.includes(title.replace(/'/g, "&#39;")), `email lists "${title}"`);
  assert.ok(email.text.includes("What happened: The project is past its end date."), "the email keeps each item's details");

  // Every decision keeps its own outbox row; the delivery is shared and marked as one group.
  const rows = pmRows(prisma);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.status === "SENT" && row.sentAt));
  assert.ok(rows.every((row) => row.deliveries.every((delivery) => delivery.group?.leaderId === rows[0].id && delivery.group.size === 4)));
  // One in-app notice for the project, listing the 4 items.
  assert.equal(notices.length, 1);
  assert.equal(notices[0].userId, pm.id);
  assert.equal(notices[0].title, "4 things need you on Go hype Media");
  assert.deepEqual(notices[0].data.items.map((item) => item.title), titles);
});

test("buildPmGroupMessage: email has every item with its details, WhatsApp the item names", () => {
  const rows = [
    { id: "o1", subject: "[Catalance AI PM] Drafts waiting", body: "Project: X\nWhat happened: 2 drafts.\nDecision needed: send them." },
    { id: "o2", subject: null, body: "Project: X\nThe expert is quiet." },
  ];
  const out = buildPmGroupMessage(rows, "X");
  assert.equal(out.subject, "[Catalance AI PM] 2 things need you on X");
  assert.equal(out.whatsappTitle, "2 things need you on X");
  assert.equal(out.body.split("\n").filter((line) => /^Project:/.test(line)).length, 1, "the project line once");
  assert.match(out.body, /1\) Drafts waiting\nWhat happened: 2 drafts\.\nDecision needed: send them\./);
  assert.match(out.body, /2\) The expert is quiet\./);
  assert.match(out.whatsappBody, /\n1\. Drafts waiting\n2\. The expert is quiet\.\n/);
  assert.equal(pmItemTitle({ subject: "[Catalance AI PM] A" }), "A");
});

test("a later item in the 10-minute window waits for it, then goes as an update with only the new item", async () => {
  const { prisma, messenger, calls, setNow, aiProject } = setup();
  await alert(messenger, aiProject, "First thing");
  setNow(at(2));
  await messenger.flushPmAlerts();
  assert.equal(calls.email.length, 1);

  setNow(at(4));
  const later = await alert(messenger, aiProject, "Second thing");
  assert.equal(later.status, "QUEUED");
  assert.equal(later.outbox.scheduledFor.getTime(), at(12).getTime(), "the next message 10 minutes after the last one");
  setNow(at(11));
  await messenger.flushPmAlerts();
  assert.equal(calls.email.length, 1, "still inside the window");
  setNow(at(12));
  await messenger.flushPmAlerts();
  assert.equal(calls.email.length, 2);
  assert.equal(calls.email[1].subject, "[Catalance AI PM] Second thing", "only what is new");
  // A repeat of the same item (same dedupe key) adds nothing and sends nothing.
  setNow(at(30));
  assert.equal((await alert(messenger, aiProject, "Second thing")).duplicate, true);
  await messenger.flushPmAlerts();
  assert.equal(calls.email.length, 2);
  assert.equal(pmRows(prisma).length, 2);
});

test("urgent and money items are not held by the window; they take the waiting items with them", async () => {
  assert.equal(isUrgentPmAlert({ kind: "ESCALATION", subject: "The client says the payment failed" }), true);
  assert.equal(isUrgentPmAlert({ kind: "PAYMENT_REMINDER" }), true);
  assert.equal(isUrgentPmAlert({ kind: "NOTE", body: "Refund asked" }), true);
  assert.equal(isUrgentPmAlert({ kind: "ESCALATION", subject: "Drafts waiting" }), false);
  assert.equal(isUrgentPmAlert({ kind: "ESCALATION", subject: "Drafts waiting", urgent: true }), true);

  const { messenger, calls, setNow, aiProject } = setup();
  await alert(messenger, aiProject, "First thing");
  setNow(at(2));
  await messenger.flushPmAlerts();
  setNow(at(3));
  const normal = await alert(messenger, aiProject, "Drafts waiting");
  assert.equal(normal.outbox.scheduledFor.getTime(), at(12).getTime());
  const urgent = await alert(messenger, aiProject, "The client says the payment failed");
  const waitMs = urgent.outbox.scheduledFor.getTime() - at(3).getTime();
  assert.equal(waitMs, PM_ALERT_GROUPING.gatherMs, "only the short gather");
  assert.ok(waitMs <= PM_ALERT_GROUPING.windowMs, "never longer than the window");
  setNow(at(5));
  const summary = await messenger.flushPmAlerts();
  assert.equal(summary.sent, 2);
  assert.equal(calls.email.length, 2);
  assert.equal(calls.email[1].subject, "[Catalance AI PM] 2 things need you on Go hype Media");
  assert.ok(calls.email[1].text.includes("Drafts waiting") && calls.email[1].text.includes("payment failed"));
});

test("a timer per project sends the group when its wait is over (no scheduler needed)", async () => {
  const state = { now: T0 };
  const prisma = createFakePrisma({ clock: () => state.now });
  const { aiProject } = seedProject(prisma, { title: "Go hype Media" });
  const timers = [];
  const cleared = [];
  const emails = [];
  const messenger = createMessenger({
    prisma,
    now: () => state.now,
    logger: quietLogger,
    sendWhatsapp: async () => ({ ok: true }),
    sendEmail: async (payload) => (emails.push(payload), true),
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimer: (handle) => cleared.push(handle),
  });
  await alert(messenger, aiProject, "One");
  await alert(messenger, aiProject, "Two");
  assert.equal(timers.length, 1, "one timer for the project");
  assert.equal(timers[0].ms, PM_ALERT_GROUPING.gatherMs + 1000);
  state.now = at(2);
  await timers[0].fn();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].subject, "[Catalance AI PM] 2 things need you on Go hype Media");

  // A later item waits for the window; an urgent one then moves the timer earlier.
  state.now = at(3);
  await alert(messenger, aiProject, "Drafts waiting");
  assert.equal(timers.at(-1).ms, 9 * MIN + 1000);
  await alert(messenger, aiProject, "The refund is stuck");
  assert.equal(timers.at(-1).ms, PM_ALERT_GROUPING.gatherMs + 1000);
  assert.deepEqual(cleared, [2]);
});

test("flushDue (the sweep) also sends due PM alerts grouped per project", async () => {
  const { messenger, calls, setNow, aiProject } = setup();
  await alert(messenger, aiProject, "One");
  await alert(messenger, aiProject, "Two");
  setNow(at(16));
  const summary = await messenger.flushDue();
  assert.equal(summary.sent, 2);
  assert.equal(calls.email.length, 1);
  assert.equal(calls.whatsapp.length, 1);
});

test("a paused project keeps its PM alerts queued; one that fails the guard at send time is blocked, the rest still go", async () => {
  const { prisma, messenger, calls, setNow, aiProject } = setup();
  await alert(messenger, aiProject, "One");
  await alert(messenger, aiProject, "Two");
  prisma.tables.aiPmProject[0].status = "PAUSED";
  setNow(at(3));
  assert.equal((await messenger.flushPmAlerts()).skipped, 2);
  assert.equal(calls.email.length, 0);
  prisma.tables.aiPmProject[0].status = "ACTIVE";
  pmRows(prisma)[1].body = "Project: Go hype Media\nMy password is Bloom@123";
  const summary = await messenger.flushPmAlerts();
  assert.equal(summary.blocked, 1);
  assert.equal(summary.sent, 1);
  assert.equal(pmRows(prisma)[1].status, "BLOCKED");
  assert.equal(calls.email.length, 1);
  assert.equal(calls.email[0].subject, "[Catalance AI PM] One", "a single item keeps its own text");
});

// ------------------------------------------------------------------ in-app notice

test("in-app: one notice per project; an unread one is replaced by a notice with every item", async () => {
  const { messenger, notices, setNow, aiProject, pm } = setup();
  await alert(messenger, aiProject, "First thing");
  setNow(at(2));
  await messenger.flushPmAlerts();
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, "[Catalance AI PM] First thing", "a single item keeps its own title");
  const firstId = notices[0].id;

  setNow(at(20));
  await alert(messenger, aiProject, "Second thing");
  setNow(at(22));
  await messenger.flushPmAlerts();
  assert.equal(notices.length, 1, "the unread notice was replaced, not added to");
  assert.notEqual(notices[0].id, firstId);
  assert.equal(notices[0].userId, pm.id);
  assert.equal(notices[0].title, "2 things need you on Go hype Media");
  assert.equal(notices[0].message, "1. First thing\n2. Second thing");
  assert.equal(notices[0].data.aiProjectId, aiProject.id);

  // Once read, the next alert starts a new notice and the read one stays.
  notices[0].read = true;
  setNow(at(40));
  await alert(messenger, aiProject, "Third thing");
  setNow(at(42));
  await messenger.flushPmAlerts();
  assert.equal(notices.length, 2);
  assert.equal(notices[1].title, "[Catalance AI PM] Third thing");
});

test("in-app: notices of other projects and other kinds are left alone", async () => {
  const { prisma, messenger, notices, setNow, aiProject, pm } = setup();
  notices.push({ id: "other_project", userId: pm.id, type: "ai_pm", read: false, title: "Other", createdAt: T0, data: { aiProjectId: "ai_other" } });
  notices.push({ id: "chat_note", userId: pm.id, type: "chat", read: false, title: "Chat", createdAt: T0, data: { aiProjectId: aiProject.id } });
  await alert(messenger, aiProject, "First thing");
  setNow(at(2));
  await messenger.flushPmAlerts();
  assert.deepEqual(notices.map((notice) => notice.id).slice(0, 2), ["other_project", "chat_note"]);
  assert.equal(notices.length, 3);
  assert.equal(prisma.tables.aiPmOutbox[0].status, "SENT");
});

test("retry of a grouped alert retries its group as one message, only on the channel that failed", async () => {
  const state = { now: T0, emailOk: false };
  const prisma = createFakePrisma({ clock: () => state.now });
  const { aiProject } = seedProject(prisma, { title: "Go hype Media" });
  const calls = { whatsapp: [], email: [] };
  const messenger = createMessenger({
    prisma,
    now: () => state.now,
    logger: quietLogger,
    sendWhatsapp: async (phone, message) => (calls.whatsapp.push({ phone, message }), { ok: true }),
    sendEmail: async (payload) => (calls.email.push(payload), state.emailOk),
  });
  await alert(messenger, aiProject, "One");
  await alert(messenger, aiProject, "Two");
  await alert(messenger, aiProject, "Three");
  state.now = at(2);
  await messenger.flushPmAlerts();
  assert.ok(pmRows(prisma).every((row) => row.status === "PARTIAL"));
  assert.equal(calls.whatsapp.length, 1);

  state.emailOk = true;
  state.now = at(30);
  const result = await messenger.retry(pmRows(prisma)[1].id);
  assert.equal(result.status, "SENT");
  assert.ok(pmRows(prisma).every((row) => row.status === "SENT"), "the whole group");
  assert.equal(calls.email.length, 2, "one email again, not three");
  assert.equal(calls.email[1].subject, "[Catalance AI PM] 3 things need you on Go hype Media");
  assert.equal(calls.whatsapp.length, 1, "WhatsApp had worked: not sent twice");
  assert.equal((await messenger.retry(pmRows(prisma)[2].id)).error, "not_failed");
});

// ------------------------------------------------------------------ takeover

test("take over: messages to the client and the expert stop, alerts to the PM still go", async () => {
  const { prisma, messenger, calls, setNow, aiProject } = setup({ aiProject: { takeoverById: "pm_1" } });
  assert.deepEqual(await messenger.enqueue(aiProject, { kind: "PROGRESS", toRole: "CLIENT", body: "Hi Meera, today's update." }), { skipped: "takeover" });
  assert.deepEqual(await messenger.enqueue(aiProject, { kind: "NOTE", toRole: "FREELANCER", body: "Hi Aman." }), { skipped: "takeover" });
  const pm = await alert(messenger, aiProject, "Client is unhappy");
  assert.equal(pm.status, "QUEUED");
  setNow(at(2));
  assert.equal((await messenger.flushPmAlerts()).sent, 1);
  assert.equal(calls.email.length, 1);
  assert.equal(calls.whatsapp.length, 1);

  // A client message queued before the takeover stays queued; the PM alert in the same flush goes.
  prisma.tables.aiPmOutbox.push({ id: "queued_client", aiProjectId: aiProject.id, kind: "PROGRESS", toRole: "CLIENT", toUserId: "client_1", channels: ["EMAIL"], body: "Hi Meera.", status: "QUEUED", scheduledFor: at(0), createdAt: at(0), deliveries: [] });
  setNow(at(30));
  await alert(messenger, aiProject, "Expert is late");
  setNow(at(40));
  const summary = await messenger.flushDue();
  assert.equal(prisma.tables.aiPmOutbox.find((row) => row.id === "queued_client").status, "QUEUED");
  assert.equal(summary.sent, 1);
  assert.equal(calls.email.length, 2);
});

test("pmAlertGrouping false sends each PM alert at once (the old behaviour)", async () => {
  const prisma = createFakePrisma({ clock: () => T0 });
  const { aiProject } = seedProject(prisma);
  const emails = [];
  const messenger = createMessenger({ prisma, now: () => T0, logger: quietLogger, sendWhatsapp: async () => ({ ok: true }), sendEmail: async (payload) => (emails.push(payload), true), pmAlertGrouping: false });
  assert.equal((await alert(messenger, aiProject, "One")).status, "SENT");
  assert.equal((await alert(messenger, aiProject, "Two")).status, "SENT");
  assert.equal(emails.length, 2);
});

// ------------------------------------------------------------------ ALERT_FAILED for no WhatsApp number

const NOW = new Date("2026-12-31T05:30:00Z"); // Thu 11:00 IST

const opsWorld = () => {
  const state = { now: NOW };
  const prisma = createWsAPrisma({
    clock: () => state.now,
    data: {
      user: [{ id: "pm1", fullName: "Swarn", role: "PROJECT_MANAGER", status: "ACTIVE", email: "swarn@example.com", phoneNumber: null, phone: null }],
      project: [
        { id: "p1", title: "Go hype Media", managerId: "pm1", ownerId: "c1" },
        { id: "p2", title: "Bakery app", managerId: "pm1", ownerId: "c2" },
      ],
      aiPmProject: [
        { id: "a1", projectId: "p1", status: "ACTIVE", humanPmId: "pm1", settings: {}, clientMessageMode: "AUTO" },
        { id: "a2", projectId: "p2", status: "ACTIVE", humanPmId: "pm1", settings: {}, clientMessageMode: "AUTO" },
      ],
    },
  });
  const ops = createAiPmOps({ prisma, messenger: { enqueue: async () => ({ status: "SENT" }) }, getRules: async () => ({}), getTestProjectIds: async () => [], now: () => state.now, logger: quiet });
  return { prisma, ops, state };
};

const partialNoPhone = (id, aiProjectId, createdAt) => ({
  id,
  aiProjectId,
  kind: "ESCALATION",
  toRole: "PM",
  toUserId: "pm1",
  status: "PARTIAL",
  createdAt,
  deliveries: [
    { channel: "WHATSAPP", ok: false, error: "no_phone", recipient: { userId: "pm1", name: "Swarn", source: "project_manager", team: false } },
    { channel: "EMAIL", ok: true, to: "s***@example.com", recipient: { userId: "pm1", name: "Swarn", source: "project_manager", team: false } },
  ],
});

test("ALERT_FAILED for a PARTIAL alert with no WhatsApp number: once per PM per day, closed when the number is added", async () => {
  const { prisma, ops, state } = opsWorld();
  assert.equal(isNoPhonePartial(partialNoPhone("x", "a1", NOW)), true);
  assert.equal(isNoPhonePartial({ ...partialNoPhone("x", "a1", NOW), status: "FAILED" }), false);
  assert.equal(isNoPhonePartial({ status: "PARTIAL", deliveries: [{ channel: "WHATSAPP", ok: false, error: "meta_error" }] }), false);

  prisma.aiPmOutbox.rows.push(partialNoPhone("o1", "a1", new Date(NOW.getTime() - 3 * 3600 * 1000)), partialNoPhone("o2", "a2", new Date(NOW.getTime() - 3600 * 1000)));
  await ops.sweep();
  const raised = prisma.aiPmEscalation.rows.filter((row) => row.type === OPS_ESCALATION_TYPE.ALERT_FAILED);
  assert.equal(raised.length, 1, "one for the PM, not one per project");
  assert.equal(raised[0].dedupeKey, "alert-no-phone:pm1:2026-12-31");
  assert.equal(raised[0].aiProjectId, "a2", "on the project of the newest alert");
  assert.match(raised[0].whatHappened, /^Swarn has no WhatsApp number, so 2 alerts on 2 projects went by email only/);
  assert.match(raised[0].decisionNeeded, /Ask an admin to add the project manager's WhatsApp number/);

  // The next sweeps the same day raise nothing more, even with a new partial alert.
  prisma.aiPmOutbox.rows.push(partialNoPhone("o3", "a1", NOW));
  state.now = new Date(NOW.getTime() + 15 * 60 * 1000);
  await ops.sweep();
  assert.equal(prisma.aiPmEscalation.rows.filter((row) => row.type === OPS_ESCALATION_TYPE.ALERT_FAILED).length, 1);
  // A whole failure (FAILED) is still its own decision on its project.
  assert.equal(prisma.aiPmEscalation.rows.filter((row) => row.dedupeKey?.startsWith("alert-failed:")).length, 0);

  // The admin adds the number: the decision closes by itself.
  prisma.tables.user[0].phoneNumber = "+91 98765 43210";
  state.now = new Date(NOW.getTime() + 30 * 60 * 1000);
  await ops.sweep();
  assert.equal(raised[0].status, "RESOLVED");
  assert.equal(raised[0].pmDecision, "AUTO_RESOLVED");
});

test("no ALERT_FAILED when the PM already has a number again, or when a team number took WhatsApp", async () => {
  const { prisma, ops } = opsWorld();
  prisma.tables.user[0].phone = "9876543210";
  prisma.aiPmOutbox.rows.push(partialNoPhone("o1", "a1", NOW));
  prisma.aiPmOutbox.rows.push({ id: "o2", aiProjectId: "a2", toRole: "PM", status: "SENT", createdAt: NOW, deliveries: [{ channel: "WHATSAPP", ok: true, instead: "no_phone", recipient: { team: true } }] });
  await ops.sweep();
  assert.equal(prisma.aiPmEscalation.rows.length, 0);
});

// ------------------------------------------------------------------ phone validation and masking

test("Indian mobile numbers: +91 and 10 digits (6 to 9 first); anything else refused", () => {
  for (const [input, out] of [
    ["9876543210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+91-98765-43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["09876543210", "+919876543210"],
    ["(+91) 6123456789", "+916123456789"],
  ]) {
    assert.equal(normalizeIndianMobile(input), out, input);
  }
  for (const input of ["", null, "12345", "5876543210", "+1 9876543210", "+44 7911 123456", "98765 4321x", "98765432101", "0091 9876543210", "abc"]) {
    assert.equal(normalizeIndianMobile(input), "", String(input));
  }
  assert.equal(maskPhone("+919876543210"), "91******3210");
  assert.equal(maskedPhoneOf({ phoneNumber: "+91 98765 43210" }), "91******3210");
  assert.equal(maskedPhoneOf({ phone: "9876543210" }), "91******3210");
  assert.equal(maskedPhoneOf({}), "");
});

// ------------------------------------------------------------------ scheduler

test("scheduler: the PM alerts job runs every minute in IST and calls messenger.flushPmAlerts", async () => {
  const jobs = [];
  const cron = { schedule: (expression, fn, options) => (jobs.push({ expression, fn, options }), { stop() {} }) };
  const flushed = [];
  const engine = {
    runDailyAll: async () => [],
    runFollowUpAll: async () => [],
    sweep: async () => ({}),
    autoStart: async () => ({ started: 0, failed: 0, waiting: 0 }),
    messenger: { flushPmAlerts: async () => (flushed.push(1), { sent: 0 }) },
  };
  const handle = await startAiPmScheduler(engine, { cronImpl: cron, logger: quiet, env: {} });
  try {
    assert.equal(AI_PM_SCHEDULES.pmAlerts, "* * * * *");
    const job = jobs.find((item) => item.options.name === "ai-pm-pm-alerts");
    assert.ok(job, "the job is scheduled");
    assert.equal(job.expression, "* * * * *");
    assert.equal(job.options.timezone, "Asia/Kolkata");
    await job.fn();
    assert.equal(flushed.length, 1);
  } finally {
    handle.stop();
  }
});
