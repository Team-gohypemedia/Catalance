// WS-F4: commission setting, expert-only views and payouts tied to approvals. Fakes only, no database.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_COMMISSION_PERCENT,
  keepCommissionSnapshot,
  normalizeCommissionPercent,
  readProjectCommissionPercent,
  withCommissionSnapshot,
} from "../commission.js";
import { CommissionSettingError, createCommissionSettingStore } from "../commission-setting.js";
import {
  QUOTE_PRICING_PLAN_VERSION,
  presentProjectPricingForViewer,
  resolveClientPriceForProposal,
  resolveFreelancerPayForProposal,
  resolveFreelancerPayFromClientPrice,
  resolveProposalAmountFromClientPrice,
  resolveProposalAmountFromFreelancerPay,
  toClientPrice,
  toFreelancerQuote,
} from "../project-pricing.js";
import { attachProjectPaymentPlan, resolveProjectPaymentPlan } from "../project-payment-plan.js";
import {
  allocatePayoutRequests,
  collectPhaseApprovalDates,
  describePayoutPart,
  presentPayoutPlanForFreelancer,
  resolveProjectPayoutPlan,
} from "../project-payout-plan.js";
import {
  checkPayoutRequestLimit,
  describeRequestParts,
  presentEarningsForFreelancer,
  summarizeFreelancerEarnings,
} from "../payout-earnings.js";
import {
  presentPaymentForFreelancer,
  presentProjectForFreelancer,
  stripBudgetText,
  stripMoneyKeys,
  stripUserSecrets,
} from "../freelancer-view.js";

// ------------------------------------------------------------------ fixtures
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
const phasesDone = (count) => Array.from({ length: count }, (_, index) => `${index + 1}-1`);

// v3: the accepted proposal is the expert's quote (50,000), the client pays 100,000 in 20/40/40.
const quoteProject = (overrides = {}) => ({
  id: "p1",
  ownerId: "client-1",
  title: "Website build",
  status: "IN_PROGRESS",
  paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION,
  budget: 100000,
  spent: 0,
  customSop: SOP,
  verifiedTasks: [],
  proposals: [
    { id: "q1", freelancerId: "fl-1", amount: 50000, status: "ACCEPTED", coverLetter: "Hi" },
    { id: "q2", freelancerId: "fl-2", amount: 40000, status: "REJECTED", coverLetter: "Hi" },
  ],
  ...overrides,
});

// ------------------------------------------------------------------ commission math
test("at the default 50% every pricing helper gives exactly the old numbers", () => {
  const legacyProject = { paymentPlanVersion: "v1", paymentPlan: null };
  const snapshotAt50 = { paymentPlanVersion: "v3", paymentPlan: { commissionPercent: 50 } };
  for (const value of [0, 1, 3, 999, 1001, 25000, 33333, 100000, 123457]) {
    for (const project of [null, undefined, legacyProject, snapshotAt50]) {
      assert.equal(toClientPrice(value, project), value * 2);
      assert.equal(toFreelancerQuote(value, project), Math.round(value / 2));
      assert.equal(resolveFreelancerPayFromClientPrice(value, project), Math.round(value * 0.5));
    }
  }
  const legacy = quoteProject({ paymentPlanVersion: "v1" });
  assert.equal(resolveFreelancerPayForProposal(legacy, { amount: 50001 }), Math.round(50001 * 0.5));
  assert.equal(resolveClientPriceForProposal(quoteProject(), { amount: 25000 }), 50000);
  assert.equal(resolveProposalAmountFromClientPrice(quoteProject(), 100000), 50000);
});

test("a stray second argument (an array index) never changes a price", () => {
  assert.deepEqual([100, 200, 300].map(toClientPrice), [200, 400, 600]);
  assert.deepEqual([100, 201].map(toFreelancerQuote), [50, 101]);
  assert.deepEqual([100, 201].map(resolveFreelancerPayFromClientPrice), [50, 101]);
});

