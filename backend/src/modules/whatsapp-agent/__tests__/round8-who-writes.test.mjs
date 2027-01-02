// Round 8 (B1), the senior's 2 Jan list: who is writing on WhatsApp.
//   2.2 a number with a live project (client or hired expert) goes to the project, never to sales
//   2.6 a new service request while a price waits starts a new quote; the old one stays payable
//   3.2 the price range line only once, only to a new lead asking about a service
//   3.3 one plus before GST ("₹1 lakh or more + 18% GST")
//   3.6 the chat's language follows whole messages, resets on restart / new project
// Fakes only: no database, no network, no AI.

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { validateContent } from "../brain/content.js";
import { DEFAULT_BOT_SETTINGS, validateBotSettings } from "../brain/settings.js";
import { createTexts, defaultText } from "../brain/messages.js";
import { TRANSLATIONS } from "../brain/messages-i18n.js";
import { createPreviewLiveDesk, initialPreviewState, runPreviewTurn } from "../brain/preview.js";
import { LIVE_TEST_CHECKS, runTestChat } from "../brain/test-chats.js";
import { applyChatLanguage, chatLanguage, resetChatLanguage, wholeMessageLanguage } from "../chat-language.js";
import { singleGstPlus, toClientText } from "../plain-words.js";
import {
  LIVE_BUTTON_RE,
  SAVED_QUOTES_MAX,
  inOpenFlow,
  isComplaintText,
  keepSavedQuote,
  liveButtonId,
  projectNamedIn,
  rangeRule,
  takeSavedQuote,
  withoutRepeatedRange,
} from "../who-writes.js";
import { createLiveProjectDesk, isLiveProject, LIVE_EMAIL_KEY } from "../../ai-pm/whatsapp-bridge.js";
import { EMAIL_CATALOG } from "../../admin-ops/emails/catalog.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919800000001";
const T0 = Date.UTC(2027, 0, 2, 6, 0);
const HOUR = 60 * 60 * 1000;
const STORE_TEXT = "An online store for my bakery with cake ordering, payments, delivery slots";
const COMPLAINT = "My website is delayed and nobody is replying, I want a refund";

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply);
const buttonIds = (entry) => buttonsOf(entry).map((b) => b.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const allIds = (out) => out.flatMap((entry) => [...buttonIds(entry), ...(entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id))]);
const cardOf = (out) => out.find((entry) => buttonIds(entry).length);
const RUPEE_RE = /₹/;

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
];

const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "client@example.test" };
const EXPERT = { id: "f1", fullName: "Arjun Rao", role: "FREELANCER", roles: ["FREELANCER"], phone: PHONE, email: "expert@example.test" };

const liveEntry = (over = {}) => ({
  projectId: "p1",
  title: "Bakery website",
  status: "IN_PROGRESS",
  role: "CLIENT",
  ownerId: CLIENT.id,
  freelancerId: "f9",
  managerId: "pm1",
  aiProjectId: null,
  aiStatus: null,
  aiActive: false,
  takenOver: false,
  ...over,
});

/** A live project desk that records every call. */
const makeDesk = (entries = [liveEntry()]) => {
  const calls = { find: [], post: [], alert: [] };
  return {
    calls,
    entries,
    find: async (input) => {
      calls.find.push(input);
      return entries.map((entry) => ({ ...entry }));
    },
    post: async (input) => {
      calls.post.push(input);
      return { chatMessageId: `m${calls.post.length}`, conversationId: "conv1" };
    },
    alertManager: async (input) => {
      calls.alert.push(input);
      return { ok: true, to: "pm***@example.test" };
    },
  };
};

const makePlatform = ({ user = null } = {}) => {
  const box = { user: user ? { ...user } : null, projects: new Map(), calls: [], handoffs: 0 };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ phone, fullName, role }) => {
      box.user = { id: "u_1", fullName, role, roles: [role], phone, email: null };
      return { user: box.user, usedEmail: null };
    },
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => {
      box.handoffs += 1;
      return 1;
    },
    listClientProjects: async () => [...box.projects.values()].map((p) => ({ ...p, _count: { proposals: 0 } })),
    listProjectProposals: async () => [],
    listFreelancerProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, status }) => {
      box.calls.push(["create", { draft: { ...draft }, status }]);
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN", description: draft.description };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, draft }) => {
      box.calls.push(["update", { projectId, draft: { ...draft } }]);
      return { id: projectId };
    },
    setProjectBudget: async ({ projectId, amount }) => ({ id: projectId, budget: amount }),
    matchFreelancers: async () => [],
  };
};

