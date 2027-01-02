// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.9): follow-ups when a lead has more
// than one quote. Each follow-up names the title and price of ONE quote (the lead's proposal: its project and
// its open link's price; before a proposal, the Bot Control chat's price card), never mixes two quotes, and
// stops once that quote is paid or cancelled (after the payment the next step's follow-ups go on, without it).
// Fake prisma over the memory lead store, fixed clock, fake sendToLead. Phone numbers are made up.
// Run from backend/: node --test src/modules/whatsapp-agent/sales/__tests__/round8-followups.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createSalesScheduler, followUpQuoteLine, quoteOfLead, quoteStateOf, stopsForQuote } from "../followups.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createTexts } from "../../brain/messages.js";

const IST = (iso) => new Date(`${iso}+05:30`);
const yieldTick = () => new Promise((resolve) => setImmediate(resolve));
const bodyOf = (message) => message.interactive?.body?.text || message.text?.body || "";

const makePrisma = (store, { projects = {}, prepayments = [], sessions = {} } = {}) => {
  const leads = store._leads;
  const matches = (lead, where) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("lte" in cond && !(lead[key] && new Date(lead[key]) <= cond.lte)) return false;
        if ("notIn" in cond && cond.notIn.includes(lead[key])) return false;
        if ("in" in cond && !cond.in.includes(lead[key])) return false;
        return true;
      }
      if (cond instanceof Date || lead[key] instanceof Date) return lead[key] != null && cond != null && new Date(lead[key]).getTime() === new Date(cond).getTime();
      return lead[key] === cond || (lead[key] == null && cond == null);
    });
  return {
    whatsAppLead: {
      findMany: async ({ where, take = 50 }) => {
        await yieldTick();
        return [...leads.values()].filter((l) => matches(l, where)).slice(0, take).map((l) => structuredClone(l));
      },
      updateMany: async ({ where, data }) => {
        await yieldTick();
        let count = 0;
        for (const lead of leads.values()) {
          if (!matches(lead, where)) continue;
          Object.assign(lead, structuredClone(data), { updatedAt: new Date(new Date(lead.updatedAt).getTime() + 1) });
          count += 1;
        }
        return { count };
      },
    },
    proposal: { count: async () => 0, findMany: async () => [] },
    project: { findUnique: async ({ where }) => (where.id in projects ? projects[where.id] : { id: where.id, title: null, status: "OPEN", spent: 0 }) },
    whatsAppPrepayment: {
      findFirst: async ({ where }) => prepayments.find((p) => p.projectId === where.projectId && p.status === where.status) || null,
      // Newest first, as the real query orders them.
      findMany: async ({ where }) => prepayments.filter((p) => p.projectId === where.projectId).map((p) => ({ status: p.status, notes: p.notes || null })),
    },
    whatsAppAgentSession: {
      findUnique: async ({ where }) => (sessions[where.phone] ? { stateJson: sessions[where.phone].state || {}, draft: sessions[where.phone].draft || null } : null),
    },
  };
};

const makeWorld = (options = {}) => {
  const clock = { t: IST("2027-01-02T12:00:00").getTime() };
  const store = createMemoryLeadStore({ now: () => clock.t });
  const sent = [];
  const sendToLead = async (lead, messages, { template } = {}) => (sent.push({ leadId: lead.id, messages, template }), { sent: true, via: "session" });
  const payments = { latestForProject: async () => null, requestRefund: async () => null, recheck: async (id) => ({ status: (options.prepayments || []).find((p) => p.id === id)?.status || "CREATED" }) };
  const scheduler = createSalesScheduler({
    prisma: makePrisma(store, options),
    leadStore: store,
    settings: null,
    sendToLead,
    experts: { top: async () => [], sendRequests: async () => ({ sent: [], skipped: [] }) },
    handoff: { alertTeam: async () => {} },
    payments,
    now: () => clock.t,
    random: () => 0.5,
    logger: { error() {}, warn() {} },
  });
  return { store, sent, scheduler };
};

