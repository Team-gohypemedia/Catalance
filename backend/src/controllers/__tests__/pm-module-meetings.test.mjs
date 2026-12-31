import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  buildMeetingEmail,
  createPmMeeting,
  detectPmMeetingConflicts,
  formatIstDateTime,
  reschedulePmMeeting,
} from "../pm.module.controller.js";

// ---------------------------------------------------------------- helpers

/** Runs an Express handler (asyncHandler) and resolves with { statusCode, body }. */
const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

const PM = { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" };
const OTHER_PM = { id: "pm2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" };
const ADMIN = { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE" };

const meetingProject = () => ({
  id: "p1",
  title: "Shop website",
  ownerId: "client1",
  owner: { fullName: "Asha Client", email: "asha@example.com" },
  proposals: [
    {
      id: "prop1",
      status: "ACCEPTED",
      freelancerId: "exp1",
      freelancer: { id: "exp1", fullName: "Ravi Expert", avatar: null, email: "ravi@example.com" },
    },
  ],
});

const makeWorld = ({
  appointments = [],
  disputes = [],
  availability = [],
  managerId = "pm1",
  existingMeeting = null,
  notificationsCreated = true,
  emailFails = [],
} = {}) => {
  const users = { pm1: PM, pm2: OTHER_PM, admin1: ADMIN };
  const state = {
    appointmentQueries: [],
    created: [],
    updated: [],
    notifications: [],
    notifyCalls: [],
    emails: [],
    conversations: [],
    chatMessages: [],
  };

  const db = {
    user: { findUnique: async ({ where }) => users[where.id] || null },
    project: {
      findUnique: async ({ where }) =>
        where.id === "p1" ? { id: "p1", managerId, ownerId: "client1", title: "Shop website" } : null,
    },
    appointment: {
      findMany: async (args) => {
        state.appointmentQueries.push(args);
        return appointments;
      },
      create: async ({ data }) => {
        const row = { id: "m1", ...data, project: meetingProject() };
        state.created.push(row);
        return row;
      },
      findUnique: async ({ where }) => (existingMeeting && where.id === existingMeeting.id ? existingMeeting : null),
      update: async ({ where, data }) => {
        const row = { ...existingMeeting, ...data, id: where.id, project: meetingProject() };
        state.updated.push(row);
        return row;
      },
    },
    dispute: { findMany: async () => disputes },
    managerAvailability: { findMany: async () => availability },
    notification: {
      count: async ({ where }) =>
        state.notifications.filter(
          (row) => row.userId === where.userId && row.type === where.type && row.data?.meetingId === where.data.equals
        ).length,
    },
    chatConversation: {
      findFirst: async ({ where }) => state.conversations.find((row) => row.service === where.service) || null,
      create: async ({ data }) => {
        const row = { id: `conv${state.conversations.length + 1}`, ...data };
        state.conversations.push(row);
        return row;
      },
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        const row = { id: `msg${state.chatMessages.length + 1}`, createdAt: new Date(), ...data };
        state.chatMessages.push(row);
        return row;
      },
    },
  };

  const sendNotificationToUser = async (userId, payload, shouldEmail) => {
    state.notifyCalls.push({ userId, payload, shouldEmail });
    if (notificationsCreated) state.notifications.push({ userId, type: payload.type, data: payload.data });
    return true;
  };

  const sendEmail = async (message) => {
    state.emails.push(message);
    if (emailFails.includes(message.to)) throw new Error("SMTP down");
    return true;
  };

  __setPmModuleDepsForTests({ prisma: db, sendNotificationToUser, sendEmail });
  return state;
};

afterEach(() => {
  __resetPmModuleDepsForTests();
});

const tomorrowAt = (hour) => {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(hour, 0, 0, 0);
  return date;
};

const meetingBody = (overrides = {}) => ({
  projectId: "p1",
  title: "Kickoff call",
  participantScope: "BOTH",
  platform: "ZOOM",
  startsAt: tomorrowAt(15).toISOString(),
  endsAt: tomorrowAt(16).toISOString(),
  ...overrides,
});

const conflictingAppointment = {
  id: "busy1",
  title: "Another sync",
  startHour: 15,
  endHour: 16,
  project: { id: "p9", title: "Other project" },
};

// ---------------------------------------------------------------- conflict check

test("conflict check: an overlapping meeting or dispute session is a conflict, an empty slot is not", async () => {
  const body = { startsAt: tomorrowAt(15).toISOString(), endsAt: tomorrowAt(16).toISOString() };

  makeWorld({ appointments: [conflictingAppointment] });
  let res = await invoke(detectPmMeetingConflicts, { user: { id: "pm1" }, body });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.hasConflict, true);
  assert.equal(res.body.data.conflicts[0].type, "MEETING");
  assert.equal(res.body.data.conflicts[0].id, "busy1");
  assert.ok(Array.isArray(res.body.data.suggestedSlots));

  makeWorld({ disputes: [{ id: "d1", meetingDate: tomorrowAt(15), project: { title: "X" } }] });
  res = await invoke(detectPmMeetingConflicts, { user: { id: "pm1" }, body });
  assert.equal(res.body.data.hasConflict, true);
  assert.equal(res.body.data.conflicts[0].type, "DISPUTE");

  makeWorld();
  res = await invoke(detectPmMeetingConflicts, { user: { id: "pm1" }, body });
  assert.equal(res.body.data.hasConflict, false);
  assert.deepEqual(res.body.data.conflicts, []);
});