/** A sales flow that records every call (the 20% pay step after Accept). */
const makeSales = () => {
  const calls = { handle: [], start: [] };
  return {
    calls,
    handle: async (turn) => {
      calls.handle.push({ text: turn.text, buttonId: turn.buttonId });
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      calls.start.push(input);
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async (turn) => {
      await turn.reply(buildText("[PAY LINK AGAIN]"));
      return true;
    },
    talkToHuman: async (turn) => {
      await turn.reply(buildText("[TEAM ASKED]"));
      return true;
    },
  };
};

const setup = ({ user = CLIENT, desk = makeDesk(), content = null, salesFlow = makeSales(), aiPmBridge = null } = {}) => {
  const clock = { now: T0 };
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform({ user });
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => clock.now,
    brain: { getLive: async () => live },
    liveProjects: desk,
    ...(aiPmBridge ? { aiPmBridge } : {}),
    ...(salesFlow ? { salesFlow, isSalesFlowEnabled: () => true } : {}),
  });
  const say = async (text, buttonId = null, { senderName = "Priya" } = {}) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName });
    return sender.outbox.slice(before);
  };
  const session = () => store.load(PHONE);
  return { say, session, store, platform, desk, salesFlow, clock };
};

// ================================================================== 2.2 who-writes helpers
test("2.2 complaint words: delay, refund, no reply, in English, Hinglish and Hindi; a project description is not one", () => {
  for (const text of [COMPLAINT, "Still waiting for the design", "nobody is responding to me", "paise wapas chahiye", "kaam mein der ho rahi hai", "मुझे रिफंड चाहिए", "This is the worst service"]) {
    assert.ok(isComplaintText(text), text);
  }
  for (const text of [STORE_TEXT, "I need a logo for my cafe", "hi", "ok", "The checkout page should show delivery slots"]) {
    assert.equal(isComplaintText(text), false, text);
  }
});

test("2.2 live buttons, open flows and the project named in a message", () => {
  assert.equal(liveButtonId("open", "p1"), "wa_lp:open:p1");
  assert.equal(liveButtonId("about"), "wa_lp:about");
  assert.deepEqual([...LIVE_BUTTON_RE.exec("wa_lp:pick:p2")].slice(1), ["pick", "p2"]);
  assert.equal(LIVE_BUTTON_RE.test("wa_accept:1000"), false);
  // A question the bot just asked (a new project's questions) keeps its answer out of the project chat.
  assert.equal(inOpenFlow({ mode: "client", step: "q_flow", lastSeenAt: T0 - HOUR, at: T0 }), true);
  assert.equal(inOpenFlow({ mode: "client", step: "q_flow", lastSeenAt: T0 - 7 * HOUR, at: T0 }), false, "an old open question does not hold a complaint");
  assert.equal(inOpenFlow({ mode: "client", step: null, lastSeenAt: T0, at: T0 }), false);
  const list = [liveEntry(), liveEntry({ projectId: "p2", title: "Salon app" })];
  assert.equal(projectNamedIn("the salon app is not working", list)?.projectId, "p2");
  assert.equal(projectNamedIn("it is not working", list), null);
});

test("2.2 the live check: a paid or running project, an AI PM project also when paused; never a draft, open or deleted one", () => {
  assert.equal(isLiveProject({ status: "IN_PROGRESS" }), true);
  assert.equal(isLiveProject({ status: "AWAITING_PAYMENT" }), true);
  assert.equal(isLiveProject({ status: "OPEN", spent: 0 }), false, "a proposal that was never paid");
  assert.equal(isLiveProject({ status: "DRAFT" }), false);
  assert.equal(isLiveProject({ status: "OPEN", spent: 6000 }), true, "money in");
  assert.equal(isLiveProject({ status: "PAUSED", spent: 0 }, { aiPm: { status: "PAUSED" } }), true, "an AI PM project while paused");
  assert.equal(isLiveProject({ status: "COMPLETED", spent: 9000 }), false);
  assert.equal(isLiveProject({ status: "IN_PROGRESS", deletedAt: new Date() }), false);
});