test("the commission copy on a project is used for that project only", () => {
  const at40 = quoteProject({ paymentPlan: { commissionPercent: 40 } });
  assert.equal(readProjectCommissionPercent(at40), 40);
  assert.equal(toClientPrice(60000, at40), 100000);
  assert.equal(toFreelancerQuote(100000, at40), 60000);
  assert.equal(resolveFreelancerPayFromClientPrice(100000, at40), 60000);
  assert.equal(resolveClientPriceForProposal(at40, { amount: 60000 }), 100000);
  // A project made before the setting (no copy) stays at 50%.
  const old = quoteProject();
  assert.equal(readProjectCommissionPercent(old), DEFAULT_COMMISSION_PERCENT);
  assert.equal(toClientPrice(60000, old), 120000);
  // A JSON string copy and the API payload forms are read too.
  assert.equal(readProjectCommissionPercent({ paymentPlan: JSON.stringify({ commissionPercent: 30 }) }), 30);
  assert.equal(readProjectCommissionPercent({ paymentPlanSnapshot: { commissionPercent: 35 } }), 35);
  // Invalid copies fall back to 50%.
  assert.equal(readProjectCommissionPercent({ paymentPlan: { commissionPercent: 0 } }), 50);
  assert.equal(readProjectCommissionPercent({ paymentPlan: { commissionPercent: 95 } }), 50);
  assert.equal(readProjectCommissionPercent({ paymentPlan: { commissionPercent: 33.5 } }), 50);
});

test("legacy proposals: an expert's own pay is stored as the client price", () => {
  const legacy = quoteProject({ paymentPlanVersion: "v1" });
  assert.equal(resolveProposalAmountFromFreelancerPay(legacy, 25000), 50000);
  assert.equal(resolveFreelancerPayForProposal(legacy, { amount: resolveProposalAmountFromFreelancerPay(legacy, 25000) }), 25000);
  assert.equal(resolveProposalAmountFromFreelancerPay(quoteProject(), 25000), 25000);
});

test("withCommissionSnapshot / keepCommissionSnapshot", () => {
  const plan = { parts: [{ percentage: 100 }] };
  assert.deepEqual(withCommissionSnapshot(plan, 40), { parts: [{ percentage: 100 }], commissionPercent: 40 });
  assert.equal(withCommissionSnapshot(plan, "abc"), plan);
  assert.equal(withCommissionSnapshot(null, 40), null);
  assert.deepEqual(keepCommissionSnapshot({ parts: [] }, { paymentPlan: { commissionPercent: 35 } }), { parts: [], commissionPercent: 35 });
  assert.deepEqual(keepCommissionSnapshot({ parts: [] }, { paymentPlan: null }), { parts: [] });
  assert.equal(normalizeCommissionPercent("45%"), 45);
  assert.equal(normalizeCommissionPercent(true), null);
});

test("a new percent applies to new projects only: running projects keep theirs", () => {
  const madeAt50 = quoteProject({ paymentPlan: withCommissionSnapshot({}, 50) });
  const madeAt30 = quoteProject({ id: "p2", paymentPlan: withCommissionSnapshot({}, 30) });
  assert.equal(resolveProjectPaymentPlan(madeAt50).totalAmount, 100000);
  // At 30% the same 50,000 quote costs the client 71,429.
  assert.equal(resolveProjectPaymentPlan(madeAt30).totalAmount, 71429);
  assert.equal(resolveProjectPayoutPlan(madeAt30).freelancerTotalShare, 50000);
});

test("the payload carries the commission without sending it", () => {
  const hydrated = attachProjectPaymentPlan(quoteProject({ paymentPlan: { commissionPercent: 40 } }));
  assert.equal(hydrated.paymentPlan.commissionPercent, 40);
  assert.equal(JSON.stringify(hydrated).includes("commissionPercent"), false);
  assert.equal("freelancerPayAmount" in hydrated.paymentPlan, false);
  // The pricing helpers still see it on the hydrated payload.
  assert.equal(readProjectCommissionPercent(hydrated), 40);
});

