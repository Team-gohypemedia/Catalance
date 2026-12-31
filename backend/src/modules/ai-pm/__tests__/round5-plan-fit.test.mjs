// Round 5 (P4): "THE PLAN FITS THE TIME WE SOLD". AI PM Control → Rules → "Fit the plan to the proposal's
// time" (planFitSoldTime, on by default, new plans only). The sold time is the price row's usual time kept
// with the proposal (Project.proposalJson.contextSnapshot.soldTime, projects/sold-time.js). Pure functions
// and the real engine on the Test lab's in-memory world: no database, no network, no AI.
// Run from backend/: node --test src/modules/ai-pm/__tests__/round5-plan-fit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { buildPlan, parseSoldTimeline } from "../plan-builder.js";
import { planFitFor, planFitRecord, priceRowTime } from "../plan-fit.js";
import { getDefaultSops, resolveSop } from "../sop-library.js";
import { DEFAULT_AI_PM_SETTINGS, AI_PM_SETTINGS_FIELDS } from "../brain/settings.js";
import { atIst, istDateKey } from "../clock.js";
import { cleanSoldTime, soldTimeFromRow, soldTimeOf } from "../../projects/sold-time.js";
import { at, makeDecisionWorld, MON } from "./decision-world.mjs";
import { buildProposal } from "../../whatsapp-agent/sales/proposal-doc.js";
import { DEFAULT_PRICE_TABLE } from "../../whatsapp-agent/pricing-answers.js";

const quiet = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
const MONDAY = atIst("2027-01-04", 10);
const DAY_MS = 24 * 60 * 60 * 1000;
const sops = getDefaultSops();
const sopFor = (serviceKey, title = "Bloom Bakery work") => resolveSop({ title, serviceKey }, sops);
const calendarDays = (from, to) => Math.round((Date.parse(`${istDateKey(to)}T00:00:00Z`) - Date.parse(`${istDateKey(from)}T00:00:00Z`)) / DAY_MS);
const lastDue = (plan) => new Date(Math.max(...plan.phases.flatMap((phase) => phase.tasks).filter((task) => task.dueDate).map((task) => new Date(task.dueDate).getTime())));
const planOf = ({ serviceKey, project = {}, fit = null }) =>
  buildPlan({ project: { title: "Bloom Bakery work", ...project }, sop: sopFor(serviceKey), startDate: MONDAY, now: MONDAY, fit });
const sold = (text, unit = "one_time") => ({ text, unit, from: "price_table" });

// ------------------------------------------------------------------ the Rules field

test("Rules: 'Fit the plan to the proposal's time' is on by default, in Starting a project", () => {
  assert.equal(DEFAULT_AI_PM_SETTINGS.planFitSoldTime, true);
  const field = AI_PM_SETTINGS_FIELDS.find((item) => item.key === "planFitSoldTime");
  assert.ok(field, "the field is listed");
  assert.equal(field.group, "start");
  assert.equal(field.type, "boolean");
  assert.doesNotMatch(`${field.label} ${field.help}`, /\s[-–—]\s|[–—]/, "no dashes as punctuation");
});

// ------------------------------------------------------------------ buildPlan with the fit

test("plan fit: a website sold as '2 to 3 weeks' ends within 3 weeks, the client's '3 months' does not stretch it", () => {
  const plan = planOf({ serviceKey: "website", project: { timeline: "3 months" }, fit: { on: true, soldTime: sold("2 to 3 weeks") } });
  assert.ok(calendarDays(MONDAY, plan.endDate) <= 21, `ends ${istDateKey(plan.endDate)}`);
  assert.ok(calendarDays(MONDAY, lastDue(plan)) <= 21);
  assert.deepEqual(plan.timeline, { source: "sold", text: "2 to 3 weeks", days: 21, fitted: true, soldDays: 21 });
});

