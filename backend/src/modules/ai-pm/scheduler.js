// Cron schedule for the AI project manager (IST). Started from the server bootstrap only when
// AI_PM_ENABLED=true. Each job processes projects one at a time; errors are logged, never thrown.
// The auto-start job does something only while AI_PM_AUTO_START=true (read on every tick).
//
// The daily run and the follow-up happen at the hours set in Admin → AI PM Control → Rules
// (dailyRunHour, followupHour; 10:00 and 15:00 by default). Cron strings are fixed when the server
// starts, so both jobs tick at minute 0 of every hour, Monday to Saturday, and act only in the hour the
// live setting names (read on every tick, so a change needs no restart). Each acts at most once per IST
// day; runDaily also skips a project that already had today's run.

import cron from "node-cron";

import {
  AUTO_START_BATCH,
  DAILY_RUN_HOUR,
  FOLLOWUP_HOUR,
  TIMEZONE,
  aiPmAutoStartClientMode,
  isAiPmAutoStartEnabled,
} from "./constants.js";
import { istDateKey, istParts } from "./clock.js";
import { resolveAiPmSettings } from "./brain/settings.js";
import { registerRealAiPmStartHooks } from "./start-hooks.js";

export const AI_PM_SCHEDULES = Object.freeze({
  daily: "0 * * * 1-6", // every hour Mon–Sat; runs in the hour of Rules dailyRunHour (10:00 by default)
  followUp: "0 * * * 1-6", // every hour Mon–Sat; runs in the hour of Rules followupHour (15:00 by default)
  sweep: "*/15 * * * *",
  autoStart: "7-59/15 * * * *", // :07 :22 :37 :52, between sweeps
  // Round 3: grouped alerts to the PM go out when their short wait is over (messenger.flushPmAlerts).
  pmAlerts: "* * * * *",
  // Round 4 (F): monthly billing (links before each new month, one reminder, overdue, start of the month).
  billing: "20 * * * *",
});

// A timer that fires a moment before the full hour still counts as that hour's tick.
const TICK_SLACK_MS = 5 * 60 * 1000;

const hourText = (hour) => `${String(hour).padStart(2, "0")}:00`;

let started = null;

/**
 * Starts the four jobs, plus the PM alerts job when the engine has a messenger (round 3). `engine`
 * defaults to the real singleton from ./index.js.
 * `cronImpl`, `now` and `getRules` are injectable for tests. `getRules` gives the live Rules (AI PM
 * Control); by default the engine's getRules (index.js wires it to the published training), else the
 * built-in defaults. Returns { stop() }. Calling it twice returns the same jobs.
 */