// ================================================================== 2.2 the agent
test("2.2 a client with a live project complains: project chat, manager emailed, Talk to a human + Open project, never a price", async () => {
  const run = setup();
  const out = await run.say(COMPLAINT);
  assert.equal(out.length, 1);
  assert.match(bodyOf(out[0]), /added your message to the chat of \*Bakery website\*/);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:human:p1", "wa_lp:open:p1"]);
  assert.doesNotMatch(allText(out), RUPEE_RE, "no price range to an existing client");
  assert.equal(run.desk.calls.post.length, 1);
  assert.equal(run.desk.calls.post[0].text, COMPLAINT);
  assert.equal(run.desk.calls.post[0].project.projectId, "p1");
  assert.equal(run.desk.calls.alert.length, 1);
  assert.equal(run.desk.calls.alert[0].kind, "message");
  assert.equal(run.desk.calls.alert[0].inChat, true);
  assert.equal(run.desk.calls.alert[0].fromName, "Priya Shah");
  assert.equal(run.salesFlow.calls.handle.length, 0, "the Sales Bot never sees it");
  assert.equal(run.platform.box.calls.length, 0, "no project is started");
});

test("2.2 Open project sends the client's project page; Talk to a human asks the team and emails the manager", async () => {
  const run = setup();
  await run.say(COMPLAINT);
  let out = await run.say("", "wa_lp:open:p1");
  const cta = out.find((entry) => entry.message.interactive?.type === "cta_url");
  assert.ok(cta, "a link button");
  assert.match(cta.message.interactive.action.parameters.url, /\/wa\/continue\?token=/);
  out = await run.say("", "wa_lp:human:p1");
  assert.match(allText(out), /\[TEAM ASKED\]/, "the team is asked as usual (the Sales Bot's Talk to a human)");
  assert.equal(run.desk.calls.alert.at(-1).kind, "human");
  assert.doesNotMatch(allText(out), RUPEE_RE);
});

test("2.2 a typed 'talk to a human' from a live client goes to the team with the project", async () => {
  const run = setup();
  const out = await run.say("talk to a human");
  assert.match(allText(out), /\[TEAM ASKED\]/);
  const plain = setup({ salesFlow: null });
  await plain.say("talk to a human");
  assert.equal(plain.platform.box.handoffs, 1, "without the Sales Bot: the team alert");
  assert.equal(plain.desk.calls.alert.at(-1).kind, "human");
  assert.equal(run.desk.calls.alert.at(-1).kind, "human");
  assert.equal(run.desk.calls.alert.at(-1).project.projectId, "p1");
});

test("2.2 Settings: chat off → the manager is told; both off → only the reply", async () => {
  let run = setup({ content: { settings: { liveProject: { toChat: false } } } });
  let out = await run.say(COMPLAINT);
  assert.equal(run.desk.calls.post.length, 0);
  assert.equal(run.desk.calls.alert.length, 1);
  assert.equal(run.desk.calls.alert[0].inChat, false);
  assert.match(bodyOf(out[0]), /told your project manager/);
  run = setup({ content: { settings: { liveProject: { toChat: false, emailManager: false } } } });
  out = await run.say(COMPLAINT);
  assert.equal(run.desk.calls.post.length + run.desk.calls.alert.length, 0);
  assert.match(bodyOf(out[0]), /please write in the project chat on Catalance, or tap Talk to a human/);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:human:p1", "wa_lp:open:p1"]);
});

test("2.2 a clear new service request asks first: About my project → the project chat", async () => {
  const run = setup();
  const request = "I need a logo for my new cafe in Pune";
  let out = await run.say(request);
  assert.match(bodyOf(out[0]), /Is this about your project \*Bakery website\*, or is it a new project\?/);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:about", "wa_lp:new", "wa_lp:human:p1"]);
  assert.doesNotMatch(allText(out), RUPEE_RE);
  assert.equal(run.desk.calls.post.length, 0, "nothing is sent before they choose");
  out = await run.say("", "wa_lp:about");
  assert.equal(run.desk.calls.post.length, 1);
  assert.equal(run.desk.calls.post[0].text, request);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:human:p1", "wa_lp:open:p1"]);
});

