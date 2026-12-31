import test from "node:test";
import assert from "node:assert/strict";

import { SOP_TEMPLATES, getSopFromTitle } from "../../../../../src/shared/data/sopTemplates.js";
import {
  createSopLibrary,
  getDefaultSops,
  matchSop,
  resolveSop,
  defaultDoneDefinition,
  cleanStepTitle,
} from "../sop-library.js";
import { buildPlan, createPlanStore, parseTimeline, allocateByWeight, parseDueDate, progressFromProject, applyProgressToPlan } from "../plan-builder.js";
import { isWorkingDay, istDateKey, istParts, atIst } from "../clock.js";
import { PHASE_STATUS, TASK_STATUS } from "../constants.js";

const quiet = { info() {}, warn() {}, error() {} };

// ------------------------------------------------------------------------------------------------
// Fake prisma (in-memory, only the methods these modules use)
// ------------------------------------------------------------------------------------------------

const matchesWhere = (row, where = {}) =>
  Object.entries(where).every(([key, value]) => (value === undefined ? true : row[key] === value));

const makeModel = (rows, prefix) => {
  let seq = 0;
  return {
    rows,
    async findMany({ where, orderBy } = {}) {
      let list = rows.filter((row) => matchesWhere(row, where));
      if (orderBy) {
        const [[field, dir]] = Object.entries(orderBy);
        list = list.slice().sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === "desc" ? -1 : 1));
      }
      return list.map((row) => ({ ...row }));
    },
    async findUnique({ where }) {
      const row = rows.find((item) => matchesWhere(item, where));
      return row ? { ...row } : null;
    },
    async findFirst({ where, orderBy, select } = {}) {
      const list = await this.findMany({ where, orderBy });
      if (!list.length) return null;
      if (!select) return list[0];
      return Object.fromEntries(Object.keys(select).map((key) => [key, list[0][key]]));
    },
    async count({ where } = {}) {
      return rows.filter((row) => matchesWhere(row, where)).length;
    },
    async create({ data }) {
      seq += 1;
      const row = { id: `${prefix}_${seq}`, ...data };
      rows.push(row);
      return { ...row };
    },
    async update({ where, data }) {
      const row = rows.find((item) => matchesWhere(item, where));
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return { ...row };
    },
    async upsert({ where, create, update }) {
      const row = rows.find((item) => matchesWhere(item, where));
      if (row) {
        Object.assign(row, update);
        return { ...row };
      }
      return this.create({ data: create });
    },
    async deleteMany({ where } = {}) {
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matchesWhere(rows[i], where)) {
          rows.splice(i, 1);
          count += 1;
        }
      }
      return { count };
    },
  };
};

const makePrisma = () => {
  const prisma = {
    aiPmSop: makeModel([], "sop"),
    aiPmPhase: makeModel([], "phase"),
    aiPmTask: makeModel([], "task"),
    aiPmProject: makeModel([{ id: "aip_1", endDate: null }, { id: "aip_2", endDate: null }], "aip"),
    transactions: 0,
    async $transaction(fn) {
      prisma.transactions += 1;
      return fn(prisma);
    },
  };
  return prisma;
};

// Mon 2026-12-21 10:00 IST
const MONDAY = atIst("2026-12-21", 10);
const templateKeys = (template) => template.tasks.map((task) => `${task.phase}-${task.id}`);
const planKeys = (plan) => plan.phases.flatMap((phase) => phase.tasks.map((task) => task.sopTaskKey));
const resolvedKeys = (sop) => sop.phases.flatMap((phase) => phase.steps.map((step) => step.sopTaskKey));

