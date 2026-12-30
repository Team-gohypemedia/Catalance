// Fixes from the 30 Dec review of the live site: SOP step names with "payments" were stopped by the money
// check, "on track" while the expert was silent, "[link]" and made-up deadlines in AI wording, change
// tasks due "by 10:20am today", team step names reaching the client, "your ads is complete".
// Run from backend/:  node --test src/modules/ai-pm/__tests__/review-fixes.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { checkOutgoing } from "../guard.js";
import { polishProblem } from "../composer.js";
import { withoutClientTail } from "../client-inputs.js";
import { runAiPmSimulation } from "../brain/simulator.js";

const STEP = "Add contact form, WhatsApp button and payments if agreed";

test("guard: the project's own step names are trusted for the money word only", () => {
  const list = `Hi Arjun, here are today's tasks:\n1. ${STEP} (by 13 Jan).\n2. Carried over: add contact form, whatsapp button and payments if agreed.`;
  assert.equal(checkOutgoing(list, { role: "FREELANCER" }).ok, false, "without the plan's names it is read as money talk");
  assert.equal(checkOutgoing(list, { role: "FREELANCER", trusted: [STEP] }).ok, true);
  // Money words outside the step name, amounts and contact details are still stopped.
  assert.deepEqual(checkOutgoing(`${list}\nYour payment for the project is pending.`, { role: "FREELANCER", trusted: [STEP] }).reasons, ["money"]);
  assert.ok(checkOutgoing(`${list}\nIt is Rs 5000.`, { role: "FREELANCER", trusted: [STEP] }).reasons.includes("currency_amount"));
  assert.deepEqual(checkOutgoing(`${list}\nThe password is Bloom@123`, { role: "FREELANCER", trusted: [STEP] }).reasons, ["secret"]);
  // Short or empty names change nothing; regex characters in a name are taken literally.
  assert.equal(checkOutgoing("Add payments", { role: "FREELANCER", trusted: ["", "pay"] }).ok, false);
  assert.equal(checkOutgoing("Set up (payments) [beta]", { role: "FREELANCER", trusted: ["Set up (payments) [beta]"] }).ok, true);
});

test("AI wording: a made-up placeholder or deadline is refused (the fixed text goes out)", () => {
  const template = "Hi Arjun, here are today's tasks:\n1. Build the menu page (by 13 Jan).\nPlease share the link to your work.";
  const due = ["by 13 Jan"];
  assert.equal(polishProblem(template, template, { role: "FREELANCER", taskTitles: ["Build the menu page"], dueTexts: due }), null);
  assert.match(
    polishProblem(template, "Hi Arjun! Today's tasks:\n1. Build the menu page (by 13 Jan).\nShare your work here: [link]", { role: "FREELANCER", taskTitles: ["Build the menu page"], dueTexts: due }),
    /placeholder \(\[link\]\)/
  );
  assert.match(
    polishProblem(template, "Hi Arjun! Today's tasks:\n1. Build the menu page, please finish today (by 13 Jan).\nPlease share the link to your work.", { role: "FREELANCER", taskTitles: ["Build the menu page"], dueTexts: due }),
    /deadline that is not in the plan/
  );
});

test("client names: a team step name loses its \"with the client\" ending", () => {
  assert.equal(withoutClientTail("Agree the sitemap (list of pages) with the client"), "Agree the sitemap (list of pages)");
  assert.equal(withoutClientTail("Share the first drafts for the client."), "Share the first drafts");
  assert.equal(withoutClientTail("Review client proposal and define website sitemap"), "Review client proposal and define website sitemap");
});

test("Test lab: a website step with \"payments if agreed\" no longer stops the paid project", async () => {
  const content = { instructions: "", faqs: [], notes: [], services: {}, messages: {}, settings: {} };
  const result = await runAiPmSimulation({
    content,
    steps: [{ action: "start" }, { action: "daily" }],
    projectTitle: "Bloom Bakery website",
  });
  // The built-in Website steps say "payment gateways"; the check must also pass for the live wording.
  const blocked = result.steps.flatMap((step) => step.messages).filter((message) => message.status === "BLOCKED");
  assert.deepEqual(blocked, []);
});

test("Test lab: change tasks get a normal working deadline, not the same minute next day", async () => {
  const { SIMULATION_SCENARIOS } = await import("../brain/simulator.js");
  const steps = SIMULATION_SCENARIOS.find((item) => item.id === "client-changes").steps;
  const result = await runAiPmSimulation({ steps });
  const list = result.steps[result.steps.length - 1].messages.find((message) => message.kind === "DAILY_TASKS").body;
  assert.doesNotMatch(list, /10:20\s*am today/i, list);
  assert.match(list, /Client change:[^\n]*\(by 6pm today\)/, list);
});

test("Test lab: while the expert is silent the client is never told the work is going on or on track", async () => {
  const content = { instructions: "", faqs: [], notes: [], services: {}, messages: {}, settings: { progressWhenNoNews: true } };
  const steps = [
    { action: "start" },
    { actor: "client", text: "I have sent everything you asked for: the files and the access." },
    { action: "daily" },
    { action: "daily" },
    { action: "daily" },
  ];
  const result = await runAiPmSimulation({ content, steps });
  const updates = result.steps.slice(3).flatMap((step) => step.messages).filter((message) => message.kind === "PROGRESS");
  assert.ok(updates.length, "a daily update was written");
  for (const update of updates) {
    assert.doesNotMatch(update.body, /is going on|on track|as planned/i, update.body);
  }
  assert.ok(updates.some((update) => /checking the work/.test(update.body)), updates.map((u) => u.body).join("\n---\n"));
});

