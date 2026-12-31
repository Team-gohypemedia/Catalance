// PATCH /appointments/:id/status (approve, decline, cancel) tells people: a real email to the person who
// booked and to the project's client and expert (by the meeting's scope), plus one project chat message,
// with the time in India time ("IST"). A failed email never fails the change and is logged with the
// address masked. No database, no mail, no network: lib/prisma.js and lib/email-service.js are fakes.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__apptFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} };
    export const prismaInitError = null;`,
  "lib/email-service.js": `
    export const sendEmail = async (args) => globalThis.__apptSendEmail(args);
    export const smtpTransporter = null;`,
  "lib/notification-util.js": `export const sendNotificationToUser = async () => true; export const sendNotificationToUsers = async () => true;`,
};
nodeModule.registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith(srcHref)) {
      const rel = url.slice(srcHref.length);
      if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { updateAppointmentStatus } = await import(new URL("controllers/appointment.controller.js", srcHref).href);
const notices = await import(new URL("lib/appointment-notices.js", srcHref).href);

const CLIENT_EMAIL = "client.person@example.com";
const EXPERT_EMAIL = "expert.person@example.com";

const PROJECT = {
  id: "proj_1",
  title: "Moliko website",
  ownerId: "client_1",
  managerId: "pm_1",
  owner: { id: "client_1", email: CLIENT_EMAIL },
  proposals: [{ freelancerId: "fl_1", status: "ACCEPTED", freelancer: { id: "fl_1", email: EXPERT_EMAIL } }],
};

const setup = ({ appointment = {}, project = PROJECT, sendEmail } = {}) => {
  const state = { emails: [], chat: [], conversations: [] };
  const base = {
    id: "appt_1",
    title: "Kickoff call (Client: Asha)",
    description: "Talk about the homepage",
    // Appointment.date is the IST day (stored as UTC midnight), hours are IST wall-clock hours.
    date: new Date("2027-01-05T00:00:00.000Z"),
    startHour: 15,
    endHour: 16,
    status: "PENDING",
    meetingLink: null,
    managerId: "pm_1",
    projectId: "proj_1",
    bookedById: "client_1",
    bookedBy: { id: "client_1", fullName: "Asha", email: CLIENT_EMAIL, role: "CLIENT" },
    ...appointment,
  };
  globalThis.__apptSendEmail =
    sendEmail ||
    (async (args) => {
      state.emails.push(args);
      return true;
    });
  globalThis.__apptFakePrisma = {
    user: { findUnique: async ({ where }) => (where.id === "pm_1" ? { id: "pm_1", role: "PROJECT_MANAGER" } : null) },
    appointment: {
      findUnique: async () => ({ ...base, manager: { id: "pm_1" } }),
      update: async ({ data }) => ({ ...base, ...data }),
    },
    managerAvailability: { updateMany: async () => ({ count: 1 }) },
    project: { findUnique: async ({ where }) => (project && where.id === project.id ? project : null) },
    chatConversation: {
      findFirst: async () => state.conversations[0] || null,
      create: async ({ data }) => {
        const row = { id: "conv_1", ...data };
        state.conversations.push(row);
        return row;
      },
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        state.chat.push(data);
        return { id: `msg_${state.chat.length}`, ...data };
      },
    },
  };
  return state;
};

const patch = (body) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        res.statusCode = code;
        return res;
      },
      json(payload) {
        res.body = payload;
        resolve(res);
        return res;
      },
    };
    updateAppointmentStatus({ params: { id: "appt_1" }, body, user: { sub: "pm_1" } }, res, (error) =>
      error ? reject(error) : resolve(res)
    );
  });

test("approve without a link: the made-up Jitsi link, IST time, emails to client and expert, one chat message", async () => {
  const state = setup();
  const res = await patch({ status: "APPROVED" });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.meetingLink, "https://meet.jit.si/Catalance-Meeting-appt_1");
  assert.deepEqual(res.body.notified, { email: { client: true, freelancer: true }, chatMessage: true });

  assert.deepEqual(state.emails.map((email) => email.to).sort(), [CLIENT_EMAIL, EXPERT_EMAIL]);
  const [email] = state.emails;
  assert.match(email.subject, /^Meeting approved: /);
  assert.match(email.text, /When: Tue 5 Jan, 3:00 pm to 4:00 pm IST/);
  assert.match(email.text, /Link: https:\/\/meet\.jit\.si\/Catalance-Meeting-appt_1/);

  assert.equal(state.chat.length, 1);
  const chat = state.chat[0];
  assert.equal(chat.senderRole, "PROJECT_MANAGER");
  assert.equal(chat.conversationId, "conv_1");
  assert.equal(state.conversations[0].service, "CHAT:proj_1:client_1:fl_1");
  assert.match(chat.content, /^\[SCOPE:BOTH\] \[Project Manager\] Meeting approved: /);
  assert.match(chat.content, /scheduled for Tue 5 Jan, 3:00 pm to 4:00 pm IST\./);
  assert.match(chat.content, /link: https:\/\/meet\.jit\.si\/Catalance-Meeting-appt_1/);
});

test("a failed email never fails the change and is logged with the address masked", async () => {
  setup({
    sendEmail: async ({ to }) => {
      if (to === CLIENT_EMAIL) throw new Error(`550 mailbox ${to} unavailable`);
      return false; // the expert's provider said no
    },
  });
  const logged = [];
  const original = console.warn;
  console.warn = (...args) => logged.push(args.join(" "));
  let res;
  try {
    res = await patch({ status: "APPROVED", meetingLink: "https://zoom.us/j/987654321" });
  } finally {
    console.warn = original;
  }

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.status, "APPROVED");
  assert.deepEqual(res.body.notified, { email: { client: false, freelancer: false }, chatMessage: true });
  assert.equal(logged.length, 2);
  for (const line of logged) {
    assert.doesNotMatch(line, /client\.person@|expert\.person@/);
  }
  assert.ok(logged.some((line) => line.includes("cl***@example.com")));
  assert.ok(logged.some((line) => line.includes("ex***@example.com")));
});

test("decline and cancel say so, and never look like a meeting invite in the chat", async () => {
  const declined = setup();
  const declinedRes = await patch({ status: "REJECTED" });
  assert.equal(declinedRes.body.notified.chatMessage, true);
  assert.match(declined.emails[0].subject, /^Meeting request declined: /);
  assert.match(declined.chat[0].content, /was declined/);
  assert.match(declined.chat[0].content, /Tue 5 Jan, 3:00 pm to 4:00 pm IST/);

  const cancelled = setup({ appointment: { title: "Project Sync", status: "APPROVED", meetingLink: "https://meet.jit.si/x" } });
  await patch({ status: "CANCELLED" });
  assert.match(cancelled.emails[0].subject, /^Meeting cancelled: /);
  assert.match(cancelled.chat[0].content, /has been cancelled/);

  for (const content of [declined.chat[0].content, cancelled.chat[0].content]) {
    const shown = content.replace(/^\[SCOPE:\w+\]\s*/i, "");
    const looksLikeInvite =
      /meeting/i.test(shown) && ["scheduled", "Invitation", "Join", "Project Sync"].some((word) => shown.includes(word));
    assert.equal(looksLikeInvite, false, content);
    assert.doesNotMatch(shown, /https?:\/\//);
  }
});

test("a client-only meeting does not email the expert and is tagged for the client", async () => {
  const state = setup({
    appointment: {
      description: JSON.stringify({ participantScope: "CLIENT", platform: "GOOGLE_MEET", meetingType: "PM_MEETING" }),
      bookedById: "pm_1",
      bookedBy: { id: "pm_1", fullName: "PM", email: "pm.person@example.com", role: "PROJECT_MANAGER" },
    },
  });
  const res = await patch({ status: "APPROVED", meetingLink: "https://meet.google.com/abc-defg-hij" });
  assert.deepEqual(res.body.notified.email, { client: true });
  assert.deepEqual(state.emails.map((email) => email.to), [CLIENT_EMAIL]); // never the manager who changed it
  assert.match(state.chat[0].content, /^\[SCOPE:CLIENT\] /);
});

test("exact minutes from the meeting metadata are kept when they fit the stored hours", async () => {
  const state = setup({
    appointment: {
      description: JSON.stringify({ startsAt: "2027-01-05T09:30:00.000Z", endsAt: "2027-01-05T10:15:00.000Z" }),
    },
  });
  await patch({ status: "APPROVED" });
  assert.match(state.emails[0].text, /When: Tue 5 Jan, 3:00 pm to 3:45 pm IST/);
});

test("an appointment without a project sends nothing and still changes", async () => {
  const state = setup({ appointment: { projectId: null } });
  const res = await patch({ status: "APPROVED" });
  assert.equal(res.body.data.status, "APPROVED");
  assert.deepEqual(res.body.notified, { email: {}, chatMessage: false });
  assert.equal(state.emails.length, 0);
  assert.equal(state.chat.length, 0);
});

test("a person without an email address is reported as not emailed; the booker who is neither party gets one", async () => {
  const state = setup({
    appointment: {
      bookedById: "other_1",
      bookedBy: { id: "other_1", fullName: "Other", email: "other.person@example.com", role: "CLIENT" },
    },
    project: { ...PROJECT, owner: { id: "client_1", email: null } },
  });
  const res = await patch({ status: "REJECTED" });
  assert.deepEqual(res.body.notified.email, { booker: true, client: false, freelancer: true });
  assert.equal(state.emails.length, 2);
});

test("IST formatting does not depend on the server time zone", () => {
  const { startsAt, endsAt } = notices.appointmentWindow({ date: "2027-01-05T00:00:00.000Z", startHour: 23, endHour: 24 });
  assert.equal(startsAt.toISOString(), "2027-01-05T17:30:00.000Z");
  assert.equal(notices.formatIstWindow(startsAt, endsAt), "Tue 5 Jan, 11:00 pm to Wed 6 Jan, 12:00 am IST");
  assert.equal(notices.formatIstWindow(new Date(Number.NaN), null), "a time to be confirmed");
});
