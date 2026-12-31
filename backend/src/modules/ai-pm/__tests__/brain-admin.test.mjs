// AI PM training admin API (brain/admin-router.js), the AI helper (brain/teach.js) and the starter
// facts (brain/starter-content.js). Express on an ephemeral port with fakes: no database, LLM,
// network or .env.
// Run from backend/: node --test src/modules/ai-pm/__tests__/brain-admin.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";

import { contentWarnings, validateContent } from "../brain/content.js";
import { aiPmMessageCatalog, defaultText } from "../brain/messages.js";
import { AI_PM_SETTINGS_FIELDS, DEFAULT_AI_PM_SETTINGS } from "../brain/settings.js";
import { createAiPmBrainStore } from "../brain/store.js";
import { teachAiPm } from "../brain/teach.js";
import { buildStarterContent, withStarterContent } from "../brain/starter-content.js";
import { LOCKED_RULES, buildChecklist, cleanSteps, createAiPmTrainingRouter } from "../brain/admin-router.js";

const quiet = { info() {}, warn() {}, error() {} };

// ------------------------------------------------------------------ fakes
/** In-memory prisma: aiPmBrain + user (store.js), counts for the status, aiPmSop for the services. */
const createFakePrisma = ({ missingTable = false, countsFail = false, sops = [] } = {}) => {
  const rows = [];
  let nextId = 0;
  let clock = Date.parse("2026-12-26T10:00:00Z");
  const tick = () => new Date((clock += 1000));
  const missing = () => Object.assign(new Error("The table `public.ai_pm_brain_versions` does not exist in the current database."), { code: "P2021" });
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, condition]) => {
      if (condition && typeof condition === "object" && !(condition instanceof Date)) {
        if ("in" in condition) return condition.in.includes(row[key]);
        if ("not" in condition) return row[key] !== condition.not;
      }
      return row[key] === condition;
    });
  const sorted = (list, orderBy) => {
    if (!orderBy) return list;
    const [[key, dir]] = Object.entries(orderBy);
    return [...list].sort((a, b) => ((a[key] ?? -Infinity) > (b[key] ?? -Infinity) ? 1 : -1) * (dir === "desc" ? -1 : 1));
  };
  const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row ? { ...row } : null);
  const guard = (fn) => async (args = {}) => {
    if (missingTable) throw missing();
    return fn(args);
  };
  const table = (list) => ({
    count: async ({ where = {} } = {}) => {
      if (countsFail) throw new Error("count failed");
      return list.filter((row) => matches(row, where)).length;
    },
  });
  const writes = [];
  return {
    rows,
    writes,
    aiPmBrain: {
      findFirst: guard(({ where, orderBy, select }) => pick(sorted(rows.filter((r) => matches(r, where)), orderBy)[0] || null, select)),
      findMany: guard(({ where, orderBy, take, select }) => sorted(rows.filter((r) => matches(r, where)), orderBy).slice(0, take).map((r) => pick(r, select))),
      findUnique: guard(({ where }) => pick(rows.find((r) => matches(r, where)) || null)),
      create: guard(({ data }) => {
        if (data.version != null && rows.some((r) => r.version === data.version)) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        const row = { id: `row_${(nextId += 1)}`, version: null, note: null, createdById: null, publishedAt: null, ...data, createdAt: tick(), updatedAt: tick() };
        rows.push(row);
        return { ...row };
      }),
      update: guard(({ where, data }) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row, data, { updatedAt: tick() });
        return { ...row };
      }),
      updateMany: guard(({ where, data }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data, { updatedAt: tick() }));
        return { count: hit.length };
      }),
      deleteMany: guard(({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
        return { count: before - rows.length };
      }),
    },
    user: { findMany: async ({ where }) => [{ id: "admin1", fullName: "Asha Admin" }].filter((user) => where.id.in.includes(user.id)) },
    aiPmProject: table([{ status: "ACTIVE" }, { status: "ACTIVE" }, { status: "PAUSED" }]),
    aiPmEscalation: table([{ status: "OPEN" }, { status: "RESOLVED" }]),
    aiPmOutbox: table([{ status: "DRAFT" }, { status: "DRAFT" }, { status: "DRAFT" }, { status: "SENT" }]),
    aiPmSop: {
      findMany: async ({ where = {} } = {}) => sops.filter((sop) => matches(sop, where)).map(({ serviceKey, name }) => ({ serviceKey, name })),
      upsert: async () => writes.push("aiPmSop.upsert"),
    },
  };
};

