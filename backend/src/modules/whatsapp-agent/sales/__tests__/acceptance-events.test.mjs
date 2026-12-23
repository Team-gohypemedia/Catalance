// Part E: expert acceptance from proposal events: first → auto-hire + accepted_one [View project];
// several → accepted_many with ws_hire buttons; late → ignored; idempotent. Fake prisma/platform/sendToLead.
import test from "node:test";
import assert from "node:assert/strict";
import { createAcceptanceHandler } from "../acceptance.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { loadAnswers } from "../handoff.js";

const OWNER = { id: "client_1", role: "CLIENT", email: "phone-919876543210@phone.catalance.local" };

const makeWorld = ({ proposals, autoHire = true, failHire = null } = {}) => {
  const rows = new Map(proposals.map((p) => [p.id, { projectId: "proj_1", ...p }]));
  const names = { exp_1: "Rohit Verma", exp_2: "Asha Rao", exp_3: "Kiran Das" };
  const view = (p) => ({ ...p, freelancer: { fullName: names[p.freelancerId] }, project: { id: p.projectId, ownerId: OWNER.id, status: "DRAFT" } });
  const prisma = {
    proposal: {
      findFirst: async ({ where }) => [...rows.values()].find((p) => p.projectId === where.projectId && p.status === where.status && (!where.id || p.id !== where.id.not)) || null,
      findUnique: async ({ where }) => (rows.get(where.id) ? view(rows.get(where.id)) : null),
      findMany: async ({ where }) => [...rows.values()].filter((p) => p.projectId === where.projectId && p.status === where.status).map(view),
    },
    user: { findUnique: async ({ where }) => (where.id === OWNER.id ? OWNER : null) },
  };
  const hireCalls = [];
  const sentToLead = [];
  let handler = null;
  const platform = {
    updateProposalStatusAs: async ({ user, proposalId, status }) => {
      hireCalls.push({ userId: user.id, proposalId, status });
      if (failHire) throw Object.assign(new Error("boom"), { statusCode: failHire });
      const target = rows.get(proposalId);
      for (const p of rows.values()) if (p.id !== proposalId && ["PENDING", "QUOTED"].includes(p.status)) p.status = "REJECTED";
      target.status = "ACCEPTED";
      // The real controller emits this event (awaited) before answering.
      await handler.onProposalEvent({ type: "proposal.status_changed", proposalId, projectId: target.projectId, freelancerId: target.freelancerId, ownerId: OWNER.id, fromStatus: "QUOTED", toStatus: "ACCEPTED", actorId: user.id, actorRole: "CLIENT", at: new Date() });
      return { id: proposalId, status: "ACCEPTED" };
    },
  };
  const leadStore = createMemoryLeadStore();
  const settings = { get: async (key) => (key === "flow" ? { autoHireFirstAcceptance: autoHire } : null) };
  const sendToLead = async (lead, messages, options) => {
    sentToLead.push({ leadId: lead.id, messages, template: options?.template });
    return { sent: true, via: "session" };
  };
  handler = createAcceptanceHandler({ prisma, leadStore, settings, sendToLead, platform, logger: { info() {}, warn() {}, error() {} }, now: () => Date.parse("2026-12-23T06:30:00Z") });
  return { rows, prisma, platform, leadStore, handler, hireCalls, sentToLead, quote: (id) => (rows.get(id).status = "QUOTED") };
};

const seedLead = async (leadStore, extra = {}) => {
  const lead = await leadStore.ensure("919876543210", { displayName: "Priya" });
  return leadStore.update(lead.id, { projectId: "proj_1", userId: OWNER.id, stage: "sent", language: "en", ...extra });
};
const quotedEvent = (proposalId, freelancerId) => ({ type: "proposal.status_changed", proposalId, projectId: "proj_1", freelancerId, ownerId: OWNER.id, fromStatus: "PENDING", toStatus: "QUOTED", actorId: freelancerId, actorRole: "FREELANCER", at: new Date() });
const buttonsOf = (message) => (message.interactive?.action?.buttons || []).map((b) => [b.reply.id, b.reply.title]);
const bodyOf = (message) => message.interactive?.body?.text || message.text?.body || "";
const englishFallback = async () => (await loadAnswers()) === null;