test("plan fit: a logo sold as '3 to 7 days' ends within 7 days", () => {
  const plan = planOf({ serviceKey: "branding", project: { timeline: "1 month" }, fit: { on: true, soldTime: sold("3 to 7 days") } });
  assert.ok(calendarDays(MONDAY, plan.endDate) <= 7, `ends ${istDateKey(plan.endDate)}`);
  assert.equal(plan.timeline.days, 7);
});

test("plan fit: monthly work always plans one 30-day cycle (monthly service, monthly billing, a row sold by the month)", () => {
  const social = planOf({ serviceKey: "social_media", project: { timeline: "6 months" }, fit: { on: true, soldTime: null } });
  assert.equal(social.timeline.days, 30);
  assert.equal(social.timeline.source, "monthly");
  assert.ok(calendarDays(MONDAY, social.endDate) <= 30, istDateKey(social.endDate));
  const billed = planOf({ serviceKey: "website", project: { timeline: "3 months" }, fit: { on: true, monthly: true } });
  assert.equal(billed.timeline.days, 30);
  const row = planOf({ serviceKey: "creative_design", project: { timeline: "2 weeks" }, fit: { on: true, soldTime: sold("Starts in 3 days", "month") } });
  assert.equal(row.timeline.days, 30);
  assert.equal(row.timeline.source, "monthly");
});

test("plan fit: a shorter deadline from the client is used only when the row's fastest time allows it", () => {
  const shorter = planOf({ serviceKey: "website", project: { timeline: "16 days" }, fit: { on: true, soldTime: sold("2 to 3 weeks") } });
  assert.equal(shorter.timeline.days, 16);
  assert.equal(shorter.timeline.shorter, true);
  assert.equal(shorter.timeline.soldDays, 21);
  const tooShort = planOf({ serviceKey: "website", project: { timeline: "5 days" }, fit: { on: true, soldTime: sold("2 to 3 weeks") } });
  assert.equal(tooShort.timeline.days, 21, "faster than the row's fastest time (2 weeks): the sold time stays");
  const single = planOf({ serviceKey: "website", project: { timeline: "10 days" }, fit: { on: true, soldTime: sold("3 weeks") } });
  assert.equal(single.timeline.days, 21, "a single sold time is never shortened");
});

test("plan fit: nothing sold and no usable timeline → the service's price row time, else the 6-week default", () => {
  const logo = planOf({ serviceKey: "branding", project: { timeline: "To be discussed" }, fit: { on: true, fallbackTime: sold("3 to 7 days") } });
  assert.equal(logo.timeline.source, "price-row");
  assert.equal(logo.timeline.days, 7);
  const none = planOf({ serviceKey: "website", project: { timeline: "To be discussed" }, fit: { on: true } });
  assert.equal(none.timeline.source, "default");
  assert.equal(none.timeline.days, 42);
  // No sold time but the client's own timeline reads as a length: used as before.
  const own = planOf({ serviceKey: "website", project: { timeline: "4 weeks" }, fit: { on: true } });
  assert.equal(own.timeline.days, 28);
  assert.equal(own.timeline.source, "timeline");
});

test("plan fit: with the Rule off (or no fit) the plan is exactly the old one", () => {
  for (const serviceKey of ["website", "social_media", "branding"]) {
    const project = { timeline: "3 months" };
    const old = planOf({ serviceKey, project });
    assert.deepEqual(planOf({ serviceKey, project, fit: { on: false } }), old, serviceKey);
    assert.deepEqual(planOf({ serviceKey, project, fit: null }), old, serviceKey);
  }
});

test("plan fit: 'Same or next day' reads as one day (the plan still gives each part a working day)", () => {
  assert.equal(parseSoldTimeline("Same or next day").days, 1);
  assert.equal(parseSoldTimeline("Starts in 3 days"), null, "a start phrase is not a length");
  const plan = planOf({ serviceKey: "website", project: { timeline: "2 weeks" }, fit: { on: true, soldTime: sold("Same or next day") } });
  assert.equal(plan.timeline.days, 1);
  assert.ok(plan.phases.every((phase) => phase.dueDate), "every part has a date");
});

// ------------------------------------------------------------------ the sold time and planFitFor

