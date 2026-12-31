import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  createPmProjectSetup,
} from "../pm.module.controller.js";
import { resolveProjectPaymentPlan } from "../../modules/projects/project-payment-plan.js";
import { resolveFreelancerPayForProposal } from "../../modules/projects/project-pricing.js";
import { DEFAULT_PAYMENT_PLAN, clonePaymentPlan } from "../../modules/projects/service-payment-plan.js";

/** Runs an Express handler (asyncHandler) and resolves with { statusCode, body }. */
const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

const approvedExpert = (id) => ({ id, role: "FREELANCER", roles: [], status: "ACTIVE", onboardingComplete: true });

const setupWorld = ({ commissionPercent = 50, users: extraUsers = {} } = {}) => {
  const users = {
    client1: { id: "client1", role: "CLIENT" },
    pm1: { id: "pm1", role: "PROJECT_MANAGER", status: "ACTIVE" },
    exp1: approvedExpert("exp1"),
    exp2: approvedExpert("exp2"),
    pending: { id: "pending", role: "FREELANCER", roles: [], status: "PENDING_APPROVAL", onboardingComplete: true },
    ...extraUsers,
  };
  const state = { projects: [], proposals: [], synced: [] };
  const db = {
    user: { findUnique: async ({ where }) => users[where.id] || null },
    project: {
      count: async () => 0,
      create: async ({ data, select }) => {
        // The DB default fills paymentPlanVersion ("v1") when the create leaves it out.
        const row = { id: "newproj", createdAt: new Date(), paymentPlanVersion: "v1", spent: 0, ...data };
        state.projects.push(row);
        return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
      },
    },
    proposal: {
      create: async ({ data }) => {
        const row = { id: `prop${state.proposals.length + 1}`, ...data };
        state.proposals.push(row);
        return row;
      },
    },
  };
  db.$transaction = async (callback) => callback(db);

  __setPmModuleDepsForTests({
    prisma: db,
    currentCommissionPercent: async () => commissionPercent,
    paymentPlanSnapshotFor: async () => ({ ...clonePaymentPlan(DEFAULT_PAYMENT_PLAN), serviceSlug: "web_development" }),
    syncFreelancerOpenToWorkStatus: async (id) => {
      state.synced.push(id);
    },
  });
  return state;
};

afterEach(() => {
  __resetPmModuleDepsForTests();
});

const setupBody = ({ totalBudget, freelancerId = "exp1", shortlist = [] } = {}) => ({
  step1: {
    projectName: "Shop website",
    clientId: "client1",
    category: "Web Development",
    serviceKey: "web_development",
    description: "A small shop website.",
  },
  step2: { totalBudget, timeline: "2" },
  step3: { assignPmId: "pm1", freelancerId, shortlistTalentIds: shortlist },
});

/** The project as the payment code reads it: the created row plus its proposals. */
const createdProjectWithProposals = (state) => ({ ...state.projects[0], proposals: state.proposals });

for (const { totalBudget, commissionPercent } of [
  { totalBudget: 10001, commissionPercent: 30 },
  { totalBudget: 25000, commissionPercent: 50 },
  { totalBudget: 7777, commissionPercent: 45 },
]) {
  test(`setup: the client pays exactly the budget typed (₹${totalBudget}, ${commissionPercent}% commission) and the expert gets the share`, async () => {
    const state = setupWorld({ commissionPercent });
    const res = await invoke(createPmProjectSetup, {
      user: { id: "pm1" },
      body: setupBody({ totalBudget, shortlist: ["exp2"] }),
    });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));

    const project = createdProjectWithProposals(state);
    // Same as a staff direct assignment in createProject: legacy "v1" pricing, commission copied.
    assert.equal(project.paymentPlanVersion, "v1");
    assert.equal(project.paymentPlan.commissionPercent, commissionPercent);
    assert.equal(project.budget, totalBudget);

    const plan = resolveProjectPaymentPlan(project);
    assert.equal(plan.totalAmount, totalBudget);
    assert.equal(
      plan.installments.reduce((sum, installment) => sum + installment.amount, 0),
      totalBudget
    );
    const expertShare = Math.round((totalBudget * (100 - commissionPercent)) / 100);
    assert.equal(plan.freelancerPayAmount, expertShare);

    const accepted = state.proposals.find((proposal) => proposal.status === "ACCEPTED");
    assert.equal(resolveFreelancerPayForProposal(project, accepted), expertShare);

    // The shortlisted expert's invite is priced the same way.
    const invite = state.proposals.find((proposal) => proposal.status === "PENDING");
    assert.equal(invite.freelancerId, "exp2");
    assert.equal(resolveFreelancerPayForProposal(project, invite), expertShare);
    assert.deepEqual(state.synced, ["exp1"]);
  });
}

test("setup: an expert who is not approved yet cannot be assigned, and is skipped on the shortlist", async () => {
  let state = setupWorld();
  let res = await invoke(createPmProjectSetup, {
    user: { id: "pm1" },
    body: setupBody({ totalBudget: 5000, freelancerId: "pending" }),
  });
  assert.equal(res.statusCode, 400);

  state = setupWorld();
  res = await invoke(createPmProjectSetup, {
    user: { id: "pm1" },
    body: setupBody({ totalBudget: 5000, freelancerId: "", shortlist: ["pending", "exp2"] }),
  });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(state.proposals.map((proposal) => proposal.freelancerId), ["exp2"]);
  assert.equal(state.projects[0].serviceType, "Web Development");
  assert.equal(state.projects[0].timeline, "2 months");
});
