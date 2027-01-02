// Part E: follow-ups, "I'm busy" reminder exactly once, 24 h still_finding + next matches + team alert once,
// 48 h refund once. Round 4 (B2, doc 1.12): one sequence of 3 follow-ups per lead for its life (6 / 42 / 84 h
// from the quiet moment by default), quiet hours 21:00–9:00 IST, a reply cancels the pending one (the next
// step is planned from the new quiet moment, never restarting), "later" / STOP stop them, the payment link
// step gets the same 3 with the pay button, the chat's own language; follow-ups planned before the change
// finish under the older rule.
// Fake prisma over the memory lead store, fixed clock, fake sendToLead/experts/handoff/payments.
import test from "node:test";
import assert from "node:assert/strict";
import { createSalesScheduler, outOfQuietHours } from "../followups.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { loadAnswers } from "../handoff.js";

const HOUR = 3600 * 1000;
const IST = (iso) => new Date(`${iso}+05:30`);
const yieldTick = () => new Promise((resolve) => setImmediate(resolve));

const makeClock = (iso) => {
  let t = IST(iso).getTime();
  return { now: () => t, set: (value) => (t = IST(value).getTime()), advance: (ms) => (t += ms) };
};

const makePrisma = (store, { proposals = [], prepayments = [], sessions = {} } = {}) => {
  const leads = store._leads;
  const same = (a, b) => (a == null || b == null ? a == null && b == null : a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : a === b);
  const matches = (lead, where) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("lte" in cond && !(lead[key] && new Date(lead[key]) <= cond.lte)) return false;
        if ("gte" in cond && !(lead[key] && new Date(lead[key]) >= cond.gte)) return false;
        if ("gt" in cond && !(lead[key] && new Date(lead[key]) > cond.gt)) return false; // round 4 (C2)
        if ("notIn" in cond && cond.notIn.includes(lead[key])) return false;
        if ("in" in cond && !cond.in.includes(lead[key])) return false;
        return true;
      }
      return same(lead[key], cond);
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
    proposal: {
      count: async ({ where }) => proposals.filter((p) => p.projectId === where.projectId && where.status.in.includes(p.status)).length,
      findMany: async ({ where }) => proposals.filter((p) => p.projectId === where.projectId).map((p) => ({ freelancerId: p.freelancerId })),
    },
    project: { findUnique: async () => ({ ownerId: "client_1" }) },
    whatsAppPrepayment: {
      findFirst: async ({ where }) => prepayments.find((p) => p.projectId === where.projectId && p.status === where.status) || null,
    },
    whatsAppAgentSession: {
      findUnique: async ({ where }) => (sessions[where.phone] ? { stateJson: sessions[where.phone] } : null),
    },
  };
};

const makeWorld = ({ clockAt = "2026-12-23T12:00:00", proposals = [], prepayment = { id: "pp_1", status: "PAID" }, prepayments = [], sessions = {} } = {}) => {
  const clock = makeClock(clockAt);
  const store = createMemoryLeadStore({ now: clock.now });
  const prisma = makePrisma(store, { proposals, prepayments, sessions });
  const sent = [];
  const sendToLead = async (lead, messages, { template } = {}) => {
    const fresh = store._leads.get(lead.id);
    const within = fresh.lastInboundAt && clock.now() - new Date(fresh.lastInboundAt).getTime() < 24 * HOUR;
    const via = within ? "session" : "template";
    sent.push({ leadId: lead.id, via, messages, template });
    return { sent: true, via };
  };
  const calls = { top: [], sendRequests: [], alertTeam: [], refunds: [] };
  const experts = {
    top: async (input) => (calls.top.push(input), [{ freelancerId: "exp_8" }, { freelancerId: "exp_9" }]),
    sendRequests: async (input) => (calls.sendRequests.push(input), { sent: [{ freelancerId: "exp_8", proposalId: "prop_8" }], skipped: [{ freelancerId: "exp_9", reason: "limit_reached" }] }),
  };
  const handoff = { alertTeam: async (input) => calls.alertTeam.push(input) };
  const payments = {
    latestForProject: async () => prepayment,
    requestRefund: async (input) => (calls.refunds.push(input), { ...prepayment, status: "REFUND_PENDING" }),
    recheck: async (id) => ({ status: prepayments.find((p) => p.id === id)?.status || "CREATED" }),
  };
  const make = () =>
    createSalesScheduler({ prisma, leadStore: store, settings: null, sendToLead, experts, handoff, payments, now: clock.now, random: () => 0.5, logger: { error() {}, warn() {} } });
  return { clock, store, prisma, sent, calls, scheduler: make(), make };
};

