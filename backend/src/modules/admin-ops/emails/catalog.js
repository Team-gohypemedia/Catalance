// The automatic emails of Catalance (round 4, E2; Admin → Emails). One key per kind of email.
//
// Two kinds of send site:
//   - direct sends: sendEmail({ ..., emailKey }) (lib/email-service.js) in the controllers and modules;
//   - notifications: sendNotificationToUser(userId, notification, shouldEmail = true) also emails; its key is
//     notification.emailKey when the call sets one, else "notify.<type>" (resolveNotificationEmailKey), and a
//     type not listed here falls under "notify.other".
//
// Fields: key, label, audience, description, placeholders (besides {name}, {subject}, {message}),
//   locked (never grouped, cannot be switched off, text not editable: codes, password links, receipts),
//   codeOnly (sent by code that does not go through sendEmail: listed so the team knows it exists),
//   editable (round 6, R3: the team may change the subject / text; default = not locked and not codeOnly, and a
//     locked email can be editable too: it still cannot be switched off or merged),
//   required (round 6, R3: placeholders always in the text: when the team's text leaves one out, it is added
//     at the end, e.g. {link} in the password reset email),
//   defaultEnabled (false = off until the team switches it on), groupable, groupSubject (the merged
//   email's subject, placeholders {count} {project} {subject}).

export const BASE_PLACEHOLDERS = Object.freeze(["name", "subject", "message"]);

const entry = (key, label, audience, description, extra = {}) =>
  Object.freeze({
    key,
    label,
    audience,
    description,
    placeholders: Object.freeze(extra.placeholders || ["project"]),
    locked: Boolean(extra.locked),
    codeOnly: Boolean(extra.codeOnly),
    editable: extra.editable !== undefined ? Boolean(extra.editable) && !extra.codeOnly : !extra.locked && !extra.codeOnly, // round 6 (R3)
    required: Object.freeze(extra.required || []), // round 6 (R3)
    defaultEnabled: extra.defaultEnabled !== false,
    groupable: Boolean(extra.groupable) && !extra.locked,
    groupSubject: extra.groupSubject || null,
    source: extra.source || (key.startsWith("notify.") ? "notification" : "direct"),
  });