// ------------------------------------------------------------------ setting store (fake prisma)
const fakePrisma = () => {
  const settings = new Map();
  const versions = [];
  let clock = Date.UTC(2027, 0, 1);
  let nextId = 1;
  return {
    versions,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => settings.get(where.key) || null,
      upsert: async ({ where, create, update }) => {
        const row = settings.has(where.key) ? { ...settings.get(where.key), ...update } : { ...create };
        row.updatedAt = new Date(clock);
        settings.set(where.key, row);
        return row;
      },
    },
    whatsAppSettingVersion: {
      create: async ({ data }) => {
        clock += 1000;
        const row = { id: `v${nextId++}`, ...data, createdAt: new Date(clock) };
        versions.push(row);
        return { id: row.id };
      },
      findMany: async ({ where, orderBy, skip = 0, take }) => {
        let rows = versions.filter((row) => row.scope === where.scope);
        if (orderBy?.createdAt === "desc") rows = [...rows].sort((a, b) => b.createdAt - a.createdAt);
        rows = rows.slice(skip, take ? skip + take : undefined);
        return rows;
      },
      findUnique: async ({ where }) => versions.find((row) => row.id === where.id) || null,
      count: async ({ where }) => versions.filter((row) => row.scope === where.scope).length,
      deleteMany: async ({ where }) => {
        const ids = new Set(where.id.in);
        for (let index = versions.length - 1; index >= 0; index -= 1) if (ids.has(versions[index].id)) versions.splice(index, 1);
      },
    },
    user: { findMany: async () => [{ id: "admin-1", fullName: "Swarn" }] },
  };
};

test("commission setting: default, save, history and restore", async () => {
  const prisma = fakePrisma();
  const store = createCommissionSettingStore({ prisma, cacheMs: 0, logger: null });
  assert.deepEqual(
    { percent: (await store.get()).percent, isDefault: (await store.get()).isDefault },
    { percent: 50, isDefault: true },
  );
  assert.equal(await store.currentPercent(), 50);

  const saved = await store.set(40, { userId: "admin-1", note: "New pricing" });
  assert.equal(saved.percent, 40);
  assert.equal(saved.isDefault, false);
  const history = await store.history();
  // The first change also kept the default it replaced.
  assert.deepEqual(history.map((row) => row.percent), [40, 50]);
  assert.equal(history[0].note, "New pricing");
  assert.equal(history[0].createdByName, "Swarn");

  const restored = await store.restore(history[1].id, { userId: "admin-1" });
  assert.equal(restored.percent, 50);
  assert.deepEqual((await store.history()).map((row) => row.percent), [50, 40, 50]);
});

test("commission setting: rejects bad values and unknown versions", async () => {
  const store = createCommissionSettingStore({ prisma: fakePrisma(), cacheMs: 0, logger: null });
  for (const bad of [0, 91, 12.5, "abc", null]) {
    await assert.rejects(() => store.set(bad), CommissionSettingError);
  }
  await assert.rejects(() => store.restore("missing"), (error) => error instanceof CommissionSettingError && error.statusCode === 404);
  assert.equal((await store.get()).percent, 50);
});

test("commission setting: a read failure falls back to the last value or 50", async () => {
  const broken = { whatsAppBotSetting: { findUnique: async () => { throw new Error("db down"); } } };
  const store = createCommissionSettingStore({ prisma: broken, cacheMs: 0, logger: null });
  assert.equal(await store.currentPercent(), 50);
});

