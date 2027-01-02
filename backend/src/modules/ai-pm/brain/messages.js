// Every fixed sentence the AI project manager sends (composer.js and the progress facts and task
// notes from engine.js), with its built-in English text. Admins reword them in Admin → AI PM Control
// → Messages; only the changed ones are stored (content.messages = { key: text }), so a built-in text
// improved in code still reaches every message the team has not touched.
//
//   createAiPmTexts(overrides) → t(key, vars)   the text to send, {placeholders} filled in
//   hasOverride(overrides, key)                 true when the team reworded this message
//   validateMessages(input) → { value, errors }
//   aiPmMessageCatalog()                        the list the admin page shows
//   isMessageLocked(content, key)               round 5: true when the AI may never reword a message using it
//
// Language: the built-in Hindi and Hinglish versions stay in composer.js. A message the team reworded
// is written in their words; when the person writes Hindi or Hinglish the AI wording step rewrites it
// in that language (and when the AI is off, their words are sent as they are).
//
// Safety: a reworded text is checked with the same safety check as every outgoing message (guard.js)
// using sample values, so money, prices, payment details, passwords or "a new expert" can never be put
// into a fixed message through training.

import { checkOutgoing } from "../guard.js";
import { withoutRoundCount } from "../change-limit.js"; // round 4 (C2): no round numbers with "No limit"
import { PAYMENT_MESSAGE_GROUPS, PAYMENT_MESSAGES, PAYMENT_SAMPLE_VARS } from "./messages-payments.js"; // WS-D
import { BILLING_MESSAGE_GROUPS, BILLING_MESSAGES, BILLING_SAMPLE_VARS } from "./messages-billing.js"; // round 4 (F): monthly services
import { MONEY_MESSAGE_GROUPS, MONEY_MESSAGES, MONEY_SAMPLE_VARS } from "./messages-money.js"; // round 5 (P5): payment answers, extra work

/** Characters allowed per kind of text. Messages go to the project chat, WhatsApp and email. */
export const KIND_LIMITS = Object.freeze({
  text: 1200, // a paragraph
  line: 400, // a sentence the AI puts together with other text
  prefix: 40, // put before a task title ("Carried over:")
  subject: 150, // email subject
  label: 60, // a few words used inside other sentences
});

export const KIND_NAMES = Object.freeze({
  text: "Paragraph",
  line: "Sentence",
  prefix: "Before a task title",
  subject: "Email subject",
  label: "Words",
});

export const AI_PM_MESSAGE_GROUPS = Object.freeze([
  { id: "start", title: "First messages", description: "Sent once when the AI starts a new project: one to the expert, one to the client." },
  { id: "join", title: "Joining a running project", description: "Sent instead of the first messages when the AI takes over a project that was already going." },
  // WS-E
  { id: "expert", title: "Waiting for the expert and expert changes", description: "When the client paid before an expert was hired, when the expert joins or is changed, and when no expert joined in time (Rules, Starting a project)." },
  { id: "daily", title: "Daily tasks to the expert", description: "The morning task list (10:00), the afternoon reminder and the request for a work link." },
  { id: "tasks", title: "Task lines", description: "Words put before and after a task in the numbered list." },
  { id: "updates", title: "Daily update to the client", description: "The client's daily update and the facts it lists." },
  { id: "approval", title: "Asking the client to approve", description: "Sent when a part of the work is ready for the client to check." },
  { id: "answers", title: "Answers to questions", description: "How an answer to a client's or expert's question starts. The answer itself comes from the project details and your knowledge." },
  { id: "subjects", title: "Email subjects", description: "The subject line of each email. {title} is the project title." },
  { id: "labels", title: "How the project is named to the client", description: "Used in client messages, for example \"today's update on your website\"." },
  // WS-B1
  { id: "holding", title: "Replies while a person decides", description: "Sent to the client within minutes when a Catalance person must decide (money, something new, a question the AI cannot answer, a refund). The project manager also gets a decision. Sent even when client messages are drafts." },
  // round 5 (P2)
  { id: "person", title: "When someone asks for a person", description: "Sent within minutes when the client or the expert asks to talk to a person (\"call me\", \"manager se baat karni hai\"). The manager set for the project's service gets a decision with a WhatsApp alert (Rules, Who handles each event). Sent even when client messages are drafts." },
  // round 8 (P1, senior's 4.3)
  { id: "policy", title: "Pay or talk outside Catalance", description: "Sent in the project chat when the client or the expert asks to pay directly (UPI, bank, cash, a discount to skip Catalance) or to talk outside the chat (a phone number, WhatsApp, email). The manager also gets a Policy breach decision. The project chat is shared, so the client and the expert both see the warning. Sent even when client messages are drafts. Rules: Catch attempts to pay or talk outside Catalance." },
  { id: "changes", title: "Changes and rework", description: "Sent when the client asks for a change: the confirmation to the client and the change sent to the expert right away." },
  // WS-C
  { id: "delay", title: "Delays and decisions", description: "Fixed messages sent from a decision: when work is late, when a date moves, when the expert is silent, and reminders a project manager sends to the client." },
  // WS-B2
  { id: "inputs", title: "Files and access from the client", description: "Asking the client for the logo, photos, page text or access a step needs (SOP steps marked \"Needs the client\"), the reminders, and what the expert is told." },
  ...PAYMENT_MESSAGE_GROUPS, // WS-D
  ...BILLING_MESSAGE_GROUPS, // round 4 (F)
  ...MONEY_MESSAGE_GROUPS, // round 5 (P5)
]);

const m = (key, group, kind, label, text, options = {}) => ({
  key,
  group,
  kind,
  label,
  text,
  role: options.role || "ANY", // who reads it: FREELANCER (the expert), CLIENT or ANY
  vars: options.vars || [],
  hint: options.hint || "",
  // A fixed text that may name payments or an amount (holding replies, payment link, reminder): checked with
  // allowMoney (guard.js, CONTRACT owner WS-D), which skips only the payment-word and amount rules.
  ...(options.allowMoney ? { allowMoney: true } : {}),
  // Round 5 (P1): locked by default (never reworded by the AI); the team can unlock it in Messages.
  ...(options.locked ? { locked: true } : {}),
});

const HOW_IT_WORKS =
  "Every morning (Monday to Saturday) I'll send you the day's tasks here and check the work links you share. A Catalance project manager also checks everything.";
