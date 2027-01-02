// Round 8 (B4), senior's item 3.8 in the live chat: a client outside India sees prices in their currency at
// the admin's rate (and still pays rupees), no GST words only when the admin's export switch is on, the
// decision kept on the new project, and the questions about paying from abroad answered from the setting.
// Fakes only: no database, no network, no AI. Phone numbers and names are made up.

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE } from "../pricing-answers.js";
import { DEFAULT_INTERNATIONAL } from "../sales/international.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const UAE = "971500000001";
const INDIA = "919000000002";
const T0 = Date.UTC(2027, 0, 2, 6, 0);
const SERVICES = [{ id: "website_uiux", name: "Web Development" }];

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply);
const buttonIds = (entry) => buttonsOf(entry).map((b) => b.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const cardOf = (out) => out.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:")));

const settingWith = (patch = {}) => ({
  ...structuredClone(DEFAULT_INTERNATIONAL),
  currencies: DEFAULT_INTERNATIONAL.currencies.map((row) => (row.code === "AED" ? { ...row, rate: 22.7 } : { ...row })),
  ...patch,
});

const makePlatform = (phone) => {
  const box = { user: { id: "c1", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone, email: "client@example.com" }, projects: new Map(), calls: [] };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.serviceName}\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, markdown, status }) => {
      box.calls.push(["create", { markdown }]);
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN", paymentPlan: { parts: [{ percentage: 20, dueAfterCompletedPhases: 0, label: { en: "to start" } }, { percentage: 80, dueAfterCompletedPhases: 4, label: { en: "at the end" } }] } };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, markdown }) => {
      box.calls.push(["update", { projectId, markdown }]);
      return { id: projectId };
    },
    setProjectBudget: async ({ projectId, amount }) => {
      box.projects.get(projectId).budget = amount;
      return { id: projectId, budget: amount };
    },
    // platform.js setProjectGstDecision: the decision on the new project's plan copy.
    setProjectGstDecision: async ({ projectId, exempt, reason }) => {
      box.calls.push(["gst", { projectId, exempt, reason }]);
      const project = box.projects.get(projectId);
      if (!project) return null;
      const { gst: _old, ...rest } = project.paymentPlan;
      project.paymentPlan = exempt ? { ...rest, gst: { rate: 0, reason } } : rest;
      return { id: projectId, exempt };
    },
    getProjectPaymentPlan: async (projectId) => box.projects.get(projectId)?.paymentPlan || null,
    matchFreelancers: async () => [],
  };
};

const makeSales = () => {
  const calls = { start: [] };
  return {
    calls,
    handle: async (turn) => {
      await turn.reply(buildText("[SALES] Your price: *₹28,000* + 18% GST."));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      calls.start.push(input);
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async () => true,
    talkToHuman: async () => true,
  };
};

const setup = ({ phone = UAE, international = settingWith(), engine = undefined } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform(phone);
  const salesFlow = makeSales();
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => null },
    getPriceTable: async () => DEFAULT_PRICE_TABLE,
    salesFlow,
    isSalesFlowEnabled: () => true,
    getInternational: international === null ? null : async () => international,
    ...(engine ? { engine } : {}),
  });
  const transcript = [];
  const say = async (text, buttonId = null) => {
    transcript.push(`CLIENT: ${buttonId ? `[taps ${buttonId}] ` : ""}${text}`);
    const before = sender.outbox.length;
    await agent.handleMessage({ phone, text, buttonId, senderName: "Test Client" });
    const out = sender.outbox.slice(before);
    for (const entry of out) transcript.push(`BOT: ${bodyOf(entry)}${buttonsOf(entry).length ? `\n     ${buttonsOf(entry).map((b) => `[${b.title}]`).join(" ")}` : ""}`);
    return out;
  };
  /** To the price card: a website with a budget, then the timeline. */
  const toCard = async () => {
    await say("", "wa_new");
    await say("", "wa_svc:website_uiux");
    const asked = await say("I need a website for my bakery with a menu and WhatsApp orders. Budget 28000");
    const card = cardOf(asked);
    if (card) return { out: asked, card };
    const out = await say("", "wa_tl:t2");
    return { out, card: cardOf(out) };
  };
  return { say, toCard, platform, salesFlow, transcript, store };
};

