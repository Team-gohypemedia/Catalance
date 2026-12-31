// Round 4 (C2, senior's doc 3.1): after the payment, round 1 = the top 3; round 2 at noAcceptUpdateHours
// (the next round2Experts, the unanswered round-1 invites expire with a reason the expert sees); an internal
// team member at internalAfterHours; the project manager is told at pmAfterHours; the refund at
// noAcceptRefundHours. All hours and numbers come from the refunds settings. Fakes only (no database).
import test from "node:test";
import assert from "node:assert/strict";
import { createSalesScheduler, expertRoundHours, INVITE_EXPIRED_KEY, inviteExpiredReason } from "../followups.js";
import { createMemoryLeadStore } from "../lead-store.js";

const HOUR = 3600 * 1000;
const IST = (iso) => new Date(`${iso}+05:30`);

const makeWorld = ({ refunds = {}, proposals = [], internal = ["int_1"], approved = ["int_1"], managerId = "pm_1", mapped = null } = {}) => {
  let t = IST("2026-12-23T12:00:00").getTime();
  const clock = { now: () => t, set: (iso) => (t = IST(iso).getTime()) };
  const store = createMemoryLeadStore({ now: clock.now });
  const leads = store._leads;
  const matches = (lead, where) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("lte" in cond && !(lead[key] && new Date(lead[key]) <= cond.lte)) return false;
        if ("gte" in cond && !(lead[key] && new Date(lead[key]) >= cond.gte)) return false;
        if ("gt" in cond && !(lead[key] && new Date(lead[key]) > cond.gt)) return false;
        return true;
      }
      if (cond instanceof Date || lead[key] instanceof Date) return lead[key] != null && cond != null && new Date(lead[key]).getTime() === new Date(cond).getTime();
      return lead[key] === cond;
    });
  const prisma = {
    whatsAppLead: {
      findMany: async ({ where, take = 50 }) => [...leads.values()].filter((l) => matches(l, where)).slice(0, take).map((l) => structuredClone(l)),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const lead of leads.values()) {
          if (!matches(lead, where)) continue;
          Object.assign(lead, structuredClone(data));
          if (!data.updatedAt) lead.updatedAt = new Date(new Date(lead.updatedAt).getTime() + 1);
          count += 1;
        }
        return { count };
      },
    },
    proposal: {
      count: async ({ where }) => proposals.filter((p) => p.projectId === where.projectId && where.status.in.includes(p.status)).length,
      findMany: async ({ where }) => proposals.filter((p) => p.projectId === where.projectId).map((p) => ({ freelancerId: p.freelancerId })),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const p of proposals) if (p.projectId === where.projectId && p.status === where.status) Object.assign(p, data, (count += 1) && {});
        return { count };
      },
    },
    project: { findUnique: async () => ({ id: "proj_1", title: "Cafe website", ownerId: "client_1", managerId, serviceKey: "website", serviceType: null }) },
    user: { findMany: async ({ where }) => where.id.in.filter((id) => approved.includes(id)).map((id) => ({ id })) },
  };
  const calls = { top: [], sendRequests: [], alertTeam: [], notifyPm: [], refunds: [] };
  const experts = {
    top: async (input) => (calls.top.push(input), Array.from({ length: input.limit }, (_, i) => ({ freelancerId: `exp_r2_${i + 1}` }))),
    sendRequests: async (input) => {
      calls.sendRequests.push(input);
      for (const id of input.freelancerIds) proposals.push({ projectId: input.projectId, freelancerId: id, status: "PENDING" });
      return { sent: input.freelancerIds.map((freelancerId) => ({ freelancerId })), skipped: [] };
    },
  };
  const scheduler = createSalesScheduler({
    prisma,
    leadStore: store,
    settings: { get: async (key) => (key === "refunds" ? refunds : null) },
    sendToLead: async () => ({ sent: true, via: "session" }),
    experts,
    handoff: { alertTeam: async (input) => calls.alertTeam.push(input) },
    payments: { latestForProject: async () => ({ id: "pp_1", status: "PAID" }), requestRefund: async (input) => (calls.refunds.push(input), { status: "REFUND_PENDING" }) },
    notifyPm: async (input) => (calls.notifyPm.push(input), true),
    findServiceManager: async () => mapped,
    listInternalExperts: async () => internal,
    now: clock.now,
    random: () => 0.5,
    logger: { error() {}, warn() {}, info() {} },
  });
  return { clock, store, proposals, calls, scheduler };
};

