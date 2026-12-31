// Round 4 (C2, senior's doc 3.4 and 3.2): "Max active projects per manager" (blank = no limit), the
// "Project manager per service" mapping, the shared service aliases ("seo" = "seo-gmb") and the blank-safe
// change-round texts. Fakes only (no database).
import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET = process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER = process.env.PASSWORD_PEPPER || "1234567890abcdef";

const capacity = await import("../pm-capacity.js");
const perService = await import("../pm-per-service.js");
const aliases = await import("../../../lib/service-aliases.js");
const assignment = await import("../../../services/project-manager-assignment.service.js");
const { withoutRoundCount, maxForTexts, hasChangeLimit } = await import("../../ai-pm/change-limit.js");

const fakeDb = ({ settings = {}, services = [], users = [] } = {}) => {
  const rows = new Map(Object.entries(settings).map(([key, value]) => [key, { key, value }]));
  const versions = [];
  let seq = 0;
  return {
    rows,
    versions,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => rows.get(where.key) || null,
      upsert: async ({ where, create, update }) => {
        const row = { key: where.key, value: (rows.has(where.key) ? update : create).value };
        rows.set(where.key, row);
        return row;
      },
    },
    whatsAppSettingVersion: {
      create: async ({ data }) => {
        const row = { id: `v${++seq}`, createdAt: new Date(Date.UTC(2026, 11, 31, 0, seq)), ...data };
        versions.push(row);
        return { id: row.id };
      },
      findMany: async ({ where, skip = 0, take }) =>
        versions
          .filter((v) => v.scope === where.scope)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(skip, take ? skip + take : undefined),
      findUnique: async ({ where }) => versions.find((v) => v.id === where.id) || null,
      deleteMany: async () => ({ count: 0 }),
    },
    service: { findMany: async ({ where } = {}) => services.filter((s) => !where?.id?.in || where.id.in.includes(s.id)) },
    user: { findMany: async () => users },
  };
};

const pm = ({ id, active = 0, status = "ACTIVE", serviceKeys }) => ({
  id,
  fullName: `PM ${id}`,
  role: "PROJECT_MANAGER",
  status,
  createdAt: "2025-01-01",
  activeProjectCount: active,
  managerProfile: { profileDetails: serviceKeys ? { allowedServiceKeys: serviceKeys } : {} },
});

// ------------------------------------------------------------------ capacity
test("capacity: nothing saved = 10; a saved blank = no limit; a number is the limit", async () => {
  assert.equal(await capacity.getMaxActiveProjects(fakeDb()), 10);
  assert.equal(await capacity.getMaxActiveProjects(fakeDb({ settings: { pm_max_active_projects: { limit: null } } })), null);
  assert.equal(await capacity.getMaxActiveProjects(fakeDb({ settings: { pm_max_active_projects: { limit: 25 } } })), 25);
  assert.equal(await capacity.getMaxActiveProjects(null), 10, "never throws");
  for (const blank of ["", null, "no limit", 0]) assert.equal(capacity.normalizeMaxActive(blank), null, String(blank));
  assert.equal(capacity.normalizeMaxActive("12"), 12);
  assert.equal(capacity.normalizeMaxActive(-3), undefined, "invalid");
  assert.equal(capacity.isCountAtCapacity(10, 10), true);
  assert.equal(capacity.isCountAtCapacity(9, 10), false);
  assert.equal(capacity.isCountAtCapacity(5000, null), false, "no limit");
  assert.equal(capacity.capacityTake(null), undefined);
  assert.equal(capacity.capacityTake(10), 11);
  assert.equal(capacity.describeLimit(null), "no limit");
});

test("capacity store: Save keeps the old value in History; Restore puts it back", async () => {
  const db = fakeDb();
  const store = capacity.createPmCapacityStore({ prisma: db });
  await store.set({ limit: 15 }, { userId: "admin_1" });
  capacity.clearPmCapacityCache(db);
  assert.equal(await capacity.getMaxActiveProjects(db), 15);
  await store.set({ limit: "" }, { userId: "admin_1" });
  capacity.clearPmCapacityCache(db);
  assert.equal(await capacity.getMaxActiveProjects(db), null, "blank = no limit");
  const history = await store.history();
  const list = Array.isArray(history) ? history : history?.versions || history?.history || [];
  assert.ok(list.length >= 2, "copies kept");
  const fifteen = db.versions.find((v) => v.value?.stored?.limit === 15);
  assert.ok(fifteen);
  await store.restore(fifteen.id, { userId: "admin_1" });
  capacity.clearPmCapacityCache(db);
  assert.equal(await capacity.getMaxActiveProjects(db), 15);
});

