// Undo for Service Questions (senior's doc, control 14): a copy before each change, list, restore.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  createServiceQuestionHistory,
  serviceQuestionsScope,
  toQuestionExport,
} from "../service-questions-history.js";
import { createSettingVersionStore } from "../../whatsapp-agent/setting-versions.js";

const SERVICE = { id: "svc_web", slug: "website_uiux" };

// Round 1 rules inside logic and option examples inside options must survive copy and restore.
const ROWS = [
  {
    id: "row1",
    serviceId: "svc_web",
    slug: "pages",
    text: "How many pages?",
    type: "single_option",
    order: 0,
    required: true,
    options: [{ label: "1 to 5", value: "small", examples: ["a few pages", "landing page"] }, { label: "6+", value: "big" }],
    logic: [{ type: "prefill", enabled: false }],
    subtitle: null,
    saveResponse: true,
    showRecommendationPopup: false,
    disableAutoRecommendationPopup: false,
    questionResponseMode: null,
    questionReplyLength: null,
    nextQuestionSlug: null,
  },
  {
    id: "row2",
    serviceId: "svc_web",
    slug: "shop",
    text: "Do you sell online?",
    type: "input",
    order: 1,
    required: false,
    options: [],
    logic: [{ type: "show_when", field: "pages", condition: "equals", value: "big" }, { condition: "equals", value: "yes", nextQuestionSlug: "pages" }],
    subtitle: "Payments",
    saveResponse: false,
    showRecommendationPopup: true,
    disableAutoRecommendationPopup: false,
    questionResponseMode: "final_confirmation",
    questionReplyLength: "short",
    nextQuestionSlug: "pages",
  },
];

const fakeDb = (rows) => {
  const state = { rows: rows.map((row) => ({ ...row })), versions: [], nextRow: 100, nextVersion: 1, clock: Date.parse("2026-12-29T10:00:00Z") };
  const serviceQuestion = {
    findMany: async ({ where }) => state.rows.filter((row) => row.serviceId === where.serviceId).sort((a, b) => a.order - b.order).map((row) => ({ ...row })),
    deleteMany: async ({ where }) => {
      state.rows = state.rows.filter((row) => row.serviceId !== where.serviceId);
    },
    createMany: async ({ data }) => {
      data.forEach((row) => state.rows.push({ id: `row${state.nextRow++}`, ...structuredClone(row) }));
    },
  };
  const whatsAppSettingVersion = {
    create: async ({ data }) => {
      const row = { id: `v${state.nextVersion++}`, createdAt: new Date((state.clock += 60_000)), ...structuredClone(data) };
      state.versions.push(row);
      return { id: row.id };
    },
    findMany: async ({ where, skip = 0, take }) =>
      state.versions.filter((row) => row.scope === where.scope).sort((a, b) => b.createdAt - a.createdAt).slice(skip, take ? skip + take : undefined),
    findUnique: async ({ where }) => structuredClone(state.versions.find((row) => row.id === where.id) || null),
    deleteMany: async ({ where }) => {
      state.versions = state.versions.filter((row) => !where.id.in.includes(row.id));
    },
  };
  const prisma = { serviceQuestion, whatsAppSettingVersion, $transaction: async (fn) => fn(prisma) };
  return { prisma, state };
};

// The import rules, as admin.controller.js buildServiceQuestionRows applies them (simplified).
const buildRows = (questions, serviceId) =>
  questions.map((q, index) => {
    if (!q?.id || !q?.question) throw Object.assign(new Error(`Missing id or question text for item at index ${index}`), { statusCode: 400 });
    return {
      serviceId,
      slug: q.id,
      text: q.question,
      type: q.type,
      options: q.options,
      logic: q.logic,
      required: q.required,
      order: index,
      subtitle: q.subtitle || null,
      saveResponse: q.saveResponse,
      showRecommendationPopup: q.showRecommendationPopup,
      disableAutoRecommendationPopup: q.disableAutoRecommendationPopup,
      questionResponseMode: q.questionResponseMode || null,
      questionReplyLength: q.questionReplyLength || null,
      nextQuestionSlug: q.nextQuestionSlug || null,
    };
  });

