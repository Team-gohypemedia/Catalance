// round 8 (P3): expert profile reminders: on/off, every N days, channel (WhatsApp by default, like before).
// Fake Prisma and fake senders: nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_EXPERT_REMINDER_SETTINGS,
  PROFILE_REMINDER_EMAIL_KEY,
  buildProfileReminderEmail,
  normalizeExpertReminderSettings,
  reminderChannelsFor,
  reminderCutoff,
  runProfileReminders,
} from "../expert-reminders/expert-reminders.js";
import { createVersionedSetting } from "../versioned-setting.js";
import { emailCatalogEntry } from "../emails/catalog.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const quiet = { log() {}, warn() {}, error() {} };

test("the defaults are today's behaviour: on, every 3 days (what the old 48 h check really did), WhatsApp", () => {
  assert.deepEqual(DEFAULT_EXPERT_REMINDER_SETTINGS, { enabled: true, everyDays: 3, channel: "whatsapp" });
  assert.deepEqual(normalizeExpertReminderSettings(null), { enabled: true, everyDays: 3, channel: "whatsapp" });
  assert.deepEqual(normalizeExpertReminderSettings({ enabled: false, everyDays: "5", channel: "BOTH" }), { enabled: false, everyDays: 5, channel: "both" });
  assert.deepEqual(normalizeExpertReminderSettings({ everyDays: 0, channel: "sms" }), { enabled: true, everyDays: 3, channel: "whatsapp" });
  assert.equal(normalizeExpertReminderSettings({ everyDays: 400 }).everyDays, 30);
});

test("every N days: a reminder sent a little after the daily run still counts as N days ago", () => {
  const now = Date.UTC(2027, 0, 3, 10, 0, 0);
  const cutoff = reminderCutoff({ everyDays: 2 }, now).getTime();
  const sentDay1 = Date.UTC(2027, 0, 1, 10, 0, 40); // 2 days earlier, 40 seconds after that day's run
  assert.ok(sentDay1 < cutoff, "not blocking on day 3: every 2 days really is every 2 days");
  assert.ok(Date.UTC(2027, 0, 2, 10, 0, 0) >= cutoff, "yesterday's reminder still blocks");
  assert.equal(now - reminderCutoff({ everyDays: 7 }, now).getTime(), 7 * DAY - 2 * HOUR);
});

test("the channel: WhatsApp needs a phone, email needs an email, both uses what the account has", () => {
  assert.deepEqual(reminderChannelsFor({ channel: "whatsapp" }, { phone: "910000000002", email: "e@example.test" }), { whatsapp: true, email: false, reason: null });
  assert.deepEqual(reminderChannelsFor({ channel: "whatsapp" }, { phone: null, email: "e@example.test" }), { whatsapp: false, email: false, reason: "no_phone" });
  assert.deepEqual(reminderChannelsFor({ channel: "email" }, { phone: "910000000000", email: "e@example.test" }), { whatsapp: false, email: true, reason: null });
  assert.deepEqual(reminderChannelsFor({ channel: "both" }, { phone: null, email: "e@example.test" }), { whatsapp: false, email: true, reason: null });
  assert.equal(reminderChannelsFor({ channel: "both" }, {}).reason, "no_phone_or_email");
});

test("the email goes through Admin → Emails (key expert.profile_reminder, words editable, the link always in it)", () => {
  const item = emailCatalogEntry(PROFILE_REMINDER_EMAIL_KEY);
  assert.ok(item, "listed in Admin → Emails");
  assert.equal(item.editable, true);
  assert.deepEqual([...item.required], ["link"]);
  const email = buildProfileReminderEmail({ to: "e@example.test", name: "Ravi Kumar", percent: 60, missing: "skills, bio" });
  assert.equal(email.emailKey, PROFILE_REMINDER_EMAIL_KEY);
  assert.equal(email.subject, "Complete your Catalance profile (60% done)");
  assert.match(email.text, /^Hi Ravi,/);
  assert.match(email.text, /Still missing: skills, bio\./);
  assert.match(email.html, /<a href="https:\/\/catalance\.in\/freelancer\/profile">/);
  assert.deepEqual(email.emailVars, { name: "Ravi", percent: 60, missing: "skills, bio", link: "https://catalance.in/freelancer/profile" });
  assert.doesNotMatch(`${email.subject} ${email.text}`, /\p{Extended_Pictographic}/u);
});

