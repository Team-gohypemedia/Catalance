// WS-A routes: the failed delivery log, retry (also "Send now" on a failed message), bulk project
// settings, test projects (start / resume refused), list flags and the project timeline (ops-router.js
// through createAiPmRouter), plus the AI PM Control additions (staff list, model in use, "Send test
// alert", the Test lab's model). Express on an ephemeral port with fakes: no database, no messages.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAiPmRouter } from "../router.js";
import { createAiPmTrainingRouter, decorateSettingsFields, plainAlertTestResult } from "../brain/admin-router.js";
import { AI_PM_SETTINGS_FIELDS } from "../brain/settings.js";
import { setTestProjects } from "../test-projects.js";
import { errorHandler } from "../../../middlewares/error-handler.js";
import { createWsAPrisma, quiet } from "./ws-a-fakes.mjs";

const NOW = new Date();
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * 3600 * 1000);

const fixtures = () => ({
  user: [
    { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE", fullName: "Admin" },
    { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "Swarn", phoneNumber: "9882858703", email: "swarn@x.in" },
    { id: "pm2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "Pooja", phoneNumber: null, email: "pooja@x.in" },
    { id: "client1", role: "CLIENT", roles: [], status: "ACTIVE", fullName: "Client" },
  ],
  project: [
    { id: "p1", title: "Cleclo website", managerId: "pm1", ownerId: "client1" },
    { id: "p2", title: "Bakery app", managerId: "pm2", ownerId: "client1" },
    { id: "p3", title: "Waiting shop", managerId: "pm1", ownerId: "client1" },
  ],
  aiPmProject: [
    { id: "a1", projectId: "p1", humanPmId: "pm1", status: "ACTIVE", clientMessageMode: "DRAFT", settings: {}, endDate: null, updatedAt: hoursAgo(1) },
    { id: "a2", projectId: "p2", humanPmId: "pm2", status: "PAUSED", clientMessageMode: "DRAFT", settings: {}, endDate: null, updatedAt: hoursAgo(2) },
  ],
  aiPmOutbox: [
    { id: "o1", aiProjectId: "a1", kind: "ESCALATION", toRole: "PM", status: "PARTIAL", channels: ["WHATSAPP", "EMAIL"], body: "Late", createdAt: hoursAgo(2), deliveries: [{ channel: "WHATSAPP", ok: false, error: "no_phone" }, { channel: "EMAIL", ok: true }] },
    { id: "o2", aiProjectId: "a2", kind: "PROGRESS", toRole: "CLIENT", status: "FAILED", channels: ["EMAIL"], body: "Update", createdAt: hoursAgo(3), deliveries: [{ channel: "EMAIL", ok: false, error: "not_sent" }] },
    { id: "o3", aiProjectId: "a1", kind: "PROGRESS", toRole: "CLIENT", status: "SENT", channels: ["CHAT"], body: "Hi", createdAt: hoursAgo(1), deliveries: [] },
    { id: "o4", aiProjectId: "a1", kind: "PROGRESS", toRole: "CLIENT", status: "DRAFT", channels: ["CHAT"], body: "Draft", createdAt: hoursAgo(1), deliveries: [] },
    { id: "o5", aiProjectId: "a1", kind: "PROGRESS", toRole: "CLIENT", status: "FAILED", channels: ["EMAIL"], body: "Old", createdAt: hoursAgo(24 * 9), deliveries: [] },
  ],
  aiPmEscalation: [],
  aiPmRunLog: [],
  aiPmPhase: [],
});

const startOps = async ({ env = { AI_PM_ENABLED: "true" }, retryResult = null } = {}) => {
  const prisma = createWsAPrisma({ data: fixtures() });
  const calls = [];
  const engine = {
    pause: async (id, options) => {
      calls.push({ name: "pause", id, options });
      const row = prisma.tables.aiPmProject.find((entry) => entry.id === id);
      if (row.status !== "ACTIVE") throw Object.assign(new Error("Only an active project can be paused."), { statusCode: 400 });
      row.status = "PAUSED";
      return row;
    },
    resume: async (id, options) => {
      calls.push({ name: "resume", id, options });
      prisma.tables.aiPmProject.find((entry) => entry.id === id).status = "ACTIVE";
      return {};
    },
    setModes: async (id, modes, options) => {
      calls.push({ name: "setModes", id, modes, options });
      Object.assign(prisma.tables.aiPmProject.find((entry) => entry.id === id), modes);
      return {};
    },
    setEndDate: async (id, options) => (calls.push({ name: "setEndDate", id, options }), { endDate: options.date }),
    startProject: async (projectId) => (calls.push({ name: "startProject", projectId }), { ok: true }),
    getRules: async () => ({ newProjectClientMode: "DRAFT" }),
    messenger: {
      retry: async (id, options) => {
        calls.push({ name: "retry", id, options });
        if (retryResult) return retryResult;
        const row = prisma.tables.aiPmOutbox.find((entry) => entry.id === id);
        row.status = "SENT";
        return { ok: true, status: "SENT", previousStatus: "FAILED", outbox: { ...row } };
      },
      sendDraft: async (id, options) => (calls.push({ name: "sendDraft", id, options }), { ok: true }),
    },
  };
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => prisma,
      getEngine: () => engine,
      getSopLibrary: () => ({}),
      authenticate: (req, _res, next) => {
        const id = req.headers["x-test-user"];
        if (id) req.user = { id, sub: id };
        next();
      },
      env,
    })
  );
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-pm`;
  const call = async (user, method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(user ? { "x-test-user": user } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, data: json?.data };
  };
  return { call, prisma, calls, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("failed delivery log: admins see every project, project managers their own; filters work", async () => {
  const app = await startOps();
  try {
    const admin = await app.call("admin1", "GET", "/deliveries/failed");
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.data.rows.map((row) => row.id), ["o1", "o2", "o5"]);
    assert.ok(admin.data.rows[0].reasons.length);

    const pm = await app.call("pm1", "GET", "/deliveries/failed");
    assert.deepEqual(pm.data.rows.map((row) => row.id), ["o1", "o5"]);
    assert.deepEqual((await app.call("pm1", "GET", "/deliveries/failed?role=PM")).data.rows.map((row) => row.id), ["o1"]);
    assert.deepEqual((await app.call("pm1", "GET", "/deliveries/failed?days=7")).data.rows.map((row) => row.id), ["o1"]);
    assert.deepEqual((await app.call("admin1", "GET", "/deliveries/failed?projectId=p2")).data.rows.map((row) => row.id), ["o2"]);
    assert.equal((await app.call("pm1", "GET", "/deliveries/failed?projectId=p2")).status, 404, "another PM's project is not confirmed");
    assert.equal((await app.call("client1", "GET", "/deliveries/failed")).status, 403);
  } finally {
    await app.close();
  }
});

test("retry: only failed or partly failed rows, in the run log, plain errors", async () => {
  const app = await startOps();
  try {
    const ok = await app.call("pm1", "POST", "/outbox/o1/retry", {});
    assert.equal(ok.status, 200);
    assert.equal(ok.data.status, "SENT");
    assert.deepEqual(app.calls.find((call) => call.name === "retry"), { name: "retry", id: "o1", options: { userId: "pm1" } });
    const log = app.prisma.tables.aiPmRunLog.find((row) => row.trigger === "retry_delivery:pm1");
    assert.equal(log.kind, "MANUAL");
    assert.deepEqual(log.changes[0].set, { status: "SENT", previousStatus: "FAILED" });

    assert.equal((await app.call("pm1", "POST", "/outbox/o3/retry", {})).status, 409, "a sent message is not retried");
    assert.equal((await app.call("pm1", "POST", "/outbox/o2/retry", {})).status, 404, "another PM's message");
  } finally {
    await app.close();
  }

  const paused = await startOps({ retryResult: { ok: false, skipped: "paused" } });
  try {
    const result = await paused.call("admin1", "POST", "/outbox/o2/retry", {});
    assert.equal(result.status, 409);
    assert.match(result.json.message, /paused on this project\. Resume it first/);
  } finally {
    await paused.close();
  }
});

test("'Send now' on a failed message retries it (with an edited text); drafts still go to the old route", async () => {
  const app = await startOps();
  try {
    const failed = await app.call("admin1", "POST", "/outbox/o2/send", { body: "Today's update, again." });
    assert.equal(failed.status, 200);
    assert.deepEqual(app.calls.find((call) => call.name === "retry").options, { userId: "admin1", body: "Today's update, again." });
    const draft = await app.call("pm1", "POST", "/outbox/o4/send", {});
    assert.equal(draft.status, 200);
    assert.equal(app.calls.find((call) => call.name === "sendDraft").id, "o4");
  } finally {
    await app.close();
  }
});

test("retry all: the visible failed messages of the last 7 days", async () => {
  const app = await startOps();
  try {
    const pm = await app.call("pm1", "POST", "/deliveries/retry-all", {});
    assert.equal(pm.status, 200);
    assert.deepEqual(pm.data, { tried: 1, fixed: 1, stillFailing: 0, results: [{ id: "o1", ok: true, status: "SENT", error: null }] });
    const admin = await app.call("admin1", "POST", "/deliveries/retry-all", { projectId: "p2" });
    assert.equal(admin.data.tried, 1);
    assert.equal((await app.call("pm1", "POST", "/deliveries/retry-all", { projectId: "p2" })).status, 404);
  } finally {
    await app.close();
  }
});

test("bulk: project managers change only their own projects; every action is plain per project", async () => {
  const app = await startOps();
  try {
    const pause = await app.call("pm1", "POST", "/projects/bulk", { projectIds: ["p1", "p2"], action: "pause" });
    assert.equal(pause.status, 200);
    assert.deepEqual(pause.data.counts, { changed: 1, skipped: 0, failed: 1 });
    assert.equal(pause.data.results.find((entry) => entry.projectId === "p2").error, "Not found, or not one of your projects.");
    assert.equal(app.prisma.tables.aiPmProject[0].status, "PAUSED");
    assert.deepEqual(app.calls.find((call) => call.name === "pause").options, { userId: "pm1" });

    const modes = await app.call("admin1", "POST", "/projects/bulk", { projectIds: ["p1", "p2", "p3"], action: "client_auto" });
    assert.deepEqual(modes.data.counts, { changed: 2, skipped: 1, failed: 0 });
    assert.equal(modes.data.results.find((entry) => entry.projectId === "p3").skipped, "The AI is not running on this project.");
    const again = await app.call("admin1", "POST", "/projects/bulk", { projectIds: ["p1"], action: "client_auto" });
    assert.equal(again.data.results[0].skipped, "Already set.");

    const resume = await app.call("admin1", "POST", "/projects/bulk", { projectIds: ["p1", "p2"], action: "resume" });
    assert.deepEqual(resume.data.counts, { changed: 2, skipped: 0, failed: 0 });

    assert.equal((await app.call("pm1", "POST", "/projects/bulk", { projectIds: [], action: "pause" })).status, 400);
    assert.equal((await app.call("pm1", "POST", "/projects/bulk", { projectIds: ["p1"], action: "delete" })).status, 400);
  } finally {
    await app.close();
  }
});

test("bulk set end date: own projects only, clients not told unless ticked, only a real working day", async () => {
  const app = await startOps();
  try {
    const bulk = (user, body) => app.call(user, "POST", "/projects/bulk", { action: "set_end_date", ...body });
    assert.equal((await bulk("client1", { projectIds: ["p1"], endDate: "2099-01-05" })).status, 403);
    assert.equal((await bulk("pm1", { projectIds: ["p1"] })).status, 400, "no date");
    assert.equal((await bulk("pm1", { projectIds: ["p1"], endDate: "2099-01-04" })).status, 400, "a Sunday");
    assert.equal((await bulk("pm1", { projectIds: ["p1"], endDate: "2020-01-06" })).status, 400, "in the past");

    const res = await bulk("pm1", { projectIds: ["p1", "p2", "p3"], endDate: "2099-01-05" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.counts, { changed: 1, skipped: 1, failed: 1 });
    assert.equal(res.data.results.find((entry) => entry.projectId === "p2").error, "Not found, or not one of your projects.");
    const sets = app.calls.filter((call) => call.name === "setEndDate");
    assert.deepEqual(sets, [{ name: "setEndDate", id: "a1", options: { date: "2099-01-05", tellClient: false, userId: "pm1" } }]);

    await bulk("admin1", { projectIds: ["p2"], endDate: "2099-01-05", tellClients: true });
    assert.equal(app.calls.filter((call) => call.name === "setEndDate")[1].options.tellClient, true);
  } finally {
    await app.close();
  }
});

test("bulk test flag: marks (also projects without the AI), pauses a running AI, run-logged; resume skips test projects", async () => {
  const app = await startOps();
  try {
    const on = await app.call("pm1", "POST", "/projects/bulk", { projectIds: ["p1", "p3"], action: "test_on" });
    assert.equal(on.status, 200);
    assert.deepEqual(on.data.counts, { changed: 2, skipped: 0, failed: 0 });
    assert.equal(on.data.results.find((entry) => entry.projectId === "p1").paused, true);
    assert.equal(app.prisma.tables.aiPmProject[0].status, "PAUSED");
    assert.ok(app.prisma.tables.aiPmRunLog.some((row) => row.trigger === "mark_test:pm1" && row.changes[0].action === "mark_test"));

    const list = await app.call("pm1", "GET", "/test-projects");
    assert.deepEqual(list.data, [
      { projectId: "p1", title: "Cleclo website", hasAi: true, aiStatus: "PAUSED" },
      { projectId: "p3", title: "Waiting shop", hasAi: false, aiStatus: null },
    ]);
    assert.deepEqual((await app.call("pm2", "GET", "/test-projects")).data, [], "other PMs do not see them");

    const resume = await app.call("admin1", "POST", "/projects/bulk", { projectIds: ["p1"], action: "resume" });
    assert.equal(resume.data.results[0].skipped, "Test project: the AI stays off.");
    assert.ok(!app.calls.some((call) => call.name === "resume"));

    const single = await app.call("pm1", "POST", "/projects/p1/resume", {});
    assert.equal(single.status, 409);
    assert.match(single.json.message, /test project/);
    const start = await app.call("pm1", "POST", "/projects/p3/start", {});
    assert.equal(start.status, 409);
    assert.ok(!app.calls.some((call) => call.name === "startProject"));

    const off = await app.call("pm1", "POST", "/projects/bulk", { projectIds: ["p1", "p3"], action: "test_off" });
    assert.deepEqual(off.data.counts, { changed: 2, skipped: 0, failed: 0 });
    assert.ok(app.prisma.tables.aiPmRunLog.some((row) => row.trigger === "unmark_test:pm1"));
    assert.equal(app.prisma.tables.aiPmProject[0].status, "PAUSED", "not resumed by itself");
    assert.equal((await app.call("pm1", "POST", "/projects/p1/resume", {})).status, 200);
  } finally {
    await app.close();
  }
});

test("start: a normal project still starts; the switched-off server still refuses changes", async () => {
  const app = await startOps();
  try {
    const start = await app.call("pm1", "POST", "/projects/p3/start", {});
    assert.equal(start.status, 201);
    assert.equal(app.calls.find((call) => call.name === "startProject").projectId, "p3");
  } finally {
    await app.close();
  }
  const off = await startOps({ env: {} });
  try {
    assert.equal((await off.call("admin1", "POST", "/projects/bulk", { projectIds: ["p1"], action: "pause" })).status, 503);
    assert.equal((await off.call("admin1", "POST", "/outbox/o1/retry", {})).status, 503);
    assert.equal((await off.call("admin1", "GET", "/deliveries/failed")).status, 200, "reading still works");
  } finally {
    await off.close();
  }
});

test("flags and timeline: scoped to visible projects", async () => {
  const app = await startOps();
  try {
    await setTestProjects({ prisma: app.prisma, projectIds: ["p2"], isTest: true });
    const admin = await app.call("admin1", "GET", "/ops/flags");
    assert.deepEqual(admin.data.flags.a1, { isTest: false, pastDue: false, failedAlerts: 1 });
    assert.equal(admin.data.flags.a2.isTest, true);
    assert.deepEqual(admin.data.testProjectIds, ["p2"]);
    const pm = await app.call("pm1", "GET", "/ops/flags");
    assert.deepEqual(Object.keys(pm.data.flags), ["a1"]);
    assert.deepEqual(pm.data.testProjectIds, []);
    assert.deepEqual(Object.keys((await app.call("pm1", "GET", "/ops/flags?projectId=p1")).data.flags), ["a1"]);

    const timeline = await app.call("pm1", "GET", "/projects/p1/timeline?types=message&limit=2");
    assert.equal(timeline.status, 200);
    assert.equal(timeline.data.events.length, 2);
    assert.ok(timeline.data.events.every((event) => event.type === "message"));
    assert.equal((await app.call("pm2", "GET", "/projects/p1/timeline")).status, 404);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------------ AI PM Control additions

const startTraining = async ({ live = null, llm = null, sendAlertTest = null, env = { OPENROUTER_API_KEY: "k" } } = {}) => {
  const prisma = createWsAPrisma({ data: fixtures() });
  const alertCalls = [];
  const simulateCalls = [];
  const app = express();
  app.use(
    "/training",
    createAiPmTrainingRouter({
      getStore: async () => ({ getState: async () => ({ draft: null, live: null, versions: [] }), getLive: async () => live }),
      getLlm: async () => llm,
      getPrisma: async () => prisma,
      simulate: async (options) => {
        simulateCalls.push(options);
        if (options.llm) await options.llm.complete({ messages: [] });
        return { project: { title: "Sample" }, usedAi: options.useAi, steps: [], warnings: [] };
      },
      getScenarios: async () => [],
      sendAlertTest:
        sendAlertTest ||
        (async (options) => {
          alertCalls.push(options);
          return {
            person: { id: "pm1", name: "Swarn" },
            deliveries: [
              { channel: "WHATSAPP", ok: true, to: "91******8703", recipient: { name: "Swarn", team: false }, mode: "session" },
              { channel: "EMAIL", ok: false, error: "no_email", recipient: { name: "Swarn", team: false } },
            ],
          };
        }),
      auth: [(req, _res, next) => ((req.user = { id: "admin1" }), next())],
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
  return { call, alertCalls, simulateCalls, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("AI PM Control: staff list for the default PM (no numbers), server model in the model list, model in use", async () => {
  const app = await startTraining({ live: { settings: { aiModel: "openai/gpt-4o" } } });
  try {
    const res = await app.call("GET", "/");
    assert.equal(res.status, 200);
    const fields = res.json.data.settingsFields;
    const user = fields.find((field) => field.key === "alertDefaultPmId");
    assert.deepEqual(user.options.map((option) => option.label).sort(), ["Admin", "Pooja", "Swarn"]);
    assert.equal(user.options.find((option) => option.label === "Swarn").hasWhatsapp, true);
    assert.ok(!JSON.stringify(user.options).includes("9882858703"), "never the numbers");
    const model = fields.find((field) => field.key === "aiModel");
    assert.equal(model.options[0].label, "Server default (openai/gpt-4o-mini)");
    assert.equal(res.json.data.status.modelInUse, "openai/gpt-4o");
    assert.equal(res.json.data.status.modelSource, "rules");
  } finally {
    await app.close();
  }
  const decorated = decorateSettingsFields(AI_PM_SETTINGS_FIELDS, { staff: [], serverModel: "" });
  assert.equal(decorated.length, AI_PM_SETTINGS_FIELDS.length);
});

test("AI PM Control: Send test alert uses the settings on screen, plain results, once every 30 seconds", async () => {
  const app = await startTraining();
  try {
    const none = await app.call("POST", "/alerts/test", { settings: {} });
    assert.equal(none.status, 400);
    assert.match(none.json.message, /Choose a default project manager or add a team number or email first/);

    const bad = await app.call("POST", "/alerts/test", { settings: { alertTeamPhones: ["12"] } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.message, /^"Team WhatsApp numbers"/);

    const ok = await app.call("POST", "/alerts/test", { settings: { alertDefaultPmId: "pm1", alertTeamPhones: ["9000000001"] } });
    assert.equal(ok.status, 200);
    assert.equal(app.alertCalls[0].rules.alertDefaultPmId, "pm1");
    assert.deepEqual(app.alertCalls[0].rules.alertTeamPhones, ["919000000001"]);
    assert.deepEqual(ok.json.data.results.map((entry) => [entry.channel, entry.ok]), [["WHATSAPP", true], ["EMAIL", false]]);
    assert.equal(ok.json.data.results[0].text, "WhatsApp: sent to Swarn 91******8703.");
    assert.match(ok.json.data.results[1].text, /^Email: not sent to Swarn\. No email address for Swarn/);

    assert.equal((await app.call("POST", "/alerts/test", { settings: { alertDefaultPmId: "pm1" } })).status, 429);
  } finally {
    await app.close();
  }
  assert.match(plainAlertTestResult({ channel: "WHATSAPP", ok: true, mode: "template", to: "91******0001", recipient: { team: true } }).text, /template/);
});

test("Test lab: the run uses the model of the training it runs with, and says which", async () => {
  const seen = [];
  const llm = { complete: async (args) => (seen.push(args.model), { content: "{}" }) };
  const app = await startTraining({ llm, live: { settings: {} } });
  try {
    const draft = await app.call("POST", "/simulate", { content: { settings: { aiModel: "openai/gpt-4.1" } }, steps: [], useAi: true });
    assert.equal(draft.status, 200);
    assert.equal(draft.json.data.model, "openai/gpt-4.1");
    const live = await app.call("POST", "/simulate", { useLive: true, steps: [], useAi: true });
    assert.equal(live.json.data.model, "openai/gpt-4o-mini", "the live training has no pick: the server default");
    assert.deepEqual(seen, ["openai/gpt-4.1", undefined]);
    const fixed = await app.call("POST", "/simulate", { content: {}, steps: [], useAi: false });
    assert.equal(fixed.json.data.model, undefined, "no AI, no model shown");
  } finally {
    await app.close();
  }
  const noKey = await startTraining({ llm: null });
  try {
    const res = await noKey.call("POST", "/simulate", { content: { settings: { aiModel: "openai/gpt-4o" } }, steps: [], useAi: true });
    assert.equal(res.status, 200, "never breaks without an AI key");
    assert.equal(res.json.data.model, undefined);
  } finally {
    await noKey.close();
  }
});