test("first acceptance: hired at once as the client, then accepted_one with [View project]", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "PENDING" }, { id: "prop_2", freelancerId: "exp_2", status: "PENDING" }] });
  const lead = await seedLead(w.leadStore);
  w.quote("prop_1");
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1"));
  assert.deepEqual(w.hireCalls, [{ userId: "client_1", proposalId: "prop_1", status: "ACCEPTED" }]);
  assert.equal(w.sentToLead.length, 1);
  const [message] = w.sentToLead[0].messages;
  assert.deepEqual(buttonsOf(message).map((b) => b[0]), ["ws_project"]);
  assert.match(bodyOf(message), /Rohit/);
  if (await englishFallback()) {
    assert.equal(bodyOf(message), "Good news! Rohit accepted your project and can start tomorrow. Your project manager will message you today.");
    assert.equal(buttonsOf(message)[0][1], "View project");
  }
  assert.equal(w.sentToLead[0].template.link, "/client/project/proj_1");
  assert.equal(w.sentToLead[0].template.message, bodyOf(message));
  const saved = await w.leadStore.getById(lead.id);
  assert.equal(saved.stage, "hired");
  assert.equal(saved.nextFollowUpAt, null);
  for (const type of ["accepted:prop_1", "hired:prop_1", "hire_msg:prop_1"]) assert.equal(await w.leadStore.hasEvent(lead.id, type), true, type);
});

test("idempotent: the same acceptance event twice hires and messages once", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "QUOTED" }] });
  await seedLead(w.leadStore);
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1"));
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1"));
  assert.equal(w.hireCalls.length, 1);
  assert.equal(w.sentToLead.length, 1);
});

test("late acceptance after a hire is ignored", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "ACCEPTED" }, { id: "prop_2", freelancerId: "exp_2", status: "QUOTED" }] });
  const lead = await seedLead(w.leadStore, { stage: "hired" });
  await w.handler.onProposalEvent(quotedEvent("prop_2", "exp_2"));
  assert.equal(w.hireCalls.length, 0);
  assert.equal(w.sentToLead.length, 0);
  assert.equal(await w.leadStore.hasEvent(lead.id, "accepted:prop_2"), false);
  // Even when the lead stage lags behind, an ACCEPTED proposal on the project means "hired".
  const w2 = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "ACCEPTED" }, { id: "prop_2", freelancerId: "exp_2", status: "QUOTED" }] });
  await seedLead(w2.leadStore, { stage: "sent" });
  await w2.handler.onProposalEvent(quotedEvent("prop_2", "exp_2"));
  assert.equal(w2.sentToLead.length, 0);
});

test("without auto-hire: first → accepted_one with [Hire <name>] [View project]; more → accepted_many with ws_hire buttons", async () => {
  const w = makeWorld({ autoHire: false, proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "QUOTED" }, { id: "prop_2", freelancerId: "exp_2", status: "PENDING" }, { id: "prop_3", freelancerId: "exp_3", status: "PENDING" }] });
  const lead = await seedLead(w.leadStore);
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1"));
  assert.equal(w.hireCalls.length, 0);
  assert.deepEqual(buttonsOf(w.sentToLead[0].messages[0]).map((b) => b[0]), ["ws_hire:prop_1", "ws_project"]);
  assert.equal((await w.leadStore.getById(lead.id)).stage, "accepted");

  w.quote("prop_2");
  await w.handler.onProposalEvent(quotedEvent("prop_2", "exp_2"));
  const many = w.sentToLead[1].messages[0];
  assert.deepEqual(buttonsOf(many).map((b) => b[0]), ["ws_hire:prop_1", "ws_hire:prop_2"]);
  assert.match(bodyOf(many), /2/);
  if (await englishFallback()) {
    assert.equal(bodyOf(many), "2 experts accepted. Pick who you want to work with.");
    assert.deepEqual(buttonsOf(many).map((b) => b[1]), ["Hire Rohit", "Hire Asha"]);
  }
  assert.ok(buttonsOf(many).every(([, title]) => title.length <= 20));
  assert.equal((await w.leadStore.getById(lead.id)).stage, "accepted");

  // ws_hire tap → hire(): through the client hire path, then the confirmation with [View project].
  const result = await w.handler.hire({ lead: await w.leadStore.getById(lead.id), user: OWNER, proposalId: "prop_2" });
  assert.equal(result.ok, true);
  assert.deepEqual(w.hireCalls, [{ userId: "client_1", proposalId: "prop_2", status: "ACCEPTED" }]);
  assert.deepEqual(buttonsOf(w.sentToLead[2].messages[0]).map((b) => b[0]), ["ws_project"]);
  assert.match(bodyOf(w.sentToLead[2].messages[0]), /Asha/);
  assert.equal((await w.leadStore.getById(lead.id)).stage, "hired");

  // A third expert accepting now is late: ignored.
  w.quote("prop_3");
  await w.handler.onProposalEvent(quotedEvent("prop_3", "exp_3"));
  assert.equal(w.sentToLead.length, 3);
  // Tapping the old button again: already hired → no second hire/message.
  assert.equal((await w.handler.hire({ lead, user: OWNER, proposalId: "prop_1" })).reason, "already_hired");
  assert.equal((await w.handler.hire({ lead, user: OWNER, proposalId: "prop_2" })).already, true);
  assert.equal(w.sentToLead.length, 3);
});