const fakeLlm = (reply) => {
  const calls = [];
  return {
    calls,
    complete: async (args) => {
      calls.push(args);
      const content = typeof reply === "function" ? reply(args, calls.length) : reply;
      return { content: typeof content === "string" ? content : JSON.stringify(content) };
    },
  };
};

const SCENARIOS = [{ id: "happy", title: "A normal week", description: "Start, tasks, a link, approval.", steps: [{ action: "start" }] }];
const FAQ = { question: "Expert: how do I share a link?", answer: "Paste the full link in your reply." };

const startApp = async ({ admin = true, prisma = createFakePrisma(), llm = null, simulate, getScenarios = async () => SCENARIOS, env = {} } = {}) => {
  const store = createAiPmBrainStore({ prisma, logger: quiet });
  const simulateCalls = [];
  const app = express();
  const fakeAuth = (req, _res, next) => {
    if (!admin) return next(Object.assign(new Error("Access denied: Admin privileges required."), { statusCode: 403 }));
    req.user = { id: "admin1", role: "ADMIN" };
    return next();
  };
  app.use(
    "/training",
    createAiPmTrainingRouter({
      getStore: async () => store,
      getLlm: async () => llm,
      getPrisma: async () => prisma,
      simulate:
        simulate ||
        (async (options) => {
          simulateCalls.push(options);
          return { project: { title: options.projectTitle || "Sample", serviceKey: options.serviceKey, serviceName: "Website", phases: [] }, usedAi: options.useAi, steps: [], warnings: [] };
        }),
      getScenarios,
      auth: [fakeAuth],
      trainingModel: "test/teach-model",
      env,
      logger: quiet,
    })
  );
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/training`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { call, store, prisma, simulateCalls, close: () => new Promise((resolve) => server.close(resolve)) };
};

// ------------------------------------------------------------------ starter facts
test("starter: every fact passes the safety check and validation, for default and changed rules", () => {
  for (const settings of [{}, { changeRoundsLimit: 1, progressWhenNoNews: false, expertChannels: ["CHAT"], dailyRunHour: 9, followupHour: 16 }]) {
    const { content, changes, skipped } = withStarterContent({ settings });
    const checked = validateContent(content);
    assert.deepEqual(checked.errors, [], "zero validation errors");
    assert.deepEqual(contentWarnings(content), [], "zero content warnings (no money, payment or login words)");
    assert.deepEqual(skipped, []);
    assert.ok(content.instructions.includes('never "freelancer"'));
    assert.ok(content.faqs.length >= 14, "FAQs for experts and for clients");
    assert.ok(content.faqs.some((faq) => faq.question.startsWith("Expert:")) && content.faqs.some((faq) => faq.question.startsWith("Client:")));
    assert.equal(content.notes[0].title, "How the Catalance AI project manager works");
    assert.equal(changes.length, 1 + content.faqs.length + content.notes.length);
    for (const change of changes) assert.ok(change.type && change.action === "add" && change.label && change.after);
    assert.ok(changes.filter((change) => change.key).every((change) => content.faqs.some((faq) => faq.id === change.key) || content.notes.some((note) => note.id === change.key)));
  }
  const defaults = buildStarterContent();
  const text = JSON.stringify(defaults);
  assert.match(text, /at 10:00 IST/);
  assert.match(text, /by 15:00 IST/); // WS-C: the afternoon reminder moved from 17:00 to 15:00
  assert.match(text, /between 09:00 and 21:00/);
  assert.match(text, /Monday to Saturday/);
  // Round 4: "No limit" on change rounds by default, so no number of rounds.
  assert.match(text, /You can ask for changes until you approve the part\./);
  assert.doesNotMatch(text, /\d+ rounds? of changes/);
  assert.equal((text.match(/freelanc/gi) || []).length, 1, 'only in the style rule (say "expert", never "freelancer")');
  const changed = JSON.stringify(withStarterContent({ settings: { changeRoundsLimit: 1, dailyRunHour: 9, followupHour: 16 } }).content);
  assert.match(changed, /at 09:00 IST/, "times follow the rules being edited");
  assert.match(changed, /1 round of changes/);
});

test("starter: adds only what is missing and never overwrites the admin's own entries", () => {
  const own = {
    instructions: "- Our own style.",
    faqs: [{ id: "faq_own", question: "client: HOW DO I APPROVE THE WORK?", answer: "Our own answer." }],
    notes: [{ id: "note_own", title: "How the Catalance AI project manager works", text: "Our own note." }],
  };
  const { content, changes, skipped } = withStarterContent(own);
  assert.equal(content.instructions, "- Our own style.");
  assert.equal(content.faqs[0].answer, "Our own answer.");
  assert.equal(content.faqs.filter((faq) => /approve the work/i.test(faq.question)).length, 1, "same question (any case) is not added again");
  assert.equal(content.notes.length, 1);
  assert.equal(content.notes[0].text, "Our own note.");
  assert.ok(skipped.some((line) => /style was kept/.test(line)));
  assert.ok(skipped.some((line) => /Already there: "Client: how do I approve the work\?"/.test(line)));
  assert.ok(!changes.some((change) => change.type === "instructions" || change.type === "note"));

  const again = withStarterContent(content);
  assert.deepEqual(again.changes, [], "a second press adds nothing");
});

// ------------------------------------------------------------------ AI helper
test("teach: applies the AI helper's operations to a copy and lists the changes", async () => {
  const llm = fakeLlm(
    "```json\n" +
      JSON.stringify({
        summary: "Added an FAQ, shortened the morning list and reworded the first line.",
        operations: [
          { op: "appendInstructions", text: "- Keep messages under 5 lines." },
          { op: "addFaq", question: "Expert: can I share a Canva link?", answer: "Yes, a Canva view link works." },
          { op: "updateFaq", id: "faq_link", answer: "Paste the full link, starting with https://, in your reply." },
          { op: "removeNote", id: "note_old" },
          { op: "setServiceNote", serviceKey: "website", text: "Check the mobile view of every page." },
          { op: "setMessage", key: "daily.intro", text: "Good morning {name}! Today's tasks for {project}:" },
          { op: "resetMessage", key: "reminder.intro" },
          { op: "setSetting", key: "maxDailyTasks", value: 3 },
          { op: "resetSetting", key: "aiWriting" },
        ],
      }) +
      "\n```"
  );
  const content = {
    instructions: "- Be warm.",
    faqs: [{ id: "faq_link", ...FAQ }],
    notes: [{ id: "note_old", title: "Old process", text: "Outdated." }],
    messages: { "reminder.intro": "Hello {name}, reminder for {project}." },
    settings: { aiWriting: false },
  };
  const result = await teachAiPm({ llm, request: "Make the morning list shorter and friendlier", content, model: "test/model", services: [{ key: "website", name: "Website" }] });

  assert.deepEqual(result.errors, []);
  assert.equal(result.summary, "Added an FAQ, shortened the morning list and reworded the first line.");
  assert.equal(result.content.instructions, "- Be warm.\n- Keep messages under 5 lines.");
  assert.equal(result.content.faqs.length, 2);
  assert.match(result.content.faqs[0].answer, /starting with https/);
  assert.equal(result.content.notes.length, 0);
  assert.equal(result.content.services.website, "Check the mobile view of every page.");
  assert.equal(result.content.messages["daily.intro"], "Good morning {name}! Today's tasks for {project}:");
  assert.equal(result.content.messages["reminder.intro"], undefined);
  assert.deepEqual(result.content.settings, { maxDailyTasks: 3 });
  assert.equal(content.faqs.length, 1, "the input is not changed");

  const byType = (type, action) => result.changes.find((change) => change.type === type && change.action === action);
  assert.deepEqual(byType("instructions", "update"), { type: "instructions", action: "update", label: "Style", before: "- Be warm.", after: "- Be warm.\n- Keep messages under 5 lines." });
  assert.equal(byType("faq", "add").label, "Expert: can I share a Canva link?");
  assert.equal(byType("faq", "add").key, result.content.faqs[1].id, "the change names the new FAQ's id");
  assert.equal(byType("faq", "update").key, "faq_link");
  assert.equal(byType("note", "remove").label, "Old process");
  assert.deepEqual(byType("service", "add"), { type: "service", action: "add", key: "website", label: "Website", after: "Check the mobile view of every page." });
  assert.equal(byType("message", "update").before, defaultText("daily.intro"));
  assert.match(byType("message", "update").label, /Daily tasks to the expert/);
  assert.equal(byType("message", "reset").after, defaultText("reminder.intro"));
  assert.deepEqual(byType("setting", "update"), { type: "setting", action: "update", key: "maxDailyTasks", label: "Most tasks in one morning list", before: "5", after: "3" });
  assert.deepEqual(byType("setting", "reset"), { type: "setting", action: "reset", key: "aiWriting", label: "Let the AI improve the wording", before: "Off", after: "On" });

  // What the AI helper was given.
  const [call] = llm.calls;
  assert.equal(call.temperature, 0.2);
  assert.equal(call.model, "test/model");
  const system = call.messages[0].content;
  assert.match(system, /never talks about money/);
  assert.match(system, /never approves a part of the work/);
  assert.match(system, /never changes the scope, the price, a deadline or the expert/);
  assert.match(system, /make NO operations and explain in summary/);
  const payload = JSON.parse(call.messages[1].content);
  assert.equal(payload.admin_request, "Make the morning list shorter and friendlier");
  assert.equal(payload.current_training.messages.length, aiPmMessageCatalog().length, "every catalog key");
  assert.equal(payload.current_training.messages.find((entry) => entry.key === "reminder.intro").text, "Hello {name}, reminder for {project}.", "current text");
  // WS-A: every settings field except the alert contacts (people, phone numbers, emails stay out of the AI).
  assert.equal(
    payload.current_training.settings.length,
    AI_PM_SETTINGS_FIELDS.filter((field) => !["user", "phones", "emails"].includes(field.type)).length,
    "every settings field but the alert contacts"
  );
  const hour = payload.current_training.settings.find((entry) => entry.key === "dailyRunHour");
  assert.deepEqual([hour.min, hour.max, hour.current], [7, 14, 10]);
  assert.equal(payload.current_training.settings.find((entry) => entry.key === "aiWriting").current, false);
  assert.deepEqual(payload.current_training.services_list, [{ key: "website", name: "Website" }]);
  assert.equal(payload.current_training.notes[0].start, "Outdated.");
});