// ------------------------------------------------------------------ the expert never sees client money
test("an expert's project payload has their own pay only", () => {
  const project = quoteProject({
    spent: 60000,
    clientPrice: 100000,
    platformShare: 50000,
    budgetSummary: "₹1,00,000",
    description: "We need a site.\nBudget: ₹1,00,000\nBudget-friendly design please.",
    proposalJson: { summary: "Site", budget: { value: 100000 }, fields: [{ label: "Budget", value: "1L" }, { label: "Pages", value: "5" }] },
    owner: { id: "client-1", fullName: "Client", passwordHash: "x", resetPasswordToken: "y" },
    payments: [
      { id: "pay1", freelancerId: "fl-1", amount: 20000, freelancerAmount: 10000, platformFee: 10000 },
      { id: "pay2", freelancerId: "fl-2", amount: 10000, freelancerAmount: 5000, platformFee: 5000 },
    ],
  });
  const view = presentProjectForFreelancer(attachProjectPaymentPlan(project), { viewerId: "fl-1" });
  assert.equal(view.freelancerView, true);
  assert.equal(view.budget, 50000);
  assert.equal(view.freelancerPay, 50000);
  for (const field of ["spent", "clientPrice", "platformShare", "budgetSummary", "commissionPercent", "paymentPlanSnapshot"]) {
    assert.equal(field in view, false, field);
  }
  assert.equal(view.description.includes("1,00,000"), false);
  assert.equal(view.description.includes("Budget-friendly design please."), true);
  assert.deepEqual(view.proposalJson, { summary: "Site", fields: [{ label: "Pages", value: "5" }] });
  assert.deepEqual(view.proposals.map((proposal) => proposal.amount), [50000, 0]);
  assert.equal("passwordHash" in view.owner, false);
  assert.deepEqual(view.payments.map((payment) => [payment.id, payment.amount, "platformFee" in payment]), [["pay1", 10000, false]]);
  // Plan amounts are the expert's share of each installment (20/40/40 of 100,000 -> 10/20/20 thousand).
  assert.equal(view.paymentPlan.amountsAreFreelancerShare, true);
  assert.deepEqual(view.paymentPlan.installments.map((installment) => installment.amount), [10000, 20000, 20000]);
  const text = JSON.stringify(view);
  for (const leak of ["100000", "60000", "clientAmount", "platformFee"]) assert.equal(text.includes(leak), false, leak);
});

test("the client's brief in a cover letter loses its budget lines for the expert", () => {
  const project = quoteProject({
    proposals: [{ id: "q1", freelancerId: "fl-1", amount: 50000, status: "ACCEPTED", coverLetter: "Business: Cafe\nBudget: ₹1,00,000\nPages: 5" }],
  });
  const view = presentProjectForFreelancer(project, { viewerId: "fl-1" });
  assert.equal(view.proposals[0].coverLetter, "Business: Cafe\nPages: 5");
});

test("presentProjectPricingForViewer: client, admin and expert", () => {
  const project = attachProjectPaymentPlan(quoteProject({ paymentPlan: { commissionPercent: 40 } }));
  const forOwner = presentProjectPricingForViewer(project, { viewerId: "client-1", viewerRole: "CLIENT" });
  assert.equal("freelancerPay" in forOwner, false);
  assert.equal("commissionPercent" in forOwner, false);
  assert.equal("platformShare" in forOwner, false);
  assert.deepEqual(forOwner.proposals.map((proposal) => "freelancerPay" in proposal), [false, false]);

  const forAdmin = presentProjectPricingForViewer(project, { viewerRole: "ADMIN" });
  assert.equal(forAdmin.commissionPercent, 40);
  assert.equal(forAdmin.freelancerPay, 50000);

  const forExpert = presentProjectPricingForViewer(project, { viewerId: "fl-1", viewerRole: "FREELANCER" });
  assert.equal(forExpert.freelancerView, true);
  assert.equal(forExpert.budget, 50000);
  assert.equal("clientPrice" in forExpert, false);
  // Someone with no role who is not the owner gets the expert view, never the client's numbers.
  assert.equal(presentProjectPricingForViewer(project, { viewerId: "stranger" }).freelancerView, true);
});

test("stripBudgetText, stripMoneyKeys, stripUserSecrets and payment rows", () => {
  assert.equal(
    stripBudgetText("## Goals\nSell more\n## Budget\n₹50,000\n## Timeline\n4 weeks"),
    "## Goals\nSell more\n## Timeline\n4 weeks",
  );
  assert.equal(stripBudgetText("- **What is your budget?** ₹20,000\n- Pages: 5"), "- Pages: 5");
  assert.equal(stripBudgetText("Cost effective hosting"), "Cost effective hosting");
  assert.deepEqual(stripMoneyKeys({ a: 1, totalPrice: 2, nested: { amount: 3, ok: true } }), { a: 1, nested: { ok: true } });
  assert.deepEqual(stripUserSecrets({ id: "u", passwordHash: "h", otpCode: "1" }), { id: "u" });
  assert.deepEqual(presentPaymentForFreelancer({ id: "x", amount: 100, freelancerAmount: 50, platformFee: 50 }), { id: "x", amount: 50, freelancerAmount: 50 });
});