const assertPlanDates = (plan, startDate) => {
  const all = [plan.endDate];
  let previousPhaseDue = startDate;
  let previousTaskDue = startDate;
  for (const phase of plan.phases) {
    assert.ok(phase.dueDate <= plan.endDate, `phase ${phase.name} due after end`);
    assert.ok(phase.dueDate > previousPhaseDue || phase.order === 1, "phases in order");
    all.push(phase.dueDate);
    for (const task of phase.tasks) {
      all.push(task.dueDate);
      assert.ok(task.dueDate <= phase.dueDate, `task ${task.title} after its phase`);
      assert.ok(task.dueDate > previousPhaseDue || phase.order === 1, `task ${task.title} before its phase window`);
      assert.ok(task.dueDate > startDate, "task due after start");
      assert.ok(task.dueDate >= previousTaskDue, "tasks in SOP order");
      previousTaskDue = task.dueDate;
    }
    previousPhaseDue = phase.dueDate;
  }
  for (const date of all) {
    assert.ok(isWorkingDay(date), `${istDateKey(date)} is not a working day`);
    assert.notEqual(istParts(date).weekday, 0, "Sunday used as a due date");
  }
};

// ------------------------------------------------------------------------------------------------
// SOP library
// ------------------------------------------------------------------------------------------------

test("default SOPs include the four spec services and every template, all valid", () => {
  const defaults = getDefaultSops();
  const keys = defaults.map((sop) => sop.serviceKey);
  for (const key of ["website", "social_media", "seo", "paid_ads"]) assert.ok(keys.includes(key), key);
  assert.equal(defaults.length, Object.keys(SOP_TEMPLATES).length);
  for (const sop of defaults) {
    assert.ok(sop.keywords.length > 0);
    for (const phase of sop.phases) {
      for (const step of phase.steps) {
        assert.ok(step.doneDefinition && step.doneDefinition.length > 10, `${sop.serviceKey} ${step.id} doneDefinition`);
        assert.ok(Number.isInteger(step.typicalDays) && step.typicalDays >= 1 && step.typicalDays <= 3);
        assert.doesNotMatch(step.title, /budget|payout|margin/i, "no money words in step titles");
      }
    }
  }
  const website = defaults.find((sop) => sop.serviceKey === "website");
  assert.deepEqual(
    website.phases.flatMap((phase) => phase.steps.map((step) => `${phase.id}-${step.id}`)),
    templateKeys(SOP_TEMPLATES.WEBSITE),
  );
  assert.ok(website.phases[1].checklist.includes("Design homepage"));
});

test("doneDefinition defaults are plain words", () => {
  assert.equal(defaultDoneDefinition("Design homepage"), "Homepage shared as a link and matches the agreed style");
  assert.match(defaultDoneDefinition("Deploy website to live production server"), /live/);
  assert.equal(cleanStepTitle("Finalize budget allocation and KPIs"), "Finalize campaign split and KPIs");
});

test("seedDefaults creates, then skips unless overwrite; upsert validates shape", async () => {
  const prisma = makePrisma();
  const library = createSopLibrary({ prisma, logger: quiet });
  const first = await library.seedDefaults();
  assert.equal(first.created.length, Object.keys(SOP_TEMPLATES).length);
  const second = await library.seedDefaults();
  assert.equal(second.created.length, 0);
  assert.equal(second.skipped.length, first.created.length);
  const third = await library.seedDefaults({ overwrite: true });
  assert.equal(third.updated.length, first.created.length);
  assert.ok(await library.get("website"));

  await assert.rejects(() => library.upsert("Bad Key!", { name: "x", phases: [] }), /serviceKey/);
  await assert.rejects(() => library.upsert("custom_one", { name: "x", phases: [] }), /Invalid SOP/);
  await assert.rejects(
    () =>
      library.upsert("custom_one", {
        name: "x",
        phases: [{ id: "1", name: "A", steps: [{ id: "s1", title: "a" }, { id: "s1", title: "b" }] }],
      }),
    /duplicate step id/,
  );
  const saved = await library.upsert(
    "custom_one",
    { name: "Custom", keywords: ["Podcast"], phases: [{ id: "1", name: "Plan", steps: [{ id: "p1", title: "Write the episode plan" }] }] },
    { userId: "pm_1" },
  );
  assert.equal(saved.updatedById, "pm_1");
  assert.deepEqual(saved.keywords, ["podcast"]);
  assert.ok(saved.phases[0].steps[0].doneDefinition);
  assert.equal(saved.phases[0].order, 1);
  assert.deepEqual(await library.remove("custom_one"), { deleted: 1 });
  assert.equal((await library.list()).length, Object.keys(SOP_TEMPLATES).length);
});