test("2.2 New project runs the usual flow with their words", async () => {
  const run = setup({ salesFlow: null });
  await run.say("I need a logo for my new cafe in Pune");
  const out = await run.say("", "wa_lp:new");
  assert.equal(run.desk.calls.post.length, 0);
  const session = await run.session();
  assert.equal(session.mode, "client");
  assert.equal(session.draft?.seed, "I need a logo for my new cafe in Pune");
  assert.ok(out.length >= 1, "the new project's first question");
  assert.equal(session.state.liveAsk, undefined);
  // After New project, the answers to its questions are not taken for the live project.
  const next = await run.say("It is a small cafe with a warm feel and brown colours");
  assert.equal(run.desk.calls.post.length, 0, JSON.stringify(allText(next)));
});

test("2.2 several live projects: the client picks one, then it goes to that project's chat", async () => {
  const run = setup({ desk: makeDesk([liveEntry(), liveEntry({ projectId: "p2", title: "Salon app" })]) });
  let out = await run.say("When will I get the next update?");
  assert.match(bodyOf(out[0]), /Which project is this about\?/);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:pick:p1", "wa_lp:pick:p2"]);
  out = await run.say("", "wa_lp:pick:p2");
  assert.equal(run.desk.calls.post.length, 1);
  assert.equal(run.desk.calls.post[0].project.projectId, "p2");
  assert.equal(run.desk.calls.post[0].text, "When will I get the next update?");
  assert.match(bodyOf(out[0]), /\*Salon app\*/);
});

test("2.2 an expert hired on a project writes like a client: the same rule, as the expert", async () => {
  const desk = makeDesk([liveEntry({ projectId: "p7", title: "Salon booking site", role: "FREELANCER", ownerId: "c9", freelancerId: EXPERT.id })]);
  const run = setup({ user: EXPERT, desk });
  const out = await run.say("The client has not sent the photos yet, the work is waiting");
  assert.equal(desk.calls.post.length, 1);
  assert.equal(desk.calls.post[0].project.role, "FREELANCER");
  assert.equal(desk.calls.post[0].userId, EXPERT.id);
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:human:p7", "wa_lp:open:p7"]);
  assert.doesNotMatch(allText(out), RUPEE_RE);
  // Open project: the expert's own project page.
  const open = await run.say("", "wa_lp:open:p7");
  assert.ok(open.some((entry) => entry.message.interactive?.type === "cta_url"));
});

test("2.2 the expert's new service request can run the sales flow as a client", async () => {
  const desk = makeDesk([liveEntry({ projectId: "p7", title: "Salon booking site", role: "FREELANCER", ownerId: "c9", freelancerId: EXPERT.id })]);
  const run = setup({ user: EXPERT, desk, salesFlow: null });
  const out = await run.say("I need a website for my own bakery in Pune");
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:about", "wa_lp:new", "wa_lp:human:p7"]);
  await run.say("", "wa_lp:new");
  assert.equal(desk.calls.post.length, 0);
  const session = await run.session();
  assert.equal(session.state.liveNewAt, T0, "New project was taken");
});

test("2.2 menus, greetings and commands keep their usual answers; a number without a live project gets the usual bot", async () => {
  let run = setup();
  for (const text of ["hi", "menu", "my projects"]) await run.say(text);
  assert.equal(run.desk.calls.post.length, 0);
  run = setup({ desk: makeDesk([]) });
  const out = await run.say(COMPLAINT);
  assert.equal(run.desk.calls.post.length, 0);
  assert.ok(out.length >= 1);
  assert.doesNotMatch(allText(out), RUPEE_RE, "a complaint never gets a price range");
  assert.equal(run.platform.box.calls.length, 0, "a complaint never starts a project");
});

test("2.2 payments stay with the Sales Bot; a lead still choosing experts keeps the Sales Bot except for a complaint", async () => {
  const salesFlow = makeSales();
  salesFlow.getLead = async () => ({ id: "lead1", stage: "experts", brief: {} });
  const run = setup({ salesFlow });
  let out = await run.say("Which of these experts has made bakery sites before?");
  assert.equal(run.desk.calls.post.length, 0);
  assert.match(allText(out), /\[SALES\]/);
  out = await run.say("payment link");
  assert.equal(run.desk.calls.post.length, 0, "a pay request is never a project message");
  out = await run.say(COMPLAINT);
  assert.equal(run.desk.calls.post.length, 1, "a complaint goes to the project and its manager");
  assert.deepEqual(buttonIds(out[0]), ["wa_lp:human:p1", "wa_lp:open:p1"]);
});

