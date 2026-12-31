// Round 6 (R3): the password reset, welcome and dispute reminder emails are connected to Admin → Emails.
// Today's words are the defaults; the team's subject / text replace them; the links are always in them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { createEmailGate, withRequired } from "../emails/email-gate.js";
import { emailCatalogEntry, placeholdersOf } from "../emails/catalog.js";
import { describeEmails, normalizeEmailSettings } from "../emails/email-settings.js";
import { textToHtml } from "../emails/email-text.js";
import { buildDisputeReminderEmails, buildWelcomeEmail, formatMeetingTime } from "../emails/account-email-words.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendSrc = path.resolve(here, "../../..");
const read = (rel) => readFileSync(path.join(backendSrc, rel), "utf8").replace(/\r\n/g, "\n");

const makeGate = (settings = {}) => {
  const sent = [];
  const gate = createEmailGate({
    getSettings: async () => normalizeEmailSettings(settings),
    send: async (payload) => {
      sent.push(payload);
      return true;
    },
    now: () => Date.parse("2026-12-31T10:00:00Z"),
    logger: { info() {}, warn() {} },
  });
  return { gate, sent };
};

const RESET_LINK = "https://catalance.in/reset-password?token=abc123";
const resetPayload = () => ({
  to: "user@example.com",
  subject: "Reset Your Password - Catalance",
  html: "<!DOCTYPE html><html><body>code template</body></html>",
  text: "code text",
  rawHtml: true,
  emailKey: "account.password_reset",
  emailVars: { name: "Asha", link: RESET_LINK, minutes: 60 },
});

test("catalog: the three emails are editable in Admin → Emails (no longer listed only)", () => {
  const reset = emailCatalogEntry("account.password_reset");
  assert.equal(reset.codeOnly, false);
  assert.equal(reset.editable, true);
  assert.equal(reset.locked, true, "the reset email still cannot be switched off or merged");
  assert.deepEqual([...reset.required], ["link"]);
  assert.deepEqual(placeholdersOf(reset), ["name", "subject", "message", "link", "minutes"]);

  const welcome = emailCatalogEntry("account.welcome");
  assert.equal(welcome.codeOnly, false);
  assert.equal(welcome.editable, true);
  assert.ok(placeholdersOf(welcome).includes("role"));

  const dispute = emailCatalogEntry("dispute.meeting_reminder");
  assert.equal(dispute.codeOnly, false);
  assert.equal(dispute.editable, true);
  assert.deepEqual(placeholdersOf(dispute), ["name", "subject", "message", "project", "time", "link"]);

  // the OTP and the payment receipt stay locked and not editable
  assert.equal(emailCatalogEntry("account.otp").editable, false);
  assert.equal(emailCatalogEntry("client.payment_receipt").editable, false);
});

test("settings: words are kept for the three; the reset email can never be switched off", () => {
  const value = normalizeEmailSettings({
    emails: {
      "account.password_reset": { enabled: false, subject: "New password for {name}", text: "Hi {name}, open {link}" },
      "account.welcome": { enabled: false, text: "Welcome {name}" },
      "dispute.meeting_reminder": { subject: "Meeting for {project}", text: "At {time}" },
      "account.otp": { subject: "never kept" },
    },
  });
  assert.deepEqual(value.emails["account.password_reset"], { subject: "New password for {name}", text: "Hi {name}, open {link}" });
  assert.deepEqual(value.emails["account.welcome"], { enabled: false, text: "Welcome {name}" });
  assert.equal(value.emails["dispute.meeting_reminder"].subject, "Meeting for {project}");
  assert.equal(value.emails["account.otp"], undefined);
  const listed = describeEmails(value).find((item) => item.key === "account.password_reset");
  assert.equal(listed.enabled, true);
  assert.equal(listed.subject, "New password for {name}");
});

test("password reset: nothing saved → the code's own email goes as it is", async () => {
  const { gate, sent } = makeGate();
  assert.equal(await gate.deliver(resetPayload()), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, "Reset Your Password - Catalance");
  assert.equal(sent[0].rawHtml, true);
  assert.match(sent[0].html, /code template/);
});

test("password reset: the team's words replace the code's, and the link is added when the text leaves it out", async () => {
  const { gate, sent } = makeGate({
    emails: { "account.password_reset": { enabled: false, subject: "Set a new password, {name}", text: "Hi {name},\n\nUse the link below within {minutes} minutes." } },
  });
  assert.equal(await gate.deliver(resetPayload()), true);
  assert.equal(sent.length, 1, "switched off is ignored: the reset email always goes");
  assert.equal(sent[0].subject, "Set a new password, Asha");
  assert.match(sent[0].text, /Use the link below within 60 minutes\./);
  assert.ok(sent[0].text.trim().endsWith(RESET_LINK), "the link is at the end");
  assert.match(sent[0].html, /<a href="https:\/\/catalance\.in\/reset-password\?token=abc123">/);
  assert.equal(sent[0].rawHtml, false);
});