test("teach: unsafe or invalid edits are dropped with a plain reason; refusals change nothing", async () => {
  const llm = fakeLlm({
    summary: "Done.",
    operations: [
      { op: "setMessage", key: "daily.intro", text: "Hi {name}, your payment of Rs 5000 is due for {project}." },
      { op: "setMessage", key: "approval.look_link", text: "Please look at it and approve." },
      { op: "setMessage", key: "no.such.key", text: "Hello" },
      { op: "addFaq", question: "Client: when do I pay?", answer: "Pay the next payment after phase 2." },
      { op: "setSetting", key: "dailyRunHour", value: 3 },
      { op: "setSetting", key: "timezone", value: "UTC" },
      { op: "setServiceNote", serviceKey: "spaceships", text: "Launch carefully." },
      { op: "addFaq", question: "Client: who checks the work?", answer: "A Catalance project manager checks everything." },
    ],
  });
  const result = await teachAiPm({ llm, request: "Tell clients when to pay", content: {}, services: [{ key: "website", name: "Website" }] });
  assert.deepEqual(Object.keys(result.content.messages), [], "no message saved");
  assert.equal(result.content.faqs.length, 1, "only the safe FAQ is kept");
  assert.equal(result.content.faqs[0].question, "Client: who checks the work?");
  assert.deepEqual(result.content.settings, {});
  assert.deepEqual(result.content.services, {});
  assert.equal(result.changes.length, 1);
  const errors = result.errors.join("\n");
  assert.match(errors, /never sends that/, "the safety check of messages");
  assert.match(errors, /keep \{link\}/, "a link message must keep its link");
  assert.match(errors, /no fixed message "no.such.key"/);
  assert.match(errors, /"Client: when do I pay\?" talked about money/);
  assert.match(errors, /must be between 07:00 and 14:00/);
  assert.match(errors, /"timezone" is not a rule/);
  assert.match(errors, /"spaceships" is not one of the services/);

  // Times that do not fit together: none of the rule changes is made.
  const order = await teachAiPm({
    llm: fakeLlm({ summary: "Moved the reminder.", operations: [{ op: "setSetting", key: "followupHour", value: 12 }, { op: "setSetting", key: "dailyRunHour", value: 13 }] }),
    request: "Move the reminder to noon and the tasks to 1 pm",
    content: {},
  });
  assert.deepEqual(order.content.settings, {});
  assert.deepEqual(order.changes, []);
  assert.match(order.errors.join(" "), /do not fit together/);

  // A locked rule: the AI helper refuses in the summary, with no operations.
  const refusal = await teachAiPm({
    llm: fakeLlm({ summary: "The AI project manager can never approve a part of the work: the client approves and the Catalance team confirms. Nothing was changed.", operations: [] }),
    request: "Let the AI approve phases by itself",
    content: { faqs: [FAQ] },
  });
  assert.deepEqual(refusal.changes, []);
  assert.deepEqual(refusal.errors, []);
  assert.equal(refusal.content.faqs[0].question, FAQ.question);
  assert.match(refusal.summary, /can never approve/);

  const empty = await teachAiPm({ llm: fakeLlm({ operations: [] }), request: "hmm", content: {} });
  assert.equal(empty.summary, "Nothing was changed.");

  await assert.rejects(teachAiPm({ llm: null, request: "x", content: {} }), (error) => error.statusCode === 503 && /needs an AI key/.test(error.message));
  await assert.rejects(teachAiPm({ llm: fakeLlm("{}"), request: "  ", content: {} }), (error) => error.statusCode === 400);
  await assert.rejects(teachAiPm({ llm: fakeLlm("not json"), request: "x", content: {} }), (error) => error.statusCode === 502);
  await assert.rejects(
    teachAiPm({ llm: { complete: async () => { throw new Error("timeout"); } }, request: "x", content: {} }),
    (error) => error.statusCode === 502 && /did not answer/.test(error.message)
  );
});