let phoneSeq = 0;
const nextPhone = () => `91970000${String((phoneSeq += 1)).padStart(4, "0")}`;
const seed = async (store, phone, patch = {}) => {
  const lead = await store.ensure(phone, { displayName: "Test" });
  return store.update(lead.id, {
    language: "en",
    brief: { services: ["website"], business: "clinic" },
    followUpStage: "sequence",
    followUpCount: 0,
    nextFollowUpAt: IST("2027-01-02T11:00:00"),
    ...patch,
  });
};
const stoppedEvents = async (store, leadId) => store.listEvents(leadId, { type: "followup_stopped" });
const dataOf = (event) => event.data ?? event.payload ?? {};

// ------------------------------------------------------------------ pure
test("quoteStateOf: money in on a link or a started project → paid; a deleted project or a voided link → cancelled; else open", () => {
  assert.equal(quoteStateOf({ project: { status: "OPEN", spent: 0 }, links: [{ status: "CREATED" }] }), "open");
  for (const status of ["PAID", "APPLIED", "REFUND_PENDING", "REFUNDED", "MISMATCH"]) assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status }] }), "paid", status);
  assert.equal(quoteStateOf({ project: { status: "OPEN", spent: 5000 }, links: [] }), "paid");
  assert.equal(quoteStateOf({ project: { status: "IN_PROGRESS" } }), "paid");
  assert.equal(quoteStateOf({ project: null }), "cancelled", "the project is gone");
  assert.equal(quoteStateOf({ project: undefined }), "open", "not known: never a reason to stop");
  assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status: "VOID" }, { status: "CREATED" }] }), "cancelled", "the newest link was voided");
  assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status: "CANCELLED", notes: { cancelledByAdmin: true } }] }), "cancelled");
  assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status: "CANCELLED" }] }), "open", "a link replaced by a newer one is not a cancelled quote");
  assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status: "EXPIRED" }] }), "open");
  assert.equal(quoteStateOf({ project: { status: "OPEN" }, links: [{ status: "CREATED" }, { status: "PAID" }] }), "paid", "money in on any link of the quote");
});

test("stopsForQuote: cancelled always; paid only while the follow-up is about paying (up to the proposal)", () => {
  for (const stage of ["options", "name", "proposal"]) assert.equal(stopsForQuote(stage, "paid"), true, stage);
  for (const stage of ["paid", "experts", "accepted"]) assert.equal(stopsForQuote(stage, "paid"), false, stage);
  assert.equal(stopsForQuote("experts", "cancelled"), true);
  assert.equal(stopsForQuote("proposal", "open"), false);
});

test("quoteOfLead: the proposal's project title and its link's price; an offer for another project is never used", () => {
  const lead = { projectId: "proj_b", amount: 30000, brief: {} };
  assert.deepEqual(quoteOfLead({ lead, project: { title: "Website for Smile Studio Dental" }, link: { clientPrice: 25000 } }), { title: "Website for Smile Studio Dental", amount: 25000, unit: "one_time", projectId: "proj_b" });
  assert.equal(quoteOfLead({ lead, project: { title: "Website for Smile Studio Dental" } }).amount, 30000, "no open link: the lead's price");
  const oldOffer = { state: { offer: { projectId: "proj_a", plan: { amount: 9000, unit: "one_time" } } }, draft: { title: "Logo for Brew Point" } };
  assert.deepEqual(quoteOfLead({ lead: { projectId: "proj_b", brief: {} }, project: { title: null }, session: oldOffer }), null, "the older quote's price or title never");
  assert.equal(quoteOfLead({ lead, project: { title: null }, session: oldOffer }).title, "", "no title from another quote");
  const sameOffer = { state: { offer: { projectId: "proj_b", plan: { amount: 12000, unit: "month" } } }, draft: { title: "SEO for Smile Studio Dental" } };
  assert.deepEqual(quoteOfLead({ lead: { projectId: "proj_b", brief: {} }, project: { title: null }, session: sameOffer }), { title: "SEO for Smile Studio Dental", amount: 12000, unit: "month", projectId: "proj_b" });
});

test("quoteOfLead: before a proposal, a Bot Control lead's price card; not while the chat is on another service", () => {
  const lead = { projectId: null, brief: { origin: "bot_control", serviceTitle: "Web Development" } };
  const session = { state: {}, draft: { serviceName: "Web Development", quote: { amount: 23000, unit: "one_time", title: "Web Development for Smile Studio Dental" } } };
  assert.deepEqual(quoteOfLead({ lead, session }), { title: "Web Development for Smile Studio Dental", amount: 23000, unit: "one_time", projectId: null });
  assert.equal(quoteOfLead({ lead, session: { state: {}, draft: { ...session.draft, serviceName: "Logo Design" } } }), null);
  assert.equal(quoteOfLead({ lead: { projectId: null, brief: {} }, session }), null, "a Sales Bot lead without a proposal has no quote yet");
});