// ---------------------------------------------------------------- meeting link

test("create meeting: a meeting link that is not http/https is rejected with 400 and nothing is saved", async () => {
  for (const meetingLink of ["javascript:alert(1)", "ftp://files.example.com", "zoom.us/j/1", 42]) {
    const state = makeWorld();
    const res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody({ meetingLink }) });
    assert.equal(res.statusCode, 400, `expected 400 for ${meetingLink}`);
    assert.equal(state.created.length, 0);
  }
});

test("create meeting: a real link is kept; no link stores null and nothing fake is made up", async () => {
  let state = makeWorld();
  let res = await invoke(createPmMeeting, {
    user: { id: "pm1" },
    body: meetingBody({ meetingLink: " https://zoom.us/j/987654?pwd=abc " }),
  });
  assert.equal(res.statusCode, 201);
  assert.equal(state.created[0].meetingLink, "https://zoom.us/j/987654?pwd=abc");
  assert.equal(res.body.data.meetingLink, "https://zoom.us/j/987654?pwd=abc");
  assert.match(state.chatMessages[0].content, /Join Meeting: https:\/\/zoom\.us\/j\/987654\?pwd=abc/);

  state = makeWorld();
  res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody({ platform: "GOOGLE_MEET" }) });
  assert.equal(res.statusCode, 201);
  assert.equal(state.created[0].meetingLink, null);
  assert.equal(res.body.data.meetingLink, null);
  const everythingSent = JSON.stringify([state.chatMessages, state.emails, state.notifyCalls]);
  assert.doesNotMatch(everythingSent, /meet\.google\.com\/new|zoom\.us\/j\/\d|internal:\/\//);
  assert.match(state.chatMessages[0].content, /The meeting link will be shared here\./);
  assert.match(state.emails[0].text, /The link will be shared in the project chat\./);
});

// ---------------------------------------------------------------- 409

test("create meeting: a clashing slot answers 409 with the conflicts and suggestions, unless force is true", async () => {
  let state = makeWorld({ appointments: [conflictingAppointment] });
  let res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody() });
  assert.equal(res.statusCode, 409);
  assert.equal(typeof res.body.error, "string");
  assert.equal(res.body.conflicts.length, 1);
  assert.equal(res.body.conflicts[0].id, "busy1");
  assert.ok(Array.isArray(res.body.suggestedSlots));
  assert.equal(state.created.length, 0);
  assert.equal(state.emails.length, 0);

  state = makeWorld({ appointments: [conflictingAppointment] });
  res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody({ force: true }) });
  assert.equal(res.statusCode, 201);
  assert.equal(state.created.length, 1);
});

// ---------------------------------------------------------------- notifications, email, chat