// ------------------------------------------------------------------ admin API
test("admin API: GET / has everything the page needs", async () => {
  const prisma = createFakePrisma({ sops: [{ serviceKey: "website", name: "Websites (DB)", active: true }, { serviceKey: "custom_bots", name: "Chat bots", active: true }, { serviceKey: "old", name: "Old", active: false }] });
  const app = await startApp({ prisma, env: { OPENROUTER_API_KEY: "test-key", AI_PM_WHATSAPP_DRY_RUN: "true" } });
  try {
    const res = await app.call("GET", "/");
    assert.equal(res.status, 200);
    const data = res.json.data;
    assert.equal(data.available, true);
    assert.equal(data.draft, null);
    assert.equal(data.live, null);
    assert.deepEqual(data.versions, []);
    assert.equal(data.catalog.length, aiPmMessageCatalog().length);
    assert.ok(data.groups.length && data.samples.name && data.limits.faqs);
    assert.equal(data.settingsFields.length, AI_PM_SETTINGS_FIELDS.length);
    assert.ok(data.settingsGroups.length);
    assert.deepEqual(data.settingsDefaults, JSON.parse(JSON.stringify(DEFAULT_AI_PM_SETTINGS)));
    assert.deepEqual(data.services[0], { key: "website", name: "Websites (DB)" }, "database SOPs first");
    assert.ok(data.services.some((service) => service.key === "custom_bots"));
    assert.ok(!data.services.some((service) => service.key === "old"), "inactive SOPs are left out");
    assert.ok(data.services.some((service) => service.key === "seo"), "built-in services too");
    assert.equal(new Set(data.services.map((service) => service.key)).size, data.services.length, "no duplicates");
    assert.deepEqual(data.scenarios, SCENARIOS);
    assert.deepEqual(data.lockedRules, [...LOCKED_RULES]);
    assert.equal(data.trainingModel, "test/teach-model");
    assert.deepEqual(data.status, {
      enabled: false,
      llm: true,
      model: "openai/gpt-4o-mini",
      dryRun: true,
      autoStart: false,
      projects: { running: 2, total: 3 },
      openEscalations: 1,
      drafts: 3,
      // WS-A: the AI writing model in use (nothing published: the server default).
      modelInUse: "openai/gpt-4o-mini",
      modelSource: "server",
    });
  } finally {
    await app.close();
  }
});