test("matchSop uses serviceKey, then serviceType, then title keywords", () => {
  const sops = getDefaultSops();
  assert.equal(matchSop({ serviceKey: "web_development", title: "Something" }, sops).serviceKey, "website");
  assert.equal(matchSop({ serviceKey: "paid_advertising_performance" }, sops).serviceKey, "paid_ads");
  assert.equal(matchSop({ serviceType: "Social Media Marketing", title: "x" }, sops).serviceKey, "social_media");
  assert.equal(matchSop({ title: "Website design for a bakery" }, sops).serviceKey, "website");
  assert.equal(matchSop({ title: "Local SEO for clinic" }, sops).serviceKey, "seo");
  assert.equal(matchSop({ title: "Seoul trip planner" }, sops), null, "whole words only");
  assert.equal(matchSop({ serviceKey: "seo" }, sops.map((s) => ({ ...s, active: s.serviceKey !== "seo" }))), null);
});

test("sopTaskKey follows getSopFromTitle when customSop is absent", async () => {
  const prisma = makePrisma();
  const library = createSopLibrary({ prisma, logger: quiet });
  await library.seedDefaults();
  // PM improved the wording of one library step.
  const row = prisma.aiPmSop.rows.find((sop) => sop.serviceKey === "website");
  row.phases[1].steps[1].title = "Build the homepage";
  row.phases[1].steps[1].doneDefinition = "Homepage link opens and matches the style the client chose";

  const project = { id: "p1", title: "Website for Sharma Bakery", serviceKey: "web_development", customSop: null, budget: 99999 };
  const sop = await library.resolveForProject(project);
  assert.equal(sop.source, "sop_library:website");
  assert.deepEqual(resolvedKeys(sop), templateKeys(getSopFromTitle(project.title)));
  const step = sop.phases[1].steps[1];
  assert.equal(step.sopTaskKey, "2-w6");
  assert.equal(step.title, "Build the homepage");
  assert.equal(step.doneDefinition, "Homepage link opens and matches the style the client chose");

  // Library says SEO but the title-based payment checklist is the website one: keys stay website.
  const mismatch = resolveSop({ title: "Grow my bakery", serviceKey: "seo" }, getDefaultSops());
  assert.equal(mismatch.source, "template");
  assert.deepEqual(resolvedKeys(mismatch), templateKeys(getSopFromTitle("Grow my bakery")));
  assert.ok(mismatch.notes.length === 1);

  // Nothing in the library -> template.
  const none = resolveSop({ title: "Mobile app for gym" }, []);
  assert.equal(none.source, "template");
  assert.equal(none.serviceKey, "app_development");
  assert.deepEqual(resolvedKeys(none), templateKeys(SOP_TEMPLATES.APP));

  // A library SOP written with its own ids is matched by position, keys still from the template.
  const own = resolveSop({ title: "Website revamp", serviceKey: "website" }, [
    {
      serviceKey: "website",
      active: true,
      keywords: ["website"],
      phases: [{ id: "A", name: "Start", order: 1, steps: [{ id: "x1", title: "Kick-off call", doneDefinition: "Call done", typicalDays: 1 }] }],
    },
  ]);
  assert.equal(own.source, "sop_library:website");
  assert.equal(own.phases[0].steps[0].sopTaskKey, "1-w1");
  assert.equal(own.phases[0].steps[0].title, "Kick-off call");
  assert.deepEqual(resolvedKeys(own), templateKeys(SOP_TEMPLATES.WEBSITE));
});

