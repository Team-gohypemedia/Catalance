// The words of the three proposal reminder emails sent by cron.service.js (round 4, E2). Pure, so the
// tests can check them: no emojis, nothing that blames the expert ("may be unavailable or busy"), nothing
// that asks the client to raise the budget, no amounts. The team can still change each subject and text
// in Admin → Emails (keys client.proposal_followup, client.budget_reminder, client.proposal_expired).

import { escapeHtml } from "./email-text.js";

const nameOf = (owner) => String(owner?.fullName || "").trim() || "there";
const titleOf = (projectTitle) => String(projectTitle || "").trim() || "your project";

const box = (heading, line) => `
    <div style="background-color: #eff6ff; padding: 16px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #2563eb;">
        <p style="margin: 0; font-weight: bold;">${escapeHtml(heading)}</p>
        <p style="margin: 10px 0 0 0; font-size: 14px;">${escapeHtml(line)}</p>
    </div>`;

/** 24 hours without an answer from the invited expert. */
export const buildFollowupWords = ({ owner, projectTitle }) => {
  const project = titleOf(projectTitle);
  const line = "You can also invite other experts from your dashboard to get your work started sooner.";
  return {
    email: {
      subject: `Update on your request for "${project}"`,
      title: "Your request is still open",
      html: `
    <p>Hi ${escapeHtml(nameOf(owner))},</p>
    <p>Your request for <strong>"${escapeHtml(project)}"</strong> has not been answered yet.</p>${box("What you can do", line)}`,
      emailVars: { name: nameOf(owner), project },
    },
    notification: {
      title: "Your request is still open",
      message: `Your request for "${project}" has not been answered yet. ${line}`,
    },
  };
};

/** 5 days without an answer: a neutral "we are still finding experts" note (off by default in Admin → Emails). */
export const buildBudgetReminderWords = ({ owner, projectTitle }) => {
  const project = titleOf(projectTitle);
  return {
    email: {
      subject: `We are still finding experts for "${project}"`,
      title: "We are on it",
      html: `
    <p>Hi ${escapeHtml(nameOf(owner))},</p>
    <p>Your request for <strong>"${escapeHtml(project)}"</strong> has been open for 5 days. Our team is still finding the right experts for it.</p>
    <p>You can follow every update from your dashboard.</p>`,
      emailVars: { name: nameOf(owner), project },
    },
    notification: {
      title: "We are still finding experts",
      message: `Your request for "${project}" has been open for 5 days. Our team is still finding the right experts for it.`,
    },
  };
};

/** 7 days without an answer: the request is closed (never on internal projects). */
export const buildExpiryWords = ({ owner, projectTitle }) => {
  const project = titleOf(projectTitle);
  const line = "Visit your dashboard to send your request to another expert.";
  return {
    email: {
      subject: `Your request for "${project}" has expired`,
      title: "Request expired",
      html: `
    <p>Hi ${escapeHtml(nameOf(owner))},</p>
    <p>Your request for <strong>"${escapeHtml(project)}"</strong> was not answered within 7 days, so it has been closed.</p>${box("What you can do", line)}`,
      emailVars: { name: nameOf(owner), project },
    },
    notification: {
      title: "Request expired",
      message: `Your request for "${project}" was not answered within 7 days, so it has been closed. You can now send it to another expert.`,
    },
  };
};
