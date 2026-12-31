// Round 6 (R1): "Payout on internal projects: no payout" (the senior's decision). An internal project (made from
// admin for the team, Project.isInternal) never had client money: no payable parts, payout requests refused with a
// clear message, earnings 0 with "Internal project: no payout". Normal projects are unchanged.
// Pure parts with fixtures; the payout controller runs on an in-memory fake prisma (module.registerHooks). No DB.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import { QUOTE_PRICING_PLAN_VERSION } from "../project-pricing.js";
import { INTERNAL_PROJECT_PAYOUT_NOTE, presentPayoutPlanForFreelancer, resolveProjectPayoutPlan } from "../project-payout-plan.js";
import {
  EARNINGS_PROJECT_SELECT,
  INTERNAL_PAYOUT_REFUSED,
  checkPayoutRequestLimit,
  payoutStatusChangeBlock,
  presentEarningsForFreelancer,
  summarizeFreelancerEarnings,
} from "../payout-earnings.js";
import { previousExpertRequestsAfterChange } from "../project-expert-change.js";

const srcHref = new URL("../../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__r6FakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class extends Error {} };`,
  "lib/notification-util.js": `export const sendNotificationToUser = async () => true;`,
};
const canHook = typeof nodeModule.registerHooks === "function";
if (canHook) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith(srcHref)) {
        const rel = url.slice(srcHref.length);
        if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const SOP = {
  phases: [
    { id: 1, name: "Plan" },
    { id: 2, name: "Build" },
    { id: 3, name: "Launch" },
    { id: 4, name: "Handover" },
  ],
  tasks: [
    { id: 1, phase: 1, title: "Brief" },
    { id: 1, phase: 2, title: "Pages" },
    { id: 1, phase: 3, title: "Go live" },
    { id: 1, phase: 4, title: "Docs" },
  ],
};

// A team project: client price 100,000 (expert quote 50,000), phases 1 and 2 approved, client "paid" 60,000.
const teamProject = (overrides = {}) => ({
  id: "p_team",
  ownerId: "client-1",
  title: "Team website",
  status: "IN_PROGRESS",
  paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION,
  paymentPlan: { commissionPercent: 50 },
  budget: 100000,
  spent: 60000,
  customSop: SOP,
  verifiedTasks: ["1-1", "2-1"],
  aiPm: { phases: [{ order: 1, clientApprovedAt: "2027-01-01T06:00:00Z" }, { order: 2, clientApprovedAt: "2027-01-03T06:00:00Z" }] },
  proposals: [{ id: "q1", freelancerId: "fl-1", amount: 50000, status: "ACCEPTED", coverLetter: "Hi" }],
  ...overrides,
});

test("an internal project has no payable parts: earnings 0 with the note; the same project not internal is unchanged", () => {
  const normal = resolveProjectPayoutPlan(teamProject());
  assert.equal(normal.availableAmount, 30000, "normal project: as before");
  assert.equal(normal.parts.length, 3);
  assert.equal(normal.isInternal, undefined);

  for (const overrides of [{ isInternal: true }, { isInternal: true, spent: 0 }, { isInternal: true, status: "COMPLETED" }, { isInternal: true, paymentPlan: null }]) {
    const plan = resolveProjectPayoutPlan(teamProject(overrides));
    assert.deepEqual(plan.parts, [], JSON.stringify(overrides));
    assert.equal(plan.availableAmount, 0);
    assert.equal(plan.earnedAmount, 0);
    assert.equal(plan.freelancerTotalShare, 0);
    assert.equal(plan.ownShareAmount, 0);
    assert.equal(plan.clientPaidAmount, 0);
    assert.equal(plan.nextPayablePart, null);
    assert.equal(plan.isInternal, true);
    assert.equal(plan.noPayoutReason, "Internal project: no payout");
  }
  // Even a project with no price: shown with the note, not dropped.
  assert.equal(resolveProjectPayoutPlan(teamProject({ isInternal: true, budget: 0, proposals: [{ id: "q1", freelancerId: "fl-1", amount: 0, status: "ACCEPTED" }] })).isInternal, true);
});

test("requests or payouts already made on an internal project stay counted, never matched to a part", () => {
  const plan = resolveProjectPayoutPlan(teamProject({ isInternal: true }), {
    payoutRequests: [
      { id: "r1", freelancerId: "fl-1", amount: 5000, status: "PAID", createdAt: "2027-01-02" },
      { id: "r2", freelancerId: "fl-1", amount: 2000, status: "PENDING", createdAt: "2027-01-03" },
      { id: "r3", freelancerId: "fl-1", amount: 9000, status: "REJECTED", createdAt: "2027-01-04" },
      { id: "r4", freelancerId: "fl-2", amount: 9000, status: "PENDING", createdAt: "2027-01-04" },
    ],
  });
  assert.equal(plan.committedAmount, 7000);
  assert.equal(plan.paidOutAmount, 5000);
  assert.equal(plan.availableAmount, 0);
  assert.deepEqual(plan.allocations, {});
});

test("the expert sees 0 and the note; normal plans get no new fields", () => {
  const shown = presentPayoutPlanForFreelancer(resolveProjectPayoutPlan(teamProject({ isInternal: true })));
  assert.equal(shown.isInternal, true);
  assert.equal(shown.noPayoutReason, INTERNAL_PROJECT_PAYOUT_NOTE);
  assert.equal(shown.freelancerTotalShare, 0);
  assert.equal(shown.availableAmount, 0);
  assert.deepEqual(shown.parts, []);
  const normal = presentPayoutPlanForFreelancer(resolveProjectPayoutPlan(teamProject()));
  assert.equal("isInternal" in normal, false);
  assert.equal("noPayoutReason" in normal, false);
});

const earningsWith = (payoutRequests = []) =>
  summarizeFreelancerEarnings({
    freelancerId: "fl-1",
    proposals: [
      { ...teamProject().proposals[0], projectId: "p_team", project: teamProject({ isInternal: true }) },
      { id: "q9", freelancerId: "fl-1", amount: 50000, status: "ACCEPTED", projectId: "p_client", project: teamProject({ id: "p_client", title: "Client website" }) },
    ],
    payoutRequests,
    payments: [],
  });

test("earnings: the internal project counts 0; a request on it is refused with a clear message; the client project as before", () => {
  const earnings = earningsWith();
  const internal = earnings.projects.find((entry) => entry.projectId === "p_team");
  assert.equal(internal.plan.availableAmount, 0);
  assert.equal(earnings.totals.available, 30000, "only the client project");
  assert.equal(earnings.totals.share, 50000, "the client project's share only (50% of 100,000); the internal one adds 0");

  const refused = checkPayoutRequestLimit(earnings, { projectId: "p_team", amount: 100 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "INTERNAL_PROJECT");
  assert.equal(refused.limit, 0);
  assert.equal(refused.message, INTERNAL_PAYOUT_REFUSED);
  assert.match(refused.message, /^Internal project: no payout\./);

  assert.deepEqual(checkPayoutRequestLimit(earnings, { projectId: "p_client", amount: 30000 }), { ok: true, limit: 30000, message: "" });
  assert.equal(checkPayoutRequestLimit(earnings, { projectId: null, amount: 30001 }).ok, false, "a general request can't use the internal project");

  const shown = presentEarningsForFreelancer(earnings).projects.find((entry) => entry.projectId === "p_team");
  assert.equal(shown.noPayoutReason, "Internal project: no payout");
  assert.equal(EARNINGS_PROJECT_SELECT.isInternal, true, "the flag is read from the database");
});

test("admin: a request on an internal project can be rejected, never approved or paid; normal projects unchanged", () => {
  assert.equal(payoutStatusChangeBlock({ project: { isInternal: true }, status: "APPROVED" }).code, "INTERNAL_PROJECT");
  assert.match(payoutStatusChangeBlock({ project: { isInternal: true }, status: "paid" }).message, /^Internal project: no payout\. .*Reject it\.$/);
  assert.equal(payoutStatusChangeBlock({ project: { isInternal: true }, status: "REJECTED" }), null);
  assert.equal(payoutStatusChangeBlock({ project: { isInternal: false }, status: "PAID" }), null);
  assert.equal(payoutStatusChangeBlock({ project: null, status: "PAID" }), null);
});

test("change of expert on an internal project: the old expert's pending requests are declined (nothing earned)", () => {
  const result = previousExpertRequestsAfterChange({
    project: teamProject({ isInternal: true }),
    previousFreelancerId: "fl-1",
    requests: [{ id: "r1", freelancerId: "fl-1", amount: 5000, status: "PENDING", createdAt: "2027-01-02" }],
    at: "2027-01-05T00:00:00Z",
  });
  assert.deepEqual(result.decline, ["r1"]);
});

// ------------------------------------------------------------------ the real controller on a fake prisma
const makeDb = ({ requestProject = { isInternal: true } } = {}) => {
  const calls = { createRequest: 0, updateRequest: 0 };
  const proposalRows = [
    {
      id: "q1",
      amount: 50000,
      status: "ACCEPTED",
      freelancerId: "fl-1",
      projectId: "p_team",
      coverLetter: "Hi",
      createdAt: new Date("2027-01-01"),
      updatedAt: new Date("2027-01-01"),
      project: teamProject({ isInternal: true }),
    },
  ];
  const client = {
    user: {
      findUnique: async ({ where }) =>
        where.id === "admin_1"
          ? { id: "admin_1", role: "ADMIN" }
          : { id: where.id, role: "FREELANCER", roles: [], status: "ACTIVE", onboardingComplete: true, fullName: "Team Expert" },
      findMany: async () => [{ id: "admin_1" }],
    },
    freelancerProfile: { findUnique: async () => ({ paymentDetails: { upiId: "expert@upi" } }) },
    proposal: { findMany: async ({ where }) => (where?.status === "REPLACED" ? [] : structuredClone(proposalRows)) },
    payoutRequest: {
      findMany: async () => [],
      findUnique: async () => ({ id: "req_1", status: "PENDING", amount: 5000, projectId: "p_team", freelancerId: "fl-1", project: requestProject }),
      create: async () => {
        calls.createRequest += 1;
        return { id: "req_new" };
      },
      update: async ({ data }) => {
        calls.updateRequest += 1;
        return { id: "req_1", amount: 5000, projectId: "p_team", freelancerId: "fl-1", ...data, freelancer: { id: "fl-1" }, project: { id: "p_team", title: "Team website" } };
      },
    },
    payment: { findMany: async () => [], create: async () => ({ id: "pay_1" }) },
    $executeRaw: async () => 1,
    $transaction: async (fn) => fn(client),
  };
  return { client, calls };
};

const invoke = (handler, { user, params = {}, body = {} }) =>
  new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      status(code) {
        status = code;
        return res;
      },
      json: (payload) => resolve({ status, body: JSON.parse(JSON.stringify(payload)) }),
    };
    Promise.resolve(handler({ user: { ...user, sub: user.id }, params, body, query: {}, headers: {} }, res)).catch(reject);
  });

