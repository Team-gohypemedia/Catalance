import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { createEmailGate } from "../emails/email-gate.js";
import { EMAIL_CATALOG, emailCatalogEntry, resolveNotificationEmailKey } from "../emails/catalog.js";
import { describeEmails, isEmailEnabled, normalizeEmailSettings } from "../emails/email-settings.js";
import { hasEmoji, renderPlaceholders, stripEmojis } from "../emails/email-text.js";
import { buildBudgetReminderWords, buildExpiryWords, buildFollowupWords } from "../emails/proposal-reminder-words.js";
import { isInternalProjectSafe } from "../exclusions.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendSrc = path.resolve(here, "../../..");

const makeGate = (settings = {}) => {
  const sent = [];
  let clock = Date.parse("2026-12-31T10:00:00Z");
  const gate = createEmailGate({
    getSettings: async () => normalizeEmailSettings(settings),
    send: async (payload) => {
      sent.push(payload);
      return true;
    },
    now: () => clock,
    logger: { info() {}, warn() {} },
  });
  return { gate, sent, tick: (minutes) => (clock += minutes * 60000) };
};

const quote = (n, to = "client@example.com", projectId = "p1") => ({
  to,
  subject: "Proposal Accepted",
  text: `Expert ${n} has accepted your proposal for "Logo".`,
  emailKey: "client.new_quote",
  emailVars: { name: "Asha", project: "Logo" },
  groupScope: projectId,
});

test("repeats of the same email to the same person and project are merged into one", async () => {
  const { gate, sent, tick } = makeGate();
  assert.equal(await gate.deliver(quote(1)), true);
  assert.equal(sent.length, 1, "the first goes at once");
  tick(2);
  await gate.deliver(quote(2));
  tick(2);
  await gate.deliver(quote(3));
  await gate.deliver(quote(4));
  assert.equal(sent.length, 1, "the next ones wait");
  assert.equal(await gate.flushDue(), 0, "the window has not ended");
  tick(7);
  assert.equal(await gate.flushDue(), 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, "3 new quotes received for Logo");
  assert.match(sent[1].text, /Expert 2/);
  assert.match(sent[1].text, /Expert 4/);
});

test("another project or another person is its own group; a window of 0 never merges", async () => {
  const { gate, sent } = makeGate();
  await gate.deliver(quote(1, "a@example.com", "p1"));
  await gate.deliver(quote(2, "a@example.com", "p2"));
  await gate.deliver(quote(3, "b@example.com", "p1"));
  assert.equal(sent.length, 3);
  const zero = makeGate({ groupWindowMinutes: 0 });
  await zero.gate.deliver(quote(1));
  await zero.gate.deliver(quote(2));
  assert.equal(zero.sent.length, 2);
});

test("a single waiting email is sent as it is; the chat key merges messages per chat", async () => {
  const { gate, sent, tick } = makeGate();
  const chat = (n) => ({ to: "x@example.com", subject: "New Message", text: `Ravi: hello ${n}`, emailKey: "chat.new_message", groupScope: "conv-1" });
  await gate.deliver(chat(1));
  await gate.deliver(chat(2));
  tick(11);
  await gate.flushDue();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, "New Message");
  assert.equal(sent[1].text, "Ravi: hello 2");
});

test("switched off in Admin → Emails: not sent but reported as handled; locked emails cannot be switched off or delayed", async () => {
  const { gate, sent } = makeGate({ emails: { "client.new_quote": { enabled: false }, "account.otp": { enabled: false } } });
  assert.equal(await gate.deliver(quote(1)), true);
  assert.equal(sent.length, 0);
  for (let i = 0; i < 3; i += 1) await gate.deliver({ to: "u@example.com", subject: "Your code", html: "<p>123456</p>", emailKey: "account.otp" });
  assert.equal(sent.length, 3, "OTP never grouped, never off");
  assert.equal(isEmailEnabled(normalizeEmailSettings({ emails: { "account.otp": { enabled: false } } }), "account.otp"), true);
  assert.equal(emailCatalogEntry("account.otp").groupable, false);
  assert.equal(emailCatalogEntry("client.payment_receipt").locked, true);
});

