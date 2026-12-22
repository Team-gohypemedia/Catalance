// Cron schedule for the AI project manager (IST). Started from the server bootstrap only when
// AI_PM_ENABLED=true. Each job processes projects one at a time; errors are logged, never thrown.

import cron from "node-cron";

import { DAILY_RUN_HOUR, FOLLOWUP_HOUR, TIMEZONE } from "./constants.js";

export const AI_PM_SCHEDULES = Object.freeze({
  daily: `0 ${DAILY_RUN_HOUR} * * 1-6`, // 10:00 Mon–Sat
  followUp: `0 ${FOLLOWUP_HOUR} * * 1-6`, // 17:00 Mon–Sat
  sweep: "*/15 * * * *",
});

let started = null;

/**
 * Starts the three jobs. `engine` defaults to the real singleton from ./index.js.
 * `cronImpl` is injectable for tests. Returns { stop() }. Calling it twice returns the same jobs.
 */
export const startAiPmScheduler = async (engine = null, { cronImpl = cron, logger = console } = {}) => {
  if (started) return started;
  const ai = engine || (await import("./index.js")).getAiPm();
  const running = new Set();

  const guarded = (name, fn) => async () => {
    if (running.has(name)) {
      logger.warn?.(`[AI PM] ${name} is still running; skipping this tick.`);
      return;
    }
    running.add(name);
    try {
      const result = await fn();
      if (Array.isArray(result)) {
        const failed = result.filter((item) => item?.error);
        if (failed.length) logger.warn?.(`[AI PM] ${name}: ${failed.length} project(s) failed.`);
      }
    } catch (error) {
      logger.error?.(`[AI PM] ${name} failed:`, error?.message || error);
    } finally {
      running.delete(name);
    }
  };

  const options = { timezone: TIMEZONE };
  const jobs = [
    cronImpl.schedule(AI_PM_SCHEDULES.daily, guarded("daily run", () => ai.runDailyAll({ trigger: "schedule" })), options),
    cronImpl.schedule(AI_PM_SCHEDULES.followUp, guarded("follow-up", () => ai.runFollowUpAll({ trigger: "schedule" })), options),
    cronImpl.schedule(AI_PM_SCHEDULES.sweep, guarded("sweep", () => ai.sweep()), options),
  ];
  logger.log?.("[AI PM] scheduler started (10:00 daily, 17:00 follow-up, sweep every 15 min, IST).");
  started = {
    jobs,
    stop: () => {
      for (const job of jobs) job?.stop?.();
      started = null;
    },
  };
  return started;
};