test("sopTaskKey follows customSop when present (object or JSON string)", async () => {
  const customSop = {
    phases: [
      { id: "1", name: "Discovery" },
      { id: "2", name: "Build" },
    ],
    tasks: [
      { id: "c1", title: "Agree on pages", phase: "1" },
      { id: "w6", title: "Develop homepage and core landing pages", phase: "2" },
      { id: "c3", title: "Add blog", phase: "2" },
    ],
  };
  const sops = getDefaultSops();
  for (const value of [customSop, JSON.stringify(customSop)]) {
    const sop = resolveSop({ title: "Website for shop", serviceKey: "website", customSop: value }, sops);
    assert.equal(sop.source, "custom_sop");
    assert.equal(sop.serviceKey, "website");
    assert.deepEqual(resolvedKeys(sop), ["1-c1", "2-w6", "2-c3"]);
    assert.equal(sop.phases[0].name, "Discovery");
    assert.equal(sop.phases[0].steps[0].title, "Agree on pages");
  }
  // Empty / broken customSop falls back like the payment system.
  const fallback = resolveSop({ title: "SEO for shop", customSop: "{bad json" }, []);
  assert.equal(fallback.source, "template");
  assert.deepEqual(resolvedKeys(fallback), templateKeys(SOP_TEMPLATES.SEO));
});

// ------------------------------------------------------------------------------------------------
// buildPlan
// ------------------------------------------------------------------------------------------------