// ------------------------------------------------------------------ payouts tied to approvals
const approvedProject = (overrides = {}) =>
  quoteProject({
    paymentPlan: { commissionPercent: 50 }, // made with this release (old projects keep the old payout rule)
    spent: 60000, // parts 1 and 2 paid by the client
    verifiedTasks: phasesDone(2), // phases 1 and 2 approved
    aiPm: { phases: [{ order: 1, clientApprovedAt: "2027-01-01T06:00:00Z" }, { order: 2, clientApprovedAt: "2027-01-03T06:00:00Z" }] },
    ...overrides,
  });

test("a part becomes payable once it is approved and paid by the client", () => {
  const plan = resolveProjectPayoutPlan(approvedProject());
  assert.deepEqual(
    plan.parts.map((part) => [part.sequence, part.amount, part.approvalPhase, part.status, part.payableAmount]),
    [
      [1, 10000, 1, "PAYABLE", 10000],
      [2, 20000, 2, "PAYABLE", 20000],
      [3, 20000, 4, "WAITING_APPROVAL", 0],
    ],
  );
  assert.equal(plan.earnedAmount, 30000);
  assert.equal(plan.availableAmount, 30000);
  assert.equal(describePayoutPart(plan.parts[1]), "Part 2 approved on 3 Jan: ₹20,000 payable");
  assert.equal(describePayoutPart(plan.parts[2]), "Part 3: ₹20,000 payable when Handover is approved");
});

test("approved but not paid by the client is not payable yet", () => {
  const plan = resolveProjectPayoutPlan(approvedProject({ spent: 20000 }));
  assert.deepEqual(plan.parts.map((part) => part.status), ["PAYABLE", "WAITING_CLIENT_PAYMENT", "WAITING_APPROVAL"]);
  assert.equal(plan.availableAmount, 10000);
});

test("a paid part is payable only after its phase is approved", () => {
  const plan = resolveProjectPayoutPlan(approvedProject({ verifiedTasks: [] }));
  assert.deepEqual(plan.parts.map((part) => part.status), ["WAITING_APPROVAL", "WAITING_APPROVAL", "WAITING_APPROVAL"]);
  assert.equal(plan.availableAmount, 0);
});

test("requests and payouts are matched to the parts oldest first", () => {
  const plan = resolveProjectPayoutPlan(approvedProject(), {
    payoutRequests: [
      { id: "r1", freelancerId: "fl-1", amount: 10000, status: "PAID", createdAt: "2027-01-02" },
      { id: "r2", freelancerId: "fl-1", amount: 5000, status: "PENDING", createdAt: "2027-01-04" },
      { id: "r3", freelancerId: "fl-1", amount: 9000, status: "REJECTED", createdAt: "2027-01-05" },
    ],
  });
  assert.deepEqual(plan.parts.map((part) => [part.status, part.payableAmount]), [["PAID", 0], ["PAYABLE", 15000], ["WAITING_APPROVAL", 0]]);
  assert.deepEqual(plan.allocations["request:r2"], [{ sequence: 2, amount: 5000 }]);
  assert.equal(plan.availableAmount, 15000);
  assert.equal(plan.paidOutAmount, 10000);
  // The Payment row written when a request is marked PAID does not count twice.
  const withRow = resolveProjectPayoutPlan(approvedProject(), {
    payoutRequests: [{ id: "r1", freelancerId: "fl-1", amount: 10000, status: "PAID", createdAt: "2027-01-02" }],
    payments: [{ id: "m1", freelancerId: "fl-1", freelancerAmount: 10000, status: "COMPLETED", description: "Payout request r1 marked as PAID by admin" }],
  });
  assert.equal(withRow.availableAmount, 20000);
});

