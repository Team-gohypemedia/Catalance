// Payment plan per service (senior's doc "Admin Controls Needed", control 3): the plan rules, the
// service lookup + snapshot, and installments of a project that carries a snapshot.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PAYMENT_PLAN,
  WEBSITE_PAYMENT_PLAN,
  advancePercentage,
  clonePaymentPlan,
  defaultPaymentPlanFor,
  describePaymentPlan,
  isWebsiteService,
  validatePaymentPlan,
} from "../service-payment-plan.js";
import {
  clearServicePaymentPlanCache,
  paymentPlanSnapshotFor,
  resolveServicePaymentPlan,
  resolveServicePaymentPlanDetails,
  SERVICE_PLAN_CACHE_MS,
} from "../service-plan-lookup.js";
import {
  attachProjectPaymentPlan,
  buildPlanInstallmentAmounts,
  hasProjectChatUnlocked,
  readProjectPlanSnapshot,
  resolveProjectPaymentPlan,
} from "../project-payment-plan.js";
import { resolveInstallmentPaymentUpdate } from "../manual-payment.js";
import {
  buildPhaseOrderMap,
  isTaskPhaseLockedByPayment,
} from "../../../../../src/shared/lib/project-verification-gates.js";

// ------------------------------------------------------------------ fixtures
const SOP = {
  phases: [
    { id: "1", name: "Onboarding & Requirements" },
    { id: "2", name: "Core Execution & 50% Delivery" },
    { id: "3", name: "Final Execution & 100% Delivery" },
    { id: "4", name: "QA, Handover & Closure" },
  ],
  tasks: [
    { id: "a", phase: "1" },
    { id: "b", phase: "2" },
    { id: "c", phase: "3" },
    { id: "d", phase: "4" },
  ],
};
const verified = (phases) => ["1-a", "2-b", "3-c", "4-d"].slice(0, phases);

const project = ({ total = 100000, spent = 0, phasesDone = 0, plan = undefined, version = "v1", ...rest } = {}) => ({
  id: "p1",
  title: "Website for a cafe",
  status: spent > 0 ? "IN_PROGRESS" : "AWAITING_PAYMENT",
  spent,
  customSop: SOP,
  verifiedTasks: verified(phasesDone),
  paymentPlanVersion: version,
  ...(plan !== undefined ? { paymentPlan: plan } : {}),
  proposals: [{ id: "pr1", status: "ACCEPTED", amount: total, freelancerId: "f1" }],
  ...rest,
});

const plan = (...parts) => ({ parts: parts.map(([percentage, dueAfterCompletedPhases, label]) => ({ percentage, dueAfterCompletedPhases, label: { en: label } })) });

const fakePrisma = (rows, { fail = false, withColumn = true } = {}) => {
  const calls = { findMany: 0 };
  return {
    calls,
    _runtimeDataModel: { models: { Project: { fields: [{ name: "paymentPlanVersion" }, ...(withColumn ? [{ name: "paymentPlan" }] : [])] } } },
    service: {
      findMany: async () => {
        calls.findMany += 1;
        if (fail) throw new Error("db down");
        return rows;
      },
    },
  };
};

const SERVICES = [
  { id: "svc_web", slug: "website_uiux", name: "Web Development", paymentPlan: null },
  { id: "svc_seo", slug: "seo", name: "SEO (Search Engine Optimisation)", paymentPlan: plan([30, 0, "to start"], [70, 3, "after the first report"]) },
  { id: "svc_smm", slug: "social_media_marketing_organic", name: "Social Media Marketing (Organic)", paymentPlan: { parts: [{ percentage: 90, dueAfterCompletedPhases: 0, label: "x" }] } },
];