export const startAiPmScheduler = async (
  engine = null,
  { cronImpl = cron, logger = console, env = process.env, now = () => new Date(), getRules = null, registerStartHooks = engine === null } = {}
) => {
  if (started) return started;
  const ai = engine || (await import("./index.js")).getAiPm();
  const running = new Set();
  // WS-E: start at payment and the expert joining on hire (the real engine only; tests pass their own).
  if (registerStartHooks) {
    await Promise.resolve(registerRealAiPmStartHooks(ai, { logger })).catch((error) => logger.warn?.("[AI PM] start hooks not registered:", error?.message || error));
  }

  const readRules = async () => {
    try {
      const source = getRules || (typeof ai.getRules === "function" ? () => ai.getRules() : null);
      const rules = source ? await source() : null;
      return rules && typeof rules === "object" ? { ...resolveAiPmSettings(null), ...rules } : resolveAiPmSettings(null);
    } catch (error) {
      logger.warn?.("[AI PM] could not read the AI PM Control rules; using the defaults:", error?.message || error);
      return resolveAiPmSettings(null);
    }
  };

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

  // Hourly tick -> acts only in the hour of the live setting, and at most once per IST day.
  const lastDay = new Map();
  const atSetHour = (name, settingKey, fn) => async () => {
    const tick = new Date(new Date(now()).getTime() + TICK_SLACK_MS);
    const rules = await readRules();
    if (istParts(tick).hour !== rules[settingKey]) return null;
    const dateKey = istDateKey(tick);
    if (lastDay.get(name) === dateKey) return null;
    lastDay.set(name, dateKey);
    return fn();
  };

  const options = { timezone: TIMEZONE };
  const jobs = [
    cronImpl.schedule(
      AI_PM_SCHEDULES.daily,
      guarded("daily run", atSetHour("daily", "dailyRunHour", () => ai.runDailyAll({ trigger: "schedule" }))),
      { ...options, name: "ai-pm-daily" }
    ),
    cronImpl.schedule(
      AI_PM_SCHEDULES.followUp,
      guarded("follow-up", atSetHour("followUp", "followupHour", () => ai.runFollowUpAll({ trigger: "schedule" }))),
      { ...options, name: "ai-pm-follow-up" }
    ),
    cronImpl.schedule(AI_PM_SCHEDULES.sweep, guarded("sweep", () => ai.sweep()), { ...options, name: "ai-pm-sweep" }),
    cronImpl.schedule(
      AI_PM_SCHEDULES.autoStart,
      guarded("auto-start", async () => {
        // WS-E: payments whose AI start failed are tried again here (every 15 minutes, a few times), auto-start on or off.
        if (typeof ai.retryStartAtPayment === "function") {
          await Promise.resolve(ai.retryStartAtPayment()).catch((error) => logger.warn?.("[AI PM] start-at-payment retry failed:", error?.message || error));
        }
        if (!isAiPmAutoStartEnabled(env) || typeof ai.autoStart !== "function") return null;
        // AI_PM_AUTO_START_CLIENT_MODE wins when it is set; otherwise Rules newProjectClientMode.
        const envMode = String(env.AI_PM_AUTO_START_CLIENT_MODE || "").trim();
        const clientMessageMode = envMode ? aiPmAutoStartClientMode(env) : (await readRules()).newProjectClientMode;
        const result = await ai.autoStart({ limit: AUTO_START_BATCH, clientMessageMode });
        if (result?.started || result?.failed) {
          logger.log?.(`[AI PM] auto-start: ${result.started} started, ${result.failed} failed, ${result.waiting} still waiting.`);
        }
        return result?.results || null;
      }),
      { ...options, name: "ai-pm-auto-start" }
    ),
  ];
  // Round 3: every minute, the PM alerts whose 2-minute gather (or 10-minute window) is over go out,
  // one message per project; also after a restart, so no alert waits longer than that.
  if (typeof ai.messenger?.flushPmAlerts === "function") {
    jobs.push(cronImpl.schedule(AI_PM_SCHEDULES.pmAlerts, guarded("PM alerts", () => ai.messenger.flushPmAlerts()), { ...options, name: "ai-pm-pm-alerts" }));
  }
  // Round 4 (F): every hour at :20, the months of monthly projects (billing/monthly-billing.js). Messages
  // still go out only inside the working hours (the messenger holds them).
  const hasPmAlertsJob = jobs.length > 4;
  if (typeof ai.runMonthlyBillingAll === "function") {
    jobs.push(cronImpl.schedule(AI_PM_SCHEDULES.billing, guarded("monthly billing", () => ai.runMonthlyBillingAll({ trigger: "schedule" })), { ...options, name: "ai-pm-billing" }));
  }
  const rules = await readRules();
  logger.log?.(
    `[AI PM] scheduler started (daily run ${hourText(rules.dailyRunHour ?? DAILY_RUN_HOUR)} and follow-up ${hourText(rules.followupHour ?? FOLLOWUP_HOUR)} IST, ` +
      `Monday to Saturday, as set in AI PM Control → Rules (checked every hour); sweep every 15 min; ` +
      `auto-start ${isAiPmAutoStartEnabled(env) ? "on" : "off"}${hasPmAlertsJob ? "; grouped PM alerts checked every minute" : ""}${typeof ai.runMonthlyBillingAll === "function" ? "; monthly billing every hour" : ""}).`
  );
  started = {
    jobs,
    stop: () => {
      for (const job of jobs) job?.stop?.();
      started = null;
    },
  };
  return started;
};