test("followUpQuoteLine: title and price in the chat's language; nothing without a title", () => {
  const quote = { title: "Website for Smile Studio Dental", amount: 25000, unit: "one_time" };
  assert.equal(followUpQuoteLine(createTexts({}, "en"), "en", quote), "Your quote: Website for Smile Studio Dental, ₹25,000 + GST.");
  assert.equal(followUpQuoteLine(createTexts({}, "hinglish"), "hinglish", quote), "Aapka quote: Website for Smile Studio Dental, ₹25,000 + GST.");
  assert.equal(followUpQuoteLine(createTexts({}, "hi"), "hi", quote), "आपका कोटेशन: Website for Smile Studio Dental, ₹25,000 + GST।");
  assert.equal(followUpQuoteLine(createTexts({}, "en"), "en", { ...quote, amount: 13000, unit: "month" }), "Your quote: Website for Smile Studio Dental, ₹13,000 a month + GST.");
  assert.equal(followUpQuoteLine(createTexts({}, "en"), "en", { ...quote, title: "" }), "", "never guessed from the service");
  assert.equal(followUpQuoteLine(createTexts({}, "en"), "en", null), "");
  // The team's own words (Messages → sales.followup_quote).
  assert.equal(followUpQuoteLine(createTexts({ "sales.followup_quote": "About {title} ({price})" }, "en"), "en", quote), "About Website for Smile Studio Dental (₹25,000)");
});

// ------------------------------------------------------------------ the scheduler
test("tick: the follow-up names its quote's title and price; the pay button is the same quote's link", async () => {
  const phone = nextPhone();
  const w = makeWorld({
    projects: { proj_21: { id: "proj_21", title: "Website for Smile Studio Dental", status: "OPEN", spent: 0 } },
    prepayments: [{ id: "pp_21", projectId: "proj_21", status: "CREATED", shortUrl: "https://rzp.io/l/pp_21", totalAmount: 5900, clientPrice: 25000 }],
  });
  await seed(w.store, phone, { stage: "proposal", projectId: "proj_21", amount: 25000 });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  const message = w.sent[0].messages[0];
  assert.match(bodyOf(message), /\n\nYour quote: Website for Smile Studio Dental, ₹25,000 \+ GST\.$/);
  assert.equal(message.interactive.action.parameters.url, "https://rzp.io/l/pp_21");
  assert.match(w.sent[0].template.message, /Your quote: Website for Smile Studio Dental/, "the template text names it too");
});

test("tick: two quotes → the follow-up is about the lead's current proposal only (never the older quote's title or price)", async () => {
  const phone = nextPhone();
  const w = makeWorld({
    projects: { proj_b: { id: "proj_b", title: "SEO for Smile Studio Dental", status: "OPEN", spent: 0 } },
    prepayments: [{ id: "pp_b", projectId: "proj_b", status: "CREATED", shortUrl: "https://rzp.io/l/pp_b", totalAmount: 2360, clientPrice: 10000 }],
    // The chat still holds the first quote's offer (a logo, ₹9,000).
    sessions: { [phone]: { state: { offer: { projectId: "proj_a", plan: { amount: 9000 } } }, draft: { title: "Logo for Smile Studio Dental" } } },
  });
  await seed(w.store, phone, { stage: "proposal", projectId: "proj_b", amount: 10000 });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  const body = bodyOf(w.sent[0].messages[0]);
  assert.match(body, /Your quote: SEO for Smile Studio Dental, ₹10,000 \+ GST\./);
  assert.doesNotMatch(body, /Logo|9,000/);
});

