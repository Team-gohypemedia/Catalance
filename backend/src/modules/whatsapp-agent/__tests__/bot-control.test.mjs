// Admin control of the WhatsApp question bot: fixed messages, settings, who gets the new bot, the
// sandboxed whole-bot preview and its admin API. Fakes only: no database, network or .env.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/bot-control.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";

import { KIND_LIMITS, createTexts, defaultText, messageCatalog, validateMessages } from "../brain/messages.js";
import { DEFAULT_BOT_SETTINGS, arrangeServices, rolloutDecision, validateBotSettings } from "../brain/settings.js";
import { shouldRouteToAgentNow } from "../brain/bot-config.js";
import { applyTeachOperations, validateContent } from "../brain/content.js";
import { teachBrain } from "../brain/teach.js";
import { PREVIEW_PHONE, runPreviewTurn } from "../brain/preview.js";
import { createBrainAdminRouter } from "../brain/admin-router.js";
import { createAgent, DECLINE_REASONS } from "../agent.js";
import { renderQuestion } from "../question-flow.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";

const quiet = { info() {}, warn() {}, error() {} };
const PHONE = "919876543210";

// ------------------------------------------------------------------ message helpers
const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonTitles = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.title);
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const rowsOf = (entry) => (entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows);
const footerOf = (entry) => entry.message.interactive?.footer?.text ?? null;

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
];

const CARDS = [
  { id: "fl_1", name: "Asha Rao", title: "Developer", score: 92, skills: ["React"], rating: 4.8, experience: "5 years", rate: 1500, bio: "", reason: "" },
  { id: "fl_2", name: "Studio Nine", title: "Agency", score: 85, skills: ["Shopify"], rating: null, experience: "", rate: null, bio: "", reason: "", profileRole: "agency" },
  { id: "fl_3", name: "Dev Three", title: "Developer", score: 70, skills: ["Vue"], rating: null, experience: "", rate: null, bio: "", reason: "" },
];

const makePlatform = ({ user = null, flows = {} } = {}) => {
  const box = { user, projects: new Map(), calls: [] };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ phone, fullName, email, role }) => {
      box.calls.push(["createWhatsappUser", { fullName, email, role }]);
      box.user = { id: "u1", fullName, email, role, roles: [role], phone };
      return { user: box.user, usedEmail: email };
    },
    hasRecentAdminReply: async (_phone, _now, pauseMs) => {
      box.calls.push(["pause", pauseMs]);
      return false;
    },
    notifyAdminsOfHandoff: async () => 1,
    getProject: async (id) => box.projects.get(id) || null,
    matchFreelancers: async ({ limit }) => {
      box.calls.push(["match", limit]);
      return CARDS.slice(0, limit).map((card) => ({ ...card }));
    },
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, timeline: draft.timeline, status: "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
  };
};

const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };

const setup = ({ content = null, platform = makePlatform(), llm = null } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  // The store would hand the agent validated content; do the same here.
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({ platform, store, sender, llm, frontendUrl: "https://catalance.test", jwtSecret: "s".repeat(40), logger: quiet, brain: { getLive: async () => live } });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Ravi Kumar" });
    return sender.outbox.slice(before);
  };
  return { say, store, sender, platform };
};

const fakeLlm = (reply = "ok") => {
  const calls = [];
  return {
    calls,
    complete: async (args) => {
      calls.push(args);
      return { content: typeof reply === "function" ? reply(args, calls.length) : reply };
    },
  };
};