test("admin API before the migration: the page opens, checks and the helper work, saving explains why not", async () => {
  const app = await startApp({
    prisma: createFakePrisma({ missingTable: true, countsFail: true }),
    getScenarios: async () => {
      throw new Error("simulator not built yet");
    },
  });
  try {
    let res = await app.call("GET", "/");
    assert.equal(res.status, 200);
    assert.equal(res.json.data.available, false);
    assert.match(res.json.data.message, /migrate deploy/);
    assert.equal(res.json.data.draft, null);
    assert.equal(res.json.data.live, null);
    assert.deepEqual(res.json.data.versions, []);
    assert.deepEqual(res.json.data.scenarios, [], "no simulator: no scenarios");
    assert.deepEqual(res.json.data.status.projects, { running: null, total: null });
    assert.equal(res.json.data.status.openEscalations, null);
    assert.equal(res.json.data.status.drafts, null);
    assert.equal(res.json.data.status.llm, false);

    res = await app.call("POST", "/check", { content: { faqs: [FAQ] } });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.checklist.find((item) => item.id === "published").done, false);

    res = await app.call("POST", "/starter", { content: {} });
    assert.equal(res.status, 200);
    assert.ok(res.json.data.changes.length > 10);

    res = await app.call("PUT", "/draft", { content: {} });
    assert.equal(res.status, 503);
    assert.equal(res.json.code, "TRAINING_UNAVAILABLE");

    res = await app.call("POST", "/teach", { request: "Be warmer", content: {} });
    assert.equal(res.status, 503);
    assert.match(res.json.message, /The AI helper needs an AI key/);
  } finally {
    await app.close();
  }
});