test("spec #1: a website project gets phases, tasks and due dates from the website SOP inside the timeline", () => {
  const project = { id: "p1", title: "Website for Sharma Bakery", timeline: "4 weeks", budget: 50000, serviceKey: "website" };
  const sop = resolveSop(project, getDefaultSops());
  const plan = buildPlan({ project, sop, startDate: MONDAY });

  assert.equal(plan.phases.length, 4);
  assert.deepEqual(
    plan.phases.map((phase) => phase.name),
    SOP_TEMPLATES.WEBSITE.phases.map((phase) => phase.name),
  );
  assert.deepEqual(planKeys(plan), templateKeys(SOP_TEMPLATES.WEBSITE));
  assert.deepEqual(
    plan.phases.flatMap((phase) => phase.tasks.map((task) => task.order)),
    Array.from({ length: 16 }, (_, i) => i + 1),
  );
  for (const phase of plan.phases) for (const task of phase.tasks) assert.ok(task.doneDefinition);

  // 4 weeks from Mon 21 Dec 2026 -> Mon 18 Jan 2027
  assert.equal(istDateKey(plan.endDate), "2027-01-18");
  assert.equal(istDateKey(plan.phases[3].dueDate), "2027-01-18");
  assertPlanDates(plan, MONDAY);

  // Weekly targets cover every task exactly once, weeks are Mon..Sat.
  const refs = plan.phases.flatMap((phase) => phase.weeklyTargets.flatMap((week) => week.taskRefs));
  assert.deepEqual(refs.slice().sort(), planKeys(plan).slice().sort());
  for (const phase of plan.phases) {
    for (const week of phase.weeklyTargets) {
      assert.equal(istParts(atIst(week.weekStart, 12)).weekday, 1);
      assert.equal(istParts(atIst(week.weekEnd, 12)).weekday, 6);
      for (const ref of week.taskRefs) {
        const task = phase.tasks.find((item) => item.sopTaskKey === ref);
        assert.ok(istDateKey(task.dueDate) >= week.weekStart && istDateKey(task.dueDate) <= week.weekEnd);
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(plan), /50000|budget/i, "no money in the plan");
});

test("timeline parsing table", () => {
  const table = [
    ["2 weeks", 14],
    ["4-6 weeks", 42],
    ["4 - 6 Weeks", 42],
    ["1 month", 30],
    ["1-2 months", 60],
    ["45 days", 45],
    ["3+ months", 90],
    ["2–3 months", 90],
    ["2 to 3 weeks", 21],
    ["a month", 30],
    ["one week", 7],
    ["within 10 days", 10],
    ["1.5 months", 45],
    ["6 wks", 42],
    ["1 year", 365],
    ["30", 30],
    [21, 21],
  ];
  for (const [input, days] of table) assert.equal(parseTimeline(input)?.days, days, String(input));
  for (const input of ["", null, undefined, "ASAP", "flexible", "0 days"]) assert.equal(parseTimeline(input), null, String(input));
});

test("default timeline is 6 weeks; duration and proposal timeline are used when timeline is empty", () => {
  const sop = resolveSop({ title: "Website" }, []);
  const plan = buildPlan({ project: { title: "Website", timeline: "flexible" }, sop, startDate: MONDAY });
  assert.equal(plan.timeline.source, "default");
  assert.equal(istDateKey(plan.endDate), "2027-02-01"); // Mon 21 Dec + 42 days
  const fromDuration = buildPlan({ project: { title: "Website", duration: "2 weeks" }, sop, startDate: MONDAY });
  assert.equal(istDateKey(fromDuration.endDate), "2027-01-04");
  const fromProposal = buildPlan({ project: { title: "Website", proposalJson: { timeline: "10 days" } }, sop, startDate: MONDAY });
  assert.equal(fromProposal.timeline.source, "proposal.timeline");
  assert.equal(istDateKey(fromProposal.endDate), "2026-12-31");
  // `now` is used when startDate is missing.
  const fromNow = buildPlan({ project: { title: "Website", timeline: "2 weeks" }, sop, now: () => MONDAY });
  assert.equal(istDateKey(fromNow.endDate), "2027-01-04");
});

test("Sunday is never used as a due date, for many start days and timelines", () => {
  const sops = getDefaultSops();
  const titles = ["Website for bakery", "Instagram social media", "SEO for clinic", "Google Ads campaign", "Logo design"];
  const timelines = ["1 week", "2 weeks", "13 days", "3-4 weeks", "1 month", "2 months", "4 days"];
  for (let offset = 0; offset < 7; offset += 1) {
    const start = new Date(atIst("2026-12-20", 15).getTime() + offset * 86400000); // starts on a Sunday
    for (const title of titles) {
      for (const timeline of timelines) {
        const project = { title, timeline };
        const sop = resolveSop(project, sops);
        const plan = buildPlan({ project, sop, startDate: start });
        assertPlanDates(plan, start);
        assert.notEqual(istParts(plan.endDate).weekday, 0);
      }
    }
  }
});

test("an end date that falls on Sunday moves back to Saturday; very short timelines still give each phase a day", () => {
  const sop = resolveSop({ title: "Website" }, []);
  // Mon 21 Dec + 6 days = Sun 27 Dec -> Sat 26 Dec
  const plan = buildPlan({ project: { timeline: "6 days" }, sop, startDate: MONDAY });
  assert.equal(istDateKey(plan.endDate), "2026-12-26");
  const short = buildPlan({ project: { timeline: "1 day" }, sop, startDate: MONDAY });
  const phaseDays = short.phases.map((phase) => istDateKey(phase.dueDate));
  assert.equal(new Set(phaseDays).size, 4, "one working day per phase at least");
  assertPlanDates(short, MONDAY);
});

test("allocateByWeight spreads by weight and keeps order", () => {
  assert.deepEqual(allocateByWeight([1, 1, 1, 1], 8), [2, 4, 6, 8]);
  assert.deepEqual(allocateByWeight([3, 1], 4), [3, 4]);
  assert.deepEqual(allocateByWeight([1, 1, 1], 2), [1, 1, 2]);
  assert.deepEqual(allocateByWeight([100, 1, 1], 3), [1, 2, 3]);
});

// ------------------------------------------------------------------------------------------------
// Plan store
// ------------------------------------------------------------------------------------------------

const savedPlan = async () => {
  const prisma = makePrisma();
  const store = createPlanStore({ prisma, now: () => MONDAY });
  const project = { title: "Website for bakery", timeline: "4 weeks" };
  const plan = buildPlan({ project, sop: resolveSop(project, []), startDate: MONDAY });
  const result = await store.savePlan("aip_1", plan);
  return { prisma, store, plan, result };
};

test("savePlan writes phases and tasks in one transaction and links weekly targets to task ids", async () => {
  const { prisma, store, plan, result } = await savedPlan();
  assert.equal(prisma.transactions, 1);
  assert.equal(prisma.aiPmPhase.rows.length, 4);
  assert.equal(prisma.aiPmTask.rows.length, 16);
  assert.ok(prisma.aiPmTask.rows.every((row) => row.aiProjectId === "aip_1" && row.status === TASK_STATUS.TODO));
  assert.deepEqual(
    prisma.aiPmTask.rows.map((row) => row.sopTaskKey),
    planKeys(plan),
  );
  const phase = prisma.aiPmPhase.rows[0];
  const ids = phase.weeklyTargets.flatMap((week) => week.taskIds);
  assert.deepEqual(ids.sort(), prisma.aiPmTask.rows.filter((row) => row.phaseId === phase.id).map((row) => row.id).sort());
  assert.equal(result.phases[0].tasks.length, 4);
  assert.equal(prisma.aiPmProject.rows[0].endDate.getTime(), plan.endDate.getTime());

  await assert.rejects(() => store.savePlan("aip_1", plan), /already saved/);
  await store.savePlan("aip_1", plan, { replace: true });
  assert.equal(prisma.aiPmTask.rows.length, 16);
});

test("applyEdit allows PM fields, rejects bad fields and values, and stays inside the project", async () => {
  const { prisma, store } = await savedPlan();
  const task = prisma.aiPmTask.rows[0];
  const phase = prisma.aiPmPhase.rows[0];

  const edit = await store.applyEdit(
    "aip_1",
    { taskId: task.id, patch: { title: "Collect hosting access", waitingOn: "client", status: "IN_PROGRESS", dueDate: "2026-12-26", order: 3 } },
    { userId: "pm_1" },
  );
  assert.equal(edit.after.title, "Collect hosting access");
  assert.equal(edit.after.waitingOn, "CLIENT");
  assert.equal(edit.after.status, "IN_PROGRESS");
  assert.equal(istDateKey(edit.after.dueDate), "2026-12-26");
  assert.equal(edit.editedById, "pm_1");
  assert.equal(edit.changes.length, 5);

  const done = await store.applyEdit("aip_1", { taskId: task.id, patch: { status: "COMPLETED" } }, { userId: "pm_1" });
  assert.equal(done.after.completedAt.getTime(), MONDAY.getTime());

  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { budget: 1 } }), /cannot be edited: budget/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { sopTaskKey: "x" } }), /cannot be edited/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { status: "FINISHED" } }), /status must be one of/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { waitingOn: "BOSS" } }), /waitingOn must be one of/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { dueDate: "2026-12-27" } }), /working day/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { dueDate: "soon" } }), /valid date/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { title: "  " } }), /empty/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: { order: -1 } }), /order/);
  await assert.rejects(() => store.applyEdit("aip_1", { taskId: task.id, patch: {} }), /empty/);
  await assert.rejects(() => store.applyEdit("aip_1", { patch: { title: "x" } }), /taskId or phaseId/);
  await assert.rejects(() => store.applyEdit("aip_2", { taskId: task.id, patch: { title: "x" } }), /not found/);

  const phaseEdit = await store.applyEdit("aip_1", { phaseId: phase.id, patch: { name: "Getting started", dueDate: "2026-12-28" } });
  assert.equal(phaseEdit.after.name, "Getting started");
  await assert.rejects(() => store.applyEdit("aip_1", { phaseId: phase.id, patch: { status: "APPROVED" } }), /cannot be edited: status/);
});

