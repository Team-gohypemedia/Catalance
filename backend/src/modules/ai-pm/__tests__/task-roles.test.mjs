// Round 3: who leads each task (task-roles.js), the same rule as the project page: the SOP task's
// assignedRole, else the shared default (src/shared/lib/sop-task-roles.js): today the expert, for every part.
// Pure functions only. Run from backend/: node --test src/modules/ai-pm/__tests__/task-roles.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  LEAD_ROLE,
  isClientLead,
  isExpertLead,
  leadRoleOfTask,
  leadRolesForProject,
  leadRolesFromSop,
  normalizeLeadRole,
  phaseLeadRole,
  projectSop,
  roleOfWaitingOn,
  sopTaskLeadRole,
  waitingOnForRole,
  withLeadRoles,
} from "../task-roles.js";
import { SOP_PHASE_DEFAULT_ROLE, defaultSopTaskRole } from "../../../../../src/shared/lib/sop-task-roles.js";

const SOP = {
  phases: [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }],
  tasks: [
    { id: "w1", phase: "1", title: "Collect access" },
    { id: "w2", phase: "1", title: "Sitemap", assignedRole: "FREELANCER" },
    { id: "w5", phase: "2", title: "Build pages" },
    { id: "w6", phase: "2", title: "Client photos", assignedRole: "CLIENT" },
    { id: "w9", phase: "3", title: "Inner pages", assignedRole: "PROJECT_MANAGER" },
    { id: "w13", phase: "4", title: "Testing" },
    { id: "w14", phase: "4", title: "Fix bugs", assignedRole: "" },
  ],
};

test("role words: the SOP editor's values and a few spellings; anything else is no role", () => {
  assert.equal(normalizeLeadRole("CLIENT"), LEAD_ROLE.CLIENT);
  assert.equal(normalizeLeadRole("freelancer"), LEAD_ROLE.EXPERT);
  assert.equal(normalizeLeadRole("Expert"), LEAD_ROLE.EXPERT);
  assert.equal(normalizeLeadRole("PROJECT_MANAGER"), LEAD_ROLE.PM);
  assert.equal(normalizeLeadRole("project manager"), LEAD_ROLE.PM);
  assert.equal(normalizeLeadRole(""), null);
  assert.equal(normalizeLeadRole(null), null);
  assert.equal(normalizeLeadRole("ADMIN"), null);
});

test("a task with no role is the expert's in every part, the same default as the project page", () => {
  assert.deepEqual(SOP_PHASE_DEFAULT_ROLE, {}, "no part is given to the client or the PM by default");
  for (const phase of ["1", 1, "2", "3", "4", "5", undefined]) {
    assert.equal(phaseLeadRole(phase), LEAD_ROLE.EXPERT, String(phase));
    assert.equal(defaultSopTaskRole(phase), "FREELANCER", String(phase));
  }
});

test("an SOP task's own assignedRole wins; an empty role is the expert's", () => {
  const roles = leadRolesFromSop(SOP);
  assert.deepEqual(Object.fromEntries(roles), {
    "1-w1": "EXPERT",
    "1-w2": "EXPERT",
    "2-w5": "EXPERT",
    "2-w6": "CLIENT",
    "3-w9": "PM",
    "4-w13": "EXPERT",
    "4-w14": "EXPERT",
  });
  assert.equal(sopTaskLeadRole({ id: "x", phase: "4", assignedRole: "FREELANCER" }), LEAD_ROLE.EXPERT);
});