test("handover: \"the work on your ads is complete\" (no \"your ads is complete\")", async () => {
  const { SIMULATION_SCENARIOS } = await import("../brain/simulator.js");
  const steps = SIMULATION_SCENARIOS.find((item) => item.id === "final-handover").steps;
  const result = await runAiPmSimulation({ steps, serviceKey: "paid_ads" });
  const handover = result.steps.flatMap((step) => step.messages).find((message) => message.kind === "HANDOVER" && message.to === "CLIENT");
  assert.ok(handover, "the handover went out");
  assert.match(handover.body, /^Hi Priya, the work on your ads is complete\./);
});

test("outbox: a task list with the plan's own \"payments if agreed\" step is sent; a change task's client words are not trusted", async () => {
  const { createMessenger } = await import("../messenger.js");
  const { createFakePrisma, quietLogger, seedProject } = await import("./messenger-fakes.mjs");
  const prisma = createFakePrisma();
  const { aiProject } = seedProject(prisma);
  prisma.aiPmTask = {
    findMany: async ({ where }) =>
      where.aiProjectId === aiProject.id
        ? [
            { title: STEP, isChangeRequest: false },
            { title: "Change: give me my payment back", isChangeRequest: true },
          ]
        : [],
  };
  prisma.aiPmPhase = { findMany: async () => [{ name: "Build & payments setup" }] };
  const workTime = new Date("2026-12-22T06:30:00.000Z"); // Tue 12:00 India time
  const messenger = createMessenger({ prisma, now: () => workTime, logger: quietLogger, sendWhatsapp: async () => ({ ok: true }), sendEmail: async () => true });
  const ok = await messenger.enqueue(aiProject, {
    kind: "DAILY_TASKS",
    toRole: "FREELANCER",
    subject: "Bloom Bakery website: today's tasks",
    body: `Hi Aman, here are today's tasks for "Build & payments setup":\n1. ${STEP} (by 13 Jan).`,
    dedupeKey: "daily:ok",
  });
  assert.notEqual(ok.status, "BLOCKED", JSON.stringify(ok.outbox?.error || ok));
  const change = await messenger.enqueue(aiProject, {
    kind: "DAILY_TASKS",
    toRole: "FREELANCER",
    subject: "Bloom Bakery website: today's tasks",
    body: "Hi Aman, here are today's tasks:\n1. Client change: give me my payment back.",
    dedupeKey: "daily:change",
  });
  assert.equal(change.status, "BLOCKED");
});

// Found in the real-AI Test lab (30 Dec): the AI reads "I have sent everything" as an APPROVAL of the step
// that asked for it. That approved nothing, sent the PM a needless "looks like an approval" alert, and the
// client got no reply. Now the client is thanked and no alert or approval comes from it.
const sentReader = ({ link }) => ({
  complete: async ({ messages } = {}) => {
    const system = String(messages?.[0]?.content || "");
    const user = String(messages?.[messages.length - 1]?.content || "");
    if (!system.includes("You classify chat messages")) return { content: "{}" };
    const data = JSON.parse(user.slice(user.indexOf("<<<DATA") + 7, user.lastIndexOf("DATA>>>")).trim());
    const inputTask = (data.openTasks || []).find((task) => /credentials|social account access/i.test(task.title));
    const results = data.messages.map(({ i, role }) =>
      role === "CLIENT"
        ? { i, type: "APPROVAL", confidence: 0.95, linkedTaskId: link && inputTask ? inputTask.id : null, summary: "The client has sent all requested files and access." }
        : { i, type: "OTHER", confidence: 0.7, summary: "Other." }
    );
    return { content: JSON.stringify({ results }) };
  },
});

for (const [service, link] of [["website", true], ["website", false], ["social_media", true]]) {
  test(`client says "I have sent everything" (${service}, AI links it to ${link ? "the input step" : "nothing"}): thanked, no alert, nothing approved`, async () => {
    const result = await runAiPmSimulation({
      serviceKey: service,
      useAi: true,
      llm: sentReader({ link }),
      steps: [{ action: "start" }, { actor: "client", text: "I have sent everything you asked for: the files and the access." }],
    });
    const step = result.steps[1];
    assert.equal(step.escalations.length, 0, JSON.stringify(step.escalations));
    const thanks = step.messages.find((message) => message.to === "CLIENT" && message.kind === "THANKS");
    assert.ok(thanks, JSON.stringify(step.messages));
    assert.match(thanks.body, /^Thanks Priya\. I have told Arjun that you sent .+\. They will check and tell us here if anything is missing\.$/);
    assert.ok(step.messages.some((message) => message.to === "FREELANCER" && /has shared/.test(message.body)), "the expert is told");
    assert.equal(result.project.phases[0].status, "IN_PROGRESS", "the first part is not approved by it");
    assert.ok(!step.changes.some((change) => /approved/i.test(change)), step.changes.join(" | "));
  });
}

test("the thank-you is a fixed text: sent even when client messages wait for a person", async () => {
  const drafts = await runAiPmSimulation({
    content: { settings: { newProjectClientMode: "DRAFT" } },
    steps: [{ action: "start" }, { actor: "client", text: "I have sent everything you asked for: the files and the access." }],
  });
  const thanks = drafts.steps[1].messages.find((message) => message.kind === "THANKS");
  assert.ok(thanks, JSON.stringify(drafts.steps[1].messages));
  assert.equal(thanks.status, "SENT");
});
