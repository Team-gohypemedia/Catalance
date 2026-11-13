import test from "node:test";
import assert from "node:assert/strict";

// Force a non-existent local DB so nothing in this file can reach a real database.
// All DB access below goes through mocked dbClient objects.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER =
  process.env.PASSWORD_PEPPER || "1234567890abcdef";

const {
  resolveBudgetBandForAmount,
  normalizeBudgetBand,
  selectProjectManagerByBudgetBand,
  findBudgetBandProjectManager,
} = await import("../project-manager-assignment.service.js");
const { ensureProjectManagerForPaidProject, normalizeWhatsappDigits } = await import(
  "../project-payment-success.service.js"
);

const pm = ({ id, band, active = 0, createdAt = "2025-01-01", serviceKeys, status = "ACTIVE" }) => ({
  id,
  fullName: `PM ${id}`,
  role: "PROJECT_MANAGER",
  status,
  createdAt,
  activeProjectCount: active,
  managerProfile: {
    profileDetails: {
      ...(band ? { budgetBand: band } : {}),
      ...(serviceKeys ? { allowedServiceKeys: serviceKeys } : {}),
    },
  },
});

test("budget amounts map to the four bands (upper-inclusive)", () => {
  assert.equal(resolveBudgetBandForAmount(0), "0-25k");
  assert.equal(resolveBudgetBandForAmount(25000), "0-25k");
  assert.equal(resolveBudgetBandForAmount(25001), "25k-50k");
  assert.equal(resolveBudgetBandForAmount(50000), "25k-50k");
  assert.equal(resolveBudgetBandForAmount(75000), "50k-1L");
  assert.equal(resolveBudgetBandForAmount(100000), "50k-1L");
  assert.equal(resolveBudgetBandForAmount(100001), "1L+");
  assert.equal(resolveBudgetBandForAmount(null), "0-25k");
});

test("band labels are normalised", () => {
  assert.equal(normalizeBudgetBand("50k-1l"), "50k-1L");
  assert.equal(normalizeBudgetBand("₹25k – ₹50k"), "25k-50k");
  assert.equal(normalizeBudgetBand("1L+"), "1L+");
  assert.equal(normalizeBudgetBand("bogus"), null);
  assert.equal(normalizeBudgetBand(""), null);
});

test("picks the least-loaded PM in the project's own band", () => {
  const result = selectProjectManagerByBudgetBand({
    project: { budget: 40000 },
    managers: [
      pm({ id: "low", band: "0-25k", active: 0 }),
      pm({ id: "mid-busy", band: "25k-50k", active: 5 }),
      pm({ id: "mid-free", band: "25k-50k", active: 1 }),
      pm({ id: "high", band: "1L+", active: 0 }),
    ],
  });
  assert.equal(result.manager.id, "mid-free");
  assert.equal(result.projectBand, "25k-50k");
  assert.equal(result.strategy, "exact_band");
});

test("ties on load go to the older PM account", () => {
  const result = selectProjectManagerByBudgetBand({
    project: { budget: 10000 },
    managers: [
      pm({ id: "newer", band: "0-25k", active: 2, createdAt: "2025-06-01" }),
      pm({ id: "older", band: "0-25k", active: 2, createdAt: "2024-01-01" }),
    ],
  });
  assert.equal(result.manager.id, "older");
});

test("falls back to the next band up, never down", () => {
  const result = selectProjectManagerByBudgetBand({
    project: { budget: 60000 },
    managers: [
      pm({ id: "lower", band: "25k-50k", active: 0 }),
      pm({ id: "full", band: "50k-1L", active: 10 }),
      pm({ id: "top", band: "1L+", active: 3 }),
    ],
  });
  assert.equal(result.manager.id, "top");
  assert.equal(result.matchedBand, "1L+");
  assert.equal(result.strategy, "higher_band");
});

test("unbanded PMs are only used as a last resort", () => {
  const managers = [
    pm({ id: "unbanded", active: 0 }),
    pm({ id: "higher", band: "50k-1L", active: 9 }),
  ];
  const withHigher = selectProjectManagerByBudgetBand({ project: { budget: 1000 }, managers });
  assert.equal(withHigher.manager.id, "higher");

  const onlyUnbanded = selectProjectManagerByBudgetBand({
    project: { budget: 1000 },
    managers: [pm({ id: "unbanded", active: 0 }), pm({ id: "lower", band: "0-25k", active: 10 })],
  });
  assert.equal(onlyUnbanded.manager.id, "unbanded");
  assert.equal(onlyUnbanded.strategy, "unbanded_fallback");
});

test("returns no manager when nobody is free (caller alerts admin)", () => {
  const result = selectProjectManagerByBudgetBand({
    project: { budget: 200000 },
    managers: [
      pm({ id: "lower", band: "50k-1L", active: 0 }),
      pm({ id: "full", band: "1L+", active: 10 }),
    ],
  });
  assert.equal(result.manager, null);
  assert.equal(result.strategy, "none");
});

test("service-key eligibility still applies within a band", () => {
  const result = selectProjectManagerByBudgetBand({
    project: { budget: 20000, serviceKey: "web-development" },
    managers: [
      pm({ id: "seo-only", band: "0-25k", active: 0, serviceKeys: ["seo"] }),
      pm({ id: "web", band: "0-25k", active: 4, serviceKeys: ["web-development"] }),
    ],
  });
  assert.equal(result.manager.id, "web");
});

