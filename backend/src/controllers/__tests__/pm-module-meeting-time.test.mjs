// Meeting days and hours are India time (IST), whatever time zone the server runs in.
// Each check runs with the process time zone set to UTC (like the production VPS may be), to India
// and to a US zone; the stored day, hours and times must be the same in all of them.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  createPmMeeting,
  detectPmMeetingConflicts,
  getMeetingWindow,
  reschedulePmMeeting,
  toIstHourBlock,
} from "../pm.module.controller.js";

const SERVER_TIME_ZONES = [
  { tz: "UTC", offsetMinutes: 0 },
  { tz: "Asia/Kolkata", offsetMinutes: -330 },
  { tz: "America/Los_Angeles", offsetMinutes: 480 },
];

// 2027-01-05T04:30:00Z is Tue 5 Jan 2027, 10:00 am in India.
const TEN_AM_IST = "2027-01-05T04:30:00.000Z";
const ELEVEN_AM_IST = "2027-01-05T05:30:00.000Z";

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

const makeWorld = ({ appointments = [], availability = [], existingMeeting = null } = {}) => {
  const state = { appointmentQueries: [], availabilityQueries: [], created: [], updated: [], emails: [], chatMessages: [] };
  const notifications = [];
  const db = {
    user: { findUnique: async ({ where }) => ({ id: where.id, role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" }) },
    project: {
      findUnique: async ({ where }) =>
        where.id === "p1" ? { id: "p1", managerId: "pm1", ownerId: "client1", title: "Shop website" } : null,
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
    dispute: { findMany: async () => [] },
    managerAvailability: {
      findMany: async (args) => {
        state.availabilityQueries.push(args);
        return availability;
      },
    },
    notification: {
      count: async ({ where }) =>
        notifications.filter((row) => row.userId === where.userId && row.type === where.type).length,
    },
    chatConversation: {
      findFirst: async () => null,
      create: async ({ data }) => ({ id: "conv1", ...data }),
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        state.chatMessages.push(data);
        return { id: "msg1", createdAt: new Date(), ...data };
      },
    },
  };
  __setPmModuleDepsForTests({
    prisma: db,
    sendNotificationToUser: async (userId, payload) => {
      notifications.push({ userId, type: payload.type });
      return true;
    },
    sendEmail: async (message) => {
      state.emails.push(message);
      return true;
    },
  });
  return state;
};

const originalTz = process.env.TZ;
afterEach(() => {
  __resetPmModuleDepsForTests();
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const useServerTimeZone = ({ tz, offsetMinutes }) => {
  process.env.TZ = tz;
  // Proves the switch took effect, so the checks below really run in that zone.
  assert.equal(new Date(TEN_AM_IST).getTimezoneOffset(), offsetMinutes);
};

for (const zone of SERVER_TIME_ZONES) {
  test(`[server TZ ${zone.tz}] the IST hour block: 10:00 IST is hour 10 of 5 Jan, also just after IST midnight`, () => {
    useServerTimeZone(zone);

    const block = toIstHourBlock(new Date(TEN_AM_IST), new Date(ELEVEN_AM_IST));
    assert.equal(block.dayKey, "2027-01-05");
    assert.equal(block.date.toISOString(), "2027-01-05T00:00:00.000Z");
    assert.equal(block.startHour, 10);
    assert.equal(block.endHour, 11);

    // 01:30-02:30 IST on 6 Jan is still 5 Jan in UTC: the IST day counts; the end is rounded up.
    const early = toIstHourBlock(new Date("2027-01-05T20:00:00.000Z"), new Date("2027-01-05T21:00:00.000Z"));
    assert.equal(early.dayKey, "2027-01-06");
    assert.equal(early.startHour, 1);
    assert.equal(early.endHour, 3);

    // A meeting that runs past midnight IST ends at hour 24 of its day.
    const late = toIstHourBlock(new Date("2027-01-05T18:00:00.000Z"), new Date("2027-01-05T19:30:00.000Z"));
    assert.equal(late.dayKey, "2027-01-05");
    assert.equal(late.startHour, 23);
    assert.equal(late.endHour, 24);
  });

  test(`[server TZ ${zone.tz}] a stored meeting reads back at the same IST time`, () => {
    useServerTimeZone(zone);

    // No metadata (e.g. a booked slot): the hour block, read as IST.
    const plain = getMeetingWindow({
      date: new Date("2027-01-05T00:00:00.000Z"),
      startHour: 10,
      endHour: 11,
      description: "Booked by the client",
    });
    assert.equal(plain.startsAt.toISOString(), TEN_AM_IST);
    assert.equal(plain.endsAt.toISOString(), ELEVEN_AM_IST);

    // Exact minutes in the metadata are used while they fit the stored block...
    const exact = {
      date: new Date("2027-01-05T00:00:00.000Z"),
      startHour: 10,
      endHour: 11,
      description: JSON.stringify({ startsAt: "2027-01-05T04:45:00.000Z", endsAt: "2027-01-05T05:15:00.000Z" }),
    };
    assert.equal(getMeetingWindow(exact).startsAt.toISOString(), "2027-01-05T04:45:00.000Z");

    // ...and ignored once another screen moved the hours (2 pm IST = 08:30Z).
    const moved = getMeetingWindow({ ...exact, startHour: 14, endHour: 15 });
    assert.equal(moved.startsAt.toISOString(), "2027-01-05T08:30:00.000Z");
    assert.equal(moved.endsAt.toISOString(), "2027-01-05T09:30:00.000Z");
  });

  test(`[server TZ ${zone.tz}] create meeting: stores 5 Jan, hours 10-11, keeps 10:00 IST in the reply, email and chat`, async () => {
    useServerTimeZone(zone);
    const state = makeWorld();

    const res = await invoke(createPmMeeting, {
      user: { id: "pm1" },
      body: {
        projectId: "p1",
        title: "Kickoff call",
        participantScope: "BOTH",
        platform: "ZOOM",
        startsAt: TEN_AM_IST,
        endsAt: ELEVEN_AM_IST,
      },
    });

    assert.equal(res.statusCode, 201);
    const row = state.created[0];
    assert.equal(row.date.toISOString(), "2027-01-05T00:00:00.000Z");
    assert.equal(row.startHour, 10);
    assert.equal(row.endHour, 11);
    assert.equal(res.body.data.startsAt, TEN_AM_IST);
    assert.equal(res.body.data.endsAt, ELEVEN_AM_IST);
    assert.equal(res.body.calendarBlock.rounded, false);
    assert.equal(res.body.calendarBlock.label, "10 am to 11 am IST");
    assert.equal(res.body.message, "Meeting scheduled successfully.");

    assert.ok(state.emails.length >= 1);
    for (const email of state.emails) assert.match(email.text, /Tue 5 Jan, 10:00 am IST/);
    assert.match(state.chatMessages[0].content, /scheduled for Tue 5 Jan, 10:00 am IST/);

    // The conflict check looked at the same IST day and hours.
    const where = state.appointmentQueries[0].where;
    assert.equal(where.date.toISOString(), "2027-01-05T00:00:00.000Z");
    assert.deepEqual(where.NOT, [{ endHour: { lte: 10 } }, { startHour: { gte: 11 } }]);
  });

  test(`[server TZ ${zone.tz}] create meeting: minutes are kept, and the reply says the hour block is rounded`, async () => {
    useServerTimeZone(zone);
    const state = makeWorld();

    // 10:30-11:15 IST.
    const res = await invoke(createPmMeeting, {
      user: { id: "pm1" },
      body: {
        projectId: "p1",
        title: "Design review",
        platform: "GOOGLE_MEET",
        startsAt: "2027-01-05T05:00:00.000Z",
        endsAt: "2027-01-05T05:45:00.000Z",
      },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(state.created[0].startHour, 10);
    assert.equal(state.created[0].endHour, 12);
    assert.equal(res.body.data.startsAt, "2027-01-05T05:00:00.000Z");
    assert.equal(res.body.data.endsAt, "2027-01-05T05:45:00.000Z");
    assert.equal(res.body.calendarBlock.rounded, true);
    assert.equal(res.body.calendarBlock.startsAt, TEN_AM_IST);
    assert.equal(res.body.calendarBlock.endsAt, "2027-01-05T06:30:00.000Z");
    assert.match(res.body.message, /whole hours will show 10 am to 12 pm IST/);
    for (const email of state.emails) assert.match(email.text, /Tue 5 Jan, 10:30 am IST/);
  });

  test(`[server TZ ${zone.tz}] conflict suggestions are free availability slots, read as IST`, async () => {
    useServerTimeZone(zone);
    const state = makeWorld({
      appointments: [{ id: "busy1", title: "Another sync", startHour: 10, endHour: 11, project: null }],
      availability: [{ startHour: 15, endHour: 16 }],
    });

    const res = await invoke(detectPmMeetingConflicts, {
      user: { id: "pm1" },
      body: { startsAt: TEN_AM_IST, endsAt: ELEVEN_AM_IST },
      query: {},
    });

    assert.equal(res.statusCode, 200);
    const payload = res.body.data || res.body;
    assert.equal(payload.hasConflict, true);
    // 3 pm IST on 5 Jan = 09:30Z.
    assert.deepEqual(payload.suggestedSlots, [
      { startsAt: "2027-01-05T09:30:00.000Z", endsAt: "2027-01-05T10:30:00.000Z" },
    ]);
    assert.equal(state.availabilityQueries[0].where.date.toISOString(), "2027-01-05T00:00:00.000Z");
  });

  test(`[server TZ ${zone.tz}] reschedule: new IST hours and exact times are stored; 'Meeting moved' says IST`, async () => {
    useServerTimeZone(zone);
    const state = makeWorld({
      existingMeeting: {
        id: "m1",
        title: "Kickoff call",
        managerId: "pm1",
        projectId: "p1",
        date: new Date("2027-01-05T00:00:00.000Z"),
        startHour: 10,
        endHour: 11,
        description: JSON.stringify({
          participantScope: "BOTH",
          platform: "ZOOM",
          meetingType: "PM_MEETING",
          startsAt: TEN_AM_IST,
          endsAt: ELEVEN_AM_IST,
        }),
      },
    });

    // 2:30-3:30 pm IST on 6 Jan.
    const res = await invoke(reschedulePmMeeting, {
      user: { id: "pm1" },
      params: { id: "m1" },
      body: { startsAt: "2027-01-06T09:00:00.000Z", endsAt: "2027-01-06T10:00:00.000Z" },
    });

    assert.equal(res.statusCode, 200);
    const update = state.updated[0];
    assert.equal(update.date.toISOString(), "2027-01-06T00:00:00.000Z");
    assert.equal(update.startHour, 14);
    assert.equal(update.endHour, 16);
    assert.equal(JSON.parse(update.description).startsAt, "2027-01-06T09:00:00.000Z");
    assert.equal(JSON.parse(update.description).platform, "ZOOM");
    assert.equal(res.body.data.startsAt, "2027-01-06T09:00:00.000Z");
    assert.equal(res.body.calendarBlock.rounded, true);

    assert.ok(state.emails.length >= 1);
    for (const email of state.emails) {
      assert.match(email.subject, /^Meeting moved/);
      assert.match(email.text, /Wed 6 Jan, 2:30 pm IST/);
      assert.match(email.text, /Tue 5 Jan, 10:00 am IST/);
    }
  });
}