test("create meeting: notified reports what really happened; a failed email never fails the meeting", async () => {
  const state = makeWorld({ emailFails: ["ravi@example.com"] });
  const res = await invoke(createPmMeeting, {
    user: { id: "pm1" },
    body: meetingBody({ meetingLink: "https://zoom.us/j/1" }),
  });

  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body.notified, {
    client: true,
    freelancer: true,
    email: { client: true, freelancer: false },
    chatMessage: true,
  });
  // One email per person: the in-app notification is sent without its generic email.
  assert.ok(state.notifyCalls.every((call) => call.shouldEmail === false));
  assert.deepEqual(state.emails.map((email) => email.to).sort(), ["asha@example.com", "ravi@example.com"]);

  const email = state.emails.find((entry) => entry.to === "asha@example.com");
  assert.equal(email.subject, "Meeting scheduled: Kickoff call");
  assert.match(email.text, /Shop website/);
  assert.match(email.text, /Platform: Zoom/);
  assert.match(email.text, / IST$/m);
  assert.match(email.html, /href="https:\/\/zoom\.us\/j\/1"/);
  // Meeting facts only: no names of the people involved.
  assert.doesNotMatch(email.text + email.html, /Asha|Ravi/);

  assert.equal(state.chatMessages.length, 1);
  assert.equal(state.chatMessages[0].senderName, "Project Manager");
  assert.match(state.chatMessages[0].content, /^\[SCOPE:BOTH\] /);
  assert.match(state.chatMessages[0].content, /"Kickoff call" has been scheduled for [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2} [ap]m IST/);
});

test("create meeting: a client-only meeting tells only the client; no in-app row means notified false", async () => {
  let state = makeWorld();
  let res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody({ participantScope: "CLIENT" }) });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.notified.client, true);
  assert.equal(res.body.notified.freelancer, false);
  assert.deepEqual(res.body.notified.email, { client: true, freelancer: false });
  assert.deepEqual(state.notifyCalls.map((call) => call.userId), ["client1"]);
  assert.deepEqual(state.emails.map((email) => email.to), ["asha@example.com"]);
  assert.match(state.chatMessages[0].content, /^\[SCOPE:CLIENT\] /);

  state = makeWorld({ notificationsCreated: false });
  res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody() });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.notified.client, false);
  assert.equal(res.body.notified.freelancer, false);
});

test("create meeting: platformLabel is stored and shown; 'internal' is never shown to clients or experts", async () => {
  let state = makeWorld();
  let res = await invoke(createPmMeeting, {
    user: { id: "pm1" },
    body: meetingBody({ platform: "INTERNAL", platformLabel: "  Phone   call " }),
  });
  assert.equal(res.statusCode, 201);
  assert.equal(JSON.parse(state.created[0].description).platformLabel, "Phone call");
  assert.equal(res.body.data.platformLabel, "Phone call");
  assert.match(state.emails[0].text, /Platform: Phone call/);
  assert.match(state.chatMessages[0].content, /Platform: Phone call\./);

  state = makeWorld();
  res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody({ platform: "INTERNAL" }) });
  const readByPeople = JSON.stringify([state.emails, state.chatMessages, state.notifyCalls]);
  assert.match(state.emails[0].text, /Platform: Call/);
  assert.doesNotMatch(readByPeople, /internal/i);

  state = makeWorld();
  res = await invoke(createPmMeeting, {
    user: { id: "pm1" },
    body: meetingBody({ platform: "INTERNAL", platformLabel: "x".repeat(41) }),
  });
  assert.equal(res.statusCode, 400);
  assert.equal(state.created.length, 0);
});

// ---------------------------------------------------------------- reschedule

const existingMeeting = () => {
  const date = new Date();
  date.setDate(date.getDate() + 2);
  date.setHours(0, 0, 0, 0);
  return {
    id: "m1",
    managerId: "pm1",
    title: "Kickoff call",
    date,
    startHour: 11,
    endHour: 12,
    status: "APPROVED",
    meetingLink: null,
    projectId: "p1",
    description: JSON.stringify({ participantScope: "FREELANCER", platform: "GOOGLE_MEET", notes: "" }),
  };
};