test("allocatePayoutRequests splits one request over two parts", () => {
  const { byEntry, byPart, overflow } = allocatePayoutRequests(
    [{ sequence: 1, amount: 100 }, { sequence: 2, amount: 100 }],
    [{ id: "a", amount: 150, createdAt: 1 }, { id: "b", amount: 80, createdAt: 2, paid: true }],
  );
  assert.deepEqual(byEntry.a, [{ sequence: 1, amount: 100 }, { sequence: 2, amount: 50 }]);
  assert.deepEqual(byEntry.b, [{ sequence: 2, amount: 50 }]);
  assert.deepEqual(byPart[2], { requested: 50, paidOut: 50 });
  assert.equal(overflow, 30);
});

test("a completed project counts every part as approved; a bypassed project as paid", () => {
  const completed = resolveProjectPayoutPlan(approvedProject({ status: "COMPLETED", spent: 100000, verifiedTasks: [] }));
  assert.equal(completed.availableAmount, 50000);
  const bypassed = resolveProjectPayoutPlan(approvedProject({ spent: 0, paymentStatus: "BYPASSED_SUBADMIN" }));
  assert.equal(bypassed.availableAmount, 30000);
});

test("after a change of expert each expert earns only their own parts", () => {
  const project = approvedProject();
  const replacedAt = new Date("2027-01-02T00:00:00Z");
  const before = resolveProjectPayoutPlan(project, { freelancerId: "fl-old", earnedUntil: replacedAt });
  assert.deepEqual(before.parts.map((part) => part.status), ["PAYABLE", "OTHER_EXPERT", "OTHER_EXPERT"]);
  const after = resolveProjectPayoutPlan(project, {
    earnedAfter: replacedAt,
    payoutRequests: [{ id: "n1", freelancerId: "fl-1", amount: 5000, status: "PENDING", createdAt: "2027-01-04" }],
  });
  assert.deepEqual(after.parts.map((part) => part.status), ["OTHER_EXPERT", "PAYABLE", "WAITING_APPROVAL"]);
  // The new expert's request belongs to their part (Part 2), not to the earlier expert's Part 1.
  assert.deepEqual(after.allocations["request:n1"], [{ sequence: 2, amount: 5000 }]);
  assert.equal(after.availableAmount, 15000);
});

test("collectPhaseApprovalDates reads AI PM and PM approvals, earliest first", () => {
  const dates = collectPhaseApprovalDates({
    aiPm: { phases: [{ order: 2, clientApprovedAt: "2027-01-05" }, { order: 3, clientApprovedAt: null }] },
    milestoneApprovals: [{ phase: 2, createdAt: "2027-01-03" }, { phase: 0, createdAt: "2027-01-01" }],
  });
  assert.deepEqual(Object.keys(dates), ["2"]);
  assert.equal(dates[2].toISOString().slice(0, 10), "2027-01-03");
});

test("the expert's payout plan has no client amounts", () => {
  const shown = presentPayoutPlanForFreelancer(resolveProjectPayoutPlan(approvedProject()));
  const text = JSON.stringify(shown);
  for (const leak of ["clientAmount", "projectBaseValue", "platformShare", "commissionPercent", "100000", "60000"]) {
    assert.equal(text.includes(leak), false, leak);
  }
  assert.equal(shown.parts[1].summary, "Part 2 approved on 3 Jan: ₹20,000 payable");
});

// ------------------------------------------------------------------ request limits
const earningsFor = ({ payoutRequests = [], project = approvedProject() } = {}) =>
  summarizeFreelancerEarnings({
    freelancerId: "fl-1",
    proposals: [{ ...project.proposals[0], projectId: project.id, project }],
    payoutRequests,
    payments: [],
  });

