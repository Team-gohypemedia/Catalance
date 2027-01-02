import test from "node:test";
import assert from "node:assert/strict";
import {
  assignButtonLabel,
  assignFormError,
  assignRequestBody,
  assignToast,
  canAssignPm,
  capacityPercent,
  capacityText,
  giveBackRequestBody,
  isAdminUser,
  isCurrentManager,
  managerLoadText,
  managerOptionState,
  notifiedText,
} from "../../../modules/project-manager/lib/pm-assign.js";
import { pmAssignApi } from "../../../modules/project-manager/services/pm-assign-api.js";

// Fixtures in the GET /pm/managers contract shape (agent D).
const asha = { id: "pm1", name: "Asha Rao", runningProjects: 8, waitingDecisions: 1, capacity: 10, atCapacity: false, isYou: true };
const vikram = { id: "pm2", name: "Vikram Sen", runningProjects: 10, waitingDecisions: 3, capacity: 10, atCapacity: true, isYou: false };
const open = { id: "pm3", name: "Lata", runningProjects: 2, waitingDecisions: 0, capacity: 0, atCapacity: false, isYou: false };

test("an admin is the lead PM, by role or extra roles", () => {
  assert.equal(isAdminUser({ role: "ADMIN" }), true);
  assert.equal(isAdminUser({ role: "PROJECT_MANAGER", roles: ["admin"] }), true);
  assert.equal(isAdminUser({ role: "PROJECT_MANAGER" }), false);
  assert.equal(isAdminUser(null), false);
});

test("round 7: only an admin sees Assign human PM", () => {
  assert.equal(canAssignPm({ role: "ADMIN" }), true);
  assert.equal(canAssignPm({ role: "PROJECT_MANAGER", roles: ["ADMIN"] }), true);
  assert.equal(canAssignPm({ role: "PROJECT_MANAGER" }), false);
  assert.equal(canAssignPm({ role: "PROJECT_MANAGER", roles: ["PROJECT_MANAGER"] }), false);
  assert.equal(canAssignPm({ role: "CLIENT" }), false);
  assert.equal(canAssignPm(undefined), false);
});

test("capacity bar and load words", () => {
  assert.equal(capacityPercent(asha), 80);
  assert.equal(capacityPercent(vikram), 100);
  assert.equal(capacityPercent({ runningProjects: 14, capacity: 10 }), 100);
  assert.equal(capacityPercent(open), null);
  assert.equal(managerLoadText(asha), "8 running projects · 1 decision waiting");
  assert.equal(managerLoadText({ runningProjects: 1, waitingDecisions: 2 }), "1 running project · 2 decisions waiting");
  assert.equal(capacityText(asha), "8 of 10 projects");
  assert.equal(capacityText(vikram), "Full: 10 of 10 projects");
  assert.equal(capacityText(open), "No limit");
});

test("a PM at capacity is disabled, except for an admin, who sees Assign anyway", () => {
  assert.deepEqual(managerOptionState(vikram, { isAdmin: false }), { full: true, disabled: true, needsForce: false });
  assert.deepEqual(managerOptionState(vikram, { isAdmin: true }), { full: true, disabled: false, needsForce: true });
  assert.deepEqual(managerOptionState(asha, { isAdmin: true }), { full: false, disabled: false, needsForce: false });
  assert.equal(assignButtonLabel(vikram, { isAdmin: true }), "Assign anyway");
  assert.equal(assignButtonLabel(asha, { isAdmin: true }), "Assign");
  assert.equal(assignButtonLabel(null, { isAdmin: true }), "Assign");
  // The project's own PM is never blocked (the server only takes the chat over from the AI).
  assert.deepEqual(managerOptionState(vikram, { isAdmin: false, currentManagerId: "pm2" }), { full: true, disabled: false, needsForce: false });
  assert.equal(assignButtonLabel(vikram, { isAdmin: true, currentManagerId: "pm2" }), "Assign");
  assert.equal(isCurrentManager(vikram, ""), false);
});