test("the 5-day budget reminder is off by default; settings keep only known keys and drop emojis", () => {
  const settings = normalizeEmailSettings({ groupWindowMinutes: 999, emails: { "client.new_quote": { subject: "New quote 🎉 for {project}" }, "made.up": { enabled: false } } });
  assert.equal(settings.groupWindowMinutes, 120);
  assert.equal(settings.emails["client.new_quote"].subject, "New quote for {project}");
  assert.equal(settings.emails["made.up"], undefined);
  assert.equal(isEmailEnabled(settings, "client.budget_reminder"), false);
  const listed = describeEmails(settings);
  assert.equal(listed.length, EMAIL_CATALOG.length);
  assert.equal(listed.find((item) => item.key === "client.budget_reminder").enabled, false);
  assert.equal(normalizeEmailSettings(null).groupWindowMinutes, 10);
});

test("the team's subject and text replace the code's words, with placeholders", async () => {
  const { gate, sent } = makeGate({ emails: { "client.proposal_expired": { subject: "About {project}", text: "Hi {name},\n\n{message}" } } });
  await gate.deliver({ to: "c@example.com", subject: "Old", html: "<p>Your request expired.</p>", emailKey: "client.proposal_expired", emailVars: { name: "Asha", project: "Logo" } });
  assert.equal(sent[0].subject, "About Logo");
  assert.match(sent[0].text, /^Hi Asha,/);
  assert.match(sent[0].text, /Your request expired\./);
  assert.match(sent[0].html, /<p>Hi Asha,<\/p>/);
});

test("notification keys: own emailKey, else notify.<type>, else notify.other", () => {
  assert.equal(resolveNotificationEmailKey({ type: "proposal", emailKey: "client.new_quote" }), "client.new_quote");
  assert.equal(resolveNotificationEmailKey({ type: "payout_request" }), "notify.payout_request");
  assert.equal(resolveNotificationEmailKey({ type: "chat" }), "notify.chat");
  assert.equal(resolveNotificationEmailKey({ type: "something_new" }), "notify.other");
});

test("no emojis: stripEmojis and the placeholders", () => {
  assert.equal(stripEmojis("Proposal Accepted! 🎉"), "Proposal Accepted!");
  assert.equal(stripEmojis("💡 Tip: do this"), "Tip: do this");
  assert.equal(stripEmojis("© Catalance"), "© Catalance");
  assert.equal(renderPlaceholders("{count} new for {project}{unknown}", { count: 3, project: "X" }), "3 new for X");
});

test("reminder words: no emojis, nothing blaming the expert, nothing about raising the budget", () => {
  const owner = { fullName: "Asha" };
  for (const words of [buildFollowupWords({ owner, projectTitle: "Logo" }), buildBudgetReminderWords({ owner, projectTitle: "Logo" }), buildExpiryWords({ owner, projectTitle: "Logo" })]) {
    const all = [words.email.subject, words.email.title, words.email.html, words.notification.title, words.notification.message].join("\n");
    assert.equal(hasEmoji(all), false);
    assert.doesNotMatch(all, /unavailable|busy/i);
    assert.doesNotMatch(all, /budget/i);
    assert.doesNotMatch(all, /₹/);
  }
});

test("send sites: emojis, blame and budget lines are gone from the cron, proposal and admin texts", () => {
  const cron = readFileSync(path.join(backendSrc, "services/cron.service.js"), "utf8");
  const proposal = readFileSync(path.join(backendSrc, "controllers/proposal.controller.js"), "utf8");
  const admin = readFileSync(path.join(backendSrc, "controllers/admin.controller.js"), "utf8");
  for (const text of [cron, proposal]) {
    assert.doesNotMatch(text, /💡|🎉/);
    assert.doesNotMatch(text, /may currently be unavailable|May Be Unavailable/);
    assert.doesNotMatch(text, /Consider Increasing Budget|increasing your budget|Increase your budget/i);
  }
  assert.doesNotMatch(admin, /Account Activated! 🎉/);
  assert.doesNotMatch(proposal, /Reason: \$\{rejectionReasonForSave\}/);
  assert.match(cron, /isInternalProjectSafe\(prisma, proposal\.project\)/, "the 7-day expiry skips internal projects");
  assert.match(cron, /emailKey: 'client\.budget_reminder'/);
});

test("internal projects are recognised (Project.isInternal) and a missing helper means not internal", async () => {
  assert.equal(await isInternalProjectSafe({}, { id: "p1", isInternal: true }), true);
  assert.equal(await isInternalProjectSafe({}, { id: "p2", isInternal: false }), false);
  assert.equal(await isInternalProjectSafe({}, null), false);
});