const seedSent = async (store, requestsSentAt) => {
  const lead = await store.ensure("919XXXXXXXX1", { displayName: "Test" });
  return store.update(lead.id, { stage: "sent", language: "en", projectId: "proj_1", userId: "client_1", amount: 18000, brief: { services: ["website"] }, requestsSentAt });
};

test("expertRoundHours: defaults 24 / 36 / 42 / 48, 4 experts; 0 = off; steps kept inside the window", () => {
  assert.deepEqual(expertRoundHours({}), { round2: 24, refund: 48, round2Experts: 4, expireUnanswered: true, internal: 36, pm: 42 });
  const off = expertRoundHours({ internalAfterHours: 0, pmAfterHours: 0, round2Experts: 0, expireUnansweredAtRound2: false });
  assert.equal(off.internal, null);
  assert.equal(off.pm, null);
  assert.equal(off.round2Experts, 0);
  assert.equal(off.expireUnanswered, false);
  const squeezed = expertRoundHours({ noAcceptUpdateHours: 30, noAcceptRefundHours: 40, internalAfterHours: 10, pmAfterHours: 90 });
  assert.equal(squeezed.internal, 30, "never before round 2");
  assert.equal(squeezed.pm, 39, "always before the refund");
});

test("round 2 at 24 h: the unanswered round-1 invites expire with the reason, then the next 4 experts", async () => {
  const w = makeWorld({ proposals: ["exp_1", "exp_2", "exp_3"].map((freelancerId) => ({ projectId: "proj_1", freelancerId, status: "PENDING" })) });
  await seedSent(w.store, IST("2026-12-22T11:00:00")); // 25 h ago
  const result = await w.scheduler.tick();
  assert.equal(result.noAccept24, 1);
  assert.equal(result.internalRound, 0, "36 h not reached");
  assert.equal(w.calls.top[0].limit, 4);
  assert.deepEqual(w.calls.top[0].excludeIds, ["exp_1", "exp_2", "exp_3"]);
  const round1 = w.proposals.filter((p) => p.freelancerId.startsWith("exp_") && !p.freelancerId.startsWith("exp_r2"));
  assert.ok(round1.every((p) => p.status === "REJECTED" && p.rejectionReasonKey === INVITE_EXPIRED_KEY));
  assert.equal(round1[0].rejectionReason, inviteExpiredReason(24));
  assert.match(round1[0].rejectionReason, /not answered within 24 hours/);
  assert.equal(w.calls.sendRequests[0].freelancerIds.length, 4);
  assert.match(w.calls.alertTeam[0].details, /3 unanswered round-1 invite\(s\) expired/);
});

test("round 2 settings: 0 experts sends nobody and expires nothing; the switch off keeps round-1 invites", async () => {
  const none = makeWorld({ refunds: { round2Experts: 0 }, proposals: [{ projectId: "proj_1", freelancerId: "exp_1", status: "PENDING" }] });
  await seedSent(none.store, IST("2026-12-22T11:00:00"));
  await none.scheduler.tick();
  assert.equal(none.calls.top.length, 0);
  assert.equal(none.proposals[0].status, "PENDING");

  const keep = makeWorld({ refunds: { round2Experts: 2, expireUnansweredAtRound2: false }, proposals: [{ projectId: "proj_1", freelancerId: "exp_1", status: "PENDING" }] });
  await seedSent(keep.store, IST("2026-12-22T11:00:00"));
  await keep.scheduler.tick();
  assert.equal(keep.calls.top[0].limit, 2);
  assert.equal(keep.proposals[0].status, "PENDING");
});