test("admin API: save, publish, versions, roll back; works with AI_PM_ENABLED off; non-admins are refused", async () => {
  const app = await startApp({ env: { AI_PM_ENABLED: "false" } });
  try {
    let res = await app.call("PUT", "/draft", { content: { faqs: [{ question: "Only a question" }] } });
    assert.equal(res.status, 400);
    assert.equal(res.json.message, "Please fix the training before saving.");
    assert.ok(res.json.errors.some((error) => /answer is empty/.test(error)));

    res = await app.call("PUT", "/draft", {
      content: { instructions: "- Be warm.", faqs: [FAQ, { id: "faq_money", question: "Client: when do I pay?", answer: "Your next payment is due after phase 2." }] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.draft.status, "draft");
    assert.equal(res.json.data.draft.createdByName, "Asha Admin");
    assert.deepEqual(res.json.data.warnings.map((warning) => [warning.type, warning.id]), [["faq", "faq_money"]], "saved, with a warning");

    const stale = res.json.data.draft.updatedAt;
    await app.call("PUT", "/draft", { content: { instructions: "- Newer." }, expectedUpdatedAt: stale });
    res = await app.call("PUT", "/draft", { content: {}, expectedUpdatedAt: stale });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, "DRAFT_CONFLICT");

    // Discard throws a draft away; the next save starts a fresh one.
    await app.call("PUT", "/draft", { content: { instructions: "- Throw me away." } }).catch(() => null);
    res = await app.call("GET", "/");
    const draftBefore = res.json.data.draft;
    res = await app.call("DELETE", "/draft");
    assert.equal(res.status, 200);
    assert.equal(res.json.data.removed, draftBefore ? 1 : 0);
    res = await app.call("GET", "/");
    assert.equal(res.json.data.draft, null);
    await app.call("PUT", "/draft", { content: { instructions: "- Newer." } });

    res = await app.call("POST", "/publish", { note: "First" });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.live.version, 1);
    assert.equal(res.json.data.live.content.instructions, "- Newer.");

    res = await app.call("POST", "/publish", { content: { instructions: "- v2" } });
    assert.equal(res.json.data.live.version, 2);
    res = await app.call("POST", "/rollback", { version: 1 });
    assert.equal(res.json.data.live.version, 3);
    assert.equal(res.json.data.live.content.instructions, "- Newer.");

    res = await app.call("GET", "/");
    assert.equal(res.json.data.live.version, 3);
    assert.deepEqual(res.json.data.versions.map((entry) => [entry.version, entry.status, entry.createdByName]), [
      [3, "published", "Asha Admin"],
      [2, "archived", "Asha Admin"],
      [1, "archived", "Asha Admin"],
    ]);

    res = await app.call("GET", "/versions/2");
    assert.equal(res.json.data.version.content.instructions, "- v2");
    assert.equal((await app.call("GET", "/versions/abc")).status, 400);
    assert.equal((await app.call("GET", "/versions/99")).status, 404);
    assert.equal((await app.call("POST", "/rollback", { version: 99 })).status, 404);
    assert.equal((await app.call("POST", "/publish", { content: { settings: { dailyRunHour: 99 } } })).status, 400);
    assert.equal((await app.call("GET", "/nothing-here")).status, 404);
  } finally {
    await app.close();
  }

  const denied = await startApp({ admin: false });
  try {
    const res = await denied.call("GET", "/");
    assert.equal(res.status, 403);
    assert.equal((await denied.call("POST", "/check", { content: {} })).status, 403);
  } finally {
    await denied.close();
  }
});