test("password reset: a text with {link} keeps it where the team put it (not twice)", async () => {
  const { gate, sent } = makeGate({ emails: { "account.password_reset": { text: "Open {link} to continue." } } });
  await gate.deliver(resetPayload());
  assert.equal(sent[0].text, `Open ${RESET_LINK} to continue.`);
  assert.equal(withRequired("A {link}", { required: ["link"] }), "A {link}");
  assert.equal(withRequired("A", { required: ["link"] }), "A\n\n{link}");
});

test("welcome: today's words by default, can be switched off, words editable", async () => {
  const email = buildWelcomeEmail({ to: "new@example.com", fullName: "Asha <b>", role: "CLIENT" });
  assert.equal(email.subject, "Welcome to the Freelancer platform");
  assert.equal(email.html, "<p>Hi Asha &lt;b&gt;,</p><p>Thanks for joining the platform as a client!</p>");
  assert.deepEqual(email.emailVars, { name: "Asha <b>", role: "client" });

  const off = makeGate({ emails: { "account.welcome": { enabled: false } } });
  assert.equal(await off.gate.deliver(email), true);
  assert.equal(off.sent.length, 0, "switched off: not sent");

  const edited = makeGate({ emails: { "account.welcome": { subject: "Welcome to Catalance, {name}", text: "You joined as a {role}." } } });
  await edited.gate.deliver(email);
  assert.equal(edited.sent[0].subject, "Welcome to Catalance, Asha <b>");
  assert.equal(edited.sent[0].text, "You joined as a client.");
});

test("dispute reminder: one email per person, India time, the link always in it", async () => {
  const emails = buildDisputeReminderEmails({
    projectTitle: "Cafe website",
    meetingDate: new Date("2027-01-01T05:30:00Z"),
    link: "https://meet.jit.si/Catalance-Dispute-d1",
    recipients: [
      { email: "client@example.com", name: "Asha" },
      { email: "expert@example.com", name: "Ravi" },
      { email: "CLIENT@example.com", name: "dup" },
      { email: "", name: "nobody" },
    ],
  });
  assert.equal(emails.length, 2);
  assert.deepEqual(emails.map((email) => email.to), ["client@example.com", "expert@example.com"]);
  assert.equal(emails[0].subject, "Meeting Reminder: Cafe website");
  assert.equal(emails[0].emailVars.time, "1 Jan 2027, 11:00 am IST");
  assert.equal(emails[0].emailVars.name, "Asha");
  assert.match(emails[0].html, /scheduled to start in approximately 10 minutes/);
  assert.match(emails[0].html, /Catalance-Dispute-d1/);

  const { gate, sent } = makeGate({ emails: { "dispute.meeting_reminder": { subject: "Meeting soon: {project}", text: "Hi {name}, your meeting is at {time}." } } });
  for (const email of emails) await gate.deliver(email);
  assert.equal(sent.length, 2, "never merged into one email");
  assert.equal(sent[1].subject, "Meeting soon: Cafe website");
  assert.ok(sent[1].text.startsWith("Hi Ravi, your meeting is at 1 Jan 2027, 11:00 am IST."));
  assert.ok(sent[1].text.trim().endsWith("https://meet.jit.si/Catalance-Dispute-d1"));
  assert.equal(formatMeetingTime("not a date"), "");
});

test("links in the team's text are clickable; quotes and punctuation stay outside the link", () => {
  assert.equal(textToHtml("Open https://a.example/x?y=1&z=2."), '<p>Open <a href="https://a.example/x?y=1&amp;z=2">https://a.example/x?y=1&amp;z=2</a>.</p>');
  assert.equal(textToHtml('See "https://a.example"'), '<p>See &quot;<a href="https://a.example">https://a.example</a>&quot;</p>');
  assert.equal(textToHtml("No link <b>here</b>"), "<p>No link &lt;b&gt;here&lt;/b&gt;</p>");
});

test("send sites use the catalog keys (no direct Resend sends left in these flows)", () => {
  const service = read("modules/users/user.service.js");
  assert.match(service, /emailKey: "account\.password_reset"/);
  assert.match(service, /sendEmail\(buildWelcomeEmail\(/);
  assert.doesNotMatch(service, /resend\.emails\.send/);
  const cron = read("services/cron.service.js");
  assert.match(cron, /buildDisputeReminderEmails\(/);
  assert.doesNotMatch(cron, /resend\.emails\.send/);
  const routes = read("routes/admin-ops.routes.js");
  assert.match(routes, /if \(!item\.editable\)/);
});
