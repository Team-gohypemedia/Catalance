// Round 8 (B2): the senior's launch fix list of 2 Jan 2027, the WhatsApp bot's one price.
//   2.3 several services in one message: each priced one by one, a total budget shared, never whole for one.
//   2.4 a budget in any wording ("for 30000"); the AI never says "we can work with that"; a smaller scope the
//       client agreed in the chat drives the row and the price.
//   2.5 a question or a discount ask after the price: answered, the same price and Accept again (never the menu).
//   3.1 Premium: offered when the client wants more, with its price, what it includes and its own Accept.
// Fakes only: no database, network, AI or .env. Phone numbers and names are made up.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/round8-price.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, parseBudgetInr } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE } from "../pricing-answers.js";
import { validateContent } from "../brain/content.js";
import {
  BUDGET_TALK_RULE,
  biggerOffer,
  budgetAgreeIn,
  budgetFromText,
  discountAsk,
  isNextServiceText,
  isRefundQuestion,
  premiumIncludesOf,
  premiumOf,
  serviceBudgets,
  servicesAskedFor,
  splitBudget,
  wantsBigger,
  wantsSmaller,
  withoutBudgetAgree,
} from "../quote.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919000000081";
const T0 = Date.UTC(2027, 0, 2, 6, 0);

const SERVICES = [
  { id: "website_uiux", name: "Website Development" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
  { id: "branding", name: "Branding Kit" },
];
const row = (id) => DEFAULT_PRICE_TABLE.rows.find((entry) => entry.id === id);
// A table with a Premium on the business website row (Admin → Sales Bot → Prices → Premium, round 5).
const WITH_PREMIUM = {
  ...DEFAULT_PRICE_TABLE,
  rows: DEFAULT_PRICE_TABLE.rows.map((entry) =>
    entry.id === "web_business" ? { ...entry, premium: 25000, includes: { basic: [], recommended: [], premium: ["Up to 12 pages", "Blog", "SEO setup"] } } : entry
  ),
};

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((button) => button.reply);
const idsOf = (entry) => buttonsOf(entry).map((button) => button.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const withButton = (out, prefix) => out.find((entry) => idsOf(entry).some((id) => id.startsWith(prefix)));
const acceptOf = (out) => withButton(out, "wa_accept:");

const makePlatform = () => {
  const box = { user: { id: "c1", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "client@example.com" }, projects: new Map(), created: [] };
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
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.serviceName}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, markdown, status }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN" };
      box.projects.set(project.id, project);
      box.created.push({ draft: { ...draft }, markdown });
      return project;
    },
    updateProjectFromDraft: async ({ projectId }) => ({ id: projectId }),
    setProjectBudget: async ({ projectId, amount }) => ({ id: projectId, budget: amount }),
    matchFreelancers: async () => [],
  };
};