// ------------------------------------------------------------------ catalog
test("catalog: unique keys, every built-in text fits its limit, every key the bot uses exists", () => {
  const catalog = messageCatalog();
  assert.ok(catalog.length > 100);
  assert.equal(new Set(catalog.map((entry) => entry.key)).size, catalog.length);
  for (const entry of catalog) {
    assert.ok(entry.text.length <= KIND_LIMITS[entry.kind], `${entry.key} is longer than its limit`);
    assert.ok(entry.max === KIND_LIMITS[entry.kind]);
  }
  assert.deepEqual(validateMessages(Object.fromEntries(catalog.map((entry) => [entry.key, entry.text]))), { value: {}, errors: [] });

  const keys = new Set(catalog.map((entry) => entry.key));
  const source = ["../agent.js", "../question-flow.js"].map((file) => fs.readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
  const used = [...source.matchAll(/\bt\("([a-z_.]+)"/g)].map((match) => match[1]);
  assert.ok(used.length > 120);
  for (const key of used) assert.ok(keys.has(key), `the bot uses ${key}, which is not in the catalog`);
  for (const reason of DECLINE_REASONS) {
    assert.equal(defaultText(`expert_side.reason.${reason.key}.title`), reason.title);
    assert.equal(defaultText(`expert_side.reason.${reason.key}.desc`), reason.description);
  }
});

test("messages: placeholders are filled, admin texts win, mistakes are explained in plain words", () => {
  const t = createTexts({ "menu.client": "Namaste {first_name}! Kya banwana hai?" });
  assert.equal(t("menu.client", { first_name: "Priya" }), "Namaste Priya! Kya banwana hai?");
  assert.equal(t("menu.btn_new"), "Start a project");
  assert.equal(createTexts()("services.intro", { count: 12 }), 'We offer 12 services. Pick one, or just tell me what you need (for example "I need a logo for my bakery").');

  const { value, errors } = validateMessages({
    "signup.btn_client": "I would like to hire an expert please",
    "menu.client": "Hi {nmae}!",
    "menu.btn_new": "Start\nproject",
    "signup.welcome": defaultText("signup.welcome"),
    "menu.client_footer": "",
    "menu.btn_projects": "",
    "not.a.key": "x",
    "team.handoff": "  We reply Mon–Fri, 9am–6pm.  ",
  });
  assert.equal(value["team.handoff"], "We reply Mon–Fri, 9am–6pm.");
  assert.equal(value["menu.client_footer"], ""); // optional: empty hides it
  assert.ok(!("menu.btn_projects" in value)); // not optional: empty means the built-in text
  assert.ok(!("signup.welcome" in value)); // same as built-in: not stored
  assert.ok(!("not.a.key" in value));
  assert.equal(value["signup.btn_client"].length, 20);
  assert.ok(errors.some((e) => /Button: hire an expert.*WhatsApp allows 20/.test(e)));
  assert.ok(errors.some((e) => /\{nmae\} is not filled in here\. You can use \{first_name\}/.test(e)));
  assert.ok(errors.some((e) => /must be one line/.test(e)));
});

// ------------------------------------------------------------------ settings
test("settings: complete defaults, only changed sections stored, plain errors, routing modes", () => {
  const none = validateBotSettings(undefined);
  assert.deepEqual(none.value, JSON.parse(JSON.stringify(DEFAULT_BOT_SETTINGS)));
  assert.deepEqual(none.stored, {});

  const ok = validateBotSettings({ signup: { askEmail: false }, rollout: { mode: "numbers", numbers: "+91 98765 43210\n919876543210, 447700900123" }, experts: { maxShown: 5 } });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(Object.keys(ok.stored).sort(), ["experts", "rollout", "signup"]);
  assert.deepEqual(ok.value.rollout.numbers, ["919876543210", "447700900123"]); // same last 10 digits kept once

  const bad = validateBotSettings({
    rollout: { mode: "numbers", numbers: [] },
    ai: { model: "not a model" },
    budgetOptions: [{ label: "Tiny", amount: 10 }],
    timelineOptions: ["This label is far too long for a button"],
    experts: { maxShown: 25 },
    teamPauseMinutes: 0,
  });
  const text = bad.errors.join("\n");
  for (const pattern of [/add at least one test number/, /OpenRouter model id/, /between 500 and 10 crore/, /Add at least one budget button/, /buttons allow 20/, /1 to 10/, /from 1 to 1440/]) {
    assert.match(text, pattern);
  }
  assert.deepEqual(bad.value.budgetOptions, DEFAULT_BOT_SETTINGS.budgetOptions.map((o) => ({ ...o }))); // bad input keeps the default

  const env = { WHATSAPP_AI_AGENT_ENABLED: "true", WHATSAPP_AI_AGENT_ALLOWLIST: "9876543210" };
  const settings = (rollout) => validateBotSettings({ rollout }).value;
  assert.equal(rolloutDecision(PHONE, settings({ mode: "server" }), env), true);
  assert.equal(rolloutDecision("919000000000", settings({ mode: "server" }), env), false);
  assert.equal(rolloutDecision(PHONE, settings({ mode: "off" }), env), false);
  assert.equal(rolloutDecision("919000000000", settings({ mode: "everyone" }), {}), true);
  assert.equal(rolloutDecision(PHONE, settings({ mode: "numbers", numbers: ["+91 98765-43210"] }), {}), true);
  assert.equal(rolloutDecision("919000000000", settings({ mode: "numbers", numbers: ["+91 98765-43210"] }), env), false);

  const ordered = arrangeServices(SERVICES, validateBotSettings({ services: { order: ["seo"], hidden: ["branding"] } }).value);
  assert.deepEqual(ordered.map((s) => s.id), ["seo", "website_uiux"]);
  assert.equal(arrangeServices(SERVICES, validateBotSettings({ services: { hidden: SERVICES.map((s) => s.id) } }).value).length, 3); // never an empty list
});

test("who gets the new bot: the published setting decides; nothing published or unreadable → server settings", async () => {
  const env = { WHATSAPP_AI_AGENT_ENABLED: "true", WHATSAPP_AI_AGENT_ALLOWLIST: "9876543210" };
  const live = (rollout) => async () => validateContent({ settings: { rollout } }).value;
  assert.equal(await shouldRouteToAgentNow(PHONE, { getLive: async () => null, env }), true);
  assert.equal(await shouldRouteToAgentNow("919000000000", { getLive: async () => null, env }), false);
  assert.equal(await shouldRouteToAgentNow(PHONE, { getLive: live({ mode: "off" }), env }), false);
  assert.equal(await shouldRouteToAgentNow("919000000000", { getLive: live({ mode: "everyone" }), env: {} }), true);
  assert.equal(await shouldRouteToAgentNow("919000000000", { getLive: live({ mode: "numbers", numbers: ["9000000000"] }), env: {} }), true);
  assert.equal(await shouldRouteToAgentNow(PHONE, { getLive: async () => validateContent({ faqs: [] }).value, env }), true); // training only: server decides
  assert.equal(
    await shouldRouteToAgentNow(PHONE, {
      getLive: async () => {
        throw new Error("db down");
      },
      env,
    }),
    true
  );
});

// ------------------------------------------------------------------ content and the AI helper
test("content keeps messages and settings; the AI helper's edits never touch who gets the bot", () => {
  const start = validateContent({ messages: { "team.handoff": "Old hours." }, settings: { experts: { maxShown: 4 } } }).value;
  assert.deepEqual(start.messages, { "team.handoff": "Old hours." });
  assert.deepEqual(start.settings, { experts: { ...DEFAULT_BOT_SETTINGS.experts, maxShown: 4 } });

  const { content, changes, skipped } = applyTeachOperations(start, {
    set_messages: { "signup.welcome": "Namaste! Welcome to *Catalance*.", "menu.btn_new": defaultText("menu.btn_new"), "made.up": "x" },
    reset_messages: ["team.handoff"],
    settings: { signup: { askEmail: false }, rollout: { mode: "everyone" }, ai: { enabled: false } },
  });
  assert.equal(content.messages["signup.welcome"], "Namaste! Welcome to *Catalance*.");
  assert.ok(!("team.handoff" in content.messages));
  assert.ok(!("made.up" in content.messages));
  assert.equal(validateContent(content).value.settings.signup.askEmail, false);
  assert.ok(!content.settings.rollout && !content.settings.ai);
  assert.deepEqual(changes, ['Back to the built-in text: "Team asked to join"', 'Changed message: "Welcome message"', "Changed setting: Sign-up"]);
  assert.deepEqual(skipped, []);

  const refused = applyTeachOperations(start, { settings: { experts: { maxShown: 50 } } });
  assert.deepEqual(refused.content.settings, start.settings);
  assert.match(refused.skipped[0], /Settings not changed: Experts to show/);
});

test("AI helper: sees every message with its current text and changes the one the admin means", async () => {
  const llm = fakeLlm(() =>
    JSON.stringify({
      summary: "Changed the team hours and stopped asking for email.",
      set_messages: { "team.handoff": "Our team will reply here soon (Mon–Fri, 9am–6pm)." },
      settings: { signup: { askEmail: false }, rollout: { mode: "everyone" } },
    })
  );
  const result = await teachBrain({ llm, content: { messages: { "menu.btn_new": "New project" } }, request: "Our hours are Mon–Fri 9 to 6, and don't ask for email" });
  const sent = JSON.parse(llm.calls[0].messages[1].content);
  const handoff = sent.current_training.messages.find((entry) => entry.key === "team.handoff");
  assert.equal(handoff.text, defaultText("team.handoff"));
  assert.equal(sent.current_training.messages.find((entry) => entry.key === "menu.btn_new").text, "New project");
  assert.equal(sent.current_training.messages.find((entry) => entry.key === "menu.client").placeholders[0], "{first_name}");
  assert.ok(!("rollout" in sent.current_training.settings) && !("ai" in sent.current_training.settings));
  assert.equal(result.content.messages["team.handoff"], "Our team will reply here soon (Mon–Fri, 9am–6pm).");
  assert.equal(result.content.messages["menu.btn_new"], "New project");
  assert.equal(result.content.settings.signup.askEmail, false);
  assert.ok(!result.content.settings.rollout);
  assert.deepEqual(result.errors, []);
});

// ------------------------------------------------------------------ the agent uses it
test("agent: the admin's welcome, buttons and menu are sent; sign-up skips the email when turned off", async () => {
  const { say, platform } = setup({
    content: {
      messages: {
        "signup.welcome": "Namaste! *Catalance* par aapka swagat hai.",
        "signup.btn_client": "Expert chahiye",
        "menu.client": "Hello {first_name}, kya banwana hai?",
        "menu.client_footer": "",
      },
      settings: { signup: { askEmail: false } },
    },
  });
  let out = await say("hi");
  assert.equal(bodyOf(out[0]), "Namaste! *Catalance* par aapka swagat hai.");
  assert.deepEqual(buttonTitles(out[0]), ["Expert chahiye", "Get hired"]);
  // A client with a WhatsApp profile name is signed up at once: no name or email questions.
  out = await say("", "wa_role:client");
  assert.deepEqual(platform.box.calls.find((c) => c[0] === "createWhatsappUser")[1], { fullName: "Ravi Kumar", email: null, role: "CLIENT" });
  const menu = out[out.length - 1];
  assert.match(bodyOf(menu), /^You're all set, Ravi!/);
  assert.match(bodyOf(menu), /Just tell me what work you need/);
  assert.equal(footerOf(menu), null); // the admin emptied the footer
  out = await say("menu");
  assert.equal(bodyOf(out[0]), "Hello Ravi, kya banwana hai?");
});

test("agent: service order and hidden services; the budget is never asked; the admin's timeline buttons and amounts", async () => {
  const { say, store } = setup({
    platform: makePlatform({ user: CLIENT }),
    content: {
      settings: {
        services: { order: ["seo"], hidden: ["branding"] },
        budgetOptions: [{ label: "Upto ₹50k", amount: 50000 }, { label: "₹50k+", amount: 90000 }],
        timelineOptions: ["ASAP"],
      },
    },
  });
  let out = await say("", "wa_new");
  assert.deepEqual(rowsOf(out[0]).map((row) => row.id), ["wa_svc:seo", "wa_svc:website_uiux"]);
  assert.match(bodyOf(out[0]), /^We offer 2 services/);
  out = await say("", "wa_svc:website_uiux");
  assert.match(bodyOf(out[0]), /Describe what you need/);
  out = await say("An online store for my bakery with home delivery");
  assert.deepEqual(buttonTitles(out[0]), ["ASAP"], "no budget buttons: straight to the timeline");
  out = await say("", "wa_tl:t1");
  assert.equal((await store.load(PHONE)).draft.timeline, "ASAP");
  // round 6 (R5): the price message shows only the chosen price row's time (the client's ASAP is kept on the draft).
  assert.match(bodyOf(out[0]), /Timeline: 2 to 3 weeks/);
  assert.doesNotMatch(bodyOf(out[0]), /ASAP/);
  assert.equal((await store.load(PHONE)).draft.budgetRecommended, true, "a budget is recommended instead");
  // An old chat's budget button still works and keeps the admin's amount.
  out = await say("", "wa_bud:b2");
  assert.equal((await store.load(PHONE)).draft.budget, 90000);
  assert.equal((await store.load(PHONE)).draft.budgetRecommended, false);
  // A typed request for a hidden service is not matched to it.
  out = await say("menu");
  out = await say("I need a logo and brand identity for my cafe");
  assert.ok(!rowsOf(out[0]).some((row) => row.id === "wa_svc:branding"));
});

test("agent: question wording comes from the admin's texts", async () => {
  const flows = { website_uiux: { id: "website_uiux", name: "Web Development", questions: [{ slug: "pages", text: "How many pages?", type: "input", required: false }] } };
  const { say } = setup({
    platform: makePlatform({ user: CLIENT, flows }),
    content: { messages: { "questions.skip_hint": "_Na ho to *chhodo* likhiye._", "questions.intro": "Chaliye, *{service}* ki planning karte hain." } },
  });
  const out = await say("", "wa_svc:website_uiux");
  assert.match(bodyOf(out[0]), /^Chaliye, \*Web Development\* ki planning karte hain\./);
  // Round 4: an optional question gets the typed hint (no Skip button); "chhodo" is understood.
  assert.match(bodyOf(out[0]), /_Na ho to \*chhodo\* likhiye\._$/);
  assert.deepEqual(buttonTitles(out[0]), []);
  // Without admin texts renderQuestion uses the built-in hint.
  const plain = renderQuestion({ slug: "x", text: "Q?", type: "input", required: false, options: [] }, { index: 0 });
  assert.equal(plain.text.body, "Q?\n\n_Type *skip* if it doesn't apply._");
});

test("agent: experts shown and the match score follow the settings", async () => {
  const platform = makePlatform({ user: CLIENT });
  platform.box.projects.set("p1", { id: "p1", ownerId: "c1", title: "Bakery store", status: "OPEN" });
  const { say } = setup({ platform, content: { settings: { experts: { maxShown: 2, showMatchScore: false } } } });
  const out = await say("", "wa_find:p1");
  assert.deepEqual(platform.box.calls.find((c) => c[0] === "match"), ["match", 3]);
  assert.equal(rowsOf(out[0]).length, 2);
  assert.ok(rowsOf(out[0]).every((row) => !/match/.test(row.description || "")));
  const card = await say("", "wa_fl:fl_2");
  assert.match(bodyOf(card[0]), /^\*Studio Nine\* \(Agency\)/);
  assert.doesNotMatch(bodyOf(card[0]), /Match:/);
});

test("agent: AI replies can be turned off; the admin's model is used; the team-reply pause follows the setting", async () => {
  let llm = fakeLlm("SEO helps people find you on Google.");
  let run = setup({ platform: makePlatform({ user: CLIENT }), llm, content: { settings: { ai: { enabled: false }, teamPauseMinutes: 30 } } });
  let out = await run.say("what is the difference between SEO and ads?");
  assert.equal(llm.calls.length, 0);
  assert.match(bodyOf(out[0]), /can't look that up right now/);
  assert.deepEqual(run.platform.box.calls.find((c) => c[0] === "pause"), ["pause", 30 * 60 * 1000]);

  llm = fakeLlm("SEO helps people find you on Google.");
  run = setup({ platform: makePlatform({ user: CLIENT }), llm, content: { settings: { ai: { model: "anthropic/claude-haiku-5-5" } } } });
  out = await run.say("what is the difference between SEO and ads?");
  assert.ok(llm.calls.length >= 1);
  assert.ok(llm.calls.every((call) => call.model === "anthropic/claude-haiku-5-5"));
  assert.match(bodyOf(out[0]), /SEO helps people find you/);
});

// ------------------------------------------------------------------ the sandboxed preview
/** A base platform that only allows the reads the preview may make; anything else fails the test. */
const readOnlyBase = (flows = {}) => {
  const allowed = {
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    parseBudget: async () => null,
  };
  return new Proxy(allowed, {
    get(target, key) {
      if (key in target || typeof key === "symbol" || key === "then") return target[key];
      throw new Error(`The preview tried to use the real platform: ${String(key)}`);
    },
  });
};

test("preview: a new number signs up and starts a project with the admin's texts; nothing real is touched", async () => {
  const content = validateContent({ messages: { "signup.welcome": "Preview welcome!" }, settings: { signup: { askEmail: false } } }).value;
  const step = async (state, input) => runPreviewTurn({ basePlatform: readOnlyBase(), content, persona: "new", state, ...input });
  let r = await step(null, { text: "hi" });
  assert.equal(bodyOf(r.messages[0]), "Preview welcome!");
  r = await step(r.state, { buttonId: "wa_role:client" });
  assert.match(bodyOf(r.messages.at(-1)), /You're all set, Test!/, "signed up with the WhatsApp name, nothing asked");
  assert.equal(r.state.sandbox.user.fullName, "Test Visitor");
  r = await step(r.state, { buttonId: "wa_new" });
  r = await step(r.state, { buttonId: "wa_svc:seo" });
  r = await step(r.state, { text: "Rank my bakery website on Google in Pune" });
  assert.deepEqual(buttonIds(r.messages[0]).slice(0, 1), ["wa_tl:t1"], "the budget is not asked");
  r = await step(r.state, { buttonId: "wa_tl:t2" });
  // Round 4 (B1): the one price; Accept → the proposal and the (preview) pay message.
  const accept = buttonIds(r.messages.find((entry) => buttonIds(entry).length))[0];
  assert.match(accept, /^wa_accept:\d+$/);
  r = await step(r.state, { buttonId: accept });
  assert.equal(r.state.sandbox.projects.length, 1);
  assert.ok(r.messages.some((entry) => /\(Preview\) The 20% payment link is sent here\./.test(bodyOf(entry))));
  const projectId = r.state.sandbox.projects[0].id;
  r = await step(r.state, { buttonId: `wa_find:${projectId}` });
  assert.ok(rowsOf(r.messages[0]).some((row) => /Sample Expert A/.test(row.title)));
  r = await step(r.state, { buttonId: "wa_fl:sample_expert_1" });
  r = await step(r.state, { buttonId: "wa_send:sample_expert_1" });
  assert.match(bodyOf(r.messages[0]), /Your proposal was sent to \*Sample Expert A\*/);
  assert.equal(r.state.sandbox.proposals.length, 1);
  r = await step(r.state, { buttonId: "wa_human" });
  assert.match(bodyOf(r.messages[0]), /asked the Catalance team/); // shown, but no team alert from a preview
  assert.ok(r.messages.every((entry) => entry.message)); // only messages to the preview number
});

test("preview: the expert side has a sample job offer; a changed persona starts a fresh sandbox", async () => {
  const step = async (state, input) => runPreviewTurn({ basePlatform: readOnlyBase(), content: null, persona: "expert", state, ...input });
  let r = await step(null, { text: "hi" });
  assert.deepEqual(buttonIds(r.messages[0]), ["wa_fprops", "wa_hire", "wa_human"]);
  r = await step(r.state, { buttonId: "wa_fprops" });
  assert.equal(rowsOf(r.messages[0])[0].title, "Bakery store (sample)");
  r = await step(r.state, { buttonId: "wa_view:preview_offer" });
  r = await step(r.state, { buttonId: "wa_acc:preview_offer" });
  assert.match(bodyOf(r.messages[0]), /^Accepted! Your quote of/);
  assert.equal(r.state.sandbox.proposals[0].status, "QUOTED");
  const fresh = await runPreviewTurn({ basePlatform: readOnlyBase(), persona: "client", state: r.state, text: "hi" });
  assert.equal(fresh.state.persona, "client");
  assert.equal(fresh.state.sandbox.proposals.length, 0);
  assert.equal(fresh.state.session.phone, PREVIEW_PHONE);
});

// ------------------------------------------------------------------ admin API
const startApp = async ({ live = null } = {}) => {
  const store = {
    getState: async () => ({ draft: null, live: live ? { version: 1, content: live } : null, versions: [] }),
    getLive: async () => live,
  };
  const app = express();
  const auth = [(req, _res, next) => ((req.user = { id: "admin1", role: "ADMIN" }), next())];
  app.use("/brain", createBrainAdminRouter({ getStore: async () => store, getLlm: async () => null, getPlatform: async () => readOnlyBase(), auth, frontendUrl: "https://catalance.test" }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/brain`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("admin API: the page gets the message catalog, settings defaults, services and server routing; the preview runs the bot", async () => {
  const app = await startApp({ live: validateContent({ messages: { "signup.welcome": "Live welcome" } }).value });
  try {
    let res = await app.call("GET", "/");
    assert.equal(res.status, 200);
    const data = res.json.data;
    assert.ok(data.catalog.length > 100 && data.groups.length > 5);
    assert.equal(data.settingsDefaults.rollout.mode, "server");
    assert.deepEqual(data.services.map((s) => s.id), ["website_uiux", "seo", "branding"]);
    assert.equal(typeof data.server.agentEnabled, "boolean");

    res = await app.call("POST", "/simulate", { persona: "new", content: { messages: { "signup.welcome": "Draft welcome", "signup.btn_client": "This button text is much too long" } } });
    assert.equal(res.status, 200);
    assert.equal(bodyOf(res.json.data.messages[0]), "Draft welcome");
    assert.ok(res.json.data.errors.some((e) => /WhatsApp allows 20/.test(e)));
    res = await app.call("POST", "/simulate", { persona: "new", content: {}, state: res.json.data.state, buttonId: "wa_role:client" });
    assert.equal(res.json.data.session.mode, "client", "signed up with the WhatsApp name");
    assert.equal(res.json.data.state.sandbox.user.fullName, "Test Visitor");

    res = await app.call("POST", "/simulate", { persona: "new", useLive: true });
    assert.equal(bodyOf(res.json.data.messages[0]), "Live welcome");
  } finally {
    await app.close();
  }
});