const WHEN_READY =
  "When a part is ready, I'll ask you to look at it and approve it or tell us what to change. A Catalance project manager also checks everything.";
const PROJECT_HINT = "{project} reads like \"the Bloom Bakery website\".";
const LABEL_HINT = "{label} reads like \"your website\" (see How the project is named to the client).";
const TASKS_AFTER = "The tasks follow on the next lines, one numbered line each.";
const E = { role: "FREELANCER" };
const C = { role: "CLIENT" };

// prettier-ignore
const CATALOG = [
  // ------------------------------------------------------------ first messages
  m("kickoff.expert.intro", "start", "line", "Expert: hello", "Hi {name}, I'm the Catalance AI project manager for {project}.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("kickoff.expert.how", "start", "text", "Expert: how it works", HOW_IT_WORKS, E),
  m("kickoff.expert.parts", "start", "line", "Expert: the parts of the work", "The work has {count} parts: {phases}.", { ...E, vars: ["count", "phases"], hint: "Left out when the plan has no parts." }),
  m("kickoff.expert.tasks", "start", "line", "Expert: before the first tasks", "To start:", { ...E, hint: TASKS_AFTER }),
  m("kickoff.expert.help", "start", "line", "Expert: closing line", "If anything stops you, just reply here.", E),
  m("kickoff.client.intro", "start", "text", "Client: hello", "Hi {name}, I'm the Catalance AI project manager for {label}. I'll keep the work on track and send you short updates here.", { ...C, vars: ["name", "label"], hint: LABEL_HINT }),
  m("kickoff.client.parts", "start", "line", "Client: the parts of the work", "The work has {count} parts: {phases}.", { ...C, vars: ["count", "phases"], hint: "Left out when the plan has no parts." }),
  m("kickoff.client.approvals", "start", "text", "Client: how approvals work", WHEN_READY, C),

  // ------------------------------------------------------------ joining a running project
  m("join.expert.intro", "join", "line", "Expert: hello", "Hi {name}, I'm the Catalance AI project manager. From today I'm helping with {project}.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("join.expert.how", "join", "text", "Expert: how it works", HOW_IT_WORKS, E),
  m("join.expert.current", "join", "line", "Expert: where the work is", "We are now on part {order} of {count}: {phase}.", { ...E, vars: ["order", "count", "phase"] }),
  m("join.expert.done_before", "join", "line", "Expert: earlier work", "The work already approved in Catalance is marked as done.", { ...E, hint: "Only when some work was approved before the AI joined." }),
  m("join.expert.tasks", "join", "line", "Expert: before the next tasks", "Next up:", { ...E, hint: TASKS_AFTER }),
  m("join.expert.help", "join", "line", "Expert: closing line", "If anything stops you, just reply here.", E),
  m("join.client.intro", "join", "text", "Client: hello", "Hi {name}, I'm the Catalance AI project manager. From today I'm helping keep {label} on track, and I'll send you short updates here.", { ...C, vars: ["name", "label"], hint: LABEL_HINT }),
  m("join.client.current", "join", "line", "Client: where the work is", "We are now on part {order} of {count}: {phase}.", { ...C, vars: ["order", "count", "phase"] }),
  m("join.client.approvals", "join", "text", "Client: how approvals work", WHEN_READY, C),

  // ------------------------------------------------------------ waiting for the expert, expert joins or changes (WS-E)
  m("expert.waiting_client", "expert", "line", "Client welcome: no expert yet", "We are confirming the right expert for {label} now, and I'll tell you here as soon as they join.", { ...C, vars: ["label"], hint: `Added to the client's first message when they paid before an expert was hired. ${LABEL_HINT}` }),
  m("expert.joined_client", "expert", "text", "Client: the expert has joined", "Hi {name}, {expert} is your expert for {label} and has joined this chat. They can see everything shared here so far, so there is no need to send it again.", { ...C, vars: ["name", "expert", "label"], hint: `Sent in the project chat when the expert is hired. {expert} is the expert's first name. ${LABEL_HINT}` }),
  m("expert.changed_client", "expert", "text", "Client: another person now works on it", "Hi {name}, {expert} is now working on {label} and has joined this chat. Your plan and the work already done stay as they are.", { ...C, vars: ["name", "expert", "label"], hint: `Sent in the project chat when the Catalance team changes the expert. ${LABEL_HINT}` }),
  m("expert.none_48h", "expert", "text", "Client: no expert in time", "Hi {name}, we have not been able to confirm an expert for {label} yet. You can ask us to return your 20% in full, or wait a little longer while we keep looking. Someone from our team will call you today to help you decide.", { ...C, vars: ["name", "label"], hint: "Sent once when no expert joined within the hours set in Rules (Starting a project). The project manager gets a refund decision at the same time; a person always does the refund." }),
  m("expert.change_intro", "expert", "line", "Expert: picking up a running project", "You are picking up {project} from where it is now. The plan and the work done so far stay the same.", { ...E, vars: ["project"], hint: `Added to the welcome of an expert who takes over a project. ${PROJECT_HINT}` }),
  m("expert.brief_intro", "expert", "line", "Expert: before the client's brief", "About the project, from the client:", { ...E, hint: "The brief and the deliverables follow on the next lines." }),
  m("expert.done_intro", "expert", "line", "Expert: before the work already done", "Already done on this project:", { ...E, hint: "Only when an expert takes over. The finished tasks follow, one numbered line each." }),
  m("expert.files_intro", "expert", "line", "Expert: files already shared", "Files the client already shared in this chat: {files}.", { ...E, vars: ["files"], hint: "{files} reads like \"logo.png, menu.pdf\". Only when files were shared before the expert joined." }),
  m("expert.no_repeat", "expert", "line", "Expert: do not ask again", "Please use these and don't ask the client for them again.", E),
  m("subject.expert_none", "expert", "subject", "Email subject: no expert in time", "{title}: an update about your expert", { ...C, vars: ["title"] }),
  m("subject.expert_joined", "expert", "subject", "Email subject: the expert has joined", "{title}: your expert has joined", { ...C, vars: ["title"] }),
  m("subject.expert_changed", "expert", "subject", "Email subject: another person now works on it", "{title}: an update about your project", { ...C, vars: ["title"] }),
  // round 5 (P3): the client chooses the expert after paying, files sent on WhatsApp, the offer of a new expert
  m("expert.choose_whatsapp", "expert", "line", "Client welcome: choose your expert on WhatsApp", "Your top matched experts for {label} are on WhatsApp now: tap Send request on the ones you like, or tap Let us choose and we'll pick the best expert for you. I'll tell you here as soon as your expert joins.", { ...C, vars: ["label"], hint: `Used instead of "Client welcome: no expert yet" when the client paid on WhatsApp and gets the expert cards there. ${LABEL_HINT}` }),
  m("expert.choose_web", "expert", "line", "Client welcome: choose your expert on the website", "You can choose the expert for {label} and send requests here: {link}. I'll tell you here as soon as your expert joins.", { ...C, vars: ["label", "link"], hint: `Used instead of "Client welcome: no expert yet" when the client paid on the website and has not sent a request yet. {link} opens the client's proposal page. ${LABEL_HINT}` }),
  m("expert.whatsapp_files", "expert", "line", "Expert: files the client sent on WhatsApp", "The client also sent {count} files on WhatsApp before you joined. Your Catalance project manager will add them to this chat.", { ...E, vars: ["count"], hint: "Added to the new expert's welcome when the client sent pictures or documents to the Catalance WhatsApp number. The project manager gets a note to add them to the project chat." }),
  m("expert.offer_client", "expert", "text", "Client: the offer of a new expert", "Hi {name}, {expert} has not replied about {label} since {since}. {candidate} is free now and is a good match for it:\n\n{card}\n\nTap Switch to bring {candidate} in, Keep waiting to stay with {expert}, or Talk to a person. You can also reply SWITCH, WAIT or PERSON. Nothing changes until you choose and {candidate} accepts.", { ...C, vars: ["name", "expert", "candidate", "label", "since", "card"], hint: `Sent on WhatsApp with the buttons Switch, Keep waiting and Talk to a person, only when Rules, Escalations, "The AI offers the client a new expert when the expert is silent" is on. {candidate} is the offered expert's first name, {card} their card (Rules, Starting a project, What an expert card shows), {since} reads like "Tuesday 22 December". ${LABEL_HINT}` }),
  m("expert.offer_switch_reply", "expert", "line", "Client tapped Switch", "Thanks {name}. I've asked {candidate} to join {label} and I'll tell you here as soon as they accept. Until then {expert} stays on it.", { ...C, vars: ["name", "candidate", "expert", "label"] }),
  m("expert.offer_wait_reply", "expert", "line", "Client tapped Keep waiting", "Okay {name}, {expert} stays on {label}. Our team keeps following up with them.", { ...C, vars: ["name", "expert", "label"] }),
  m("expert.offer_stale_client", "expert", "line", "Client chose after the expert replied", "Good news {name}: {expert} has replied, so nothing changes on {label}.", { ...C, vars: ["name", "expert", "label"] }),
  m("expert.offer_closed", "expert", "line", "Client chose after the offer closed", "This choice is no longer open, {name}. If you need anything, just reply here.", { ...C, vars: ["name"] }),
  m("expert.offer_failed_client", "expert", "line", "The offered expert could not be reached", "Sorry {name}, I could not reach {candidate} just now. A Catalance project manager will look into it today.", { ...C, vars: ["name", "candidate"] }),
  m("expert.invite_expert", "expert", "text", "Offered expert: the invite", "Hi {name}, a Catalance client needs an expert to pick up {project} now. The plan and the work already done stay, and you would continue from where it is. The parts not approved yet would be yours, and you see them on the project page once you join.\n\nTap Accept to join or Decline. You can also reply ACCEPT or DECLINE.", { ...E, vars: ["name", "project"], hint: `Sent on WhatsApp with the buttons Accept and Decline after the client tapped Switch. Never names an amount. ${PROJECT_HINT}` }),
  m("expert.invite_accepted_reply", "expert", "line", "Offered expert tapped Accept", "Welcome aboard {name}. You now work on {project}: the project chat has the brief, the files and the work done so far, and your first tasks follow there.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("expert.invite_declined_reply", "expert", "line", "Offered expert tapped Decline", "Thanks for letting us know, {name}.", { ...E, vars: ["name"] }),
  m("expert.invite_closed", "expert", "line", "Offered expert answered after the invite closed", "Thanks {name}. This project no longer needs an expert.", { ...E, vars: ["name"] }),
  m("subject.expert_offer", "expert", "subject", "Email subject: the offer of a new expert", "{title}: about your expert", { ...C, vars: ["title"] }),
  m("subject.expert_invite", "expert", "subject", "Email subject: the invite to the offered expert", "{title}: a project for you", { ...E, vars: ["title"] }),

  // ------------------------------------------------------------ daily tasks
  m("daily.intro", "daily", "line", "Morning tasks: first line", "Hi {name}, here are today's priority tasks for {project}.", { ...E, vars: ["name", "project"], hint: `${TASKS_AFTER} ${PROJECT_HINT}` }),
  m("daily.ask", "daily", "text", "Morning tasks: what to reply", "Before you finish for the day, reply here for each task: done, partly done or not done (with the reason), and the link to the work.", E),
  m("reminder.intro", "daily", "line", "Afternoon reminder: first line", "Hi {name}, a quick reminder about today's tasks for {project}.", { ...E, vars: ["name", "project"], hint: `Sent in the afternoon (Rules, 15:00) when the expert has not replied. ${TASKS_AFTER}` }),
  m("reminder.ask", "daily", "text", "Afternoon reminder: what to reply", "Please reply for each task: done, partly done or not done (with the reason), and the link to the work.", E),
  m("asklink.body", "daily", "text", "Asking for the work link", "Hi {name}, thanks for the update on \"{task}\" for {project}. Please share the link to the work so I can check it. Until I can see the work, this task stays open.", { ...E, vars: ["name", "task", "project"], hint: "Sent when the expert says a task is done but shares no link." }),

  // ------------------------------------------------------------ task lines
  m("task.prefix.carried", "tasks", "prefix", "Before a task left from yesterday", "Carried over:", E),
  m("task.prefix.change", "tasks", "prefix", "Before a change the client asked for", "Client change:", E),
  m("task.prefix.late", "tasks", "prefix", "Before a late task", "Overdue:", E),
  m("task.reason.link", "tasks", "label", "Note: the link is missing", "please share the link to the work", { ...E, hint: "Added after the task title: \"1. Home page design, please share the link to the work.\"" }),
  m("task.reason.change", "tasks", "label", "Note: asked by the client", "change asked by the client", E),
  m("task.reason.carried", "tasks", "label", "Note: left from yesterday", "carried over from yesterday", E),
  m("task.reason.behind", "tasks", "label", "Note: behind schedule", "this one is behind, please finish it first", E),

  // ------------------------------------------------------------ daily update to the client
  m("progress.intro", "updates", "line", "Daily update: first line", "Hi {name}, today's update on {label}:", { ...C, vars: ["name", "label"], hint: "The facts of the day follow it." }),
  m("progress.none", "updates", "line", "Daily update: nothing new", "Work is going on as planned.", { ...C, hint: "Used when nothing changed that day." }),
  m("progress.review_link", "updates", "line", "Daily update: please check (with a link)", "Please look at {item} here and tell us if it is approved or what you would like changed: {link}", { ...C, vars: ["item", "link"], hint: "{item} reads like \"the home page (please check the menu)\". Keep {link}." }),
  m("progress.review_nolink", "updates", "line", "Daily update: we need something from you", "We need this from you: {item}.", { ...C, vars: ["item"] }),
  m("fact.task_approved", "updates", "line", "Fact: a task is approved", "\"{task}\" is approved and done.", { ...C, vars: ["task"] }),
  m("fact.phase_approved", "updates", "line", "Fact: a part is approved", "\"{phase}\" is approved.", { ...C, vars: ["phase"] }),
  m("fact.task_ready", "updates", "line", "Fact: ready for review", "\"{task}\" is ready for your review.", { ...C, vars: ["task"] }),
  m("fact.change_added", "updates", "line", "Fact: a change was added", "Your change request was added for the expert.", { ...C, vars: ["round", "max"], hint: "{round} is the change number, {max} the change rounds included (Rules). With Rules → \"Change rounds included in each part\" on \"No limit\", {round} and {max} are left out of the sent text (with the words around them in brackets)." }),
  m("fact.phase_ongoing", "updates", "line", "Fact: work is going on", "Work on \"{phase}\" is going on.", { ...C, vars: ["phase"] }),
  m("fact.phase_checking", "updates", "line", "Fact: the team is checking the work", "Our team is checking the work on \"{phase}\" today and will update you soon.", { ...C, vars: ["phase"], hint: "Used instead of \"Work is going on\" when the expert has not replied or work is late. Never says the work is on track." }),

  // ------------------------------------------------------------ asking the client to approve
  m("approval.ready", "approval", "line", "First line", "Hi {name}, {item} for {label} is ready.", { ...C, vars: ["name", "item", "label"], hint: "{item} reads like \"the home page design\"." }),
  m("approval.check", "approval", "line", "What to check", "Please check {check}.", { ...C, vars: ["check"], hint: "Left out when there is nothing specific to check." }),
  // Round 5 (P1): the request always ends with the fixed reply line (approval.reply), so these only say where to look.
  m("approval.look_link", "approval", "line", "Please look (with a link)", "Please look at it here: {link}", { ...C, vars: ["link"], hint: "Keep {link}. The fixed reply line (How to reply) follows on the next line." }),
  m("approval.look", "approval", "line", "Please look (no link)", "Please take a look.", { ...C, hint: "The fixed reply line (How to reply) follows on the next line." }),
  m("approval.next_part", "approval", "label", "Name used when the part has no name", "the next part", C),

  // ------------------------------------------------------------ answers
  m("answer.greeting", "answers", "label", "Start of an answer", "Hi {name},", { vars: ["name"], hint: "The answer follows after a space." }),
  // Round 3: an answer may never say the work is on track while a task is past its due date.
  m("answer.behind", "answers", "line", "Answer while work is late", "Some of the work is running behind the plan. Our team is checking it today and will update you here soon.", { hint: "Used instead of an answer that would say the work is on track, on schedule or going as planned while a task is past its due date. Never say the work is on track here." }),

  // ------------------------------------------------------------ email subjects
  m("subject.kickoff", "subjects", "subject", "First message", "{title}: let's get started", { vars: ["title"] }),
  m("subject.join", "subjects", "subject", "Joining a running project", "{title}: your AI project manager", { vars: ["title"] }),
  m("subject.daily", "subjects", "subject", "Morning tasks", "{title}: today's tasks", { ...E, vars: ["title"] }),
  m("subject.reminder", "subjects", "subject", "Afternoon reminder", "{title}: reminder about today's tasks", { ...E, vars: ["title"] }),
  m("subject.asklink", "subjects", "subject", "Asking for the work link", "{title}: please share the link", { ...E, vars: ["title"] }),
  m("subject.progress", "subjects", "subject", "Daily update", "{title}: today's update", { ...C, vars: ["title"] }),
  m("subject.approval", "subjects", "subject", "Asking to approve", "{title}: please take a look", { ...C, vars: ["title"] }),
  m("subject.answer", "subjects", "subject", "Answer to a question", "{title}: answer to your question", { vars: ["title"] }),

  // ------------------------------------------------------------ client labels
  m("label.website", "labels", "label", "Website projects", "your website", C),
  m("label.seo", "labels", "label", "SEO projects", "your SEO work", C),
  m("label.social", "labels", "label", "Social media projects", "your social media", C),
  m("label.ads", "labels", "label", "Ads and marketing projects", "your ads", C),
  m("label.app", "labels", "label", "App projects", "your app", C),
  m("label.other", "labels", "label", "Any other project", "your project", C),

  // ------------------------------------------------------------ WS-B1: replies while a person decides
  m("hold.money", "holding", "line", "Client asks about money", "Good question. Our team will reply about payments shortly ({hours}).", { ...C, vars: ["hours"], allowMoney: true, hint: "{hours} reads like \"Mon to Sat, 9am to 9pm\" (the hours in Rules). The project manager gets a Money decision." }),
  m("hold.new_request", "holding", "line", "Client asks for something new", "Good idea. This isn't in your current plan. Our team will share the price shortly.", { ...C, allowMoney: true, hint: "The project manager gets a decision about the new request. The AI never says a price." }),
  m("hold.maybe_new", "holding", "line", "Client asks for something that may be new", "Good idea. Our team will check whether this is in your current plan and reply shortly.", { ...C, hint: "Used when nobody could check the request against the agreed work yet. The project manager gets a decision." }),
  m("hold.unknown", "holding", "line", "A question the AI cannot answer", "Let me check with the team and get back to you today.", { ...C, hint: "Also added at the end of an answer when one part of the client's message could not be answered." }),
  m("hold.refund", "holding", "line", "Client asks for a refund or to cancel", "Noted. I've passed this to your Catalance project manager, who will reply to you shortly ({hours}).", { ...C, vars: ["hours"], allowMoney: true, hint: "The AI never refunds or cancels. The project manager gets a Refund request decision." }),
  m("subject.hold", "holding", "subject", "Email subject of a holding reply", "{title}: we got your message", { ...C, vars: ["title"] }),

  // ------------------------------------------------------------ round 5 (P2): when someone asks for a person
  m("person.client", "person", "line", "Client asks for a person", "Sure. I've asked a Catalance project manager to get in touch with you. They will reply here or call you shortly ({hours}).", { ...C, vars: ["hours"], hint: "{hours} reads like \"Mon to Sat, 9am to 9pm\" (the hours in Rules). The manager gets a decision and a WhatsApp alert." }),
  m("person.expert", "person", "line", "Expert asks for a person", "Sure. I've asked a Catalance project manager to get in touch with you shortly ({hours}).", { ...E, vars: ["hours"], hint: "{hours} reads like \"Mon to Sat, 9am to 9pm\" (the hours in Rules)." }),
  m("subject.person", "person", "subject", "Email subject of the reply", "{title}: a project manager will get in touch", { vars: ["title"] }),

  // ------------------------------------------------------------ round 8 (P1): pay or talk outside Catalance (policy-breach.js)
  m("policy.warn_expert", "policy", "text", "Expert: keep payments and talks on Catalance", "Hi {name}, a reminder of how Catalance works: every payment for {project} goes through Catalance, and all talks stay in this chat. Please do not ask the client to pay you directly or to contact you outside Catalance, and do not share phone numbers or other contact details. This keeps both of you protected. Our team has been told about this message.", { ...E, vars: ["name", "project"], allowMoney: true, hint: `Sent in the project chat when the expert asks for payment or contact outside Catalance. Polite and firm. Never put a phone number, an email or payment details in this text. ${PROJECT_HINT}` }),
  m("policy.warn_client", "policy", "text", "Client: keep payments and talks on Catalance", "Hi {name}, for your safety please keep every payment and talk for {label} on Catalance. Pay only through the payment links Catalance sends you, and keep chatting here. Please do not share phone numbers or other contact details in this chat. This keeps your money and your work protected.", { ...C, vars: ["name", "label"], allowMoney: true, hint: `Sent in the project chat when the client asks to pay the expert directly or to talk outside Catalance. Never put a phone number, an email or payment details in this text. ${LABEL_HINT}` }),
  // ------------------------------------------------------------ WS-B1: changes and rework
  m("change.confirm", "changes", "text", "Client: change noted", "Noted. Your change was sent to the expert: \"{change}\". I'll share the new version with you when it is ready.", { ...C, vars: ["round", "max", "change"], hint: "{change} is the client's own words, shortened. {round} is the change number, {max} the change rounds included in each part (Rules). With Rules → \"Change rounds included in each part\" on \"No limit\", {round} and {max} are left out of the sent text (with the words around them in brackets)." }),
  m("change.rework_confirm", "changes", "text", "Client: rework noted", "Noted. The expert will rework this to match your feedback: \"{change}\". This is a fix, not a new change.", { ...C, vars: ["change"], hint: "Sent when the work did not match the brief or earlier feedback." }),
  m("change.over_limit", "changes", "text", "Client: no change rounds left", "Noted. This part has already used its {max} included change rounds, so our team will check this change and reply to you shortly ({hours}).", { ...C, vars: ["max", "hours"], hint: "The project manager gets a decision about an extra round." }),
  m("change.expert_round", "changes", "text", "Expert: a new change from the client", "Hi {name}, the client asked for a change on {project}. Please do it first.", { ...E, vars: ["name", "project", "round", "max"], hint: `Sent right away (in working hours), not only in the next morning's list. With Rules → "Change rounds included in each part" on "No limit", {round} and {max} are left out of the sent text (with the words around them in brackets). ${PROJECT_HINT}` }),
  m("change.expert_extra", "changes", "text", "Expert: an extra change approved by Catalance", "Hi {name}, Catalance approved an extra change from the client on {project}. Please do it first.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("change.expert_rework", "changes", "text", "Expert: rework on earlier feedback", "Hi {name}, the client says this does not match the brief or their feedback yet, so please rework it on {project}. This is rework, not a new change round.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("change.expert_reply", "changes", "line", "Expert: how to reply (numbered)", "When it is ready, reply here with \"{number} done\" and the link to the new version.", { ...E, vars: ["number"], hint: "{number} is the task's number in today's list." }),
  m("change.expert_reply_plain", "changes", "line", "Expert: how to reply", "When it is ready, reply here with done and the link to the new version.", E),
  m("change.expert_words", "changes", "line", "Expert: the client's own words", "The client's words: \"{change}\"", { ...E, vars: ["change"] }),
  m("change.expert_about", "changes", "line", "Expert: which work it is about", "It is about: {task}.", { ...E, vars: ["task"], hint: "Left out when the change is not about one task." }),
  m("subject.change", "changes", "subject", "Email subject: change noted (client)", "{title}: your change is noted", { ...C, vars: ["title"] }),
  m("subject.change_expert", "changes", "subject", "Email subject: a change for the expert", "{title}: a change from the client", { ...E, vars: ["title"] }),
  // ------------------------------------------------------------ delays and decisions (WS-C)
  m("delay.handling", "delay", "text", "Client: we're on it", "Hi {name}, we're on it. Your project is being looked after and we'll update you shortly.", { ...C, vars: ["name"], hint: "Sent from a decision (\"Tell the client\") and when the expert has been silent for a long time. Never blames anyone." }),
  m("delay.new_date", "delay", "text", "Client: a new date", "Hi {name}, a quick update on {label}: {item} will now be ready by {date}. We'll keep you posted.", { ...C, vars: ["name", "label", "item", "date"], hint: "Sent when a project manager moves a date to a later day. {item} reads like \"the Design part\", {date} like \"Friday 8 January\"." }),
  m("delay.expert_firm", "delay", "text", "Expert: firm reminder", "Hi {name}, we have not heard from you about {project} since {since}. Please reply today with where each task stands, or tell us what is stopping you, so we can help.", { ...E, vars: ["name", "project", "since"], hint: `Sent when the expert has been silent for the hours set in Rules, or from a decision ("Message the expert"). {since} reads like "Tuesday 22 December". ${PROJECT_HINT}` }),
  m("delay.remind_approval", "delay", "text", "Client: reminder to approve", "Hi {name}, a gentle reminder: {item} for {label} is waiting for your approval. Please take a look and tell us if it is approved or what you would like changed.", { ...C, vars: ["name", "item", "label"], hint: "Sent from a decision about a client who has not approved yet (\"Remind the client\")." }),
  m("delay.remind_input", "delay", "text", "Client: reminder to send something", "Hi {name}, a gentle reminder: we need {item} from you to keep {label} moving. Please share it here when you can.", { ...C, vars: ["name", "item", "label"], hint: "Sent from a decision about something the client has not sent yet. {item} reads like \"the logo and photos\"." }),
  m("delay.remind_generic", "delay", "text", "Client: general reminder", "Hi {name}, a gentle reminder about {label}: we are waiting for a reply from you. Please check your messages here when you can.", { ...C, vars: ["name", "label"], hint: "Sent from other decisions when the project manager presses \"Remind the client\"." }),
  m("delay.subject.client", "delay", "subject", "Email subject: update to the client", "{title}: an update on your project", { ...C, vars: ["title"] }),
  m("delay.subject.expert", "delay", "subject", "Email subject: firm reminder", "{title}: please reply today", { ...E, vars: ["title"] }),
  m("delay.subject.reply", "delay", "subject", "Email subject: reply from the project manager", "{title}: a reply from your project manager", { vars: ["title"], hint: "Used when a project manager writes their own reply from a decision." }),
  // ------------------------------------------------------------ WS-B2: more client labels
  m("label.branding", "labels", "label", "Branding projects", "your brand", C),
  m("label.video", "labels", "label", "Video projects", "your videos", C),
  m("label.creative", "labels", "label", "Design projects", "your designs", C),
  m("label.writing", "labels", "label", "Writing and content projects", "your content", C),
  m("label.automation", "labels", "label", "Automation and chatbot projects", "your automation", C),
  m("label.crm", "labels", "label", "CRM and ERP projects", "your CRM", C),
  m("label.voice", "labels", "label", "Voice agent projects", "your voice agent", C),
  m("label.leadgen", "labels", "label", "Lead generation projects", "your lead generation", C),
  m("label.software", "labels", "label", "Software projects", "your software", C),

  // ------------------------------------------------------------ WS-B2: due dates in task lines
  m("task.due", "tasks", "label", "After a task: when it is due", "by {due}", { ...E, vars: ["due"], hint: "Added after the task title when Rules show due dates: \"1. Design homepage (by Thursday).\" {due} reads like \"6pm today\", \"Thursday\" or \"3 Jan\"." }),
  m("task.due_past", "tasks", "label", "After a late task: when it was due", "was due {due}", { ...E, vars: ["due"], hint: "{due} reads like \"yesterday\" or \"on Monday\"." }),

  // ------------------------------------------------------------ WS-B2: files and access from the client
  m("input.kickoff", "inputs", "line", "First message: what we need from the client", "To get started, please share {items} by {due}. You can send them right here.", { ...C, vars: ["items", "due"], hint: "{items} reads like \"your logo and 5 to 10 photos\" (\"the following\" when the list follows on the next lines). {due} reads like \"Wednesday\"." }),
  m("input.request", "inputs", "text", "Client: please share", "Hi {name}, to keep {label} moving, please share {items} by {due}. You can send them right here. If you have already sent them, just reply \"sent\".", { ...C, vars: ["name", "label", "items", "due"], hint: "Sent once for each step that needs the client. {items} reads like \"your logo and 5 to 10 photos\"." }),
  m("input.blocked", "inputs", "text", "Client: the expert is waiting for it", "Hi {name}, {expert} needs {items} from you to keep working on {label}. Please share by {due}, right here.", { ...C, vars: ["name", "expert", "items", "label", "due"], hint: "Sent when the expert says they are waiting for something from the client." }),
  m("input.chase", "inputs", "text", "Client: reminder", "Hi {name}, a quick reminder: we still need {items} for {label}. Please share by {due}, right here.", { ...C, vars: ["name", "items", "label", "due"], hint: "Rules decide after how many working days and how many times." }),
  m("input.received", "inputs", "text", "Client: thanks, the expert has it", "Thanks {name}. I have told {expert} that you sent {items}. They will check and tell us here if anything is missing.", { ...C, vars: ["name", "expert", "items"], hint: "Sent when the client says they sent what was asked, so the client always gets a reply." }),
  m("input.waiting", "inputs", "line", "Daily update: we are waiting for the client", "We are waiting for {items} from you to continue.", { ...C, vars: ["items"], hint: "Used in the daily update instead of \"work is going on\" while the client has not sent it." }),
  m("input.expert_asked", "inputs", "line", "Expert: what the client was asked for", "I have asked {client} to share {items} by {due}. I'll tell you as soon as I hear back.", { ...E, vars: ["client", "items", "due"], hint: "Added to the expert's first message." }),
  m("input.expert_noted", "inputs", "text", "Expert: you are waiting for the client", "Thanks {name}. I have asked {client} for {items} by {due} and will tell you as soon as I hear back. Please carry on with your other tasks meanwhile.", { ...E, vars: ["name", "client", "items", "due"], hint: "Sent when the expert says they are waiting for the client." }),
  m("input.expert_received", "inputs", "text", "Expert: the client sent it", "Hi {name}, {client} has shared {items} for {project}. Please check them in the project chat and tell me here if anything is missing.", { ...E, vars: ["name", "client", "items", "project"], hint: PROJECT_HINT }),
  m("input.expert_moved", "inputs", "text", "Expert: dates moved", "Hi {name}, {client} has not sent {items} yet, so I have moved these dates for {project}:", { ...E, vars: ["name", "client", "items", "project"], hint: `${TASKS_AFTER} Each line shows the new date.` }),
  m("input.daily_waiting", "inputs", "line", "Morning tasks: still waiting for the client", "Still waiting for {client}: {items}. I'll tell you as soon as I hear back.", { ...E, vars: ["client", "items"], hint: "Added after the morning tasks while the client has not sent it." }),
  m("progress.on_hold", "inputs", "line", "Daily update: work on hold", "{item} is on hold for now while our team sorts it out.", { ...C, vars: ["item"], hint: "When the expert is stuck on something the client does not need to send. Never says the work is on track." }),
  m("subject.input", "inputs", "subject", "Email subject: please share", "{title}: we need a few things from you", { ...C, vars: ["title"] }),
  m("subject.input_expert", "inputs", "subject", "Email subject: about the client's files", "{title}: files from the client", { ...E, vars: ["title"] }),
  // ------------------------------------------------------------ round 5 (P1): one approval per part, the reply line, handover logins
  m("approval.reply", "approval", "line", "How to reply (never reworded)", "Reply APPROVED, or tell us what to change.", { ...C, locked: true, hint: "Ends every approval request. Locked: the AI never rewords a message that uses it, so clients always read the same instruction. A reply with the word approved is read as the approval." }),
  m("approval.links_intro", "approval", "line", "Before the links of a whole part", "Please look at each piece here:", { ...C, hint: "When a part has more than one link, they follow on the next lines, one numbered line each." }),
  m("approval.early", "approval", "line", "Client approves before the part is ready", "Noted. You will get one approval for the whole part when it is ready.", { ...C, hint: "With Rules → \"Client approves\" on \"Once for each part\": sent when the client approves while the rest of the part is still being done. Nothing is approved. Sent even when client messages are drafts." }),
  m("fact.task_finished", "updates", "line", "Fact: a task is finished (checked with its part)", "\"{task}\" is finished. You will check it with the rest of this part.", { ...C, vars: ["task"], hint: "With Rules → \"Client approves\" on \"Once for each part\", used instead of \"ready for your review\"." }),
  m("handover.logins", "handover", "line", "Client: where the logins are", "Your logins and access are shared with you in the project chat on Catalance. For your safety they are never sent on WhatsApp or email.", { ...C, hint: "Added to the handover message. Never put a password or a login in this text." }),
  // ------------------------------------------------------------ approvals, payment points, handover (WS-D)
  ...PAYMENT_MESSAGES,
  // ------------------------------------------------------------ monthly services (round 4, F)
  ...BILLING_MESSAGES,
  // ------------------------------------------------------------ round 5 (P5): payment answers, extra work
  ...MONEY_MESSAGES,
  // ------------------------------------------------------------ round 8 (P1): a project billed without GST (export of services)
  m("gst.none", "payments", "label", "Words for no GST (client outside India)", "No GST: export of services", { ...C, allowMoney: true, hint: "Used only on a project billed without GST (a client outside India; Admin, WhatsApp Sales Bot, International clients). In the payment texts, \"{amount} + {gst} GST = {total}\" then reads \"{total} (these words)\" and \"(GST included)\" reads \"(these words)\". Keep those words as they are in the payment texts so this works. Indian projects never use this text." }),
];

const BY_KEY = new Map(CATALOG.map((entry) => [entry.key, entry]));

/** Clearly made-up values, used to check a reworded text and to show a preview on the admin page. */
export const SAMPLE_VARS = Object.freeze({
  name: "Priya",
  project: "the Bloom Bakery website",
  title: "Bloom Bakery website",
  label: "your website",
  count: "3",
  phases: "Design, Build, Launch",
  order: "2",
  phase: "Build",
  task: "Home page design",
  item: "the home page design",
  check: "the menu and the photos on mobile",
  link: "https://example.com/preview/home",
  round: "1",
  max: "3",
  // WS-B1
  hours: "Mon to Sat, 9am to 9pm",
  change: "Gallery before Menu, and rename About to Our Story",
  number: "1",
  expert: "Arjun", // WS-E (also WS-B2)
  files: "logo.png, menu.pdf", // WS-E
  date: "Friday 8 January", // WS-C
  since: "Tuesday 22 December",
  // WS-B2
  items: "your logo and 5 to 10 photos",
  due: "Wednesday",
  client: "Priya",
  ...PAYMENT_SAMPLE_VARS, // WS-D
  ...BILLING_SAMPLE_VARS, // round 4 (F)
  ...MONEY_SAMPLE_VARS, // round 5 (P5)
  candidate: "Meera", // round 5 (P3): the offered expert
  card: "*Meera Shah*\nRating 4.9/5 (14 reviews)\n11 projects done", // round 5 (P3)
});

export const getMessageEntry = (key) => BY_KEY.get(key) || null;
export const defaultText = (key) => BY_KEY.get(key)?.text ?? "";

/** The catalog for the admin page: every message with its built-in text, limit and placeholders. */
export const aiPmMessageCatalog = () =>
  CATALOG.map((entry) => ({ ...entry, vars: [...entry.vars], max: KIND_LIMITS[entry.kind], kindName: KIND_NAMES[entry.kind] }));

const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;

/** Fills {name} placeholders. Unknown ones stay as written (validation stops them being saved). */
export const fillPlaceholders = (template, vars = {}) =>
  String(noGstTemplate(template, vars) ?? "").replace(PLACEHOLDER_RE, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match
  );

// ------------------------------------------------------------------ round 8 (P1): no GST (export of services)
// A project for a client outside India can be billed without GST (round 8 (B4): Project.paymentPlan.gst =
// { rate: 0, reason: "export" }, src/shared/lib/project-gst.js), so its amounts carry GST 0. The money texts say
// "{amount} + {gst} GST = {total}"; with vars.noGst (the words of Messages, "gst.none") that part reads
// "{total} ({noGst})" and "(GST included)" reads "({noGst})", in English, Hinglish and Hindi. Without vars.noGst
// (every Indian project) nothing changes.
export const NO_GST_KEY = "gst.none";
const NO_GST_LOCAL = Object.freeze({ hinglish: "GST nahi: export of services", hi: "GST नहीं: सेवाओं का निर्यात" });
const NO_GST_RULES = [
  [/\{amount\}\s*\+\s*\{gst\}\s*GST\s*=\s*\{total\}/g, "{total} ({noGst})"],
  [/\{amount\}\s*\+\s*\{gst\}\s*GST/g, "{amount} ({noGst})"],
  [/\((?:GST included|GST ke saath|GST सहित)\)/g, "({noGst})"],
];
function noGstTemplate(template, vars) {
  if (typeof vars?.noGst !== "string" || !vars.noGst.trim()) return template;
  return NO_GST_RULES.reduce((text, [rule, replacement]) => text.replace(rule, replacement), String(template ?? ""));
}

/** The words for "no GST" in this language: the team's wording in Messages, else the built-in one. */
export const noGstWords = ({ language = "en", overrides = null, t = null } = {}) => {
  const local = NO_GST_LOCAL[language];
  if (language !== "en" && local && !hasOverride(overrides, NO_GST_KEY)) return local;
  return typeof t === "function" ? t(NO_GST_KEY) : createAiPmTexts(overrides || {})(NO_GST_KEY);
};

/**
 * Extra vars for a money text: { noGst: words } when these amounts carry no GST (base > 0, GST 0: a project
 * billed without GST), else {} (the text stays exactly as today). `words`: a string or () => string.
 */
export const noGstVars = (amounts, words) => {
  const base = Number(amounts?.base ?? amounts?.amount);
  const gst = Number(amounts?.gst ?? amounts?.gstAmount);
  if (!(base > 0) || gst !== 0) return {};
  const value = typeof words === "function" ? words() : words;
  return typeof value === "string" && value.trim() ? { noGst: value } : {};
};

const ownMap = (overrides) => (overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : {});

export const hasOverride = (overrides, key) => {
  const own = ownMap(overrides);
  return Object.prototype.hasOwnProperty.call(own, key) && typeof own[key] === "string" && own[key].trim() !== "" && BY_KEY.has(key);
};

// ------------------------------------------------------------------ round 5 (P1): Lock (never reworded by the AI)
// content.messageLocks = { [key]: true | false }: only the keys whose lock differs from the catalog's default
// (entry.locked). A message that uses a locked sentence is sent exactly as written (composer finish()).

/** True when the team (or the catalog's default) locked this sentence. `content`: the training or null. */
export const isMessageLocked = (content, key) => {
  const entry = BY_KEY.get(key);
  if (!entry) return false;
  const locks = ownMap(content?.messageLocks);
  if (Object.prototype.hasOwnProperty.call(locks, key) && typeof locks[key] === "boolean") return locks[key];
  return entry.locked === true;
};

/** Keeps only known keys whose lock differs from the default. → { value: { key: boolean } } */
export const validateMessageLocks = (input) => {
  const value = {};
  for (const [key, raw] of Object.entries(ownMap(input))) {
    const entry = BY_KEY.get(key);
    if (!entry || entry.kind === "subject") continue;
    const locked = raw === true || raw === "true" ? true : raw === false || raw === "false" ? false : null;
    if (locked === null || locked === (entry.locked === true)) continue;
    value[key] = locked;
  }
  return { value };
};

/** t(key, vars): the team's wording when they changed it, otherwise the built-in English text. */
export const createAiPmTexts = (overrides = {}) => {
  const own = ownMap(overrides);
  return (key, vars = {}) => {
    const template = hasOverride(own, key) ? own[key] : BY_KEY.has(key) ? BY_KEY.get(key).text : key;
    // Round 4: max "" = no limit on change rounds → a team text that still uses {round}/{max} drops them.
    return fillPlaceholders(vars && vars.max === "" ? withoutRoundCount(template) : template, vars);
  };
};

const cleanText = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const varList = (vars) => vars.map((name) => `{${name}}`).join(", ");
const ONE_LINE_KINDS = new Set(["prefix", "subject", "label", "line"]);
const REQUIRED_VARS = new Set(["link"]); // a request to look at the work is useless without its link

/** Plain words for what the safety check refused (guard.js reasons are codes). */
const SAFETY_WORDS = {
  currency_amount: "money amounts",
  budget: "budget",
  margin: "margins",
  money: "money, prices or payments",
  payout: "payouts or earnings",
  commission: "commission",
  secret: "passwords, keys or login details",
  payment_details: "card, UPI or bank details",
  replacement: "changing the expert",
};
const safetyText = (reasons) => {
  const words = [...new Set((reasons || []).map((reason) => SAFETY_WORDS[reason] || "words the safety check stops"))];
  return words.join(", ") || "words the safety check stops";
};

/**
 * Keeps only real changes: unknown keys are dropped, a text equal to the built-in one is not stored,
 * an empty text means "use the built-in one". → { value: { key: text }, errors: [plain sentences] }
 */
export const validateMessages = (input) => {
  const source = ownMap(input);
  const value = {};
  const errors = [];
  for (const [key, raw] of Object.entries(source)) {
    const entry = BY_KEY.get(key);
    if (!entry || (typeof raw !== "string" && typeof raw !== "number")) continue;
    let text = cleanText(raw);
    if (!text || text === entry.text) continue;
    const max = KIND_LIMITS[entry.kind];
    const name = `"${entry.label}" (${AI_PM_MESSAGE_GROUPS.find((group) => group.id === entry.group)?.title || entry.group})`;
    if (ONE_LINE_KINDS.has(entry.kind) && text.includes("\n")) {
      errors.push(`${name}: must be one line.`);
      text = text.replace(/\s*\n\s*/g, " ");
    }
    if (text.length > max) {
      errors.push(`${name} is ${text.length} characters; the limit here is ${max}.`);
      text = text.slice(0, max);
    }
    const used = [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((match) => match[1]))];
    const unknown = used.filter((placeholder) => !entry.vars.includes(placeholder));
    if (unknown.length) {
      errors.push(
        `${name}: ${unknown.map((placeholder) => `{${placeholder}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here. ${
          entry.vars.length ? `You can use ${varList(entry.vars)}.` : "This text has no placeholders."
        }`
      );
    }
    const missing = entry.vars.filter((placeholder) => REQUIRED_VARS.has(placeholder) && !used.includes(placeholder));
    if (missing.length) errors.push(`${name}: keep ${varList(missing)} in the text, or the person cannot open the work.`);
    const filled = fillPlaceholders(text, SAMPLE_VARS);
    const roles = entry.role === "ANY" ? ["CLIENT", "FREELANCER"] : [entry.role];
    for (const role of roles) {
      const check = checkOutgoing(filled, { role, ...(entry.allowMoney ? { allowMoney: true } : {}) });
      if (!check.ok) {
        errors.push(`${name}: talks about ${safetyText(check.reasons)}. The AI project manager never sends that; only the Catalance team does.`);
        break;
      }
    }
    if (entry.role !== "PM" && /\bfreelanc/i.test(text)) errors.push(`${name}: please say "expert" instead of "freelancer".`);
    value[key] = text;
  }
  return { value, errors };
};