test("reschedule: uses the real conflict check (409 unless force) and sends 'Meeting moved'", async () => {
  let state = makeWorld({ appointments: [conflictingAppointment], existingMeeting: existingMeeting() });
  let res = await invoke(reschedulePmMeeting, {
    user: { id: "pm1" },
    params: { id: "m1" },
    body: { startsAt: tomorrowAt(15).toISOString(), endsAt: tomorrowAt(16).toISOString() },
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.conflicts[0].id, "busy1");
  assert.deepEqual(state.appointmentQueries[0].where.id, { not: "m1" });
  assert.equal(state.updated.length, 0);

  state = makeWorld({ existingMeeting: existingMeeting() });
  res = await invoke(reschedulePmMeeting, {
    user: { id: "pm1" },
    params: { id: "m1" },
    body: { startsAt: tomorrowAt(15).toISOString(), endsAt: tomorrowAt(16).toISOString() },
  });
  assert.equal(res.statusCode, 200);
  // Expert-only meeting: only the expert is told.
  assert.deepEqual(res.body.notified, {
    client: false,
    freelancer: true,
    email: { client: false, freelancer: true },
    chatMessage: true,
  });
  assert.equal(state.emails[0].subject, "Meeting moved: Kickoff call");
  assert.match(state.emails[0].text, /New time: .* IST/);
  assert.match(state.emails[0].text, /Was: .* IST/);
  assert.match(state.emails[0].text, /Platform: Google Meet/);
  assert.equal(state.notifyCalls[0].payload.type, "meeting_rescheduled");
  assert.match(state.chatMessages[0].content, /^\[SCOPE:FREELANCER\] \[Project Manager\] Meeting moved: "Kickoff call" is now scheduled for /);
});

test("reschedule: another PM gets 403, an admin may move any meeting", async () => {
  let state = makeWorld({ existingMeeting: existingMeeting() });
  let res = await invoke(reschedulePmMeeting, {
    user: { id: "pm2" },
    params: { id: "m1" },
    body: { startsAt: tomorrowAt(15).toISOString(), endsAt: tomorrowAt(16).toISOString() },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(state.updated.length, 0);

  state = makeWorld({ existingMeeting: existingMeeting() });
  res = await invoke(reschedulePmMeeting, {
    user: { id: "admin1" },
    params: { id: "m1" },
    body: { startsAt: tomorrowAt(15).toISOString(), endsAt: tomorrowAt(16).toISOString() },
  });
  assert.equal(res.statusCode, 200);
  // The clash check runs on the host PM's calendar.
  assert.equal(state.appointmentQueries[0].where.managerId, "pm1");
});

// ---------------------------------------------------------------- admin access (ensureAssignedPm)

test("admin opens any project: an admin may schedule on a project managed by another PM; a PM may not", async () => {
  let state = makeWorld({ managerId: "pm2" });
  let res = await invoke(createPmMeeting, { user: { id: "pm1" }, body: meetingBody() });
  assert.equal(res.statusCode, 403);
  assert.equal(state.created.length, 0);

  state = makeWorld({ managerId: "pm2" });
  res = await invoke(createPmMeeting, { user: { id: "admin1" }, body: meetingBody() });
  assert.equal(res.statusCode, 201);
  assert.equal(state.created.length, 1);
});

// ---------------------------------------------------------------- pure helpers

test("IST time reads like 'Mon 4 Jan, 3:00 pm IST' whatever the server time zone is", () => {
  assert.equal(formatIstDateTime(new Date("2027-01-04T09:30:00Z")), "Mon 4 Jan, 3:00 pm IST");
  assert.equal(formatIstDateTime(new Date("2026-09-15T18:45:00Z")), "Wed 16 Sep, 12:15 am IST");
});

test("meeting email escapes text and says the link comes later when there is none", () => {
  const email = buildMeetingEmail({
    title: "<b>Sync</b>",
    projectTitle: "Shop & Co",
    startsAt: new Date("2027-01-04T09:30:00Z"),
    platform: "ZOOM",
  });
  assert.doesNotMatch(email.html, /<b>Sync<\/b>/);
  assert.match(email.html, /&lt;b&gt;Sync&lt;\/b&gt;/);
  assert.match(email.html, /Shop &amp; Co/);
  assert.match(email.text, /Link: The link will be shared in the project chat\./);
});