const skip = !canHook && "module.registerHooks unavailable";
const loadController = () => import(new URL("controllers/payoutRequest.controller.js", srcHref).href);

test("POST payout request on an internal project: 400 with the clear message, nothing saved", { skip }, async () => {
  const { createPayoutRequest } = await loadController();
  const db = makeDb();
  globalThis.__r6FakePrisma = db.client;
  const answer = await invoke(createPayoutRequest, { user: { id: "fl-1" }, body: { projectId: "p_team", amount: 1000 } });
  assert.equal(answer.status, 400);
  assert.equal(answer.body.code, "INTERNAL_PROJECT");
  assert.match(answer.body.message, /^Internal project: no payout\./);
  assert.equal(db.calls.createRequest, 0);
});

test("admin approve / paid on an internal project's request: refused; reject still works; a normal project's request is approved", { skip }, async () => {
  const { updateAdminPayoutRequestStatus } = await loadController();
  const db = makeDb();
  globalThis.__r6FakePrisma = db.client;
  const admin = { id: "admin_1" };
  for (const status of ["APPROVED", "PAID"]) {
    const answer = await invoke(updateAdminPayoutRequestStatus, { user: admin, params: { id: "req_1" }, body: { status } });
    assert.equal(answer.status, 400, status);
    assert.equal(answer.body.code, "INTERNAL_PROJECT");
  }
  assert.equal(db.calls.updateRequest, 0);
  const rejected = await invoke(updateAdminPayoutRequestStatus, { user: admin, params: { id: "req_1" }, body: { status: "REJECTED", adminNote: "Internal project" } });
  assert.equal(rejected.status, 200);
  assert.equal(db.calls.updateRequest, 1);

  const normalDb = makeDb({ requestProject: { isInternal: false } });
  globalThis.__r6FakePrisma = normalDb.client;
  const approved = await invoke(updateAdminPayoutRequestStatus, { user: admin, params: { id: "req_1" }, body: { status: "APPROVED" } });
  assert.equal(approved.status, 200);
  assert.equal(normalDb.calls.updateRequest, 1);
});