const makeSales = () => {
  const starts = [];
  return {
    starts,
    handle: async (turn) => {
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      starts.push({ amount: input.amount, chosenOption: input.chosenOption, serviceName: input.serviceName });
      await input.turn.reply(buildText(`[PAY LINK ${input.amount}]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async () => true,
    talkToHuman: async () => true,
  };
};

/** A model for the AI questions: each interview turn gets the next scripted JSON; other calls get nothing. */
const scriptedLlm = (steps) => {
  const calls = [];
  const quick = [];
  return {
    calls,
    quick,
    complete: async (args) => {
      const system = args.messages?.[0]?.content || "";
      if (/fill in a questionnaire/.test(system)) return { content: JSON.stringify({ answers: {} }) };
      if (/Write the two short/.test(system)) return { content: "{}" };
      if (!args.responseFormat) {
        quick.push(args);
        return { content: "Yes, we can set up hosting for you. We can work with that budget too." };
      }
      calls.push(args);
      const step = steps[calls.length - 1] || { answers: {}, reply: "Thanks!", done: true };
      return { content: JSON.stringify(step) };
    },
  };
};

const setup = ({ table = DEFAULT_PRICE_TABLE, llm = null, aiQuestions = false } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform();
  const salesFlow = makeSales();
  const live = aiQuestions ? validateContent({ settings: { questions: { mode: "ai" } } }).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => live },
    getPriceTable: async () => table,
    salesFlow,
    isSalesFlowEnabled: () => true,
    recordFunnelStep: async () => {},
  });
  const transcript = [];
  const say = async (text, buttonId = null) => {
    transcript.push(`CLIENT: ${buttonId ? `[taps ${buttonId}] ` : ""}${text}`);
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    const out = sender.outbox.slice(before);
    for (const entry of out) {
      const titles = buttonsOf(entry).map((button) => `[${button.title}]`).join(" ");
      transcript.push(`BOT: ${bodyOf(entry)}${titles ? `\n     ${titles}` : ""}`);
    }
    return out;
  };
  return { say, store, platform, salesFlow, transcript, session: () => store.load(PHONE) };
};

// ------------------------------------------------------------------ 2.4 pure: a budget in any words, the AI's budget words
test("2.4 budget in any wording: 'for 30000', '30000 rupees', 'under 30k', 'website 30000 mein'; never a count, a year or a phone number", () => {
  assert.equal(budgetFromText("3D website for 30000"), 30000);
  assert.equal(budgetFromText("30000 rupees"), 30000);
  assert.equal(budgetFromText("under 30k"), 30000);
  assert.equal(budgetFromText("website 30000 mein"), 30000);
  assert.equal(budgetFromText("a logo for 3000"), 3000);
  assert.equal(budgetFromText("३०००० रुपये में वेबसाइट"), 30000);
  // The round 4 readings stay.
  assert.equal(budgetFromText("bakery website, budget 5000"), 5000);
  assert.equal(budgetFromText("15k tak"), 15000);
  assert.equal(budgetFromText("5 pages and a contact form"), null);
  // Not a budget.
  assert.equal(budgetFromText("I need 1000 business cards for my shop"), null, "a count");
  assert.equal(budgetFromText("a website for the 2027 launch"), null, "a year");
  assert.equal(budgetFromText("we get 5000 visitors a month"), null);
  assert.equal(budgetFromText("call me on 9000000000"), null, "a phone number");
  // parseBudgetInr reads every number, not only the first.
  assert.equal(parseBudgetInr("5 pages, budget 10k"), 10000);
  assert.equal(parseBudgetInr("50 products and 20000"), 20000);
  assert.equal(parseBudgetInr("1.5 lakh"), 150000);
  assert.equal(parseBudgetInr("₹75,000"), 75000);
});

test("2.4 the AI never agrees to a budget: 'we can work with that' and the like are taken out, the question stays", () => {
  assert.equal(withoutBudgetAgree("Great, we can work with that! What's your cafe called?"), "What's your cafe called?");
  assert.equal(withoutBudgetAgree("That budget works for us. Which pages do you need?"), "Which pages do you need?");
  assert.equal(withoutBudgetAgree("Sure, we can do all three within your budget! What pages do you need?"), "What pages do you need?");
  assert.equal(withoutBudgetAgree("Is budget mein ho jayega. Aapke business ka naam kya hai?"), "Aapke business ka naam kya hai?");
  assert.equal(withoutBudgetAgree("We can do it in your budget."), "", "nothing else left");
  assert.equal(withoutBudgetAgree("What pages do you need?"), "What pages do you need?");
  assert.equal(budgetAgreeIn("How many products will you sell?"), false);
  assert.match(BUDGET_TALK_RULE, /never "we can work with that"/);
});

// ------------------------------------------------------------------ 2.5 / 3.1 pure: after the price
test("2.5 + 3.1 after the price: a discount ask, a refund question, 'more' and 'less' are told apart", () => {
  assert.deepEqual(discountAsk("can you do it for 10000, and do I get my money back?", 23000), { amount: 10000 });
  assert.deepEqual(discountAsk("10k mein ho jayega?", 23000), { amount: 10000 });
  assert.deepEqual(discountAsk("too expensive", 23000), { amount: null });
  assert.equal(discountAsk("my budget is 15000", 23000), null, "a budget said as a fact gets the price worked out again (round 4)");
  assert.equal(discountAsk("can you do it for 30000?", 23000), null, "more than the price is no discount");
  assert.equal(discountAsk("what is included?", 23000), null);
  for (const text of ["do I get my money back?", "refund milega?", "paisa wapas milega?", "पैसे वापस मिलेंगे?"]) assert.equal(isRefundQuestion(text), true, text);
  assert.equal(isRefundQuestion("how long does it take?"), false);
  for (const text of ["premium please", "I want the best version", "more features", "can I get a bigger one?", "sabse best wala"]) assert.equal(wantsBigger(text), true, text);
  for (const text of ["basic one please", "chhota version", "the cheaper option"]) assert.equal(wantsSmaller(text), true, text);
  assert.equal(wantsBigger("ok"), false);
  assert.equal(wantsSmaller("ok"), false);
});

test("3.1 Premium: the row's own price (inside the row, above Basic) and its list; none without a Premium price", () => {
  const premium = WITH_PREMIUM.rows.find((entry) => entry.id === "web_business");
  assert.equal(premiumOf(premium), 25000);
  assert.deepEqual(premiumIncludesOf(premium), ["Up to 12 pages", "Blog", "SEO setup"]);
  assert.equal(premiumOf(row("web_business")), null, "the default table has no Premium prices yet");
  assert.equal(premiumOf({ ...row("web_business"), premium: 90000 }), null, "outside the row");
  const offer = biggerOffer({ quote: { row: premium, amount: 23000 } });
  assert.equal(offer.amount, 25000);
  assert.equal(offer.scope, "premium");
  assert.equal(biggerOffer({ quote: { row: premium, amount: 25000 } }), null, "never the same price again");
  assert.equal(biggerOffer({ quote: { row: row("web_business"), amount: 23000 } }), null);
});

// ------------------------------------------------------------------ 2.3 pure: several services in one message
test("2.3 several services: every service found in order, with its own words; a shared total is split by the usual prices", () => {
  const asked = servicesAskedFor("Website, Instagram and a logo, total budget 20k", SERVICES);
  assert.deepEqual(asked.map((entry) => entry.service.id), ["website_uiux", "social_media_marketing_organic", "branding"]);
  assert.deepEqual(asked.map((entry) => entry.seed), ["Website", "Instagram", "A logo"]);
  assert.ok(asked.every((entry) => entry.total === 20000));
  const shares = serviceBudgets(asked, [20000, 24000, 6000]);
  assert.deepEqual(shares.map((entry) => entry.budget), [8000, 9500, 2000]);
  assert.ok(shares.every((entry) => entry.shared));
  assert.ok(shares.reduce((sum, entry) => sum + entry.budget, 0) <= 20000, "never more than the total");

  // The business goes with every service; what they already have is no request ("SEO for my website").
  const bakery = servicesAskedFor("I need a website for my bakery, Instagram management and a logo", SERVICES);
  assert.deepEqual(bakery.map((entry) => entry.seed), ["I need a website for my bakery", "Instagram management for my bakery", "A logo for my bakery"]);
  // An amount written for each service is its own; one amount at the end of the list is the total.
  assert.deepEqual(serviceBudgets(servicesAskedFor("website for 30000 and a logo for 3000", SERVICES), [23000, 6000]).map((entry) => entry.budget), [30000, 3000]);
  const trailing = serviceBudgets(servicesAskedFor("website and logo in 20k", SERVICES), [23000, 6000]);
  assert.ok(trailing.every((entry) => entry.shared && entry.budget < 20000));
  // One service (with features) stays one service.
  for (const text of ["website with an instagram feed and a contact form", "posts and reels for Instagram", "a website for my cafe with menu and WhatsApp order", "3D website for 30000"]) {
    assert.deepEqual(servicesAskedFor(text, SERVICES), [], text);
  }
  assert.deepEqual(splitBudget(20000, [0, 0]), [10000, 10000]);
  assert.equal(isNextServiceText("next"), true);
  assert.equal(isNextServiceText("yes, next one"), true);
  assert.equal(isNextServiceText("next week"), false);
});

// ------------------------------------------------------------------ 2.3 the chat
test("2.3 chat: 'Website, Instagram and a logo, total budget 20k' → three prices one by one, each with its share and its own Accept", async () => {
  const run = setup();
  const first = await run.say("Website, Instagram and a logo, total budget 20k");
  assert.match(allText(first), /You asked for 3 services: Website Development, Social Media Marketing, Branding Kit\. We'll price them one by one/);
  assert.match(allText(first), /Your total budget of ₹20,000 is shared between them/);
  assert.match(allText(first), /Website Development\*?\. Describe what you need/, "the website's questions first");
  let session = await run.session();
  assert.deepEqual(session.state.serviceQueue.items.map((item) => item.id), ["social_media_marketing_organic", "branding"], "the others are kept");

  await run.say("A website for my bakery with a menu and contact page");
  const price = await run.say("", "wa_tl:t2");
  const card = acceptOf(price);
  const amount = Number(idsOf(card)[0].split(":")[1]);
  assert.ok(amount < 20000, `never the whole total for one service (₹${amount})`);
  assert.match(allText(price), /Your total budget of ₹20,000 is for all 3 services\. About ₹[\d,]+ of it is for this one\./);
  assert.match(allText(price), /After this: Social Media Marketing, Branding Kit, each with its own price\./);
  assert.doesNotMatch(allText(price), /Posts and reels|Logo\*/, "only the website is priced here");

  const accepted = await run.say("", idsOf(card)[0]);
  assert.deepEqual(run.salesFlow.starts.map((start) => start.amount), [amount], "the website's own pay link");
  const offer = withButton(accepted, "wa_nextsvc:");
  assert.match(bodyOf(offer), /Next: \*Social Media Marketing\*\. Shall I work out its price now\?/);
  assert.deepEqual(idsOf(offer), ["wa_nextsvc:go", "wa_nextsvc:later"]);
  assert.equal(accepted.indexOf(offer), accepted.length - 1, "after the pay link");

  // [Not now] keeps it; "next" any time prices it.
  const later = await run.say("", "wa_nextsvc:later");
  assert.match(allText(later), /Type \*next\* any time and I'll price \*Social Media Marketing\*/);
  const social = await run.say("next");
  assert.match(allText(social), /Social Media Marketing\*?\. Describe what you need/);
  await run.say("Posts and reels for my bakery Instagram page");
  const socialPrice = await run.say("", "wa_tl:t2");
  assert.match(allText(socialPrice), /Posts and reels/);
  assert.match(allText(socialPrice), /About ₹9,000 of it is for this one\./);
  assert.match(allText(socialPrice), /After this: Branding Kit/);
  await run.say("", idsOf(acceptOf(socialPrice))[0]);

  // The last one: "yes" right after the offer works too; no "After this" line and no further offer.
  const logo = await run.say("yes");
  assert.match(allText(logo), /Branding Kit\*?\. Describe what you need/);
  await run.say("A simple logo for my bakery");
  const logoPrice = await run.say("", "wa_tl:t1");
  assert.match(allText(logoPrice), /\*Logo\*\nYour price: \*₹3,000\*/);
  assert.doesNotMatch(allText(logoPrice), /After this:/);
  const done = await run.say("accept");
  assert.equal(withButton(done, "wa_nextsvc:"), undefined);
  assert.deepEqual(run.salesFlow.starts.map((start) => start.serviceName), ["Website Development", "Social Media Marketing", "Branding Kit"]);
  assert.equal(run.platform.box.created.length, 3, "three proposals, one per service");
  assert.ok(!run.platform.box.created[0].draft.description?.includes("Instagram"), "the website's proposal is only the website");
  session = await run.session();
  assert.equal(session.state.serviceQueue, undefined, "nothing left to price");
  console.log(`\n--- 2.3 several services ---\n${run.transcript.join("\n")}\n`);
});

test("2.3 chat with the AI questions: the AI is told it is only the first service and the total is shared; 'within your budget' is never sent", async () => {
  const llm = scriptedLlm([{ answers: { __budget: "20k" }, reply: "Sure, we can do all three within your budget! What pages do you need?", done: false }]);
  const run = setup({ llm, aiQuestions: true });
  const out = await run.say("Website, Instagram and a logo for my bakery, total budget 20k");
  const system = llm.calls[0].messages[0].content;
  assert.match(system, /This project is only Website Development\. The client also asked for Social Media Marketing, Branding Kit/);
  assert.match(system, /Their total budget of ₹20,000 is for all 3 services .*never record the total/);
  assert.match(system, /Budget words \(locked\)/);
  assert.match(allText(out), /What pages do you need\?/);
  assert.doesNotMatch(allText(out), /within your budget|all three/);
  const { draft } = await run.session();
  assert.equal(draft.budget, 20000, "the AI recorded the total");
  assert.equal(draft.budgetShare.total, 20000);
  assert.ok(draft.budgetShare.share < 20000, "…but the price uses this service's share");
});

// ------------------------------------------------------------------ 2.4 the chat
test("2.4 chat: '3D website for 30000' is read as the budget: the price fits it (never ₹67,000)", async () => {
  const run = setup();
  await run.say("3D website for 30000");
  const price = await run.say("", "wa_tl:t2");
  const amount = Number(idsOf(acceptOf(price))[0].split(":")[1]);
  assert.ok(amount <= 30000, `₹${amount}`);
  assert.match(allText(price), /To fit your budget of ₹30,000, this is a smaller version of the work\./);
});

test("2.4 chat: a smaller scope and budget the client agreed in the AI chat drive the row and the price; 'we can work with that' is never sent", async () => {
  const llm = scriptedLlm([
    { answers: {}, reply: "Great! How many products will you sell?", done: false },
    { answers: {}, reply: "We can work with that! When do you need it?", asking: "__timeline", done: false },
    { answers: { __timeline: "2 weeks" }, reply: "Thanks!", done: true },
  ]);
  const run = setup({ llm, aiQuestions: true });
  await run.say("I want an online store for my clothes brand");
  const reply = await run.say("ok forget the store, just a one page site for 5000");
  assert.match(allText(reply), /When do you need it\?/);
  assert.doesNotMatch(allText(reply), /work with that/i);
  const price = await run.say("2 weeks");
  assert.match(allText(price), /\*Landing page or 1 page site\*\nYour price: \*₹5,000\* \+ 18% GST/, "the agreed one page site at the agreed ₹5,000, never ₹15,000 for a store");
  assert.deepEqual(idsOf(acceptOf(price))[0], "wa_accept:5000");
});

test("2.4 chat: a budget below every price is said honestly with the closest price and Talk to a human", async () => {
  const run = setup();
  await run.say("I need a website for my cafe, budget 3000");
  const price = await run.say("", "wa_tl:t2");
  assert.match(allText(price), /Your budget of ₹3,000 is a little below what this work costs\. Our lowest price for it is ₹5,000\./);
  assert.deepEqual(idsOf(acceptOf(price)), ["wa_accept:5000", "wa_new", "wa_human"]);
});

// ------------------------------------------------------------------ 2.5 the chat
test("2.5 chat: 'can you do it for 10000, and do I get my money back?' after the price → the refund words and the smaller start with Accept, never the menu", async () => {
  const run = setup();
  await run.say("I need a website for my cafe with a menu and online orders");
  const price = await run.say("", "wa_tl:t2");
  assert.deepEqual(idsOf(acceptOf(price))[0], "wa_accept:23000");
  const out = await run.say("can you do it for 10000, and do I get my money back?");
  assert.equal(out.length, 1, "one message");
  const text = bodyOf(out[0]);
  assert.match(text, /If we can't assign an expert within 48 hours, you get a full refund\./);
  assert.match(text, /our Refund Policy applies: https:\/\/catalance\.test\/refund-policy/);
  assert.doesNotMatch(text, /money[- ]back guarantee|refund anytime/i, "only what is allowed today");
  assert.match(text, /We can't do this work for ₹10,000\./);
  assert.match(text, /A smaller start that costs less: \*Business website \(basic\)\* for \*₹12,000\*/);
  assert.deepEqual(idsOf(out[0]), ["wa_accept:12000", "wa_accept:23000", "wa_human"]);
  assert.doesNotMatch(allText(out), /Start a project|My projects/, "never the main menu");
  // "basic one please" shows the smaller start again (never "already our best price" next to a cheaper Accept).
  const basic = await run.say("basic one please");
  assert.match(bodyOf(basic[0]), /A smaller start that costs less/);
  const taken = await run.say("", "wa_accept:12000");
  assert.match(allText(taken), /PAY LINK 12000/);
});

test("2.5 chat: a question at the price gets its answer, then the same price card with Accept again", async () => {
  const run = setup();
  await run.say("I need a website for my cafe with a menu and online orders");
  await run.say("", "wa_tl:t2");
  const refund = await run.say("do I get my money back if no expert is found?");
  assert.match(allText(refund), /within 48 hours, you get a full refund/);
  assert.match(allText(refund), /Your price: \*₹23,000\*/);
  assert.deepEqual(idsOf(acceptOf(refund))[0], "wa_accept:23000");
  // No AI: the team answers, the price and Accept stay.
  const other = await run.say("do you also give hosting?");
  assert.match(allText(other), /Our team can answer that/);
  assert.deepEqual(idsOf(acceptOf(other)), ["wa_accept:23000", "wa_new", "wa_human"]);
  assert.doesNotMatch(allText(other), /My projects/);
  const { draft } = await run.session();
  assert.equal(draft.waiting, "accept", "still waiting at Accept");
});

test("2.5 chat with the AI: the AI's answer to a question at the price, without budget promises, then the card", async () => {
  const llm = scriptedLlm([]);
  const run = setup({ llm });
  await run.say("I need a website for my cafe with a menu and online orders");
  await run.say("", "wa_tl:t2");
  const out = await run.say("do you also give hosting?");
  assert.match(allText(out), /Yes, we can set up hosting for you\./);
  assert.doesNotMatch(allText(out), /work with that/);
  assert.deepEqual(idsOf(acceptOf(out))[0], "wa_accept:23000");
});

// ------------------------------------------------------------------ 3.1 the chat
test("3.1 chat: 'premium please' → Premium with its price, its list and its own Accept; Accept carries ₹25,000 into the proposal and the pay link", async () => {
  const run = setup({ table: WITH_PREMIUM });
  await run.say("I need a website for my cafe with a menu and online orders");
  await run.say("", "wa_tl:t2");
  const out = await run.say("premium please");
  assert.match(bodyOf(out[0]), /\*Premium\*: ₹25,000 \+ 18% GST, with Up to 12 pages, Blog, SEO setup\./);
  assert.match(bodyOf(out[0]), /Or keep your current price of ₹23,000\./);
  assert.deepEqual(idsOf(out[0]), ["wa_accept:25000", "wa_accept:23000", "wa_human"]);
  await run.say("", "wa_accept:25000");
  assert.equal(run.salesFlow.starts[0].amount, 25000);
  assert.equal(run.salesFlow.starts[0].chosenOption, "recommended", "the Sales Bot's plan choice (it reads the amount)");
  const created = run.platform.box.created[0];
  assert.equal(created.draft.budget, 25000);
  assert.match(created.markdown, /### ₹25,000 \+ 18% GST/);
  assert.match(created.markdown, /- Up to 12 pages/);
  const { draft } = await run.session();
  assert.equal(draft.quote.scope, "premium");
});

test("3.1 chat: a row without Premium → a manager prepares the bigger version (Talk to a human), the current Accept stays; moving down offers Basic", async () => {
  const run = setup();
  await run.say("I need a website for my cafe with a menu and online orders");
  await run.say("", "wa_tl:t2");
  const bigger = await run.say("I want the best version with more features");
  assert.match(bodyOf(bigger[0]), /A bigger version of this work is planned by our manager\. Tap \*Talk to a human\*/);
  assert.deepEqual(idsOf(bigger[0]), ["wa_human", "wa_accept:23000"]);
  const smaller = await run.say("the cheaper option please");
  assert.match(bodyOf(smaller[0]), /\*Business website \(basic\)\* for \*₹12,000\*/);
  assert.deepEqual(idsOf(smaller[0])[0], "wa_accept:12000");
});