test("admin API: /check returns the value, errors, warnings, stats and the setup checklist", async () => {
  const app = await startApp();
  try {
    let res = await app.call("POST", "/check", { content: { faqs: [{ question: "Only a question" }] } });
    assert.equal(res.status, 200);
    assert.ok(res.json.data.errors.some((error) => /answer is empty/.test(error)));
    assert.deepEqual(
      res.json.data.checklist.map((item) => item.id),
      ["style", "faqs", "process", "services", "messages", "rules", "lab", "published"]
    );
    for (const item of res.json.data.checklist) {
      assert.equal(typeof item.label, "string");
      assert.equal(typeof item.hint, "string");
      assert.ok(["overview", "teach", "knowledge", "messages", "rules", "lab", "history"].includes(item.tab));
      assert.equal(item.done, false);
    }

    const full = withStarterContent({ services: { website: "Check the mobile view." }, messages: { "daily.intro": "Good morning {name}, today's tasks for {project}:" } }).content;
    full.faqs.push({ id: "faq_money", question: "Client: price?", answer: "The price is Rs 5000." });
    await app.call("POST", "/publish", { content: { instructions: "- Live." } });
    res = await app.call("POST", "/check", { content: full, reviewed: { rules: true, lab: true } });
    const done = Object.fromEntries(res.json.data.checklist.map((item) => [item.id, item.done]));
    assert.deepEqual(done, { style: true, faqs: true, process: true, services: true, messages: true, rules: true, lab: false, published: true });
    assert.deepEqual(res.json.data.warnings.map((warning) => warning.id), ["faq_money"]);
    assert.equal(res.json.data.stats.faqs, full.faqs.length);
    assert.equal(res.json.data.stats.services, 1);
    assert.equal(res.json.data.stats.messages, 1);
    assert.equal(res.json.data.value.faqs.length, full.faqs.length);
  } finally {
    await app.close();
  }
  assert.equal(buildChecklist(null).length, 8);
});

test("admin API: /starter and /teach work on the editor's unsaved content", async () => {
  const llm = fakeLlm({ summary: "Added an FAQ.", operations: [{ op: "addFaq", question: "Expert: can I share a Canva link?", answer: "Yes, a Canva view link works." }] });
  const prisma = createFakePrisma({ sops: [{ serviceKey: "custom_bots", name: "Chat bots", active: true }] });
  const app = await startApp({ llm, prisma });
  try {
    let res = await app.call("POST", "/starter", { content: { instructions: "- Ours." } });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.content.instructions, "- Ours.");
    assert.ok(res.json.data.skipped.length >= 1);
    assert.ok(res.json.data.changes.every((change) => change.action === "add"));

    res = await app.call("POST", "/teach", { request: "Experts can share Canva links", content: { faqs: [FAQ] } });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.content.faqs.length, 2);
    assert.equal(res.json.data.summary, "Added an FAQ.");
    assert.deepEqual(res.json.data.errors, []);
    assert.equal(res.json.data.changes[0].type, "faq");
    assert.equal(llm.calls[0].model, "test/teach-model", "the training model");
    const payload = JSON.parse(llm.calls[0].messages[1].content);
    assert.ok(payload.current_training.services_list.some((service) => service.key === "custom_bots"), "services from the SOP library");
    assert.equal(app.prisma.rows.length, 0, "nothing saved");
    assert.deepEqual(app.prisma.writes, [], "the SOP table is only read");

    res = await app.call("POST", "/teach", { request: "", content: {} });
    assert.equal(res.status, 400);
  } finally {
    await app.close();
  }
});