test("UAE number: the card shows AED first and the rupee price; GST kept while the export switch is off", async () => {
  const run = setup();
  const { card } = await run.toCard();
  assert.ok(card, run.transcript.join("\n"));
  const body = bodyOf(card);
  assert.match(body, /AED [\d,]+ \(₹[\d,]+\)/, body);
  assert.match(body, /GST/, "GST words stay: the switch is off");
  assert.doesNotMatch(body, /export of services/);
  assert.match(buttonIds(card)[0], /^wa_accept:\d+$/, "the button keeps the rupee price");
  await run.say("", buttonIds(card)[0]);
  assert.equal(run.platform.box.calls.filter((call) => call[0] === "gst").every((call) => call[1].exempt === false), true, "no export decision");
  assert.match(run.salesFlow.calls.start[0].payBody, /GST/);
});

test("UAE number with the export switch on: no GST words (the note instead), the decision kept on the project, the pay step without GST", async () => {
  const run = setup({ international: settingWith({ noGstExport: true }) });
  const { card } = await run.toCard();
  assert.ok(card, run.transcript.join("\n"));
  const body = bodyOf(card);
  assert.match(body, /AED [\d,]+ \(₹[\d,]+\)/, body);
  assert.doesNotMatch(body, /\+ ?18% GST|\+ GST|with GST/i, body);
  assert.match(allText([card]), /No GST: export of services/);

  const out = await run.say("", buttonIds(card)[0]);
  const gst = run.platform.box.calls.filter((call) => call[0] === "gst");
  assert.ok(gst.length >= 1, "the decision is saved");
  assert.equal(gst.at(-1)[1].exempt, true);
  assert.equal(gst.at(-1)[1].reason, "export");
  const project = [...run.platform.box.projects.values()][0];
  assert.deepEqual(project.paymentPlan.gst, { rate: 0, reason: "export" });
  // The website proposal says no GST too (English words).
  const saved = run.platform.box.calls.filter((call) => call[0] === "create" || call[0] === "update").at(-1)[1].markdown;
  assert.doesNotMatch(saved, /\+ ?18% GST/, saved);
  assert.match(saved, /No GST: export of services/);
  // The pay message: what the link charges (no GST), in AED first.
  const pay = allText(out);
  assert.match(pay, /PAY LINK/);
  assert.doesNotMatch(pay, /\+ ?18% GST|\(with GST\)|GST ke saath/i, pay);
  assert.match(pay, /AED [\d,]+ \(₹[\d,]+\)/, pay);
});

test("Indian number with the switch on: nothing changes (rupees and 18% GST)", async () => {
  const run = setup({ phone: INDIA, international: settingWith({ noGstExport: true }) });
  const { card } = await run.toCard();
  assert.ok(card, run.transcript.join("\n"));
  const body = bodyOf(card);
  assert.doesNotMatch(body, /AED/);
  assert.match(body, /\+ 18% GST/);
  await run.say("", buttonIds(card)[0]);
  assert.equal(run.platform.box.calls.filter((call) => call[0] === "gst" && call[1].exempt).length, 0);
});

test("Indian number that says 'I am based in Dubai': AED from then on", async () => {
  const run = setup({ phone: INDIA });
  await run.say("", "wa_new");
  await run.say("I am based in Dubai");
  const session = await run.store.load(INDIA);
  assert.equal(session.state.region?.currency, "AED");
});

test("questions: international card (off → Talk to the team button), paying in AED (the admin's rate)", async () => {
  const run = setup();
  const card = await run.say("Can I pay by international card?");
  assert.equal(card.length, 1, run.transcript.join("\n"));
  assert.match(bodyOf(card[0]), /card/i);
  assert.deepEqual(buttonIds(card[0]), ["wa_human"]);

  const on = setup({ international: settingWith({ internationalCards: true }) });
  const yes = await on.say("Can I pay by international card?");
  assert.equal(buttonIds(yes[0]).length, 0);
  assert.notEqual(bodyOf(yes[0]), bodyOf(card[0]));

  const currency = await run.say("Can I pay in AED?");
  assert.match(bodyOf(currency[0]), /₹22\.7/);
  assert.match(bodyOf(currency[0]), /AED/);
});

test("the Sales Bot's own chat (engine sales_bot): their currency, but GST stays (it never keeps a no GST decision)", async () => {
  const run = setup({ international: settingWith({ noGstExport: true }), engine: "sales_bot" });
  const out = await run.say("I need a website for my bakery");
  const text = allText(out);
  assert.match(text, /\[SALES\]/, run.transcript.join("\n"));
  assert.match(text, /AED [\d,]+ \(₹28,000\)\* \+ 18% GST/);
  assert.doesNotMatch(text, /export of services/);
});

test("without the setting (tests, the preview): nothing changes", async () => {
  const run = setup({ international: null });
  const { card } = await run.toCard();
  assert.ok(card, run.transcript.join("\n"));
  assert.doesNotMatch(bodyOf(card), /AED/);
  assert.match(bodyOf(card), /GST/);
});