test("addTask appends change-request tasks after every task, with revision limits", async () => {
  const { prisma, store } = await savedPlan();
  const phase = prisma.aiPmPhase.rows[1];
  const task = await store.addTask("aip_1", phase.id, {
    title: "Change homepage banner colour to blue",
    isChangeRequest: true,
    revisionRound: 1,
    sourceMessageId: "msg_1",
  });
  assert.equal(task.order, 17);
  assert.equal(task.isChangeRequest, true);
  assert.equal(task.revisionRound, 1);
  assert.equal(task.status, TASK_STATUS.TODO);
  assert.equal(task.sopTaskKey, null);
  const next = await store.addTask("aip_1", phase.id, { title: "Add FAQ section" });
  assert.equal(next.order, 18);
  assert.equal(next.isChangeRequest, false);

  // Round 4: "No limit" on change rounds, so the store only refuses nonsense numbers (over 200).
  const fourth = await store.addTask("aip_1", phase.id, { title: "Round 4", isChangeRequest: true, revisionRound: 4 });
  assert.equal(fourth.revisionRound, 4);
  await assert.rejects(() => store.addTask("aip_1", phase.id, { title: "x", isChangeRequest: true, revisionRound: 201 }), /revision rounds/);
  assert.equal((await store.addTask("aip_1", phase.id, { title: "Round 11", isChangeRequest: true, revisionRound: 11 })).revisionRound, 11);
  await assert.rejects(() => store.addTask("aip_1", phase.id, { title: "" }), /empty/);
  await assert.rejects(() => store.addTask("aip_2", phase.id, { title: "x" }), /not found/);
  await assert.rejects(() => store.addTask("aip_1", phase.id, { title: "x", status: "NOPE" }), /status/);
});