test("findBudgetBandProjectManager queries active PMs through the injected dbClient", async () => {
  let receivedWhere = null;
  const dbClient = {
    user: {
      findMany: async ({ where }) => {
        receivedWhere = where;
        return [
          { ...pm({ id: "a", band: "25k-50k" }), managedProjects: [{ id: "p1" }, { id: "p2" }] },
          { ...pm({ id: "b", band: "25k-50k" }), managedProjects: [{ id: "p3" }] },
        ].map(({ activeProjectCount, ...rest }) => rest);
      },
    },
  };
  const result = await findBudgetBandProjectManager({
    dbClient,
    project: { budget: 30000 },
    excludeManagerId: "gone",
  });
  assert.equal(result.manager.id, "b");
  assert.equal(result.manager.managedProjects, undefined);
  assert.deepEqual(receivedWhere, {
    role: "PROJECT_MANAGER",
    status: "ACTIVE",
    id: { not: "gone" },
  });
});

const buildPaymentDb = ({ project, managers, welcomeAlreadySent = false, admins = [] }) => {
  const state = { project: { ...project }, updates: [] };
  const managerById = Object.fromEntries(managers.map((m) => [m.id, m]));
  return {
    state,
    project: {
      findUnique: async () => ({
        ...state.project,
        owner: { id: state.project.ownerId, fullName: "Client Name" },
        manager: state.project.managerId ? managerById[state.project.managerId] || null : null,
      }),
      updateMany: async ({ where, data }) => {
        state.updates.push({ where, data });
        if ((state.project.managerId ?? null) !== where.managerId) return { count: 0 };
        state.project.managerId = data.managerId;
        return { count: 1 };
      },
    },
    user: {
      findMany: async ({ where }) =>
        where.role === "ADMIN"
          ? admins
          : managers.map(({ activeProjectCount, ...rest }) => ({
              ...rest,
              managedProjects: Array.from({ length: activeProjectCount }, (_, i) => ({ id: `x${i}` })),
            })),
    },
    notification: {
      findFirst: async () => (welcomeAlreadySent ? { id: "n1" } : null),
    },
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

test("payment success assigns a PM and sends client + PM messages once", async () => {
  const manager = { ...pm({ id: "pm-1", band: "0-25k" }), phoneNumber: "98765 43210", avatar: "https://x/y.png" };
  const dbClient = buildPaymentDb({
    project: { id: "proj-1", title: "Site", budget: 20000, ownerId: "client-1", managerId: null },
    managers: [manager],
  });
  const sent = [];
  const notifyUser = async (userId, payload) => sent.push({ userId, payload });

  const result = await ensureProjectManagerForPaidProject({ dbClient, projectId: "proj-1", notifyUser });
  await flush();

  assert.equal(result.manager.id, "pm-1");
  assert.equal(result.assigned, true);
  assert.equal(result.manager.whatsappLink, "https://wa.me/919876543210");
  assert.equal(dbClient.state.project.managerId, "pm-1");
  assert.deepEqual(sent.map((s) => s.userId).sort(), ["client-1", "pm-1"]);
  assert.match(sent.find((s) => s.userId === "client-1").payload.message, /Welcome aboard! PM pm-1 is your project manager/);
  assert.match(sent.find((s) => s.userId === "pm-1").payload.message, /New project assigned: "Site" for client Client Name/);
});

test("calling again is idempotent: no reassignment and no duplicate welcome", async () => {
  const manager = pm({ id: "pm-1", band: "0-25k" });
  const dbClient = buildPaymentDb({
    project: { id: "proj-1", title: "Site", budget: 20000, ownerId: "client-1", managerId: "pm-1" },
    managers: [manager, pm({ id: "pm-2", band: "0-25k" })],
    welcomeAlreadySent: true,
  });
  const sent = [];
  const result = await ensureProjectManagerForPaidProject({
    dbClient,
    projectId: "proj-1",
    notifyUser: async (userId) => sent.push(userId),
  });
  await flush();

  assert.equal(result.manager.id, "pm-1");
  assert.equal(result.assigned, false);
  assert.equal(dbClient.state.updates.length, 0);
  assert.equal(sent.length, 0);
});

test("no PM available alerts every admin and leaves the project unassigned", async () => {
  const dbClient = buildPaymentDb({
    project: { id: "proj-9", title: "Big", budget: 500000, ownerId: "client-1", managerId: null },
    managers: [pm({ id: "full", band: "1L+", active: 10 })],
    admins: [{ id: "admin-1" }, { id: "admin-2" }],
  });
  const sent = [];
  const result = await ensureProjectManagerForPaidProject({
    dbClient,
    projectId: "proj-9",
    notifyUser: async (userId, payload) => sent.push({ userId, payload }),
  });
  await flush();

  assert.equal(result.manager, null);
  assert.equal(dbClient.state.project.managerId, null);
  assert.deepEqual(sent.map((s) => s.userId).sort(), ["admin-1", "admin-2"]);
  assert.equal(sent[0].payload.type, "project_manager_unavailable");
});

test("WhatsApp numbers are normalised to international digits", () => {
  assert.equal(normalizeWhatsappDigits("+91 98765-43210"), "919876543210");
  assert.equal(normalizeWhatsappDigits("09876543210"), "919876543210");
  assert.equal(normalizeWhatsappDigits("12345"), null);
  assert.equal(normalizeWhatsappDigits(""), null);
});