test("a reason is required, and force is sent only when true", () => {
  assert.equal(assignFormError({ pmId: "", reason: "x" }), "Choose a project manager.");
  assert.equal(assignFormError({ pmId: "pm1", reason: "   " }), "Write why you are handing this project over.");
  assert.equal(assignFormError({ pmId: "pm1", reason: "Client asked for a person" }), "");
  assert.equal(assignFormError({ pmId: "pm1", reason: " ok " }), "Write a reason of at least 3 characters.");
  assert.equal(assignFormError({ pmId: "pm1", reason: "x".repeat(301) }), "Keep the reason under 300 characters.");
  assert.deepEqual(assignRequestBody({ pmId: "pm1", reason: "  Busy  " }), { pmId: "pm1", reason: "Busy" });
  assert.deepEqual(assignRequestBody({ pmId: "pm2", reason: "Busy", force: true }), { pmId: "pm2", reason: "Busy", force: true });
});

test("the success toast says who was told", () => {
  assert.equal(notifiedText({ newPm: true, client: true, expert: true }, { managerName: "Vikram Sen" }), "We told Vikram Sen, the client and the expert.");
  assert.equal(notifiedText({ newPm: true, client: false, expert: true }, { managerName: "Vikram Sen" }), "We told Vikram Sen and the expert.");
  assert.equal(notifiedText({ newPm: true, client: true, expert: false }, { managerIsYou: true }), "We told the client.");
  assert.equal(notifiedText({}), "No one was told.");

  const result = { data: { projectId: "p1", manager: { id: "pm2", name: "Vikram Sen" }, mode: "HUMAN" }, notified: { newPm: true, client: true, expert: false } };
  assert.deepEqual(assignToast(result, { manager: vikram, projectTitle: "Kite app" }), {
    title: "Vikram Sen now manages Kite app.",
    description: "We told Vikram Sen and the client.",
  });
  assert.deepEqual(assignToast({ data: { manager: { id: "pm1", name: "Asha Rao" } }, notified: { newPm: true } }, { manager: asha }), {
    title: "You now manage this project.",
    description: "No one was told.",
  });
});

test("give back to AI sends the note only when written", () => {
  assert.deepEqual(giveBackRequestBody("  "), {});
  assert.deepEqual(giveBackRequestBody(" Client is happy again "), { note: "Client is happy again" });
});

const fakeFetch = (status, body, calls) => async (path, options = {}) => {
  calls.push({ path, options });
  return { ok: status >= 200 && status < 300, status, json: async () => body };
};

test("pmAssignApi calls the contract routes", async () => {
  const calls = [];
  const managers = await pmAssignApi.listManagers(fakeFetch(200, { data: [asha, vikram] }, calls));
  assert.equal(calls[0].path, "/pm/managers");
  assert.equal(managers.length, 2);

  const assignCalls = [];
  const answer = await pmAssignApi.assignPm(fakeFetch(200, { data: { mode: "HUMAN" }, notified: { newPm: true }, message: "Done" }, assignCalls), "p1", {
    pmId: "pm2",
    reason: " Busy ",
    force: true,
  });
  assert.equal(assignCalls[0].path, "/pm/projects/p1/assign-pm");
  assert.equal(assignCalls[0].options.method, "POST");
  assert.deepEqual(JSON.parse(assignCalls[0].options.body), { pmId: "pm2", reason: "Busy", force: true });
  assert.equal(answer.message, "Done");
  assert.equal(answer.notified.newPm, true);

  const backCalls = [];
  await pmAssignApi.giveBackToAi(fakeFetch(200, { data: { mode: "AI" } }, backCalls), "p1", { note: "" });
  assert.equal(backCalls[0].path, "/pm/projects/p1/give-back-to-ai");
  assert.deepEqual(JSON.parse(backCalls[0].options.body), {});

  const historyCalls = [];
  const history = await pmAssignApi.getManagerHistory(fakeFetch(200, { data: [{ kind: "ASSIGNED" }] }, historyCalls), "p1");
  assert.equal(historyCalls[0].path, "/pm/projects/p1/manager-history");
  assert.equal(history[0].kind, "ASSIGNED");

  await assert.rejects(
    () => pmAssignApi.assignPm(fakeFetch(409, { message: "Vikram is full" }, []), "p1", { pmId: "pm2", reason: "x" }),
    (error) => error.status === 409 && error.message === "Vikram is full"
  );
});