// ------------------------------------------------------------------ the plan rules
describe("service payment plan rules", () => {
  it("the website proposal reads 20% / 40% after design / 40% before going live", () => {
    assert.equal(describePaymentPlan(WEBSITE_PAYMENT_PLAN), "20% to start, 40% after the design is approved and 40% before going live");
    assert.equal(describePaymentPlan(WEBSITE_PAYMENT_PLAN, { language: "hinglish" }), "20% shuru karne ke liye, 40% design approve hone par aur 40% live jaane se pehle");
    assert.equal(advancePercentage(WEBSITE_PAYMENT_PLAN), 20);
    assert.deepEqual(WEBSITE_PAYMENT_PLAN.parts.map((part) => [part.percentage, part.dueAfterCompletedPhases]), [[20, 0], [40, 2], [40, 3]]);
    assert.deepEqual(DEFAULT_PAYMENT_PLAN.parts.map((part) => [part.percentage, part.dueAfterCompletedPhases]), [[20, 0], [40, 2], [40, 3]]);
  });

  it("validation errors are plain sentences", () => {
    assert.deepEqual(validatePaymentPlan(null).errors, ["Add at least one part to the payment plan."]);
    const { value, errors } = validatePaymentPlan(plan([20, 1, "to start"], [50, 2, ""], [20, 1, "later"]));
    assert.equal(value, null);
    assert.ok(errors.includes("Part 1 is always paid before the work starts (phase 0)."));
    assert.ok(errors.some((error) => /Part 2: write when it is due/.test(error)));
    assert.ok(errors.includes("Part 3 can't be due before part 2."));
    assert.ok(errors.includes("The parts add up to 90%. They must add up to 100%."));
    const tooMany = validatePaymentPlan(plan([20, 0, "a"], [20, 1, "b"], [20, 2, "c"], [20, 3, "d"], [10, 4, "e"], [10, 4, "f"]));
    assert.ok(tooMany.errors.includes("A payment plan can have at most 5 parts."));
    assert.ok(validatePaymentPlan(plan([50, 0, "a"], [50, 5, "b"])).errors.some((error) => /from 0 \(before the start\) to 4/.test(error)));
    assert.ok(validatePaymentPlan(plan([50, 0, "a"], [50, 0, "b"])).errors.includes("Only part 1 can be due before the work starts."));
    assert.ok(validatePaymentPlan(plan([50.5, 0, "a"], [49.5, 2, "b"])).errors.some((error) => /whole number/.test(error)));
  });

  it("website-type services get the website words by default", () => {
    assert.equal(isWebsiteService("website_uiux"), true);
    assert.equal(isWebsiteService("Web Development"), true);
    assert.equal(isWebsiteService("Website Development"), true);
    assert.equal(isWebsiteService("store"), true);
    assert.equal(isWebsiteService("Software Development (Web / SaaS / Custom Systems)"), false);
    assert.equal(isWebsiteService("seo", "SEO"), false);
    assert.equal(defaultPaymentPlanFor("seo"), DEFAULT_PAYMENT_PLAN);
    assert.equal(defaultPaymentPlanFor(null, "Web Development"), WEBSITE_PAYMENT_PLAN);
    const copy = clonePaymentPlan(WEBSITE_PAYMENT_PLAN);
    assert.equal(Object.isFrozen(copy.parts[0]), false);
    assert.deepEqual(validatePaymentPlan(copy).value.parts[1].label, { en: "after the design is approved", hinglish: "design approve hone par", hi: "डिज़ाइन मंज़ूर होने पर" });
  });
});

