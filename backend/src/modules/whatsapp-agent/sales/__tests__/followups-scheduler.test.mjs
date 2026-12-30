// Part E: follow-ups (3–6 h, then 3–4 days by template, max 2 per stage, quiet hours, stop rules),
// "I'm busy" reminder exactly once, 24 h still_finding + next matches + team alert once, 48 h refund once.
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

const makePrisma = (store, { proposals = [] } = {}) => {
  const leads = store._leads;
  const same = (a, b) => (a == null || b == null ? a == null && b == null : a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : a === b);
  const matches = (lead, where) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("lte" in cond && !(lead[key] && new Date(lead[key]) <= cond.lte)) return false;
        if ("gte" in cond && !(lead[key] && new Date(lead[key]) >= cond.gte)) return false;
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
  };
};

const makeWorld = ({ clockAt = "2026-12-23T12:00:00", proposals = [], prepayment = { id: "pp_1", status: "PAID" } } = {}) => {
  const clock = makeClock(clockAt);
  const store = createMemoryLeadStore({ now: clock.now });
  const prisma = makePrisma(store, { proposals });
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

test("planFollowUp: first after 3–6 h, quiet hours move it to 9:00+, counter resets on a new stage, max 2", async () => {
  const w = makeWorld();
  const at = IST("2026-12-23T12:00:00").getTime();
  const plan = w.scheduler.planFollowUp({ stage: "options", followUpStage: null, followUpCount: 0 }, { now: at });
  assert.deepEqual(plan, { followUpStage: "options", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T16:30:00") }); // 4.5 h (random 0.5)

  const evening = w.scheduler.planFollowUp({ stage: "options" }, { now: IST("2026-12-23T18:00:00").getTime() });
  assert.deepEqual(evening.nextFollowUpAt, IST("2026-12-24T09:15:00"), "22:30 is quiet → next morning 9:00 + jitter");

  const second = w.scheduler.planFollowUp({ stage: "options", followUpStage: "options", followUpCount: 1 }, { now: at });
  assert.deepEqual(second.nextFollowUpAt, outOfQuietHours(at + 3.5 * 24 * HOUR, () => 0.5), "second one 3–4 days later");

  assert.equal(w.scheduler.planFollowUp({ stage: "options", followUpStage: "options", followUpCount: 2 }, { now: at }).nextFollowUpAt, null, "max 2 per stage");
  const newStage = w.scheduler.planFollowUp({ stage: "name", followUpStage: "options", followUpCount: 2 }, { now: at });
  assert.equal(newStage.followUpCount, 0, "counter resets when the stage changes");
  assert.ok(newStage.nextFollowUpAt);
  for (const stage of ["sent", "hired", "stopped"]) assert.equal(w.scheduler.planFollowUp({ stage }, { now: at }).nextFollowUpAt, null, stage);
  assert.equal(w.scheduler.planFollowUp({ stage: "options", followUpsStopped: true }, { now: at }).nextFollowUpAt, null, "'later' stops");
});

test("a reply resets the timer (the plan is made again from the latest turn)", async () => {
  const w = makeWorld();
  const lead = { stage: "options", followUpStage: "options", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T13:00:00") };
  const replan = w.scheduler.planFollowUp(lead, { now: IST("2026-12-23T12:50:00").getTime() });
  assert.deepEqual(replan.nextFollowUpAt, IST("2026-12-23T17:20:00"));
});

test("tick: follow-up 1 after the plan (session), follow-up 2 days later by template, then never a third", async () => {
  const w = makeWorld();
  const lead = await seed(w.store, { stage: "options", lastInboundAt: IST("2026-12-23T11:59:00"), lastOutboundAt: IST("2026-12-23T12:00:00"), projectId: null });
  await w.store.update(lead.id, w.scheduler.planFollowUp(await w.store.getById(lead.id), { now: w.clock.now() }));

  w.clock.set("2026-12-23T16:00:00");
  assert.equal((await w.scheduler.tick()).followUps, 0, "not due yet");
  w.clock.set("2026-12-23T16:31:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[0].via, "session");
  assert.deepEqual((w.sent[0].messages[0].interactive.action.buttons || []).map((b) => b.reply.id), ["ws_cont", "ws_talk"]);
  if (await english()) assert.equal(bodyOf(w.sent[0].messages[0]), "Hi! Your website plan is saved. Shall we continue?");
  let saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpCount, 1);
  assert.deepEqual(saved.nextFollowUpAt, outOfQuietHours(IST("2026-12-23T16:31:00").getTime() + 3.5 * 24 * HOUR, () => 0.5));
  assert.ok(saved.nextFollowUpAt.getTime() - IST("2026-12-23T16:31:00").getTime() >= 3 * 24 * HOUR);

  w.clock.set("2026-12-26T12:00:00");
  assert.equal((await w.scheduler.tick()).followUps, 0, "second not before 3 days + plan");
  w.clock.set("2026-12-27T10:00:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[1].via, "template", "outside the 24 h window");
  assert.ok(w.sent[1].template.title && w.sent[1].template.message);
  assert.equal(w.sent[1].template.message, bodyOf(w.sent[1].messages[0]));
  saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpCount, 2);
  assert.equal(saved.nextFollowUpAt, null);

  w.clock.set("2027-01-05T12:00:00");
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 2, "max 2 per stage");
  assert.equal((await w.store.listEvents(lead.id, { type: "followup" })).length, 2);
});

test("tick: nothing between 21:00 and 9:00 IST; due follow-ups go after 9:00", async () => {
  const w = makeWorld({ clockAt: "2026-12-23T22:00:00" });
  await seed(w.store, { stage: "proposal", projectId: "proj_1", followUpStage: "proposal", followUpCount: 0, nextFollowUpAt: IST("2026-12-23T20:30:00") });
  assert.deepEqual(await w.scheduler.tick(), { followUps: 0, reminders: 0, paymentReminders: 0, noAccept24: 0, noAccept48: 0 });
  w.clock.set("2026-12-24T08:59:00");
  assert.equal((await w.scheduler.tick()).followUps, 0);
  w.clock.set("2026-12-24T09:05:00");
  assert.equal((await w.scheduler.tick()).followUps, 1);
  assert.equal(w.sent[0].template.link, "/client/proposal?projectId=proj_1&action=view");
});

test("tick: 'later' (followUpsStopped) and a reply the flow has not answered stop follow-ups", async () => {
  const w = makeWorld();
  const due = IST("2026-12-23T11:00:00");
  await seed(w.store, { stage: "options", followUpStage: "options", nextFollowUpAt: due, followUpsStopped: true });
  const replied = await seed(w.store, { stage: "options", followUpStage: "options", nextFollowUpAt: due, lastOutboundAt: IST("2026-12-23T08:00:00"), lastInboundAt: IST("2026-12-23T10:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 0);
  assert.equal(w.sent.length, 0);
  assert.equal((await w.store.getById(replied.id)).nextFollowUpAt, null);
});

test("tick: the stage changed without a new plan → planned again for the new stage (counter 0)", async () => {
  const w = makeWorld();
  const lead = await seed(w.store, { stage: "paid", followUpStage: "proposal", followUpCount: 2, nextFollowUpAt: IST("2026-12-23T11:00:00") });
  assert.equal((await w.scheduler.tick()).followUps, 0);
  const saved = await w.store.getById(lead.id);
  assert.equal(saved.followUpStage, "paid");
  assert.equal(saved.followUpCount, 0);
  assert.deepEqual(saved.nextFollowUpAt, IST("2026-12-23T16:30:00"));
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
  assert.deepEqual(w.calls.top, [{ projectId: "proj_1", service: "website", business: "restaurant", businessText: null, amount: 18000, limit: 5, excludeIds: ["exp_1", "exp_2"] }]);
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