test("hire(): refuses another user's tap, unknown proposals and experts who have not accepted", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "QUOTED" }, { id: "prop_2", freelancerId: "exp_2", status: "PENDING" }, { id: "prop_x", freelancerId: "exp_3", status: "QUOTED", projectId: "other" }] });
  const lead = await seedLead(w.leadStore);
  assert.equal((await w.handler.hire({ lead, user: { id: "intruder" }, proposalId: "prop_1" })).reason, "not_owner");
  assert.equal((await w.handler.hire({ lead, user: OWNER, proposalId: "prop_2" })).reason, "not_accepted");
  assert.equal((await w.handler.hire({ lead, user: OWNER, proposalId: "prop_x" })).reason, "not_found");
  assert.equal(w.hireCalls.length, 0);
});

test("auto-hire failure falls back to asking the lead (accepted_one + [Hire] button), stage accepted", async () => {
  const w = makeWorld({ failHire: 500, proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "QUOTED" }] });
  const lead = await seedLead(w.leadStore);
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1"));
  assert.equal(w.hireCalls.length, 1);
  assert.deepEqual(buttonsOf(w.sentToLead[0].messages[0]).map((b) => b[0]), ["ws_hire:prop_1", "ws_project"]);
  assert.equal(w.sentToLead[0].template.link, "/client/proposal?projectId=proj_1&action=view");
  assert.equal((await w.leadStore.getById(lead.id)).stage, "accepted");
});

test("client hired on the website → stage hired, no chat message; legacy expert ACCEPTED → accepted_one", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "ACCEPTED" }] });
  const lead = await seedLead(w.leadStore);
  await w.handler.onProposalEvent({ ...quotedEvent("prop_1", "exp_1"), fromStatus: "QUOTED", toStatus: "ACCEPTED", actorRole: "CLIENT", actorId: OWNER.id });
  assert.equal((await w.leadStore.getById(lead.id)).stage, "hired");
  assert.equal(w.sentToLead.length, 0);

  const legacy = makeWorld({ proposals: [{ id: "prop_9", freelancerId: "exp_2", status: "ACCEPTED" }] });
  const legacyLead = await seedLead(legacy.leadStore);
  const event = { ...quotedEvent("prop_9", "exp_2"), toStatus: "ACCEPTED" };
  await legacy.handler.onProposalEvent(event);
  await legacy.handler.onProposalEvent(event);
  assert.equal(legacy.hireCalls.length, 0, "already awarded by the expert");
  assert.equal(legacy.sentToLead.length, 1);
  assert.deepEqual(buttonsOf(legacy.sentToLead[0].messages[0]).map((b) => b[0]), ["ws_project"]);
  assert.equal((await legacy.leadStore.getById(legacyLead.id)).stage, "hired");
});

test("events for projects without a WhatsApp lead, created events and rejections are ignored", async () => {
  const w = makeWorld({ proposals: [{ id: "prop_1", freelancerId: "exp_1", status: "QUOTED" }] });
  await w.handler.onProposalEvent(quotedEvent("prop_1", "exp_1")); // no lead
  await seedLead(w.leadStore);
  await w.handler.onProposalEvent({ ...quotedEvent("prop_1", "exp_1"), type: "proposal.created", toStatus: "PENDING" });
  await w.handler.onProposalEvent({ ...quotedEvent("prop_1", "exp_1"), toStatus: "REJECTED" });
  await w.handler.onProposalEvent({ ...quotedEvent("prop_1", "exp_1"), toStatus: "QUOTED", actorRole: "CLIENT" });
  assert.equal(w.hireCalls.length, 0);
  assert.equal(w.sentToLead.length, 0);
});