test("2.2 a project the AI PM runs: the AI is told about the message (not when taken over)", async () => {
  const events = [];
  const aiPmBridge = { claimInbound: async () => ({ claimed: false }), onClaimed: (id, result) => events.push([id, result.chatMessageId]) };
  let run = setup({ desk: makeDesk([liveEntry({ aiProjectId: "ai1", aiStatus: "ACTIVE", aiActive: true })]), aiPmBridge });
  await run.say("Can you add a gallery page as well to the current work?");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [["ai1", "m1"]]);
  run = setup({ desk: makeDesk([liveEntry({ aiProjectId: "ai2", aiStatus: "ACTIVE", aiActive: false, takenOver: true })]), aiPmBridge });
  await run.say("Can you add a gallery page as well to the current work?");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 1);
  assert.equal(run.desk.calls.post.length, 1, "still in the project chat for the manager");
});

test("2.2 Settings: the live project switches are saved, with errors for bad values", () => {
  assert.deepEqual(DEFAULT_BOT_SETTINGS.liveProject, { toChat: true, emailManager: true });
  const off = validateBotSettings({ liveProject: { toChat: false } });
  assert.deepEqual(off.errors, []);
  assert.equal(off.stored.liveProject.toChat, false);
  assert.deepEqual(off.value.liveProject, { toChat: false, emailManager: true });
  const bad = validateBotSettings({ liveProject: { emailManager: "yes" } });
  assert.match(bad.errors.join("\n"), /Email the project manager/);
});

test("2.2 the new texts have English, Hinglish and Hindi with the same placeholders; buttons fit WhatsApp", () => {
  const keys = ["live.noted", "live.told", "live.off", "live.pick", "live.ask_new", "live.ask_new_many", "live.btn_about", "live.btn_new", "live.btn_open", "live.open_body", "live.gone", "live.type_again", "newquote.saved"];
  for (const key of keys) {
    const english = defaultText(key);
    assert.ok(english, key);
    const vars = (english.match(/\{\w+\}/g) || []).sort();
    for (const lang of ["hinglish", "hi"]) {
      const text = TRANSLATIONS[lang]?.[key];
      assert.ok(text, `${lang} ${key}`);
      assert.deepEqual((text.match(/\{\w+\}/g) || []).sort(), vars, `${lang} ${key}`);
      if (key.startsWith("live.btn_")) assert.ok(text.length <= 20, `${lang} ${key}`);
    }
    assert.doesNotMatch(english, /[\u2013\u2014]/, `${key}: no dashes`);
  }
});

