// The cron jobs of the AI project manager, with a fake cron (nothing really scheduled).
import test from "node:test";
import assert from "node:assert/strict";

import { AI_PM_SCHEDULES, startAiPmScheduler } from "../scheduler.js";

const quiet = { log() {}, info() {}, warn() {}, error() {} };

const fakeCron = () => {
  const jobs = [];
  return {
    jobs,
    schedule: (expression, fn, options) => {
      const job = { expression, fn, options, stopped: false, stop() { this.stopped = true; } };
      jobs.push(job);
      return job;
    },
  };
};

const fakeEngine = () => {
  const calls = [];
  const record = (name) => async (...args) => {
    calls.push({ name, args });
    return name === "autoStart" ? { started: 1, failed: 0, waiting: 0, results: [{ projectId: "p1", started: true }] } : [];
  };
  return { calls, runDailyAll: record("runDailyAll"), runFollowUpAll: record("runFollowUpAll"), sweep: record("sweep"), autoStart: record("autoStart") };
};

const start = async (env) => {
  const cron = fakeCron();
  const engine = fakeEngine();
  const handle = await startAiPmScheduler(engine, { cronImpl: cron, logger: quiet, env });
  const job = (expression) => cron.jobs.find((item) => item.expression === expression);
  return { cron, engine, handle, job };
};

test("four jobs in IST; the auto-start job runs between sweeps", async () => {
  const { cron, handle } = await start({});
  try {
    assert.deepEqual(cron.jobs.map((item) => item.expression), [AI_PM_SCHEDULES.daily, AI_PM_SCHEDULES.followUp, AI_PM_SCHEDULES.sweep, AI_PM_SCHEDULES.autoStart]);
    assert.equal(AI_PM_SCHEDULES.autoStart, "7-59/15 * * * *");
    // Daily run and follow-up tick every hour Mon–Sat; the hour comes from AI PM Control → Rules
    // (hour gating is tested in brain-engine.test.mjs).
    assert.equal(AI_PM_SCHEDULES.daily, "0 * * * 1-6");
    assert.equal(AI_PM_SCHEDULES.followUp, "0 * * * 1-6");
    assert.ok(cron.jobs.every((item) => item.options.timezone === "Asia/Kolkata"));
  } finally {
    handle.stop();
  }
});

test("auto-start does nothing unless AI_PM_ENABLED and AI_PM_AUTO_START are both true", async () => {
  for (const env of [{}, { AI_PM_AUTO_START: "true" }, { AI_PM_ENABLED: "true" }, { AI_PM_ENABLED: "true", AI_PM_AUTO_START: "false" }]) {
    const { engine, handle, job } = await start(env);
    try {
      await job(AI_PM_SCHEDULES.autoStart).fn();
      assert.equal(engine.calls.filter((call) => call.name === "autoStart").length, 0, JSON.stringify(env));
    } finally {
      handle.stop();
    }
  }
});

test("auto-start on: five projects per tick, client messages as drafts unless AI_PM_AUTO_START_CLIENT_MODE=AUTO", async () => {
  {
    const { engine, handle, job } = await start({ AI_PM_ENABLED: "true", AI_PM_AUTO_START: "true" });
    try {
      await job(AI_PM_SCHEDULES.autoStart).fn();
      assert.deepEqual(engine.calls.find((call) => call.name === "autoStart").args[0], { limit: 5, clientMessageMode: "DRAFT" });
    } finally {
      handle.stop();
    }
  }
  {
    const { engine, handle, job } = await start({ AI_PM_ENABLED: "true", AI_PM_AUTO_START: "TRUE", AI_PM_AUTO_START_CLIENT_MODE: "auto" });
    try {
      await job(AI_PM_SCHEDULES.autoStart).fn();
      assert.deepEqual(engine.calls.find((call) => call.name === "autoStart").args[0], { limit: 5, clientMessageMode: "AUTO" });
    } finally {
      handle.stop();
    }
  }
});