test("tick: a paid quote gets no more follow-ups (link paid, or money on the project); the stop is logged", async () => {
  const paidLink = nextPhone();
  const spent = nextPhone();
  const w = makeWorld({
    projects: { proj_p2: { id: "proj_p2", title: "Website for Brew Point", status: "OPEN", spent: 5900 } },
    prepayments: [{ id: "pp_p1", projectId: "proj_p1", status: "PAID", shortUrl: "https://rzp.io/l/pp_p1", totalAmount: 5900, clientPrice: 25000 }],
  });
  const a = await seed(w.store, paidLink, { stage: "proposal", projectId: "proj_p1", amount: 25000 });
  const b = await seed(w.store, spent, { stage: "proposal", projectId: "proj_p2", amount: 25000 });
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 0);
  for (const lead of [a, b]) {
    const [event] = await stoppedEvents(w.store, lead.id);
    assert.equal(dataOf(event).reason, "quote_paid");
    assert.equal((await w.store.getById(lead.id)).nextFollowUpAt, null, "nothing planned");
  }
});

test("tick: a cancelled quote (project deleted, or its newest link voided) gets no more follow-ups", async () => {
  const gone = nextPhone();
  const voided = nextPhone();
  const w = makeWorld({
    projects: { proj_gone: null, proj_void: { id: "proj_void", title: "Website for Brew Point", status: "OPEN", spent: 0 } },
    prepayments: [{ id: "pp_v", projectId: "proj_void", status: "VOID", shortUrl: "https://rzp.io/l/pp_v", totalAmount: 5900 }],
  });
  const a = await seed(w.store, gone, { stage: "proposal", projectId: "proj_gone", amount: 25000 });
  const b = await seed(w.store, voided, { stage: "proposal", projectId: "proj_void", amount: 25000 });
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 0);
  for (const lead of [a, b]) assert.equal(dataOf((await stoppedEvents(w.store, lead.id))[0]).reason, "quote_cancelled");
});

test("tick: after the payment (experts step) the follow-up still goes, without the quote line", async () => {
  const phone = nextPhone();
  const w = makeWorld({
    projects: { proj_e: { id: "proj_e", title: "Website for Brew Point", status: "OPEN", spent: 5900 } },
    prepayments: [{ id: "pp_e", projectId: "proj_e", status: "PAID", shortUrl: "https://rzp.io/l/pp_e", totalAmount: 5900 }],
  });
  const lead = await seed(w.store, phone, { stage: "experts", projectId: "proj_e", amount: 25000 });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.doesNotMatch(bodyOf(w.sent[0].messages[0]), /Your quote/);
  assert.equal((await stoppedEvents(w.store, lead.id)).length, 0);
});

test("tick: a Bot Control lead before its proposal → the price card's title and price", async () => {
  const phone = nextPhone();
  const w = makeWorld({
    sessions: { [phone]: { state: { lang: "hinglish" }, draft: { serviceName: "Web Development", quote: { amount: 23000, unit: "one_time", title: "Web Development for Smile Studio Dental" } } } },
  });
  await seed(w.store, phone, { stage: "options", projectId: null, brief: { origin: "bot_control", services: ["website"], serviceTitle: "Web Development" } });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.match(bodyOf(w.sent[0].messages[0]), /\n\nAapka quote: Web Development for Smile Studio Dental, ₹23,000 \+ GST\.$/, "in the chat's language");
});

test("tick: no title known → the follow-up goes as before (no quote line, never the service as a title)", async () => {
  const phone = nextPhone();
  const w = makeWorld({ projects: { proj_n: { id: "proj_n", title: null, status: "OPEN", spent: 0 } } });
  await seed(w.store, phone, { stage: "proposal", projectId: "proj_n", amount: 23000 });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.doesNotMatch(bodyOf(w.sent[0].messages[0]), /Your quote/);
});

// round 8 (lead): a project billed without GST (export of services) never reads "+ GST" in a follow-up.
test("follow-up quote line: no GST for an export project, in the chat's language", async () => {
  const { followUpQuoteLine } = await import("../followups.js");
  const quote = { title: "Website for Desert Spice", amount: 23000, unit: "one_time" };
  assert.match(followUpQuoteLine(null, "en", quote), /₹23,000 \+ GST\.$/);
  assert.equal(followUpQuoteLine(null, "en", { ...quote, noGst: true }), "Your quote: Website for Desert Spice, ₹23,000 (no GST: export of services).");
  assert.doesNotMatch(followUpQuoteLine(null, "hi", { ...quote, noGst: true }), /\+\s*GST/);
});