test("sold time: kept as a short money-free snapshot and read back from the proposal", () => {
  assert.deepEqual(soldTimeFromRow({ id: "web_business", time: "2 to 3 weeks", unit: "one_time", low: 10000 }), { text: "2 to 3 weeks", rowId: "web_business", unit: "one_time", from: "price_table" });
  assert.deepEqual(soldTimeFromRow({ rowId: "social_monthly", time: "Starts in 3 days", unit: "month", amount: 9000 }), { text: "Starts in 3 days", rowId: "social_monthly", unit: "month", from: "price_table" });
  assert.equal(soldTimeFromRow({ id: "x", time: "" }), null);
  assert.equal(cleanSoldTime("2 weeks"), null);
  const project = { proposalJson: JSON.stringify({ contextSnapshot: { soldTime: { text: "3 to 7 days", rowId: "brand_logo" } } }) };
  assert.deepEqual(soldTimeOf(project), { text: "3 to 7 days", rowId: "brand_logo", unit: "one_time", from: "price_table" });
  assert.equal(soldTimeOf({ proposalJson: null }), null);
  // No money word in a key: the AI PM's money filter keeps it.
  assert.ok(Object.keys(soldTimeOf(project)).every((key) => !/(budget|price|amount|cost|payout|margin|fee|rate|spent|payment|salary|commission|gst|invoice|total)/i.test(key)));
});

test("price row time: the service's row from the price table (built-in table when none is given)", () => {
  assert.equal(priceRowTime(null, { title: "Business website", serviceKey: "website_uiux", serviceType: "Web Development" })?.text, "2 to 3 weeks");
  assert.equal(priceRowTime(DEFAULT_PRICE_TABLE, { title: "New logo for my bakery", serviceType: "Branding" })?.text, "3 to 7 days");
  assert.equal(priceRowTime(null, { title: "zzz", serviceType: "" }), null);
});

test("planFitFor: Rule off → nothing; stored sold time; monthly billing read as yes or no; price row only as the last resort", async () => {
  assert.deepEqual(await planFitFor({ rules: { planFitSoldTime: false }, project: { id: "p1" } }), { on: false });
  const withSold = await planFitFor({ rules: {}, project: { id: "p1", proposalJson: { contextSnapshot: { soldTime: { text: "2 to 3 weeks" } } } }, logger: quiet });
  assert.equal(withSold.soldTime.text, "2 to 3 weeks");
  assert.equal(withSold.fallbackTime, null);
  const prisma = {
    project: {
      findUnique: async () => ({
        paymentPlan: { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }], billing: { mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 } },
        paymentPlanVersion: 1,
      }),
    },
  };
  const monthly = await planFitFor({ prisma, rules: {}, project: { id: "p1", timeline: "3 months" }, sop: { serviceKey: "website" }, logger: quiet });
  assert.equal(monthly.monthly, true);
  let tableReads = 0;
  const getPriceTable = async () => {
    tableReads += 1;
    return { rows: DEFAULT_PRICE_TABLE.rows || DEFAULT_PRICE_TABLE };
  };
  const fallback = await planFitFor({ rules: {}, project: { id: "p1", title: "Logo for Bloom Bakery", serviceType: "Branding", timeline: "To be discussed" }, sop: { serviceKey: "branding" }, getPriceTable, logger: quiet });
  assert.equal(fallback.fallbackTime.text, "3 to 7 days");
  await planFitFor({ rules: {}, project: { id: "p1", timeline: "4 weeks" }, sop: { serviceKey: "website" }, getPriceTable, logger: quiet });
  assert.equal(tableReads, 1, "a usable timeline needs no price table");
  const broken = await planFitFor({ prisma: { project: { findUnique: async () => { throw new Error("down"); } } }, rules: {}, project: { id: "p1" }, getPriceTable: async () => { throw new Error("down"); }, logger: quiet });
  assert.equal(broken.on, true, "never throws");
  assert.deepEqual(planFitRecord({ on: true, soldTime: { text: "2 to 3 weeks" } }, { timeline: { days: 21, source: "sold" } }), { on: true, soldTime: "2 to 3 weeks", days: 21, source: "sold" });
});