// ------------------------------------------------------------------ lookup + snapshot
describe("resolveServicePaymentPlan / paymentPlanSnapshotFor", () => {
  it("finds the service by slug, name, Service id, Bot Control id and Sales Bot key", async () => {
    clearServicePaymentPlanCache();
    const prisma = fakePrisma(SERVICES);
    assert.equal(await resolveServicePaymentPlan({ prisma, serviceSlug: "website_uiux" }), WEBSITE_PAYMENT_PLAN);
    assert.equal(await resolveServicePaymentPlan({ prisma, salesKey: "website" }), WEBSITE_PAYMENT_PLAN);
    assert.equal(await resolveServicePaymentPlan({ prisma, salesKey: "store" }), WEBSITE_PAYMENT_PLAN);
    const seoBySales = await resolveServicePaymentPlan({ prisma, salesKey: "seo" });
    assert.deepEqual(seoBySales.parts.map((part) => part.percentage), [30, 70]);
    const seoById = await resolveServicePaymentPlanDetails({ prisma, serviceId: "svc_seo" });
    assert.equal(seoById.service.slug, "seo");
    assert.equal(seoById.isDefault, false);
    const seoByName = await resolveServicePaymentPlanDetails({ prisma, serviceName: "SEO (Search Engine Optimisation)" });
    assert.equal(seoByName.service.id, "svc_seo");
    // Bot Control ids are Service slugs; an agency value uses the first service found
    assert.equal((await resolveServicePaymentPlanDetails({ prisma, serviceId: "seo" })).service.id, "svc_seo");
    assert.equal((await resolveServicePaymentPlanDetails({ prisma, serviceSlug: "unknown, seo" })).service.id, "svc_seo");
    // a saved plan that no longer passes the rules → the default
    const smm = await resolveServicePaymentPlanDetails({ prisma, salesKey: "social" });
    assert.equal(smm.service.slug, "social_media_marketing_organic");
    assert.equal(smm.plan, DEFAULT_PAYMENT_PLAN);
    assert.equal(smm.isDefault, true);
    // nothing found → default (website words when the name says website)
    assert.equal(await resolveServicePaymentPlan({ prisma, serviceName: "Something new" }), DEFAULT_PAYMENT_PLAN);
    assert.equal(await resolveServicePaymentPlan({ prisma, serviceName: "Website Development" }), WEBSITE_PAYMENT_PLAN);
  });

  it("never throws: a database error gives the default plan", async () => {
    clearServicePaymentPlanCache();
    const quiet = console.warn;
    console.warn = () => {};
    try {
      assert.equal(await resolveServicePaymentPlan({ prisma: fakePrisma([], { fail: true }), salesKey: "website" }), WEBSITE_PAYMENT_PLAN);
      assert.equal(await resolveServicePaymentPlan({ prisma: fakePrisma([], { fail: true }), serviceSlug: "seo" }), DEFAULT_PAYMENT_PLAN);
    } finally {
      console.warn = quiet;
    }
  });

  it("caches the service rows for about 30 s; the admin save clears it", async () => {
    clearServicePaymentPlanCache();
    const prisma = fakePrisma(SERVICES);
    const t0 = 1_000_000;
    await resolveServicePaymentPlan({ prisma, salesKey: "seo", now: t0 });
    await resolveServicePaymentPlan({ prisma, salesKey: "website", now: t0 + 1000 });
    await resolveServicePaymentPlan({ prisma, salesKey: "seo", now: t0 + SERVICE_PLAN_CACHE_MS - 1 });
    assert.equal(prisma.calls.findMany, 1);
    await resolveServicePaymentPlan({ prisma, salesKey: "seo", now: t0 + SERVICE_PLAN_CACHE_MS + 1 });
    assert.equal(prisma.calls.findMany, 2);
    clearServicePaymentPlanCache();
    await resolveServicePaymentPlan({ prisma, salesKey: "seo", now: t0 + SERVICE_PLAN_CACHE_MS + 2 });
    assert.equal(prisma.calls.findMany, 3);
  });

  it("the snapshot is a plain copy with the service slug; null on a client without the column", async () => {
    clearServicePaymentPlanCache();
    const snapshot = await paymentPlanSnapshotFor({ prisma: fakePrisma(SERVICES), serviceSlug: "website_uiux", serviceName: "Website Development" });
    assert.equal(snapshot.serviceSlug, "website_uiux");
    assert.deepEqual(snapshot.parts.map((part) => [part.percentage, part.dueAfterCompletedPhases, part.label.en]), [
      [20, 0, "to start"],
      [40, 2, "after the design is approved"],
      [40, 3, "before going live"],
    ]);
    assert.doesNotThrow(() => JSON.stringify(snapshot));
    snapshot.parts[0].percentage = 99; // a copy, the default stays as it is
    assert.equal(WEBSITE_PAYMENT_PLAN.parts[0].percentage, 20);
    assert.equal(await paymentPlanSnapshotFor({ prisma: fakePrisma(SERVICES, { withColumn: false }), serviceSlug: "seo" }), null);
  });
});