test("a payout request can not be more than what is payable now", () => {
  const earnings = earningsFor();
  assert.equal(earnings.totals.available, 30000);
  assert.deepEqual(checkPayoutRequestLimit(earnings, { projectId: "p1", amount: 30000 }), { ok: true, limit: 30000, message: "" });
  const over = checkPayoutRequestLimit(earnings, { projectId: "p1", amount: 30001 });
  assert.equal(over.ok, false);
  assert.equal(over.limit, 30000);
  assert.match(over.message, /up to ₹30,000/);
  // A general request (no project) still works as before, up to the total payable.
  assert.equal(checkPayoutRequestLimit(earnings, { projectId: null, amount: 100 }).ok, true);
  const noProject = checkPayoutRequestLimit(earnings, { projectId: null, amount: 30001 });
  assert.equal(noProject.ok, false);
  assert.match(noProject.message, /up to ₹30,000 right now/);
  const otherProject = checkPayoutRequestLimit(earnings, { projectId: "nope", amount: 100 });
  assert.equal(otherProject.ok, false);
});

test("nothing payable explains which part comes next", () => {
  const waitingPayment = earningsFor({
    project: approvedProject({ spent: 20000 }),
    payoutRequests: [{ id: "r1", freelancerId: "fl-1", projectId: "p1", amount: 10000, status: "PENDING", createdAt: "2027-01-02" }],
  });
  const first = checkPayoutRequestLimit(waitingPayment, { projectId: "p1", amount: 1 });
  assert.equal(first.ok, false);
  assert.match(first.message, /Part 2 \(₹20,000\) becomes payable when the client pays for it/);

  const waitingApproval = earningsFor({ project: approvedProject({ verifiedTasks: [] }) });
  const second = checkPayoutRequestLimit(waitingApproval, { projectId: "p1", amount: 1 });
  assert.equal(second.ok, false);
  assert.match(second.message, /Part 1 \(₹10,000\) becomes payable when Plan is approved and paid for/);
});

test("older general requests (no project) count against the total", () => {
  const earnings = earningsFor({
    payoutRequests: [{ id: "g1", freelancerId: "fl-1", projectId: null, amount: 25000, status: "APPROVED", createdAt: "2026-12-01" }],
  });
  assert.equal(earnings.totals.available, 5000);
  assert.equal(checkPayoutRequestLimit(earnings, { projectId: "p1", amount: 6000 }).ok, false);
  assert.equal(checkPayoutRequestLimit(earnings, { projectId: "p1", amount: 5000 }).ok, true);
});

test("each request shows the part and approval it belongs to", () => {
  const earnings = earningsFor({
    payoutRequests: [{ id: "r9", freelancerId: "fl-1", projectId: "p1", amount: 25000, status: "PENDING", createdAt: "2027-01-04" }],
  });
  const parts = describeRequestParts(earnings, "r9");
  assert.deepEqual(parts.map((part) => [part.label, part.amount, part.approvalPhase, part.isApproved]), [
    ["Part 1", 10000, 1, true],
    ["Part 2", 15000, 2, true],
  ]);
  assert.equal(parts[1].approvedAt.toISOString().slice(0, 10), "2027-01-03");
  const shown = presentEarningsForFreelancer(earnings);
  assert.equal(shown.projects[0].availableAmount, 5000);
  assert.equal(JSON.stringify(shown).includes("clientAmount"), false);
});

test("projects made before payouts were tied to approvals keep the old rule: the whole share can be requested", () => {
  // No commission copy on the project: made before this release.
  const old = approvedProject({ paymentPlan: null, spent: 0, verifiedTasks: [] });
  const plan = resolveProjectPayoutPlan(old);
  assert.deepEqual(plan.parts.map((part) => part.status), ["PAYABLE", "PAYABLE", "PAYABLE"]);
  assert.equal(plan.availableAmount, 50000, "the expert's whole share, as before");
  const requested = resolveProjectPayoutPlan(old, { payoutRequests: [{ id: "r1", projectId: "p1", freelancerId: "fl-1", amount: 30000, status: "PENDING", createdAt: "2027-01-02T06:00:00Z" }] });
  assert.equal(requested.availableAmount, 20000, "minus what was already requested");
  // Made with this release: the new rule.
  const fresh = resolveProjectPayoutPlan(approvedProject({ spent: 0, verifiedTasks: [] }));
  assert.equal(fresh.availableAmount, 0);
});
