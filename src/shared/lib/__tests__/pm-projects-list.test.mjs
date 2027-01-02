import test from "node:test";
import assert from "node:assert/strict";
import {
  PROJECT_HEALTH_OPTIONS,
  clientFilterOptions,
  expertFilterOptions,
  expertSelectValue,
  managerFilterOptions,
  matchesProjectFilters,
  parseExpertSelectValue,
  projectHealthFields,
  waitsForDecision,
} from "../../../modules/project-manager/lib/pm-projects-list.js";

test("health comes from the list row first, then from the /pm/home row", () => {
  assert.deepEqual(
    projectHealthFields({ health: { status: "stuck", openIssues: { total: 2 }, reason: "Waiting", managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Asha" } } }, null),
    { healthStatus: "STUCK", openIssuesTotal: 2, waitingForDecision: false, healthReason: "Waiting", managerPmId: "pm1", managerName: "Asha" }
  );
  assert.deepEqual(projectHealthFields({ healthStatus: "LATE", openIssues: 0 }, { health: { status: "STUCK" } }), {
    healthStatus: "LATE",
    openIssuesTotal: 0,
    waitingForDecision: false,
    healthReason: "",
    managerPmId: null,
    managerName: "",
  });
  assert.deepEqual(projectHealthFields({}, { health: { status: "ON_TRACK", openIssues: { disputes: 1, decisions: 1 }, reason: "Fine" } }), {
    healthStatus: "ON_TRACK",
    openIssuesTotal: 2,
    waitingForDecision: true,
    healthReason: "Fine",
    managerPmId: null,
    managerName: "",
  });
  assert.deepEqual(projectHealthFields({}, null), {
    healthStatus: null,
    openIssuesTotal: null,
    waitingForDecision: null,
    healthReason: "",
    managerPmId: null,
    managerName: "",
  });
});

test("round 7: the Waiting for a decision tab counts the projects Home counts (an open AI decision)", () => {
  const field = (health) => projectHealthFields({ health }, null);
  // Stuck or a dispute alone is not a decision: Home counts neither under "Projects waiting for a decision".
  assert.equal(waitsForDecision(field({ status: "STUCK", openIssues: { disputes: 1, decisions: 0, total: 1 }, decisionsWaiting: 0 })), false);
  assert.equal(waitsForDecision(field({ status: "LATE", openIssues: { disputes: 0, decisions: 3, total: 3 }, decisionsWaiting: 3 })), true);
  assert.equal(waitsForDecision(field({ status: "ON_TRACK", decisionsWaiting: 1 })), true);
  // 3 decisions on 1 project and 1 on another: 2 projects, the same number as Home.
  const rows = [
    field({ decisionsWaiting: 3 }),
    field({ decisionsWaiting: 1 }),
    field({ status: "STUCK", decisionsWaiting: 0 }),
  ];
  assert.equal(rows.filter(waitsForDecision).length, 2);
  // No health at all (older backend): never counted.
  assert.equal(waitsForDecision(projectHealthFields({ status: "Issue Raised" }, null)), false);
  assert.equal(waitsForDecision({}), false);
});

const rows = [
  { id: "p1", clientId: "c1", clientName: "Meera", expertId: "e1", freelancerName: "Kabir", managerId: "pm1", healthStatus: "STUCK" },
  { id: "p2", clientId: "c2", clientName: "Ravi", expertId: null, freelancerName: "Unassigned", managerId: "pm2", healthStatus: "LATE" },
  { id: "p3", clientId: "c1", clientName: "Meera", expertId: "e2", freelancerName: "Tanvi", managerId: "pm1", healthStatus: "ON_TRACK" },
];

test("client and expert choices come from the rows", () => {
  assert.deepEqual(clientFilterOptions(rows), [
    { value: "", label: "Any client" },
    { value: "c1", label: "Meera" },
    { value: "c2", label: "Ravi" },
  ]);
  assert.deepEqual(expertFilterOptions(rows), [
    { value: "e1", label: "Kabir" },
    { value: "e2", label: "Tanvi" },
  ]);
});

test("project manager choices come from GET /pm/managers, else from the rows", () => {
  assert.deepEqual(managerFilterOptions([{ id: "pm2", name: "Vikram" }, { id: "pm1", name: "Asha" }], rows), [
    { value: "", label: "Any project manager" },
    { value: "pm1", label: "Asha" },
    { value: "pm2", label: "Vikram" },
  ]);
  const withNames = [
    { managerId: "pm1", managerPmId: "pm1", managerName: "Asha" },
    { managerId: "pm2", managerPmId: "pm9", managerName: "Someone else" },
  ];
  assert.deepEqual(managerFilterOptions(null, withNames), [
    { value: "", label: "Any project manager" },
    { value: "pm1", label: "Asha" },
  ]);
});

test("the Expert select mixes assignment and one expert", () => {
  assert.equal(expertSelectValue({ assignment: "ASSIGNED" }), "ASSIGNED");
  assert.equal(expertSelectValue({ assignment: "x" }), "ALL");
  assert.equal(expertSelectValue({ assignment: "ASSIGNED", expertId: "e1" }), "expert:e1");
  assert.deepEqual(parseExpertSelectValue("expert:e1"), { assignment: "", expertId: "e1" });
  assert.deepEqual(parseExpertSelectValue("UNASSIGNED"), { assignment: "UNASSIGNED", expertId: "" });
  assert.deepEqual(parseExpertSelectValue("ALL"), { assignment: "", expertId: "" });
});

test("client, expert, PM and health filters", () => {
  const ids = (filters) => rows.filter((row) => matchesProjectFilters(row, filters)).map((row) => row.id);
  assert.deepEqual(ids({}), ["p1", "p2", "p3"]);
  assert.deepEqual(ids({ clientId: "c1" }), ["p1", "p3"]);
  assert.deepEqual(ids({ expertId: "e2" }), ["p3"]);
  assert.deepEqual(ids({ managerId: "pm2" }), ["p2"]);
  assert.deepEqual(ids({ health: "stuck" }), ["p1"]);
  assert.deepEqual(ids({ health: "ALL", clientId: "c1", managerId: "pm1" }), ["p1", "p3"]);
  assert.deepEqual(PROJECT_HEALTH_OPTIONS.map((option) => option.value), ["ALL", "STUCK", "LATE", "ON_TRACK", "PAUSED", "FINISHED"]);
});