// ------------------------------------------------------------------ installments
describe("project installments from a service plan snapshot", () => {
  it("a legacy project (no snapshot) keeps exactly today's plan", () => {
    const legacy = resolveProjectPaymentPlan(project({ total: 100001 }));
    assert.equal(legacy.planSource, "v1");
    assert.equal(legacy.servicePlan, null);
    assert.deepEqual(legacy.installments.map((entry) => [entry.key, entry.label, entry.percentage, entry.dueAfterCompletedPhases, entry.amount]), [
      ["initial_deposit", "Initial 20% payment", 20, 0, 20000],
      ["phase_2_payment", "Phase 2 completion payment", 40, 2, 40000],
      ["final_payment", "Final project payment", 40, 4, 40001],
    ]);
    const v2 = resolveProjectPaymentPlan(project({ version: "v2" }));
    assert.deepEqual(v2.installments.map((entry) => [entry.percentage, entry.dueAfterCompletedPhases]), [[25, 2], [25, 3], [50, 4]]);
    // v3 (quote pricing) prices 2x the quote and splits like v1
    const v3 = resolveProjectPaymentPlan(project({ version: "v3", total: 50000 }));
    assert.deepEqual(v3.installments.map((entry) => [entry.amount, entry.dueAfterCompletedPhases]), [[20000, 0], [40000, 2], [40000, 4]]);
    // a null column is a legacy project too
    assert.equal(resolveProjectPaymentPlan(project({ plan: null })).planSource, "v1");
  });

  it("a website snapshot: 20% to start, 40% after phase 2, 40% after phase 3 (before going live)", () => {
    const result = resolveProjectPaymentPlan(project({ plan: clonePaymentPlan(WEBSITE_PAYMENT_PLAN), version: "v3", total: 50000 }));
    assert.equal(result.planSource, "service");
    assert.equal(result.planSummary, "20% to start, 40% after the design is approved and 40% before going live");
    assert.deepEqual(result.installments.map((entry) => [entry.sequence, entry.key, entry.label, entry.dueAfterCompletedPhases, entry.amount, entry.gstAmount, entry.totalWithGst]), [
      [1, "initial_deposit", "Initial 20% payment", 0, 20000, 3600, 23600],
      [2, "phase_2_payment", "Second 40% payment", 2, 40000, 7200, 47200],
      [3, "final_payment", "Final 40% payment", 3, 40000, 7200, 47200],
    ]);
    assert.equal(result.installments[0].dueLabel, "Required before the project can start.");
    assert.equal(result.installments[1].dueLabel, "Due after the design is approved, once phase 2 is fully verified.");
    assert.equal(result.installments[2].dueLabel, "Due before going live, once phase 3 is fully verified.");
    assert.deepEqual(result.installments[2].whenDue, { en: "before going live", hinglish: "live jaane se pehle", hi: "लाइव जाने से पहले" });
    assert.equal(result.nextDueInstallment.sequence, 1);
    assert.equal(result.isInitialPaymentPending, true);
    // the default plan's words already name the phase: no "once phase N" added
    const defaults = resolveProjectPaymentPlan(project({ plan: clonePaymentPlan(DEFAULT_PAYMENT_PLAN) }));
    assert.equal(defaults.installments[1].dueLabel, "Due after phase 2 (the first half of the work) is approved.");
  });

  it("2-, 4- and 5-part plans; amounts rounded with the remainder on the last part", () => {
    const two = resolveProjectPaymentPlan(project({ total: 99999, plan: plan([50, 0, "to start"], [50, 4, "at handover"]) }));
    assert.deepEqual(two.installments.map((entry) => [entry.label, entry.amount, entry.dueAfterCompletedPhases]), [
      ["Initial 50% payment", 50000, 0],
      ["Final 50% payment", 49999, 4],
    ]);
    const four = resolveProjectPaymentPlan(project({ total: 33333, plan: plan([25, 0, "a"], [25, 1, "b"], [25, 2, "c"], [25, 3, "d"]) }));
    assert.deepEqual(four.installments.map((entry) => entry.amount), [8333, 8333, 8333, 8334]);
    assert.equal(four.installments.reduce((sum, entry) => sum + entry.amount, 0), 33333);
    assert.deepEqual(four.installments.map((entry) => entry.label), ["Initial 25% payment", "Second 25% payment", "Third 25% payment", "Final 25% payment"]);
    const five = resolveProjectPaymentPlan(project({ total: 1003, plan: plan([10, 0, "a"], [15, 1, "b"], [15, 2, "c"], [30, 2, "d"], [30, 4, "e"]) }));
    assert.deepEqual(five.installments.map((entry) => entry.amount), [100, 150, 150, 301, 302]);
    assert.equal(new Set(five.installments.map((entry) => entry.key)).size, 5);
    assert.deepEqual(buildPlanInstallmentAmounts(10, [33, 33, 34]), [3, 3, 4]);
    assert.deepEqual(buildPlanInstallmentAmounts(1, [50, 50]), [1, 0]);
    const single = resolveProjectPaymentPlan(project({ total: 5000, plan: plan([100, 0, "to start"]) }));
    assert.deepEqual(single.installments.map((entry) => [entry.label, entry.amount]), [["Full project payment", 5000]]);
  });

  it("due, paid and fully paid follow the snapshot (last part after phase 3)", () => {
    const website = clonePaymentPlan(WEBSITE_PAYMENT_PLAN);
    const afterKickoff = resolveProjectPaymentPlan(project({ plan: website, spent: 20000, phasesDone: 1 }));
    assert.equal(afterKickoff.nextDueInstallment, null);
    const afterPhase2 = resolveProjectPaymentPlan(project({ plan: website, spent: 20000, phasesDone: 2 }));
    assert.equal(afterPhase2.nextDueInstallment.sequence, 2);
    const afterPhase3 = resolveProjectPaymentPlan(project({ plan: website, spent: 60000, phasesDone: 3 }));
    assert.equal(afterPhase3.nextDueInstallment.sequence, 3);
    assert.equal(afterPhase3.isFullyPaid, false);
    // the same project on the legacy plan waits for phase 4
    assert.equal(resolveProjectPaymentPlan(project({ spent: 60000, phasesDone: 3 })).nextDueInstallment, null);
    const paid = resolveProjectPaymentPlan(project({ plan: website, spent: 100000, phasesDone: 3 }));
    assert.equal(paid.isFullyPaid, true);
    assert.equal(paid.nextUnpaidInstallment, null);
    // recording the final part after phase 3 does not complete the project (phase 4 is still open)
    const update = resolveInstallmentPaymentUpdate({ project: { status: "IN_PROGRESS" }, paymentPlan: afterPhase3, installment: afterPhase3.nextDueInstallment });
    assert.deepEqual(update, { nextSpentAmount: 100000, nextStatus: "IN_PROGRESS" });
  });

  it("phase lock: with the last part due after phase 3, phase 4 is locked until it is paid", () => {
    const website = clonePaymentPlan(WEBSITE_PAYMENT_PLAN);
    const lockedFor = (state, phaseId) => {
      const paymentPlan = resolveProjectPaymentPlan(state);
      return isTaskPhaseLockedByPayment({ phaseId, phaseOrderMap: buildPhaseOrderMap(paymentPlan.phases), paymentPlan });
    };
    // nothing paid: every phase is locked
    assert.equal(lockedFor(project({ plan: website, phasesDone: 0 }), "1"), true);
    // kickoff paid: phases 1-2 open, phase 3 too until the 40% is due
    assert.equal(lockedFor(project({ plan: website, spent: 20000, phasesDone: 1 }), "2"), false);
    // phases 1-2 verified, 40% due: phase 3 locked
    assert.equal(lockedFor(project({ plan: website, spent: 20000, phasesDone: 2 }), "3"), true);
    assert.equal(lockedFor(project({ plan: website, spent: 60000, phasesDone: 2 }), "3"), false);
    // phase 3 verified, final 40% due: phase 4 locked until paid
    assert.equal(lockedFor(project({ plan: website, spent: 60000, phasesDone: 3 }), "4"), true);
    assert.equal(lockedFor(project({ plan: website, spent: 100000, phasesDone: 3 }), "4"), false);
    // legacy: phase 4 is never locked by the final payment (it is due after phase 4)
    assert.equal(lockedFor(project({ spent: 60000, phasesDone: 3 }), "4"), false);
  });

  it("a part can not wait for more phases than the SOP has", () => {
    const threePhases = { phases: SOP.phases.slice(0, 3), tasks: SOP.tasks.slice(0, 3) };
    const result = resolveProjectPaymentPlan(project({ customSop: threePhases, plan: plan([20, 0, "a"], [80, 4, "at handover"]) }));
    assert.equal(result.installments[1].dueAfterCompletedPhases, 3);
  });

  it("chat unlock and the WhatsApp first installment use part 1", () => {
    const custom = plan([30, 0, "to start"], [70, 3, "before going live"]);
    assert.equal(hasProjectChatUnlocked(project({ plan: custom })), false);
    assert.equal(hasProjectChatUnlocked(project({ plan: custom, spent: 30000 })), true);
    const first = resolveProjectPaymentPlan({ ...project({ plan: custom, version: "v3", total: 25000 }), spent: 0 }).installments[0];
    assert.deepEqual([first.sequence, first.percentage, first.amount, first.gstAmount, first.totalWithGst], [1, 30, 15000, 2700, 17700]);
  });

  it("the attached API plan keeps the snapshot readable (re-resolving gives the same plan)", () => {
    const stored = project({ plan: clonePaymentPlan(WEBSITE_PAYMENT_PLAN), spent: 20000, phasesDone: 2 });
    const attached = attachProjectPaymentPlan(stored);
    assert.equal(attached.paymentPlan.planSource, "service");
    assert.deepEqual(attached.paymentPlanSnapshot.parts, readProjectPlanSnapshot(stored).parts);
    const again = resolveProjectPaymentPlan(attached);
    assert.deepEqual(again.installments, attached.paymentPlan.installments);
    const reattached = attachProjectPaymentPlan({ ...attached, proposals: [] });
    assert.equal(reattached.paymentPlan, null);
    assert.ok(readProjectPlanSnapshot(reattached));
    // a legacy project stays legacy through attach
    const legacy = attachProjectPaymentPlan(project());
    assert.equal(legacy.paymentPlanSnapshot, null);
    assert.equal(resolveProjectPaymentPlan(legacy).planSource, "v1");
  });
});