// ------------------------------------------------------------------ the WhatsApp proposal keeps the sold time

// (platform.js buildProposalContext keeps it as proposalContext.soldTime:
// whatsapp-agent/__tests__/sold-time-capture.test.mjs, kept there because platform.js loads the server config.)
test("WhatsApp proposal: the chosen option's price row time goes with the proposal draft", () => {
  const options = { rowId: "web_business", time: "2 to 3 weeks", unit: "one_time", scenario: "Business website", smaller: { rowId: "web_landing", time: "3 to 5 days", unit: "one_time", scenario: "Landing page" } };
  const brief = { services: ["website"], businessName: "Bloom Bakery" };
  const { draft } = buildProposal({ brief, options, chosenOption: "recommended", amount: 20000 });
  assert.deepEqual(draft.soldTime, { text: "2 to 3 weeks", rowId: "web_business", unit: "one_time", from: "price_table" });
  const smaller = buildProposal({ brief, options, chosenOption: "smaller", amount: 6000 }).draft;
  assert.equal(smaller.soldTime.text, "3 to 5 days");
  const combo = buildProposal({ brief, options: { ...options, parts: [] }, chosenOption: "combo", amount: 30000 }).draft;
  assert.equal(combo.soldTime, undefined, "two services keep only their timeline");
});

// ------------------------------------------------------------------ the engine (new plans only)

const soldWorld = async ({ brain = null, soldTime = { text: "2 to 3 weeks", rowId: "web_business", unit: "one_time" }, timeline = "3 months" } = {}) => {
  const w = await makeDecisionWorld({ brain });
  const row = w.world.project.rows.find((item) => item.id === w.people.project.id);
  Object.assign(row, { timeline, proposalJson: { ...(row.proposalJson || {}), contextSnapshot: { soldTime } } });
  w.setTime(at(MON, 10));
  w.aiProjectId = (await w.engine.startProject(w.people.project.id, { userId: w.people.pm.id, clientMessageMode: "AUTO" })).aiProjectId;
  return w;
};
const lastTaskDue = (w) => new Date(Math.max(...w.tasks().filter((task) => task.dueDate).map((task) => new Date(task.dueDate).getTime())));

test("engine: a new website plan fits the sold 3 weeks and keeps a short record of why", async () => {
  const w = await soldWorld();
  assert.ok(calendarDays(at(MON, 10), lastTaskDue(w)) <= 21, istDateKey(lastTaskDue(w)));
  assert.deepEqual(w.aiProject().settings.planFit, { on: true, soldTime: "2 to 3 weeks", days: 21, source: "sold" });
  const logged = w.runLogs().some((log) => log.read?.planFit?.source === "sold");
  assert.ok(logged, "the start run log shows it");
});

test("engine: with the Rule off the plan follows the proposal's timeline as before", async () => {
  const w = await soldWorld({ brain: { settings: { planFitSoldTime: false } } });
  assert.ok(calendarDays(at(MON, 10), lastTaskDue(w)) > 60, istDateKey(lastTaskDue(w)));
  assert.equal(w.aiProject().settings.planFit.on, false);
});

test("engine: a running plan is never re-dated by the Rule or a later sold time", async () => {
  const w = await soldWorld({ brain: { settings: { planFitSoldTime: false } } });
  const before = new Map(w.tasks().map((task) => [task.id, task.dueDate ? new Date(task.dueDate).getTime() : null]));
  w.state.brain = { settings: { planFitSoldTime: true } };
  const row = w.world.project.rows.find((item) => item.id === w.people.project.id);
  row.proposalJson = { contextSnapshot: { soldTime: { text: "3 to 7 days" } } };
  w.setTime(at("2027-01-05", 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  const moved = w.tasks().filter((task) => (task.dueDate ? new Date(task.dueDate).getTime() : null) !== before.get(task.id));
  assert.deepEqual(moved.map((task) => task.title), [], "no date changed");
});