let phoneSeq = 0;
const seed = async (store, patch = {}) => {
  phoneSeq += 1;
  const lead = await store.ensure(`91980000${String(phoneSeq).padStart(4, "0")}`, { displayName: "Priya" });
  return store.update(lead.id, { language: "en", brief: { services: ["website"], business: "restaurant" }, ...patch });
};
const bodyOf = (message) => message.interactive?.body?.text || message.text?.body || "";
const english = async () => (await loadAnswers()) === null;

const FOLLOWUP_EN = [
  "Hi! Your website plan is ready. Shall we start your project? Tap below to continue.",
  "Hi! Just checking in about your website. Your plan is saved, and we can start your project whenever you're ready.",
  "Hi! One last note about your website: your plan is still saved. Tap below to start your project, or reply here with any question.",
];
const buttonsOf = (message) => (message.interactive?.action?.buttons || []).map((b) => b.reply.id);

test("planFollowUp: one sequence per lead (6 / 42 / 84 h from the quiet moment), quiet hours move it to 9:00+, 3 for life", async () => {
  const w = makeWorld();
  const at = IST("2026-12-23T12:00:00").getTime();
  const plan = w.scheduler.planFollowUp({ stage: "options", followUpStage: null, followUpCount: 0 }, { now: at });
  assert.deepEqual(plan, { followUpStage: "sequence", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T18:00:00") });

  const evening = w.scheduler.planFollowUp({ stage: "options" }, { now: IST("2026-12-23T18:00:00").getTime() });
  assert.deepEqual(evening.nextFollowUpAt, IST("2026-12-24T09:15:00"), "00:00 is quiet → next morning 9:00 + jitter");

  const second = w.scheduler.planFollowUp({ stage: "options", followUpStage: "sequence", followUpCount: 1 }, { now: at });
  assert.deepEqual(second.nextFollowUpAt, outOfQuietHours(at + 42 * HOUR, () => 0.5), "follow-up 2 at 42 h");
  const third = w.scheduler.planFollowUp({ stage: "name", followUpStage: "sequence", followUpCount: 2 }, { now: at });
  assert.equal(third.followUpCount, 2, "a new stage never restarts the count");
  assert.deepEqual(third.nextFollowUpAt, outOfQuietHours(at + 84 * HOUR, () => 0.5), "follow-up 3 at 84 h");
  assert.equal(w.scheduler.planFollowUp({ stage: "options", followUpStage: "sequence", followUpCount: 3 }, { now: at }).nextFollowUpAt, null, "3 per lead for its life");

  // A lead still on the older rule joins the sequence with the follow-ups it got at this stage (none at a new stage).
  assert.equal(w.scheduler.planFollowUp({ stage: "options", followUpStage: "options", followUpCount: 1 }, { now: at }).followUpCount, 1);
  assert.equal(w.scheduler.planFollowUp({ stage: "name", followUpStage: "options", followUpCount: 2 }, { now: at }).followUpCount, 0);

  for (const stage of ["sent", "hired", "stopped"]) assert.equal(w.scheduler.planFollowUp({ stage }, { now: at }).nextFollowUpAt, null, stage);
  assert.equal(w.scheduler.planFollowUp({ stage: "options", followUpsStopped: true }, { now: at }).nextFollowUpAt, null, "'later' stops");
  assert.equal(w.scheduler.planFollowUp({ stage: "options", brief: { optOut: true } }, { now: at }).nextFollowUpAt, null, "STOP stops");
});

test("a reply cancels the pending one; the next step is planned from the new quiet moment (never restarts)", async () => {
  const w = makeWorld();
  const lead = { stage: "options", followUpStage: "sequence", followUpCount: 1, nextFollowUpAt: IST("2026-12-25T06:00:00") };
  const replan = w.scheduler.planFollowUp(lead, { now: IST("2026-12-23T12:50:00").getTime() });
  assert.equal(replan.followUpCount, 1);
  assert.deepEqual(replan.nextFollowUpAt, outOfQuietHours(IST("2026-12-23T12:50:00").getTime() + 42 * HOUR, () => 0.5));
});

test("tick: the 3 follow-ups of the sequence, each with its own text and template kind, then never a fourth", async () => {
  const w = makeWorld();
  const lead = await seed(w.store, { stage: "options", lastInboundAt: IST("2026-12-23T11:59:00"), lastOutboundAt: IST("2026-12-23T12:00:00"), projectId: null });
  await w.store.update(lead.id, w.scheduler.planFollowUp(await w.store.getById(lead.id), { now: w.clock.now() }));

  w.clock.set("2026-12-23T17:59:00");
  assert.equal((await w.scheduler.tick()).followUps, 0, "not due yet");
  w.clock.set("2026-12-23T18:01:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[0].via, "session");
  assert.deepEqual(buttonsOf(w.sent[0].messages[0]), ["ws_cont", "ws_talk"]);
  assert.equal(bodyOf(w.sent[0].messages[0]), FOLLOWUP_EN[0]);
  assert.equal(w.sent[0].template.kind, "followup_1");
  let saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpStage, "sequence");
  assert.equal(saved.followUpCount, 1);
  assert.deepEqual(saved.nextFollowUpAt, outOfQuietHours(IST("2026-12-23T18:01:00").getTime() + 36 * HOUR, () => 0.5), "42 h − 6 h later");

  w.clock.set("2026-12-25T09:20:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[1].via, "template", "outside the 24 h window");
  assert.equal(w.sent[1].template.kind, "followup_2");
  assert.equal(w.sent[1].template.fallbackKind, "quiet_price", "no pick for follow-up 2 → the older pick by stage");
  assert.ok(w.sent[1].template.title);
  assert.equal(w.sent[1].template.message, FOLLOWUP_EN[1]);
  saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpCount, 2);
  assert.deepEqual(saved.nextFollowUpAt, outOfQuietHours(IST("2026-12-25T09:20:00").getTime() + 42 * HOUR, () => 0.5), "84 h − 42 h later");

  w.clock.set("2026-12-27T09:40:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[2].template.kind, "followup_3");
  assert.equal(w.sent[2].template.message, FOLLOWUP_EN[2]);
  saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpCount, 3);
  assert.equal(saved.nextFollowUpAt, null);

  // A later bot turn plans again: nothing, the lead had its 3.
  await w.store.update(lead.id, w.scheduler.planFollowUp(saved, { now: w.clock.now() }));
  w.clock.set("2027-01-05T12:00:00");
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 3, "3 per lead");
  const events = await w.store.listEvents(lead.id, { type: "followup" });
  assert.deepEqual(events.map((event) => [event.data?.n ?? event.payload?.n, event.data?.rule ?? event.payload?.rule]).sort(), [[1, "sequence"], [2, "sequence"], [3, "sequence"]]);
});

test("tick: nothing between 21:00 and 9:00 IST; due follow-ups go after 9:00", async () => {
  const w = makeWorld({ clockAt: "2026-12-23T22:00:00" });
  await seed(w.store, { stage: "proposal", projectId: "proj_1", followUpStage: "sequence", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T20:30:00") });
  const quiet = await w.scheduler.tick();
  assert.equal(quiet.followUps, 0);
  assert.equal("paymentReminders" in quiet, false, "no separate payment reminder any more (round 4)");
  w.clock.set("2026-12-24T08:59:00");
  assert.equal((await w.scheduler.tick()).followUps, 0);
  w.clock.set("2026-12-24T09:05:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[0].template.link, "/client/proposal?projectId=proj_1&action=view");
});

test("tick: 'later' (followUpsStopped), STOP and a reply the flow has not answered stop the pending one", async () => {
  const w = makeWorld();
  const due = IST("2026-12-23T11:00:00");
  await seed(w.store, { stage: "options", followUpStage: "sequence", nextFollowUpAt: due, followUpsStopped: true });
  const stop = await seed(w.store, { stage: "options", followUpStage: "sequence", nextFollowUpAt: due, brief: { services: ["website"], optOut: true } });
  const replied = await seed(w.store, { stage: "options", followUpStage: "sequence", followUpCount: 1, nextFollowUpAt: due, lastOutboundAt: IST("2026-12-23T08:00:00"), lastInboundAt: IST("2026-12-23T10:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 0);
  assert.equal((await w.store.getById(stop.id)).followUpsStopped, true);
  const cancelled = await w.store.getById(replied.id);
  assert.equal(cancelled.nextFollowUpAt, null);
  assert.equal(cancelled.followUpCount, 1, "the count stays: after the bot's answer the next step is follow-up 2");
  assert.equal(w.scheduler.planFollowUp(cancelled, { now: w.clock.now() }).followUpCount, 1);
});

test("tick: a new stage keeps the lead's count (follow-up 2 at the payment step, with the pay button)", async () => {
  const w = makeWorld({ prepayments: [{ id: "pp_7", projectId: "proj_7", status: "CREATED", shortUrl: "https://rzp.io/l/pp_7", totalAmount: 5428 }] });
  const lead = await seed(w.store, { stage: "proposal", projectId: "proj_7", followUpStage: "sequence", followUpCount: 1, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  const message = w.sent[0].messages[0];
  assert.equal(message.interactive?.type, "cta_url");
  assert.equal(message.interactive.action.parameters.url, "https://rzp.io/l/pp_7");
  assert.match(message.interactive.action.parameters.display_text, /5,428/);
  assert.equal(bodyOf(message), FOLLOWUP_EN[1], "the follow-up's own words, no separate payment reminder");
  assert.equal(w.sent[0].template.kind, "followup_2");
  assert.equal((await w.store.getById(lead.id)).followUpCount, 2);
  const [event] = await w.store.listEvents(lead.id, { type: "followup" });
  assert.equal(event.data?.payLink ?? event.payload?.payLink, true);
});

// round 8 (B3, senior's 2 Jan list 3.9): a PAID link now stops the follow-ups (round8-followups.test.mjs);
// a gone (expired) link still gets the continue buttons.
test("tick: a gone (expired) link → the follow-up has the continue buttons, not a pay button", async () => {
  const w = makeWorld({ prepayments: [{ id: "pp_8", projectId: "proj_8", status: "EXPIRED", shortUrl: "https://rzp.io/l/pp_8", totalAmount: 5428 }] });
  await seed(w.store, { stage: "proposal", projectId: "proj_8", followUpStage: "sequence", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.notEqual(w.sent[0].messages[0].interactive?.type, "cta_url");
  assert.ok(buttonsOf(w.sent[0].messages[0]).length > 0);
});

test("tick: the follow-up is in the chat's locked language (the WhatsApp session), not the lead's older one", async () => {
  const phone = "919800009991";
  const w = makeWorld({ sessions: { [phone]: { lang: "hinglish" } } });
  const lead = await w.store.ensure(phone, { displayName: "Priya" });
  await w.store.update(lead.id, { language: "en", stage: "options", brief: { services: ["website"] }, followUpStage: "sequence", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  const body = bodyOf(w.sent[0].messages[0]);
  assert.match(body, /^Namaste! Aapka .+ plan ready hai\./);
  assert.doesNotMatch(body, /\{|undefined/);
  const [event] = await w.store.listEvents(lead.id, { type: "followup" });
  assert.equal(event.data?.language ?? event.payload?.language, "hinglish");
});

test("tick: a follow-up planned before the change finishes under the older rule; a new stage moves it to the sequence", async () => {
  const w = makeWorld();
  const older = await seed(w.store, { stage: "options", followUpStage: "options", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  const moved = await seed(w.store, { stage: "paid", followUpStage: "proposal", followUpCount: 2, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  let saved = await w.store.getById(older.id);
  assert.equal(saved.followUpStage, "options", "not rescheduled onto the new rule");
  assert.equal(saved.followUpCount, 1);
  assert.deepEqual(saved.nextFollowUpAt, outOfQuietHours(IST("2026-12-23T12:00:00").getTime() + 3.5 * 24 * HOUR, () => 0.5));
  const [event] = await w.store.listEvents(older.id, { type: "followup" });
  assert.equal(event.data?.rule ?? event.payload?.rule, "older");
  saved = await w.store.getById(moved.id);
  assert.equal(saved.followUpStage, "sequence");
  assert.equal(saved.followUpCount, 0);
  assert.deepEqual(saved.nextFollowUpAt, IST("2026-12-23T18:00:00"));
});

test("reminder: sent exactly once at the chosen time, even with two servers ticking at once", async () => {
  const w = makeWorld({ clockAt: "2026-12-23T18:00:00" });
  const lead = await seed(w.store, { stage: "options", remindAt: IST("2026-12-23T19:00:00") });
  assert.equal((await w.scheduler.tick()).reminders, 0);
  w.clock.set("2026-12-23T19:01:00");
  const other = w.make();
  const [a, b] = await Promise.all([w.scheduler.tick(), other.tick()]);
  assert.equal(a.reminders + b.reminders, 1);
  assert.equal(w.sent.length, 1);
  if (await english()) assert.match(bodyOf(w.sent[0].messages[0]), /remind you about your website/);
  assert.ok((await w.store.getById(lead.id)).remindSentAt);
  w.clock.set("2026-12-24T19:01:00");
  assert.equal((await w.scheduler.tick()).reminders, 0);
  assert.equal(w.sent.length, 1);
});

test("24 h without an acceptance: still_finding + next matches (excluding invited) + team alert, once", async () => {
  const w = makeWorld({ proposals: [{ projectId: "proj_1", freelancerId: "exp_1", status: "PENDING" }, { projectId: "proj_1", freelancerId: "exp_2", status: "PENDING" }] });
  const lead = await seed(w.store, { stage: "sent", projectId: "proj_1", userId: "client_1", amount: 18000, requestsSentAt: IST("2026-12-22T11:00:00") });
  const other = w.make();
  const [a, b] = await Promise.all([w.scheduler.tick(), other.tick()]);
  assert.equal(a.noAccept24 + b.noAccept24, 1);
  assert.equal(w.sent.length, 1);
  if (await english()) assert.equal(bodyOf(w.sent[0].messages[0]), "Still finding the best fit, I'll update you by tomorrow.");
  assert.deepEqual(w.calls.top, [{ projectId: "proj_1", service: "website", business: "restaurant", businessText: null, amount: 18000, limit: 4, excludeIds: ["exp_1", "exp_2"] }]); // round 4 (C2): "Experts in round 2" = 4
  assert.deepEqual(w.calls.sendRequests, [{ user: { id: "client_1" }, projectId: "proj_1", freelancerIds: ["exp_8", "exp_9"] }]);
  assert.equal(w.calls.alertTeam.length, 1);
  assert.match(w.calls.alertTeam[0].details, /Sent to 1 more expert.*limit_reached/);
  assert.ok((await w.store.getById(lead.id)).noAcceptNotifiedAt);
  w.clock.advance(HOUR);
  assert.equal((await w.scheduler.tick()).noAccept24, 0);
  assert.equal(w.calls.alertTeam.length, 1);
});

test("24 h rule skips projects where an expert already accepted", async () => {
  const w = makeWorld({ proposals: [{ projectId: "proj_1", freelancerId: "exp_1", status: "QUOTED" }] });
  await seed(w.store, { stage: "sent", projectId: "proj_1", requestsSentAt: IST("2026-12-22T11:00:00") });
  assert.equal((await w.scheduler.tick()).noAccept24, 0);
  assert.equal(w.sent.length, 0);
});

test("48 h without an acceptance: no_accept_refund + refund requested, once (two servers)", async () => {
  const w = makeWorld();
  const lead = await seed(w.store, { stage: "sent", projectId: "proj_1", requestsSentAt: IST("2026-12-21T11:00:00"), noAcceptNotifiedAt: IST("2026-12-22T11:00:00") });
  const other = w.make();
  const [a, b] = await Promise.all([w.scheduler.tick(), other.tick()]);
  assert.equal(a.noAccept48 + b.noAccept48, 1);
  assert.deepEqual(w.calls.refunds, [{ prepaymentId: "pp_1", reason: "No expert accepted within 48 hours" }]);
  assert.equal(w.sent.length, 1);
  if (await english()) assert.match(bodyOf(w.sent[0].messages[0]), /refunded in full/);
  assert.equal(w.calls.alertTeam.length, 1);
  assert.equal(await w.store.hasEvent(lead.id, "no_accept_refund"), true);
  w.clock.advance(5 * HOUR);
  assert.equal((await w.scheduler.tick()).noAccept48, 0);
  assert.equal(w.calls.refunds.length, 1);
  assert.equal(w.sent.length, 1);
});

test("48 h rule without a paid prepayment: no refund promise to the lead, team alerted", async () => {
  const w = makeWorld({ prepayment: null });
  await seed(w.store, { stage: "sent", projectId: "proj_1", requestsSentAt: IST("2026-12-21T11:00:00"), noAcceptNotifiedAt: IST("2026-12-22T11:00:00") });
  assert.equal((await w.scheduler.tick()).noAccept48, 1);
  assert.equal(w.sent.length, 0);
  assert.equal(w.calls.refunds.length, 0);
  assert.match(w.calls.alertTeam[0].details, /No paid WhatsApp prepayment/);
});

// round 5 (P3): AI PM Control → Rules → "The AI sends the requests itself when the client has not chosen
// after" (12 hours by default, 0 = only when the client taps).
const autoChooseWorld = ({ clockAt = "2026-12-24T12:00:00", hours = undefined, takenOver = () => false, proposals = [] } = {}) => {
  const w = makeWorld({ clockAt, proposals });
  const chosen = [];
  const scheduler = createSalesScheduler({
    prisma: w.prisma,
    leadStore: w.store,
    settings: null,
    sendToLead: async () => ({ sent: true, via: "session" }),
    experts: { top: async () => [], sendRequests: async () => ({ sent: [], skipped: [] }) },
    handoff: { alertTeam: async () => {} },
    payments: { latestForProject: async () => null, requestRefund: async () => null, recheck: async () => ({ status: "CREATED" }) },
    autoChoose: async (lead) => (chosen.push(lead.id), { done: true, count: 3 }),
    isTakenOver: async (phone) => takenOver(phone),
    getAiPmBrain: async () => ({ settings: hours === undefined ? {} : { autoChooseHours: hours } }),
    now: w.clock.now,
    random: () => 0.5,
    logger: { error() {}, warn() {} },
  });
  return { ...w, chosen, scheduler };
};
const offeredLead = (store, offeredAtIso, patch = {}) =>
  seed(store, { stage: "experts", projectId: `proj_ac_${phoneSeq + 1}`, brief: { services: ["website"], expertIds: ["fl_1", "fl_2", "fl_3"], autoChoose: { offeredAt: IST(offeredAtIso).toISOString() } }, ...patch });

test("the AI's choice: due leads only (12 hours by default), not when already done, never in quiet hours", async () => {
  const w = autoChooseWorld();
  const due = await offeredLead(w.store, "2026-12-23T23:30:00"); // 12.5 hours ago
  const early = await offeredLead(w.store, "2026-12-24T06:00:00"); // 6 hours ago
  const done = await offeredLead(w.store, "2026-12-23T20:00:00");
  await w.store.update(done.id, { brief: { ...done.brief, autoChoose: { ...done.brief.autoChoose, doneAt: IST("2026-12-24T09:00:00").toISOString(), how: "client_tap" } } });
  assert.equal((await w.scheduler.tick()).autoChoose, 1);
  assert.deepEqual(w.chosen, [due.id]);
  assert.ok(!w.chosen.includes(early.id));

  const quiet = autoChooseWorld({ clockAt: "2026-12-24T22:30:00" });
  await offeredLead(quiet.store, "2026-12-24T06:00:00");
  assert.equal((await quiet.scheduler.tick()).autoChoose, 0, "never between 9pm and 9am");
  assert.equal(quiet.chosen.length, 0);
});

test("the AI's choice: 0 hours waits for the tap; taken-over chats, STOP, requests sent or an expert accepting are skipped", async () => {
  const off = autoChooseWorld({ hours: 0 });
  await offeredLead(off.store, "2026-12-22T12:00:00");
  assert.equal((await off.scheduler.tick()).autoChoose, 0);

  const w = autoChooseWorld({ takenOver: (phone) => phone.endsWith("9999") });
  const taken = await offeredLead(w.store, "2026-12-23T12:00:00");
  w.store._leads.get(taken.id).phone = "919800009999";
  const stopped = await offeredLead(w.store, "2026-12-23T12:00:00");
  await w.store.update(stopped.id, { brief: { ...stopped.brief, optOut: { at: IST("2026-12-23T13:00:00").toISOString() } } });
  const chose = await offeredLead(w.store, "2026-12-23T12:00:00");
  await w.store.update(chose.id, { brief: { ...chose.brief, sentIds: ["fl_2"] } });
  const accepting = await offeredLead(w.store, "2026-12-23T12:00:00");
  const ok = await offeredLead(w.store, "2026-12-23T12:00:00");
  w.prisma.proposal.count = async ({ where }) => (where.projectId === accepting.projectId ? 1 : 0); // an expert's quote
  assert.equal((await w.scheduler.tick()).autoChoose, 1);
  assert.deepEqual(w.chosen, [ok.id]);
});