test("2.2 the real desk: finds owned and hired live projects, posts '[via WhatsApp] ...', emails the manager through Admin → Emails", async () => {
  const projects = [
    { id: "p1", title: "Bakery website", status: "IN_PROGRESS", spent: 6000, ownerId: "c1", managerId: "pm1", deletedAt: null, updatedAt: new Date(T0) },
    { id: "p2", title: "Old proposal", status: "OPEN", spent: 0, ownerId: "c1", managerId: null, deletedAt: null, updatedAt: new Date(T0) },
    { id: "p3", title: "Salon site", status: "IN_PROGRESS", spent: 9000, ownerId: "c2", managerId: "pm1", deletedAt: null, updatedAt: new Date(T0 - HOUR) },
  ];
  const created = [];
  const emails = [];
  const users = { c1: { id: "c1", fullName: "Priya Shah", email: "client@example.test" }, pm1: { id: "pm1", fullName: "Meera Pm", email: "pm@example.test", role: "PROJECT_MANAGER", roles: ["PROJECT_MANAGER"] } };
  const match = (row, where = {}) =>
    Object.entries(where).every(([key, value]) => {
      if (key === "OR") return value.some((part) => match(row, part));
      if (value && typeof value === "object" && "in" in value) return value.in.includes(row[key]);
      return row[key] === value;
    });
  const prisma = {
    project: {
      findMany: async ({ where }) => projects.filter((row) => match(row, where)),
      findUnique: async ({ where }) => projects.find((row) => row.id === where.id) || null,
    },
    proposal: { findMany: async ({ where }) => [{ projectId: "p3", freelancerId: "c1", status: "ACCEPTED" }, { projectId: "p1", freelancerId: "f9", status: "ACCEPTED" }].filter((row) => match(row, where)) },
    aiPmProject: { findMany: async () => [], findUnique: async () => null, findFirst: async () => null },
    user: {
      findUnique: async ({ where }) => users[where.id] || null,
      findFirst: async () => null,
      findMany: async () => [],
    },
    chatConversation: {
      findFirst: async () => ({ id: "conv1" }),
      findUnique: async () => ({ id: "conv1" }),
      create: async ({ data }) => ({ id: "conv1", ...data }),
      update: async () => ({ id: "conv1" }),
    },
    chatMessage: { create: async ({ data }) => (created.push(data), { id: `m${created.length}`, createdAt: new Date(T0), ...data }) },
  };
  const desk = createLiveProjectDesk({ prisma, logger: quiet, sendEmail: async (payload) => (emails.push(payload), true), frontendUrl: "https://catalance.test/" });
  const list = await desk.find({ userId: "c1" });
  assert.deepEqual(list.map((entry) => [entry.projectId, entry.role]), [["p1", "CLIENT"], ["p3", "FREELANCER"]], "the unpaid proposal is not live");
  assert.equal(list[0].freelancerId, "f9");
  const posted = await desk.post({ project: list[0], userId: "c1", text: COMPLAINT });
  assert.equal(posted?.chatMessageId, "m1");
  assert.equal(created[0].content, `[via WhatsApp] ${COMPLAINT}`);
  assert.equal(created[0].senderRole, "CLIENT");
  const sent = await desk.alertManager({ project: list[0], fromName: "Priya Shah", text: COMPLAINT, inChat: true });
  assert.equal(sent.ok, true);
  assert.doesNotMatch(sent.to, /pm@example\.test/, "the address is masked");
  assert.equal(emails[0].to, "pm@example.test");
  assert.equal(emails[0].emailKey, LIVE_EMAIL_KEY);
  assert.equal(emails[0].groupScope, "p1", "repeats about one project are merged");
  assert.match(emails[0].text, /Priya Shah \(the client\) wrote on WhatsApp about Bakery website/);
  assert.match(emails[0].text, /https:\/\/catalance\.test\//);
  assert.ok(EMAIL_CATALOG.some((entry) => entry.key === LIVE_EMAIL_KEY && entry.groupable), "listed in Admin → Emails");
  // Any database error: no live projects, the bot carries on as usual.
  const broken = createLiveProjectDesk({ prisma: { project: { findMany: async () => { throw new Error("down"); } } }, logger: quiet });
  assert.deepEqual(await broken.find({ userId: "c1" }), []);
});

// ================================================================== 2.2 preview and saved tests
test("2.2 preview: the paid client and the hired expert reach their sample project; nobody is emailed", async () => {
  const base = { listServices: async () => SERVICES.map((service) => ({ ...service })), getServiceFlow: async () => null, parseBudget: async () => null };
  let reply = await runPreviewTurn({ basePlatform: base, persona: "client_live", state: null, text: COMPLAINT });
  let body = reply.messages.map((entry) => entry.message.interactive?.body?.text || entry.message.text?.body || "").join("\n");
  assert.match(body, /Bakery website \(sample\)/);
  assert.equal(reply.state.sandbox.chat.length, 1);
  assert.match(reply.state.sandbox.chat[0].content, /^\[via WhatsApp\] /);
  reply = await runPreviewTurn({ basePlatform: base, persona: "expert_live", state: initialPreviewState("expert_live"), text: "The client has not sent the photos, the work is waiting" });
  body = reply.messages.map((entry) => entry.message.interactive?.body?.text || entry.message.text?.body || "").join("\n");
  assert.match(body, /Salon booking website \(sample\)/);
  assert.equal(reply.state.sandbox.chat[0].senderId, "preview_expert");
  assert.deepEqual(await createPreviewLiveDesk({ projects: [], proposals: [] }).alertManager({}), { ok: false, reason: "preview" });
});

test("2.2 saved tests: a live client's complaint passes the live checks", async () => {
  const base = { listServices: async () => SERVICES.map((service) => ({ ...service })), getServiceFlow: async () => null, parseBudget: async () => null };
  const out = await runTestChat({
    test: { id: "t_live", name: "Existing client complaint", serviceId: "website_uiux", persona: "client_live", steps: [{ type: "text", text: COMPLAINT }] },
    content: null,
    basePlatform: base,
    getChangeRounds: async () => 3,
  });
  assert.equal(out.done, true);
  assert.deepEqual(out.result.checks.map((check) => check.id), LIVE_TEST_CHECKS.map((check) => check.id));
  assert.deepEqual(out.result.checks.filter((check) => !check.passed), []);
  assert.equal(out.result.turns, 1, "only the steps are played");
});

// ================================================================== 2.6 a new request while a price waits
test("2.6 a new service request at the price starts a new quote; the old Accept still works", async () => {
  const run = setup({ desk: makeDesk([]) });
  await run.say("", "wa_new");
  await run.say("", "wa_svc:website_uiux");
  await run.say(STORE_TEXT);
  const price = await run.say("", "wa_tl:t2");
  const accept = buttonIds(cardOf(price))[0];
  assert.match(accept, /^wa_accept:\d+$/);
  const out = await run.say("I need SEO for my dental clinic in Indore");
  assert.match(allText(out), /Your price for \*Web Development\* \(₹[\d,]+.*\) is saved\. You can still tap Accept on it above\./);
  let session = await run.session();
  assert.equal(session.draft.serviceKey, "seo", "the new quote is for the new service");
  assert.equal(session.state.savedQuotes.length, 1);
  assert.equal(session.state.savedQuotes[0].draft.serviceKey, "website_uiux");
  // The new quote reaches its own price; then the old [Accept ₹X]: that quote comes back and goes on to
  // the proposal and the pay step, and the newer one is kept in turn.
  const seoPrice = await run.say("", "wa_tl:t2");
  assert.ok(allIds(seoPrice).some((id) => /^wa_accept:\d+$/.test(id) && id !== accept), allText(seoPrice));
  await run.say("", accept);
  const created = run.platform.box.calls.find((call) => call[0] === "create");
  assert.ok(created, "the old quote's proposal is made");
  assert.equal(created[1].draft.serviceKey, "website_uiux");
  assert.equal(created[1].draft.budget, Number(accept.split(":")[1]));
  session = await run.session();
  assert.equal(session.state.savedQuotes.length, 1, "the newer quote is kept in turn");
  assert.equal(session.state.savedQuotes[0].draft.serviceKey, "seo");
});

test("2.6 saved quotes: only unaccepted ones, at most a few, taken by amount", () => {
  const state = {};
  keepSavedQuote(state, { serviceKey: "website_uiux", quote: { amount: 36000, smaller: { amount: 18500 } } }, T0);
  keepSavedQuote(state, { serviceKey: "seo", quote: { amount: 15000, accepted: true } }, T0);
  assert.equal(state.savedQuotes.length, 1, "an accepted quote is not kept");
  for (let i = 0; i < SAVED_QUOTES_MAX + 2; i += 1) keepSavedQuote(state, { serviceKey: `s${i}`, quote: { amount: 1000 + i } }, T0);
  assert.ok(state.savedQuotes.length <= SAVED_QUOTES_MAX);
  const state2 = {};
  keepSavedQuote(state2, { serviceKey: "website_uiux", quote: { amount: 36000, smaller: { amount: 18500 } } }, T0);
  assert.equal(takeSavedQuote(state2, 18500, T0 + HOUR)?.serviceKey, "website_uiux", "the smaller start's Accept too");
  assert.equal(takeSavedQuote(state2, 36000, T0 + HOUR), null, "taken once");
});

// ================================================================== 3.2 the range line once
test("3.2 the range line goes once to a new lead; a second project for the same service does not repeat it", async () => {
  const run = setup({ desk: makeDesk([]), salesFlow: null });
  let out = await run.say("", "wa_new");
  out = await run.say("", "wa_svc:website_uiux");
  assert.match(allText(out), /Most \*.+\* projects cost ₹/);
  await run.say("restart");
  await run.say("", "wa_new");
  out = await run.say("", "wa_svc:website_uiux");
  assert.doesNotMatch(allText(out), /projects cost ₹/, "not again in the same chat");
});

test("3.2 the AI is told the range was said, and a repeat in its reply is cut", () => {
  const line = "Most *Business website* projects cost ₹10,000 to ₹25,000 + 18% GST and take 2 to 3 weeks.";
  assert.match(rangeRule(line), /already/i);
  assert.equal(rangeRule(""), "");
  const reply = "Great, a bakery site. Business websites usually cost ₹10,000 to ₹25,000. Which pages do you need?";
  assert.equal(withoutRepeatedRange(reply, line), "Great, a bakery site. Which pages do you need?");
  assert.equal(withoutRepeatedRange("Which pages do you need?", line), "Which pages do you need?");
  assert.equal(withoutRepeatedRange("It costs ₹10,000 to ₹25,000.", line), "It costs ₹10,000 to ₹25,000.", "never an empty reply");
  assert.equal(withoutRepeatedRange(reply, ""), reply, "nothing said yet: nothing cut");
});

// ================================================================== 3.3 one plus before GST
test("3.3 '₹1 lakh+ + 18% GST' reads '₹1 lakh or more + 18% GST' in every language, once, everywhere", () => {
  assert.equal(singleGstPlus("₹60,000 to ₹1 lakh+ + 18% GST"), "₹60,000 to ₹1 lakh or more + 18% GST");
  assert.equal(singleGstPlus("*₹1 lakh+* + 18% GST"), "*₹1 lakh or more* + 18% GST");
  assert.equal(singleGstPlus("₹60,000 se ₹1 lakh+ + 18% GST lagta hai", "hinglish"), "₹60,000 se ₹1 lakh ya zyada + 18% GST lagta hai");
  assert.match(singleGstPlus("₹60,000 से ₹1 लाख+ + 18% GST"), /₹1 लाख या ज़्यादा \+ 18% GST/);
  assert.equal(singleGstPlus("₹36,000 + 18% GST"), "₹36,000 + 18% GST", "a normal price is untouched");
  assert.equal(singleGstPlus("10+ pages + 18% GST extra"), "10+ pages + 18% GST extra", "only right before the GST");
  const en = createTexts({}, "en")("price.first", { scenario: "Online store", range: "₹60,000 to ₹1 lakh+", gst: 18, time: "4 weeks" });
  assert.doesNotMatch(en, /\+\s*\+/);
  assert.match(en, /₹1 lakh or more \+ 18% GST/);
  const hinglish = createTexts({}, "hinglish")("price.first", { scenario: "Online store", range: "₹60,000 se ₹1 lakh+", gst: 18, time: "4 hafte" });
  assert.doesNotMatch(hinglish, /\+\s*\+/);
  assert.doesNotMatch(toClientText("Price: ₹1 lakh+ + 18% GST"), /\+\s*\+/, "the last step before sending catches the rest");
});

// ================================================================== 3.6 the chat's language
test("3.6 the language: a whole message switches, short words never, an ask holds, restart starts fresh", () => {
  let state = { lang: "en" };
  const step = (text) => applyChatLanguage(state, chatLanguage({ state, text })).lang;
  assert.equal(step("Mujhe apni bakery ke liye website chahiye"), "hinglish");
  assert.equal(step("ok"), "hinglish");
  assert.equal(step("25000"), "hinglish");
  assert.equal(step("Sweet Crumbs"), "hinglish", "a name never switches");
  assert.equal(step("Can you also add a gallery page please"), "en", "a whole English message");
  assert.equal(step("मुझे वेबसाइट चाहिए जल्दी"), "hi", "three Hindi words are enough");
  assert.equal(step("Hinglish please"), "hinglish");
  assert.equal(state.langAsked, true);
  assert.equal(step("Can you also add a gallery page please"), "hinglish", "an asked language holds");
  assert.equal(step("restart"), "en", "a restart starts fresh");
  assert.equal(state.langLocked, false);
  assert.equal(state.langAsked, undefined);
  assert.equal(step("haan"), "en", "nothing clear yet");
  assert.equal(step("Mera naam Priya hai"), "hinglish", "the first clear message after a restart sets it, short or not");
  assert.equal(wholeMessageLanguage("thank you"), null);
  const fresh = resetChatLanguage({ lang: "hi", langLocked: true, langAsked: true });
  assert.deepEqual([fresh.lang, fresh.locked, fresh.asked], ["hi", false, false]);
});

test("3.6 in the agent: a New project tap starts the language fresh; a Hinglish chat follows a whole English message", async () => {
  const run = setup({ desk: makeDesk([]), salesFlow: null });
  await run.say("Mujhe apni bakery ke liye website banwani hai");
  let session = await run.session();
  assert.equal(session.state.lang, "hinglish");
  await run.say("ok");
  assert.equal((await run.session()).state.lang, "hinglish", "ok never switches");
  await run.say("", "wa_new");
  session = await run.session();
  assert.equal(session.state.langLocked, false, "a New project tap: the next clear message sets the language");
  await run.say("I want an online store with payments for my shop");
  session = await run.session();
  assert.equal(session.state.lang, "en");
});