test("parseDueDate accepts IST day keys and rejects Sundays", () => {
  assert.equal(istDateKey(parseDueDate("2026-12-26")), "2026-12-26");
  assert.throws(() => parseDueDate("2026-12-27"), /working day/);
  assert.equal(parseDueDate(null), null);
});

// ------------------------------------------------------------------------------------------------
// Old projects: work recorded in Catalance before the AI joined
// ------------------------------------------------------------------------------------------------

const oldProjectPlan = () => {
  const project = { title: "Website for bakery", timeline: "4 weeks" };
  const sop = resolveSop(project, []);
  const base = buildPlan({ project, sop, startDate: MONDAY });
  const [p1, p2] = base.phases.map((phase) => phase.tasks.map((task) => task.sopTaskKey));
  const progress = progressFromProject({
    verifiedTasks: [...p1, p2[0], "0-legacy"],
    completedTasks: JSON.stringify([p2[1], p1[0]]),
  });
  const plan = applyProgressToPlan(buildPlan({ project, sop, startDate: MONDAY, progress }), progress);
  return { project, sop, base, plan, progress, p1, p2 };
};

test("progressFromProject: verified keys are done, expert-only keys are submitted (JSON text or arrays)", () => {
  const { progress, p1, p2 } = oldProjectPlan();
  assert.deepEqual(progress.done, [...p1, p2[0], "0-legacy"]);
  assert.deepEqual(progress.submitted, [p2[1]], "a verified key is never also 'submitted'");
  assert.deepEqual(progressFromProject({}), { done: [], submitted: [] });
  assert.deepEqual(progressFromProject({ verifiedTasks: "not json", completedTasks: null }), { done: [], submitted: [] });
});

test("old project: verified steps are done, a fully verified phase is approved, the rest is planned from today", () => {
  const { base, plan } = oldProjectPlan();
  const [first, second, ...rest] = plan.phases;

  assert.equal(first.status, PHASE_STATUS.APPROVED);
  assert.equal(first.dueDate, null);
  assert.ok(first.tasks.every((task) => task.status === TASK_STATUS.COMPLETED && task.dueDate === null));

  assert.equal(second.status, undefined, "the engine sets the working phase in progress");
  assert.equal(second.tasks[0].status, TASK_STATUS.COMPLETED);
  assert.equal(second.tasks[0].dueDate, null);
  assert.equal(second.tasks[1].status, TASK_STATUS.CLAIMED_DONE, "marked done by the expert, not verified yet");
  assert.ok(second.tasks[1].dueDate instanceof Date);

  const open = [second, ...rest].flatMap((phase) => phase.tasks).filter((task) => task.status !== TASK_STATUS.COMPLETED);
  assert.ok(open.length > 0);
  for (const task of open) {
    assert.ok(task.dueDate > MONDAY, "due after the start");
    assert.ok(task.dueDate <= plan.endDate, "inside the plan");
    assert.ok(isWorkingDay(task.dueDate), "never on Sunday");
  }
  assert.ok(plan.endDate < base.endDate, "less work left, so a shorter plan than a fresh start");
  assert.deepEqual(
    plan.phases.flatMap((phase) => phase.tasks.map((task) => task.order)),
    base.phases.flatMap((phase) => phase.tasks.map((task) => task.order)),
    "task order still runs over the whole project",
  );
  assert.deepEqual(planKeys(plan), planKeys(base), "same SOP keys, so Catalance approvals still line up");
});

