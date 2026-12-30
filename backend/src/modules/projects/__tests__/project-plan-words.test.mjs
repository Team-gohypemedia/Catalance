// The words the bot, the proposal and the receipt say for a project's plan must be the plan it is
// billed by: its copy, or for a project made before plans were copied, the V1 plan.
import test from "node:test";
import assert from "node:assert/strict";

import { LEGACY_V1_PAYMENT_PLAN, projectPlanForWords } from "../project-payment-plan.js";
import { describePaymentPlan, WEBSITE_PAYMENT_PLAN } from "../service-payment-plan.js";
import { planText } from "../../whatsapp-agent/sales/options-api.js";

test("a project's plan words: its copy, else the V1 plan; v2 and no project say nothing", () => {
  const copy = { parts: WEBSITE_PAYMENT_PLAN.parts.map((part) => ({ ...part })) };
  assert.deepEqual(projectPlanForWords({ id: "p1", paymentPlan: copy, paymentPlanVersion: "v1" }).parts.map((p) => p.dueAfterCompletedPhases), [0, 2, 3]);
  assert.equal(projectPlanForWords({ id: "p2", paymentPlan: null, paymentPlanVersion: "v1" }), LEGACY_V1_PAYMENT_PLAN);
  assert.equal(projectPlanForWords({ id: "p3" }), LEGACY_V1_PAYMENT_PLAN);
  assert.equal(projectPlanForWords({ id: "p4", paymentPlanVersion: "v2" }), null);
  assert.equal(projectPlanForWords(null), null);
  assert.match(describePaymentPlan(LEGACY_V1_PAYMENT_PLAN), /^20% to start, 40% after phase 2 .* and 40% when phase 4 is done/);
});

test("the receipt line for an older project says phase 4; a new website project says before going live", () => {
  const older = planText({ language: "en", serviceKey: "website", project: { id: "p2", paymentPlan: null, paymentPlanVersion: "v1" } });
  assert.match(older, /phase 4/);
  const fresh = planText({ language: "en", serviceKey: "website", project: { id: "p1", paymentPlan: { parts: WEBSITE_PAYMENT_PLAN.parts.map((part) => ({ ...part })) } } });
  assert.match(fresh, /before going live/);
  assert.doesNotMatch(fresh, /phase 4/);
  const noProject = planText({ language: "en", serviceKey: "website" });
  assert.match(noProject, /before going live/);
});