const setup = () => {
  const db = fakeDb(ROWS);
  const versions = createSettingVersionStore({ prisma: db.prisma, logger: null });
  const history = createServiceQuestionHistory({ prisma: db.prisma, versions, logger: null });
  return { ...db, history };
};

describe("service questions version history", () => {
  it("keeps the export shape, with logic rules and option examples", async () => {
    const { history, state } = setup();
    const id = await history.keepCopy({ service: SERVICE, note: 'Before saving question "pages"', userId: "admin1" });
    assert.ok(id);
    const [saved] = state.versions;
    assert.equal(saved.scope, "service_questions:website_uiux");
    assert.equal(saved.scope, serviceQuestionsScope("website_uiux"));
    assert.equal(saved.createdById, "admin1");
    assert.deepEqual(saved.value, ROWS.map(toQuestionExport));
    assert.deepEqual(saved.value[0].options[0].examples, ["a few pages", "landing page"]);
    assert.deepEqual(saved.value[1].logic[0], { type: "show_when", field: "pages", condition: "equals", value: "big" });
  });

  it("a save that changed nothing does not add a second copy", async () => {
    const { history, state } = setup();
    const first = await history.keepCopy({ service: SERVICE, note: "one" });
    const second = await history.keepCopy({ service: SERVICE, note: "two" });
    assert.equal(first, second);
    assert.equal(state.versions.length, 1);
    state.rows[0].text = "How many pages do you need?";
    await history.keepCopy({ service: SERVICE, note: "three" });
    assert.equal(state.versions.length, 2);
    const listed = await history.list(SERVICE);
    assert.deepEqual(listed.map((entry) => entry.note), ["three", "one"]);
  });

  it("restore saves the current questions first, then rebuilds them (slugs stay, ids change)", async () => {
    const { history, state } = setup();
    const copyId = await history.keepCopy({ service: SERVICE, note: "Before importing a flow" });
    // the import replaced everything with one question
    state.rows = [{ ...ROWS[0], id: "row9", slug: "budget", text: "Budget?", options: [], logic: [] }];

    const result = await history.restore({ service: SERVICE, versionId: copyId, userId: "admin2", buildRows });
    assert.equal(result.restoredVersionId, copyId);
    assert.equal(result.questionCount, 2);
    assert.deepEqual(state.rows.map((row) => row.slug), ["pages", "shop"]);
    assert.ok(state.rows.every((row) => !["row1", "row2"].includes(row.id)));
    assert.deepEqual(state.rows.map(toQuestionExport), ROWS.map(toQuestionExport));

    const backup = state.versions.find((version) => version.id === result.backupVersionId);
    assert.match(backup.note, /^Before restoring the copy from 2026-12-29 \d\d:\d\d UTC$/);
    assert.equal(backup.createdById, "admin2");
    assert.deepEqual(backup.value.map((question) => question.id), ["budget"]);
  });

  it("restore refuses a copy of another service or one that no longer passes the rules", async () => {
    const { history, state } = setup();
    const copyId = await history.keepCopy({ service: SERVICE });
    await assert.rejects(() => history.restore({ service: { id: "svc_seo", slug: "seo" }, versionId: copyId, buildRows }), (error) => error.statusCode === 404);
    await assert.rejects(() => history.restore({ service: SERVICE, versionId: "missing", buildRows }), (error) => error.statusCode === 404);

    state.versions[0].value = [{ id: "", question: "" }];
    const before = state.rows.map((row) => row.id);
    await assert.rejects(() => history.restore({ service: SERVICE, versionId: copyId, buildRows }), /Missing id or question text/);
    assert.deepEqual(state.rows.map((row) => row.id), before);
  });

  it("history not set up yet: keeping a copy never blocks, listing says so plainly", async () => {
    const db = fakeDb(ROWS);
    delete db.prisma.whatsAppSettingVersion;
    const versions = createSettingVersionStore({ prisma: db.prisma, logger: null });
    const history = createServiceQuestionHistory({ prisma: db.prisma, versions, logger: null });
    assert.equal(await history.keepCopy({ service: SERVICE }), null);
    await assert.rejects(() => history.list(SERVICE), (error) => error.statusCode === 503 && /migration/.test(error.message));
  });
});