const fakeDb = ({ freelancers, recentFor = [] }) => {
  const notices = [];
  return {
    notices,
    user: { findMany: async () => freelancers },
    notification: {
      findFirst: async ({ where }) => (recentFor.includes(where.userId) && where.createdAt.gte ? { id: "n" } : null),
      create: async ({ data }) => {
        notices.push(data);
        return data;
      },
    },
  };
};
const people = [
  { id: "a", fullName: "Asha Rao", phoneNumber: "910000000001", email: "asha@example.test", percent: 40 },
  { id: "b", fullName: "Bina", phoneNumber: null, email: "bina@example.test", percent: 50 },
  { id: "c", fullName: "Chetan", phoneNumber: "910000000003", email: "chetan@example.test", percent: 95 },
  { id: "d", fullName: "Dev", phoneNumber: "910000000004", email: null, percent: 20 },
];
const calculate = (user) => ({ percent: user.percent, missingCriteria: ["skills", "bio"] });
const senders = () => {
  const whatsapp = [];
  const emails = [];
  return {
    whatsapp,
    emails,
    sendWhatsapp: async (args) => {
      whatsapp.push(args.to);
      return { delivered: true };
    },
    sendEmail: async (payload) => {
      emails.push(payload.to);
      return true;
    },
  };
};

test("default (WhatsApp, every 2 days): only experts under 90% with a phone, as before; a recent reminder skips", async () => {
  const db = fakeDb({ freelancers: people, recentFor: ["d"] });
  const out = senders();
  const result = await runProfileReminders({ prisma: db, settings: null, sendWhatsapp: out.sendWhatsapp, sendEmail: out.sendEmail, calculate, logger: quiet });
  assert.deepEqual(out.whatsapp, ["910000000001"]);
  assert.deepEqual(out.emails, [], "no email by default");
  assert.equal(result.sent, 1);
  assert.equal(result.checked, 4);
  assert.equal(result.skipped, 3);
  assert.equal(db.notices.length, 1);
  assert.equal(db.notices[0].type, "PROFILE_COMPLETION_REMINDER");
  assert.equal(db.notices[0].data.channel, "whatsapp");
});

test("switched off: nothing is read or sent", async () => {
  let read = false;
  const db = { user: { findMany: async () => { read = true; return people; } }, notification: {} };
  const result = await runProfileReminders({ prisma: db, settings: { enabled: false }, sendWhatsapp: async () => assert.fail("sent"), sendEmail: async () => assert.fail("sent"), calculate, logger: quiet });
  assert.equal(read, false);
  assert.equal(result.enabled, false);
  assert.equal(result.sent, 0);
});

test("email and both: the email version goes to experts with an email; one failed send does not stop the rest", async () => {
  const emailOnly = senders();
  await runProfileReminders({ prisma: fakeDb({ freelancers: people }), settings: { channel: "email" }, sendWhatsapp: emailOnly.sendWhatsapp, sendEmail: emailOnly.sendEmail, calculate, logger: quiet });
  assert.deepEqual(emailOnly.whatsapp, []);
  assert.deepEqual(emailOnly.emails, ["asha@example.test", "bina@example.test"]);

  const both = senders();
  let first = true;
  const result = await runProfileReminders({
    prisma: fakeDb({ freelancers: people }),
    settings: { channel: "both", everyDays: 3 },
    sendWhatsapp: async (args) => {
      if (first) {
        first = false;
        throw new Error("Meta down");
      }
      return both.sendWhatsapp(args);
    },
    sendEmail: both.sendEmail,
    calculate,
    logger: quiet,
  });
  assert.deepEqual(both.whatsapp, ["910000000004"]);
  assert.deepEqual(both.emails, ["asha@example.test", "bina@example.test"]);
  assert.equal(result.sent, 3, "Asha still got the email when WhatsApp failed");
  assert.equal(result.everyDays, 3);
});

test("the setting has Save, History and Restore", async () => {
  const rows = new Map();
  const versions = [];
  const prisma = {
    whatsAppBotSetting: {
      findUnique: async ({ where }) => rows.get(where.key) || null,
      upsert: async ({ where, create, update }) => {
        const row = { key: where.key, ...(rows.get(where.key) ? update : create), updatedAt: new Date() };
        rows.set(where.key, row);
        return row;
      },
    },
  };
  const store = createVersionedSetting({
    key: "expert_profile_reminders",
    normalize: normalizeExpertReminderSettings,
    prisma,
    versions: {
      save: async ({ scope, value, note }) => versions.push({ id: `v${versions.length + 1}`, scope, value, note, createdAt: new Date() }),
      list: async () => versions.map(({ id, note, createdAt }) => ({ id, note, createdAt })),
      get: async (id) => versions.find((entry) => entry.id === id) || null,
    },
  });
  await store.save({ enabled: true, everyDays: 2, channel: "whatsapp" });
  await store.save({ enabled: false, everyDays: 4, channel: "email" }, { note: "Pause" });
  assert.deepEqual(await store.current(), { enabled: false, everyDays: 4, channel: "email" });
  assert.equal((await store.history()).length, 1);
  await store.restore("v1");
  assert.deepEqual(await store.current(), { enabled: true, everyDays: 2, channel: "whatsapp" });
});