test("36 h: one approved internal team expert is invited, once", async () => {
  const w = makeWorld({ internal: ["int_pending", "int_1", "int_2"], approved: ["int_1", "int_2"] });
  const lead = await seedSent(w.store, IST("2026-12-22T00:00:00")); // 36 h ago
  await w.store.update(lead.id, { noAcceptNotifiedAt: IST("2026-12-23T00:00:00") }); // round 2 done
  const first = await w.scheduler.tick();
  assert.equal(first.internalRound, 1);
  assert.equal(first.pmTold, 0, "42 h not reached");
  assert.deepEqual(w.calls.sendRequests.at(-1).freelancerIds, ["int_1"], "the pending-approval one is skipped");
  assert.equal(await w.store.hasEvent(lead.id, "internal_round"), true);
  assert.equal((await w.scheduler.tick()).internalRound, 0, "only once");
});

test("42 h: the project's manager is told (dashboard link), else the per-service manager, else the team", async () => {
  const w = makeWorld();
  const lead = await seedSent(w.store, IST("2026-12-21T18:00:00")); // 42 h ago
  await w.store.update(lead.id, { noAcceptNotifiedAt: IST("2026-12-22T18:00:00") });
  const result = await w.scheduler.tick();
  assert.equal(result.pmTold, 1);
  assert.equal(w.calls.notifyPm.length, 1);
  assert.equal(w.calls.notifyPm[0].managerId, "pm_1");
  assert.equal(w.calls.notifyPm[0].link, "project-manager/projects/proj_1");
  assert.match(w.calls.notifyPm[0].message, /Cafe website.*42 hours.*refunded in 6 hour/);
  assert.equal(w.calls.refunds.length, 0, "48 h not reached");
  assert.equal((await w.scheduler.tick()).pmTold, 0, "only once");

  const mapped = makeWorld({ managerId: null, mapped: "pm_seo" });
  const lead2 = await seedSent(mapped.store, IST("2026-12-21T18:00:00"));
  await mapped.store.update(lead2.id, { noAcceptNotifiedAt: IST("2026-12-22T18:00:00") });
  await mapped.scheduler.tick();
  assert.equal(mapped.calls.notifyPm[0].managerId, "pm_seo");

  const nobody = makeWorld({ managerId: null, mapped: null });
  const lead3 = await seedSent(nobody.store, IST("2026-12-21T18:00:00"));
  await nobody.store.update(lead3.id, { noAcceptNotifiedAt: IST("2026-12-22T18:00:00") });
  await nobody.scheduler.tick();
  assert.equal(nobody.calls.notifyPm.length, 0);
  assert.ok(nobody.calls.alertTeam.some((a) => /no project manager/.test(a.details)));
});

test("an accepted expert stops the internal and PM steps; 0 hours turns them off", async () => {
  const accepted = makeWorld({ proposals: [{ projectId: "proj_1", freelancerId: "exp_1", status: "ACCEPTED" }] });
  await seedSent(accepted.store, IST("2026-12-21T18:00:00"));
  const r = await accepted.scheduler.tick();
  assert.equal(r.internalRound + r.pmTold, 0);

  const off = makeWorld({ refunds: { internalAfterHours: 0, pmAfterHours: 0 } });
  const lead = await seedSent(off.store, IST("2026-12-21T18:00:00"));
  await off.store.update(lead.id, { noAcceptNotifiedAt: IST("2026-12-22T18:00:00") });
  const r2 = await off.scheduler.tick();
  assert.equal(r2.internalRound + r2.pmTold, 0);
});

test("48 h refund text says the admin's hours", async () => {
  const w = makeWorld({ refunds: { noAcceptRefundHours: 60, noAcceptUpdateHours: 24 } });
  const lead = await seedSent(w.store, IST("2026-12-21T00:00:00")); // 60 h ago
  await w.store.update(lead.id, { noAcceptNotifiedAt: IST("2026-12-22T00:00:00") });
  await w.scheduler.tick();
  assert.deepEqual(w.calls.refunds, [{ prepaymentId: "pp_1", reason: "No expert accepted within 60 hours" }]);
});