test("budget band selection honours the live limit (blank = no limit)", () => {
  const busy = [pm({ id: "a", active: 12 }), pm({ id: "b", active: 30 })];
  assert.equal(assignment.selectProjectManagerByBudgetBand({ managers: busy, project: { budget: 20000 }, maxActiveProjects: 10 }).manager, null);
  assert.ok(assignment.selectProjectManagerByBudgetBand({ managers: busy, project: { budget: 20000 }, maxActiveProjects: null }).manager);
});

// ------------------------------------------------------------------ aliases
test("aliases: 'seo' matches a PM who ticked 'seo-gmb' (and the other way round)", () => {
  assert.equal(aliases.canonicalServiceKey("seo"), aliases.canonicalServiceKey("seo-gmb"));
  assert.equal(aliases.sameService("SEO", "seo_gmb"), true);
  assert.equal(aliases.sameService("seo", "website"), false);
  const seoPm = pm({ id: "seo", serviceKeys: ["seo-gmb"] });
  assert.equal(assignment.isProjectManagerEligibleForProject(seoPm, { serviceKey: "seo" }), true);
  assert.equal(assignment.isProjectManagerEligibleForProject(pm({ id: "x", serviceKeys: ["seo"] }), { serviceType: "seo-gmb" }), true);
  assert.equal(assignment.isProjectManagerEligibleForProject(seoPm, { serviceKey: "website" }), false);
  assert.equal(assignment.isProjectManagerEligibleForProject(seoPm, { serviceKey: "svc_id_123", serviceSlug: "seo-gmb" }), true, "match by the Service id's slug");
});

// ------------------------------------------------------------------ per-service mapping
test("serviceIdForProject: by id, then slug alias, then name", () => {
  const services = [
    { id: "svc_web", slug: "website-development", name: "Website Development" },
    { id: "svc_seo", slug: "seo-gmb", name: "SEO / GMB" },
  ];
  assert.equal(perService.serviceIdForProject(services, { serviceKey: "svc_seo" }), "svc_seo");
  assert.equal(perService.serviceIdForProject(services, { serviceKey: "seo" }), "svc_seo");
  assert.equal(perService.serviceIdForProject(services, { serviceType: "Website Development" }), "svc_web");
  assert.equal(perService.serviceIdForProject(services, { serviceKey: "video" }), null);
});

test("the mapped PM wins when active and under the max; else the usual rules", async () => {
  const managers = [pm({ id: "pm_low", active: 0 }), pm({ id: "pm_seo", active: 3, serviceKeys: ["website"] })];
  assert.equal(assignment.pickMappedProjectManager({ managers, mappedManagerId: "pm_seo", maxActiveProjects: 10 })?.id, "pm_seo", "ignores the profile ticks");
  assert.equal(assignment.pickMappedProjectManager({ managers, mappedManagerId: "pm_seo", maxActiveProjects: 3 }), null, "at the max");
  assert.equal(assignment.pickMappedProjectManager({ managers, mappedManagerId: "pm_seo", maxActiveProjects: null })?.id, "pm_seo");
  assert.equal(assignment.pickMappedProjectManager({ managers: [pm({ id: "pm_seo", status: "SUSPENDED" })], mappedManagerId: "pm_seo" }), null);

  const services = [{ id: "svc_seo", slug: "seo-gmb", name: "SEO / GMB", active: true }];
  const db = fakeDb({ settings: { pm_per_service: { map: { svc_seo: "pm_seo" } } }, services, users: managers.map((m) => ({ ...m, managedProjects: Array(m.activeProjectCount).fill({}) })) });
  perService.clearPmPerServiceCache(db);
  assert.deepEqual(await perService.findMappedManagerId(db, { serviceKey: "seo" }), { serviceId: "svc_seo", managerId: "pm_seo" });
  const picked = await assignment.findBudgetBandProjectManager({ dbClient: db, project: { serviceKey: "seo", budget: 20000 } });
  assert.equal(picked.strategy, "service_mapping");
  assert.equal(picked.manager?.id, "pm_seo");
  const usual = await assignment.findBudgetBandProjectManager({ dbClient: db, project: { serviceKey: "website", budget: 20000 } });
  assert.notEqual(usual.strategy, "service_mapping");
});

// ------------------------------------------------------------------ 3.2 blank-safe round texts
test("no change limit: round numbers drop out of team-edited texts", () => {
  assert.equal(hasChangeLimit(0), false);
  assert.equal(hasChangeLimit(3), true);
  assert.equal(maxForTexts(0), "");
  assert.equal(maxForTexts(2), "2");
  assert.equal(withoutRoundCount("Noted. Your change was sent to the expert (change round {round} of {max})."), "Noted. Your change was sent to the expert.");
  assert.doesNotMatch(withoutRoundCount("Change {round} of {max} is with the expert."), /\{|of\s*\./);
  assert.equal(withoutRoundCount("No numbers here."), "No numbers here.");
});