test("admin API: /simulate passes the content, steps and options to the Test lab", async () => {
  const app = await startApp();
  try {
    const steps = [
      { action: "start" },
      { actor: "expert", text: "x".repeat(1500) },
      { actor: "boss", text: "ignored" },
      "nonsense",
      ...Array.from({ length: 40 }, () => ({ action: "daily" })),
    ];
    let res = await app.call("POST", "/simulate", {
      content: { instructions: "- Draft style.", faqs: [{ question: "Only a question" }] },
      steps,
      serviceKey: "website",
      projectTitle: "Bloom Bakery website",
      useAi: true,
    });
    assert.equal(res.status, 200);
    const [options] = app.simulateCalls;
    assert.equal(options.content.instructions, "- Draft style.", "the editor's content (validated)");
    assert.equal(options.steps.length, 30, "at most 30 steps");
    assert.deepEqual(options.steps[0], { action: "start" });
    assert.equal(options.steps[1].actor, "expert");
    assert.equal(options.steps[1].text.length, 1000, "text capped at 1000");
    assert.deepEqual(options.steps[2], { actor: "boss", text: "ignored" }, "the simulator explains steps it cannot use");
    assert.equal(options.steps[3], null, "a step that is not an object stays in place as null");
    assert.deepEqual(options.steps[4], { action: "daily" });
    assert.ok(res.json.data.warnings.includes("Only the first 30 steps were run (the script has 44)."));
    assert.ok(res.json.data.warnings.includes("Step 2: the text was cut to 1000 characters."));
    assert.equal(options.serviceKey, "website");
    assert.equal(options.projectTitle, "Bloom Bakery website");
    assert.equal(options.useAi, false, "no AI key: no AI");
    assert.equal(options.llm, null);
    assert.ok(options.prisma, "the real prisma is passed (read only)");
    assert.equal(res.json.data.project.title, "Bloom Bakery website");
    assert.ok(res.json.data.warnings.some((warning) => /^Training: FAQ 1: the answer is empty/.test(warning)));
    assert.ok(res.json.data.warnings.some((warning) => /AI wording was not used/.test(warning)));

    res = await app.call("POST", "/simulate", { useLive: true, steps: [{ action: "start" }], serviceKey: "NOT A KEY" });
    assert.equal(app.simulateCalls[1].content, null, "nothing published yet");
    assert.equal(app.simulateCalls[1].serviceKey, null);
    assert.ok(res.json.data.warnings.some((warning) => /Nothing is published yet/.test(warning)));

    await app.call("POST", "/publish", { content: { instructions: "- Live style." } });
    await app.call("POST", "/simulate", { useLive: true, steps: [{ action: "start" }] });
    assert.equal(app.simulateCalls[2].content.instructions, "- Live style.", "the live training");
  } finally {
    await app.close();
  }

  const withAi = await startApp({ llm: fakeLlm("ok") });
  try {
    await withAi.call("POST", "/simulate", { content: {}, steps: [{ action: "start" }], useAi: true });
    assert.equal(withAi.simulateCalls[0].useAi, true);
    assert.ok(withAi.simulateCalls[0].llm);
  } finally {
    await withAi.close();
  }

  const failing = await startApp({
    simulate: async () => {
      throw new Error("engine exploded");
    },
  });
  try {
    const res = await failing.call("POST", "/simulate", { content: {}, steps: [{ action: "start" }] });
    assert.equal(res.status, 502);
    assert.match(res.json.message, /Test lab could not finish/);
    assert.doesNotMatch(res.json.message, /exploded/);
  } finally {
    await failing.close();
  }
  assert.deepEqual(cleanSteps(null), { steps: [], warnings: [] });
});

test("admin API: /simulate with the real Test lab (simulator.js), when it is there", async (t) => {
  let simulator;
  try {
    simulator = await import("../brain/simulator.js");
  } catch {
    return t.skip("brain/simulator.js is not there yet");
  }
  const app = await startApp({ simulate: simulator.runAiPmSimulation, getScenarios: async () => simulator.SIMULATION_SCENARIOS });
  try {
    const { content } = withStarterContent({});
    const res = await app.call("POST", "/simulate", { content, steps: [{ action: "start" }, { action: "daily" }], serviceKey: "website" });
    assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 500));
    assert.ok(res.json.data.project && Array.isArray(res.json.data.steps) && Array.isArray(res.json.data.warnings));
    assert.equal(res.json.data.usedAi, false);
    assert.deepEqual(app.prisma.writes, [], "the real prisma is only read");
  } finally {
    await app.close();
  }
});

test("routes/index.js mounts the training before the AI PM router (no AI_PM_ENABLED gate)", () => {
  const source = fs.readFileSync(new URL("../../../routes/index.js", import.meta.url), "utf8");
  const training = source.indexOf('"/ai-pm/training"');
  const aiPm = source.indexOf('apiRouter.use("/ai-pm", aiPmRouter)');
  assert.ok(training > 0 && aiPm > 0 && training < aiPm);
  assert.match(source, /brain\/admin-router\.js"\)\)\.aiPmTrainingRouter/);
});