test("an AI PM task: change requests are the expert's, SOP keys take the SOP role, unknown keys the default, no key no role", () => {
  const roles = leadRolesFromSop(SOP);
  assert.equal(leadRoleOfTask({ sopTaskKey: "1-w1" }, roles), LEAD_ROLE.EXPERT);
  assert.equal(leadRoleOfTask({ sopTaskKey: "1-w2" }, roles), LEAD_ROLE.EXPERT);
  assert.equal(leadRoleOfTask({ sopTaskKey: "2-w6" }, roles), LEAD_ROLE.CLIENT);
  assert.equal(leadRoleOfTask({ sopTaskKey: "3-w9" }, roles), LEAD_ROLE.PM);
  assert.equal(leadRoleOfTask({ sopTaskKey: "4-gone" }, roles), LEAD_ROLE.EXPERT, "a key the SOP no longer has: the default");
  assert.equal(leadRoleOfTask({ sopTaskKey: "2-w6", isChangeRequest: true }, roles), LEAD_ROLE.EXPERT);
  assert.equal(leadRoleOfTask({ sopTaskKey: null, title: "Extra PM task" }, roles), null);
  assert.equal(leadRoleOfTask(null, roles), null);
  // Tasks without a role follow their waitingOn.
  assert.equal(isExpertLead({ sopTaskKey: null, waitingOn: "FREELANCER" }, roles), true);
  assert.equal(isExpertLead({ sopTaskKey: null, waitingOn: "CATALANCE" }, roles), false);
  assert.equal(isExpertLead({ sopTaskKey: "2-w6", waitingOn: "FREELANCER" }, roles), false, "the SOP role wins over an old waitingOn");
  assert.equal(isExpertLead({ sopTaskKey: "1-w1", waitingOn: "CLIENT" }, roles), true, "no role set: the expert's");
  assert.equal(isClientLead({ sopTaskKey: "2-w6" }, roles), true);
  assert.equal(isClientLead({ sopTaskKey: "1-w1" }, roles), false);
  assert.equal(isClientLead({ sopTaskKey: null, waitingOn: "CLIENT" }, roles), true);
});

test("waitingOn keeps the values the AI PM uses: expert = FREELANCER, client = CLIENT, project manager = CATALANCE", () => {
  assert.equal(waitingOnForRole(LEAD_ROLE.EXPERT), "FREELANCER");
  assert.equal(waitingOnForRole(LEAD_ROLE.CLIENT), "CLIENT");
  assert.equal(waitingOnForRole(LEAD_ROLE.PM), "CATALANCE");
  assert.equal(waitingOnForRole(null), null);
  assert.equal(roleOfWaitingOn("FREELANCER"), "EXPERT");
  assert.equal(roleOfWaitingOn("CLIENT"), "CLIENT");
  assert.equal(roleOfWaitingOn("CATALANCE"), "PM");
  assert.equal(roleOfWaitingOn("NONE"), "NONE");
});

test("the project's SOP: customSop (object or JSON text), else the template for the title", () => {
  assert.equal(projectSop({ customSop: SOP }).tasks.length, SOP.tasks.length);
  assert.equal(projectSop({ customSop: JSON.stringify(SOP) }).tasks.length, SOP.tasks.length);
  const fromTitle = projectSop({ customSop: "not json", title: "Bloom Bakery website" });
  assert.ok(fromTitle.tasks.length >= 8, "the website template");
  const roles = leadRolesForProject({ customSop: null, title: "Bloom Bakery website" });
  assert.equal(roles.get("1-w1"), LEAD_ROLE.EXPERT, "the template has no roles: every step is the expert's");
  assert.equal(roles.get("2-w5"), LEAD_ROLE.EXPERT);
  assert.equal(roles.get("4-w13"), LEAD_ROLE.EXPERT);
});

test("withLeadRoles: each plan task gets its lead role, nothing else changes", () => {
  const plan = { phases: [{ sopPhaseId: "2", tasks: [{ sopTaskKey: "2-w6", title: "A" }, { sopTaskKey: null, title: "B" }] }], other: 1 };
  const out = withLeadRoles(plan, leadRolesFromSop(SOP));
  assert.equal(out.other, 1);
  assert.equal(out.phases[0].tasks[0].leadRole, "CLIENT");
  assert.equal("leadRole" in out.phases[0].tasks[1], false);
  assert.equal(plan.phases[0].tasks[0].leadRole, undefined, "the plan given is not changed");
  assert.equal(withLeadRoles(null), null);
});