test("no progress, or only keys that are not in the SOP, gives exactly the plain plan", () => {
  const project = { title: "Website for bakery", timeline: "4 weeks" };
  const sop = resolveSop(project, []);
  const base = buildPlan({ project, sop, startDate: MONDAY });
  assert.deepEqual(buildPlan({ project, sop, startDate: MONDAY, progress: null }), base);
  const unknown = { done: ["0-legacy", "9-x"], submitted: [] };
  assert.deepEqual(buildPlan({ project, sop, startDate: MONDAY, progress: unknown }), base);
  assert.deepEqual(applyProgressToPlan(base, unknown), base);
  assert.deepEqual(applyProgressToPlan(base, {}), base);
});

test("everything already verified: every phase approved, nothing scheduled", () => {
  const project = { title: "Website for bakery", timeline: "4 weeks" };
  const sop = resolveSop(project, []);
  const all = planKeys(buildPlan({ project, sop, startDate: MONDAY }));
  const progress = { done: all, submitted: [] };
  const plan = applyProgressToPlan(buildPlan({ project, sop, startDate: MONDAY, progress }), progress);
  assert.ok(plan.phases.every((phase) => phase.status === PHASE_STATUS.APPROVED && phase.dueDate === null));
  assert.ok(plan.phases.flatMap((phase) => phase.tasks).every((task) => task.status === TASK_STATUS.COMPLETED && task.dueDate === null));
});

test("savePlan keeps work done before the AI joined (approved phase confirmed, tasks completed or claimed)", async () => {
  const prisma = makePrisma();
  const store = createPlanStore({ prisma, now: () => MONDAY });
  const { plan, p1, p2 } = oldProjectPlan();
  await store.savePlan("aip_1", plan);
  const phases = prisma.aiPmPhase.rows;
  assert.equal(phases[0].status, PHASE_STATUS.APPROVED);
  assert.equal(phases[0].paymentStepStatus, "CONFIRMED");
  assert.equal(phases[1].status, PHASE_STATUS.PENDING);
  const byKey = new Map(prisma.aiPmTask.rows.map((row) => [row.sopTaskKey, row]));
  for (const key of [...p1, p2[0]]) {
    assert.equal(byKey.get(key).status, TASK_STATUS.COMPLETED);
    assert.equal(byKey.get(key).waitingOn, "NONE");
    assert.equal(byKey.get(key).completedAt.getTime(), MONDAY.getTime());
  }
  assert.equal(byKey.get(p2[1]).status, TASK_STATUS.CLAIMED_DONE);
  assert.equal(byKey.get(p2[2]).status, TASK_STATUS.TODO);
});
test("a start date is not a length; monthly services plan one month", () => {
  assert.equal(parseTimeline("Starts in 3 days"), null);
  assert.equal(parseTimeline("starting in 2 days"), null);
  assert.equal(parseTimeline("Live in 2 days")?.days, 2); // a one-time job that goes live in 2 days
  assert.equal(parseTimeline("Live in 2 days", { monthly: true }), null);
  assert.equal(parseTimeline("Results 2 to 6 months", { monthly: true }), null);
  assert.equal(parseTimeline("3 months", { monthly: true })?.days, 90);
  assert.equal(parseTimeline("within 10 days", { monthly: true })?.days, 10);
  for (const [title, timeline] of [["Social media management for my gym", "Starts in 3 days"], ["Meta ads for my clothing brand", "Live in 2 days"], ["SEO for my dental clinic", "Results 2 to 6 months"]]) {
    const sop = resolveSop({ title }, []);
    const plan = buildPlan({ project: { title, timeline }, sop, startDate: MONDAY });
    assert.equal(plan.timeline.source, "monthly-default", title);
    assert.equal(plan.timeline.days, 30, title);
    assert.equal(istDateKey(plan.endDate), "2027-01-20", title); // Mon 21 Dec + 30 days, moved back to a working day
  }
  const website = buildPlan({ project: { title: "Website", timeline: "2 weeks" }, sop: resolveSop({ title: "Website" }, []), startDate: MONDAY });
  assert.equal(website.timeline.days, 14);
});