export const EMAIL_CATALOG = Object.freeze([
  // ---- account (never grouped, cannot be switched off)
  entry("account.otp", "Verification code (OTP)", "user", "The one-time code to verify an email or sign in.", { locked: true, placeholders: [] }),
  // round 6 (R3): password reset and welcome go through Admin → Emails (words editable; the reset link is always in it)
  entry("account.password_reset", "Password reset link", "user", "The link to set a new password (valid for 60 minutes). It cannot be switched off; {link} is always in it.", {
    locked: true,
    editable: true,
    placeholders: ["link", "minutes"],
    required: ["link"],
  }),
  entry("account.welcome", "Welcome email", "user", "Sent once when a new account is verified.", { placeholders: ["role"] }),
  entry("client.payment_receipt", "Payment receipt (WhatsApp payments)", "client", "The receipt after the client pays on WhatsApp.", { locked: true, placeholders: [] }),
  entry("account.suspended", "Account suspended", "user", "Sent when an admin suspends an account.", { placeholders: [] }),

  // ---- clients
  entry("client.new_quote", "Expert accepted your request (new quote)", "client", "An expert accepted the client's request and the client can hire and pay.", {
    groupable: true,
    groupSubject: "{count} new quotes received for {project}",
    source: "notification",
  }),
  entry("client.new_application", "New expert application", "client", "An expert applied to the client's project.", {
    groupable: true,
    groupSubject: "{count} new expert applications for {project}",
    source: "notification",
  }),
  entry("client.expert_declined", "An expert could not take the request", "client", "An invited expert could not take the project. No reason is shared with the client.", {
    groupable: true,
    groupSubject: "{count} updates on your request for {project}",
    source: "notification",
  }),
  entry("client.proposal_followup", "Request still waiting after 24 hours", "client", "A request sent to an expert has had no answer for 24 hours.", { groupable: true, groupSubject: "{count} requests are still waiting for an answer" }),
  entry("client.budget_reminder", "Still finding experts (5 days)", "client", "A neutral note that the team is still finding experts after 5 days. Off by default.", {
    defaultEnabled: false,
    groupable: true,
    groupSubject: "We are still finding experts for {count} of your requests",
  }),
  entry("client.proposal_expired", "Request expired after 7 days", "client", "A request with no answer for 7 days was closed (never for internal projects).", {
    groupable: true,
    groupSubject: "{count} of your requests have expired",
  }),

  // ---- experts
  entry("expert.new_invite", "New project invite", "expert", "A client (or the matching) sent the expert a project request.", {
    groupable: true,
    groupSubject: "{count} new project requests",
    source: "notification",
  }),
  entry("expert.project_awarded", "Project given to another expert", "expert", "The client hired another expert for a project the expert was invited to.", {
    groupable: true,
    groupSubject: "{count} projects were given to other experts",
    source: "notification",
  }),
  entry("expert.proposal_status", "Request accepted or declined by the client", "expert", "The client changed the status of the expert's proposal.", { source: "notification" }),
  entry("expert.sop_updated", "Project timeline updated (to the expert)", "expert", "The project manager changed the plan and deadlines.", { groupable: true, groupSubject: "{count} updates to the timeline of {project}" }),
  // round 8 (P3): sent only when Admin → Expert rules → Profile reminders uses email (the default is WhatsApp)
  entry("expert.profile_reminder", "Profile completion reminder", "expert", "Reminds an expert to finish their profile. On or off, the channel and how often: Admin → Expert rules → Profile reminders.", {
    placeholders: ["percent", "missing", "link"],
    required: ["link"],
  }),

  // ---- chat
  entry("chat.new_message", "New chat message", "user", "Someone wrote in a project chat. Repeated messages are merged.", {
    groupable: true,
    groupSubject: "{count} new messages on Catalance",
    source: "notification",
  }),

  // ---- project managers, meetings, AI
  entry("pm.project_assigned", "New project assigned (to the project manager)", "pm", "A project was given to a project manager, with the handover.", {}),
  entry("pm.morning_summary", "Project manager morning summary", "pm", "The 9 am list of stuck, late and waiting projects.", { placeholders: [] }),
  // round 8 (B1): a client or expert with a live project wrote to the WhatsApp bot (Bot Control → Settings →
  // "When a number with a live project writes").
  entry("pm.whatsapp_message", "Client or expert wrote on WhatsApp (to the project manager)", "pm", "A client or expert with a live project wrote to the WhatsApp bot, or asked for a person. Repeated messages about the same project are merged.", {
    placeholders: ["project", "from", "link"],
    groupable: true,
    groupSubject: "{count} WhatsApp messages about {project}",
  }),
  entry("pm.meeting", "Meeting scheduled or changed (project manager)", "user", "A project manager booked or changed a meeting.", {}),
  entry("appointment.status", "Appointment confirmed, changed or cancelled", "user", "The status of a booked appointment changed.", {}),
  entry("ai_pm.message", "AI project manager message by email", "user", "A message of the AI project manager sent by email (never grouped).", {}),
  // round 6 (R3): one email per person, words editable; the meeting link is always in it
  entry("dispute.meeting_reminder", "Dispute meeting reminder", "user", "Ten minutes before a dispute meeting, to the client and the expert (one email each). {link} is always in it.", {
    placeholders: ["project", "time", "link"],
    required: ["link"],
  }),

  // ---- team
  entry("team.contact_inquiry", "New contact inquiry (to the team)", "team", "A message from the website contact form. Recipients: Admin → Contact Inquiries → Settings.", { placeholders: [] }),
  entry("team.newsletter_signup", "New newsletter subscriber (to the team)", "team", "Someone subscribed to the newsletter.", { placeholders: [] }),
  entry("user.newsletter_confirmation", "Newsletter subscription confirmed", "user", "Sent to the person who subscribed.", { placeholders: [] }),
  entry("team.whatsapp_alert", "WhatsApp team alert", "team", "Talk to a human, high value, payment failed, new lead and other bot alerts.", { placeholders: [] }),
  entry("team.ai_budget", "AI budget alert", "team", "The month's AI cost reached 80% or 100% of the budget (Admin → AI Usage → Cost and budget).", { placeholders: [] }),

  // ---- other notifications (the in-app notice is always kept; only its email copy is changed here)
  entry("notify.proposal", "Other proposal updates", "user", "Other changes to a proposal.", { source: "notification" }),
  entry("notify.system", "Account and system notices", "user", "Account approved, identity checked and other account notices.", { placeholders: [] }),
  entry("notify.appointment", "Appointment requests", "pm", "A client asked for an appointment.", {}),
  entry("notify.project_assigned", "Project assigned (dispute or manager)", "pm", "A project or dispute was assigned.", {}),
  entry("notify.meeting_scheduled", "Dispute meeting scheduled", "user", "A dispute meeting was booked.", {}),
  entry("notify.freelancer_review", "New review for the expert", "expert", "A client left a review.", {}),
  entry("notify.marketplace_request_accepted", "Marketplace request accepted", "client", "An expert accepted a marketplace request.", {}),
  entry("notify.marketplace_request_declined", "Marketplace request declined", "client", "An expert could not take a marketplace request.", {}),
  entry("notify.payout_request", "Payout requests", "user", "A payout was asked for or its status changed.", { groupable: true, groupSubject: "{count} payout updates" }),
  entry("notify.admin_approval_required", "Admin approval needed", "team", "Something waits for an admin's approval.", { groupable: true, groupSubject: "{count} items wait for an admin's approval" }),
  entry("notify.freelancer_change_request", "Expert change requested", "pm", "A client asked for a different expert.", {}),
  entry("notify.freelancer_change_resolved", "Expert change done", "user", "The expert of a project was changed.", {}),
  entry("notify.sop_updated", "Project plan updated", "user", "The project plan changed.", { groupable: true, groupSubject: "{count} plan updates for {project}" }),
  entry("notify.task_completed", "Task marked done", "client", "The expert marked a task done.", { groupable: true, groupSubject: "{count} tasks marked done on {project}" }),
  entry("notify.task_verified", "Task checked", "expert", "A task was checked.", { groupable: true, groupSubject: "{count} tasks checked on {project}" }),
  entry("notify.task_unverified", "Task check removed", "expert", "A task's check was removed.", { groupable: true, groupSubject: "{count} task checks removed on {project}" }),
  entry("notify.project_update", "Project updates", "user", "Other project updates.", { groupable: true, groupSubject: "{count} updates on {project}" }),
  entry("notify.payment", "Payments", "user", "A payment was made or released.", {}),
  entry("notify.project_payment_alert", "Project payment alert (to the team)", "team", "A project payment needs a look.", {}),
  entry("notify.whatsapp_prepayment_alert", "WhatsApp payment alert (to the team)", "team", "A WhatsApp payment needs a look.", {}),
  entry("notify.chat", "Other chat notices", "user", "Chat notices sent by the team or the AI.", { groupable: true, groupSubject: "{count} new messages on Catalance" }),
  entry("notify.other", "Any other notification", "user", "Every notification type not listed above.", { placeholders: [] }),
]);

const BY_KEY = new Map(EMAIL_CATALOG.map((item) => [item.key, item]));

export const emailCatalogEntry = (key) => BY_KEY.get(String(key || "")) || null;
export const isKnownEmailKey = (key) => BY_KEY.has(String(key || ""));

/** The key of a notification's email: its own emailKey, else notify.<type>, else notify.other. */
export const resolveNotificationEmailKey = (notification = {}) => {
  const own = String(notification?.emailKey || "").trim();
  if (own && BY_KEY.has(own)) return own;
  const type = String(notification?.type || "").trim().toLowerCase();
  if (type === "chat") return "notify.chat";
  const derived = `notify.${type}`;
  return BY_KEY.has(derived) ? derived : "notify.other";
};

/** Placeholders an entry supports (the base three first). */
export const placeholdersOf = (item) => [...BASE_PLACEHOLDERS, ...((item?.placeholders || []).filter((name) => !BASE_PLACEHOLDERS.includes(name))), ...(item?.groupable ? ["count"] : [])];
