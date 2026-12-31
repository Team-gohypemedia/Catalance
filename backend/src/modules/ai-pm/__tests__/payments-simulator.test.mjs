// WS-D: the Test lab scripts "Payment point" and "Final handover" (brain/simulator.js with the made-up
// Razorpay of brain/sandbox-payments.js). The REAL engine and messenger: payment texts are fixed texts that
// may name amounts (messenger FIXED_TEXT_KINDS / MONEY_OK_KINDS), so the request is SENT. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/payments-simulator.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { runAiPmSimulation, SIMULATION_SCENARIOS } from "../brain/simulator.js";
import { SANDBOX_REVIEWS_URL } from "../brain/sandbox-payments.js";

const scenario = (id) => SIMULATION_SCENARIOS.find((item) => item.id === id);
const REQUEST_STATUSES = new Set(["SENT"]);

test("the two payment scripts are ready-made, with plain titles and the client's pay step", () => {
  for (const id of ["payment-point", "final-handover"]) {
    const item = scenario(id);
    assert.ok(item, id);
    assert.ok(item.steps.some((step) => step.action === "pay"), id);
  }
  assert.equal(scenario("payment-point").title, "Payment point");
  assert.equal(scenario("final-handover").title, "Final handover");
});

test("Payment point: part 3 waits, the client gets the link with the plan's amounts, pays, is thanked and part 3 starts", async () => {
  const result = await runAiPmSimulation({ steps: scenario("payment-point").steps });
  assert.ok(result.steps.every((step) => !step.problem), JSON.stringify(result.steps.map((step) => step.problem).filter(Boolean)));
  const [, , , , approve1, , approve2, nextMorning, pay] = result.steps; // step 1: the client sends the files (WS-B2)

  assert.ok(approve1.changes.includes("Phase “Onboarding & Requirements” is approved by the client and complete in Catalance"), approve1.changes.join(" | "));
  assert.ok(approve1.messages.some((message) => message.kind === "THANKS" && message.to === "CLIENT"));
  assert.ok(!approve1.escalations.some((escalation) => escalation.type === "PHASE_READY"), "Rules default: no PM confirmation");

  assert.ok(approve2.changes.includes("Phase “Final Execution & 100% Delivery” waits for the client's payment before it starts"), approve2.changes.join(" | "));
  const request = approve2.messages.find((message) => message.kind === "PAYMENT_REQUEST");
  assert.ok(request, "the payment link goes to the client");
  assert.equal(request.to, "CLIENT");
  assert.ok(REQUEST_STATUSES.has(request.status), request.status);
  assert.match(request.body, /40% of the project, ₹20,000 \+ ₹3,600 GST = ₹23,600\. You can pay securely here: https:\/\/rzp\.io\/i\/testlab1$/);
  const wait = approve2.messages.find((message) => message.kind === "NOTE" && message.to === "FREELANCER");
  assert.match(wait.body, /starts soon/);
  assert.ok(!/₹|payment/i.test(wait.body), "nothing about money to the expert");

  if (request.status === "SENT") {
    assert.ok(nextMorning.messages.some((message) => message.kind === "PAYMENT_REMINDER"), "one reminder the next working morning");
  }
  assert.ok(!nextMorning.messages.some((message) => message.kind === "DAILY_TASKS" && /Develop all remaining inner pages/.test(message.body)), "the waiting part's tasks are not sent");

  assert.equal(pay.actor, "client");
  assert.match(pay.label, /pays/);
  assert.equal(pay.changes[0], "The client paid ₹23,600 (Second 40% payment, GST included) with the payment link. Test lab: a made-up Razorpay payment, no money moved.");
  assert.ok(pay.changes.includes("Phase “Final Execution & 100% Delivery” has started: the client paid for it"), pay.changes.join(" | "));
  assert.equal(pay.messages.find((message) => message.kind === "THANKS").body, 'Thank you, Priya. All set for the next part: work on "Final Execution & 100% Delivery" starts now.');
  assert.match(pay.messages.find((message) => message.kind === "DAILY_TASKS").body, /Develop all remaining inner pages and features/);
  assert.deepEqual(result.project.phases.map((phase) => phase.status), ["APPROVED", "APPROVED", "IN_PROGRESS", "PENDING"]);
});

test("Final handover: every part approved and paid, the handover goes to the client and the project is delivered", async () => {
  const result = await runAiPmSimulation({ steps: scenario("final-handover").steps });
  assert.ok(result.steps.every((step) => !step.problem), JSON.stringify(result.steps.map((step) => step.problem).filter(Boolean)));
  const last = result.steps[result.steps.length - 1];
  const handover = last.messages.find((message) => message.kind === "HANDOVER" && message.to === "CLIENT");
  assert.ok(handover, "the handover message");
  assert.match(handover.body, /^Hi Priya, the work on your website is complete\./);
  assert.match(handover.body, /https:\/\/example\.com\/bloom\/part4-task1/);
  assert.ok(handover.body.includes(SANDBOX_REVIEWS_URL));
  assert.doesNotMatch(handover.body, /SEO for your new website/, "round 5: the offer is off unless Rules switch it on");
  assert.match(handover.body, /Your logins and access are shared with you in the project chat/);
  assert.ok(last.messages.some((message) => message.kind === "HANDOVER" && message.to === "FREELANCER"));
  assert.ok(last.changes.includes("The project is delivered: the handover went to the client and the AI project manager's work on it is done."), last.changes.join(" | "));
  assert.ok(result.project.phases.every((phase) => phase.status === "APPROVED"));
  const pays = result.steps.filter((step) => step.label.includes("pays"));
  assert.equal(pays.length, 2);
  assert.ok(pays[1].changes[0].startsWith("The client paid ₹23,600 (Final 40% payment"));
});

test("a pay step when nothing is due says so; Rules on keeps the PM confirmation", async () => {
  const early = await runAiPmSimulation({ steps: [{ action: "start" }, { action: "pay" }] });
  assert.equal(early.steps[1].problem, "No payment was due at this point.");
  assert.equal(early.steps[1].actor, "client");

  const steps = scenario("payment-point").steps.slice(0, 5);
  const confirmed = await runAiPmSimulation({ content: { settings: { pmConfirmsApproval: true } }, steps });
  const approve = confirmed.steps[4];
  assert.ok(approve.escalations.some((escalation) => escalation.type === "PHASE_READY"));
  assert.ok(approve.changes.includes("Phase “Onboarding & Requirements” is approved by the client; a Catalance project manager confirms it next"), approve.changes.join(" | "));
});

test("the payment scripts never touch the real database or the network", async () => {
  const writes = [];
  const reads = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model) =>
        new Proxy(
          {},
          {
            get: (_t, method) => async () => {
              (method === "findMany" || method === "findUnique" || method === "findFirst" || method === "count" ? reads : writes).push(`${String(model)}.${String(method)}`);
              return [];
            },
          }
        ),
    }
  );
  const originalFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => {
    fetched += 1;
    throw new Error("no network in the Test lab");
  };
  try {
    for (const id of ["payment-point", "final-handover"]) await runAiPmSimulation({ prisma, steps: scenario(id).steps });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(writes, []);
  assert.ok(reads.every((read) => read === "aiPmSop.findMany"), [...new Set(reads)].join(", "));
  assert.equal(fetched, 0);
});
