import test from "node:test";
import assert from "node:assert/strict";
import {
  findOpenDispute,
  isPhaseDone,
  pickNextStep,
  projectBadge,
  readHealthFacts,
  readProjectFacts,
} from "../../../modules/project-manager/lib/pm-project-next-step.js";

const NOW = Date.parse("2026-12-30T12:00:00.000Z"); // 30 Dec 2026, 5:30 PM IST

const allTicked = {
  sourceCodeTransferred: true,
  documentationFinalized: true,
  finalFilesDelivered: true,
  credentialsShared: true,
  noPendingIssues: true,
};
const noneTicked = Object.fromEntries(Object.keys(allTicked).map((key) => [key, false]));

const milestones = (statuses) =>
  statuses.map((status, index) => ({
    phase: index + 1,
    title: `Part title ${index + 1}`,
    status,
    eligibleForApproval: status === "Pending Approval",
    amount: 10000,
  }));

// A healthy project: expert hired, plan approved, nothing waiting.
const baseDetails = (overrides = {}) => ({
  project: {
    id: "prj_1",
    title: "Saffron Kitchen ordering website",
    status: { label: "In Progress", color: "indigo" },
    isSopApprovedByPM: true,
    budget: 85000,
    ...(overrides.project || {}),
  },
  freelancerProfile: { id: "u_exp", freelancerName: "Kabir Malhotra" },
  milestones: milestones(["Completed", "Approved", "Locked", "Locked"]),
  handoverChecklist: noneTicked,
  logs: [],
  ...overrides.rest,
});

const baseRecord = (overrides = {}) => ({
  id: "prj_1",
  status: "IN_PROGRESS",
  disputes: [],
  closureVerifiedAt: null,
  paymentPlan: { paidAmount: 42500, isSubadminBypassed: false, nextDueInstallment: null, installments: [] },
  ...overrides,
});

const step = (input) => pickNextStep(readProjectFacts({ projectId: "prj_1", ...input }), { now: NOW });

test("isPhaseDone: approved, completed and paid parts are done", () => {
  assert.equal(isPhaseDone({ status: "Approved" }), true);
  assert.equal(isPhaseDone({ status: "Completed" }), true);
  assert.equal(isPhaseDone({ status: "Paid" }), true);
  assert.equal(isPhaseDone({ status: "Pending Approval" }), false);
  assert.equal(isPhaseDone({ status: "Locked" }), false);
  assert.equal(isPhaseDone(null), false);
});

test("findOpenDispute: names who raised the open dispute", () => {
  const details = baseDetails({
    project: { status: { label: "Issue Raised" } },
    rest: {
      logs: [
        { id: "dispute-d2", type: "Issue Raised", actor: "Kabir Malhotra", content: "Old, resolved", createdAt: "2026-12-29T10:00:00Z" },
        { id: "dispute-d1", type: "Issue Raised", actor: "Rohit Bansal", content: "The cart page is broken on my phone.", createdAt: "2026-12-28T10:00:00Z" },
      ],
    },
  });
  const record = baseRecord({ disputes: [{ id: "d2", status: "RESOLVED" }, { id: "d1", status: "OPEN" }] });
  assert.deepEqual(findOpenDispute({ details, record }), {
    raisedBy: "Rohit Bansal",
    raisedAt: "2026-12-28T10:00:00Z",
    summary: "The cart page is broken on my phone.",
  });
  // Without the record, the newest dispute log is used.
  assert.equal(findOpenDispute({ details, record: null }).raisedBy, "Kabir Malhotra");
  // No open dispute at all.
  assert.equal(findOpenDispute({ details: baseDetails(), record: baseRecord() }), null);
  // An unknown actor is left out.
  const unknown = baseDetails({
    project: { status: { label: "Issue Raised" } },
    rest: { logs: [{ id: "dispute-x", type: "Issue Raised", actor: "Unknown", content: "" }] },
  });
  assert.equal(findOpenDispute({ details: unknown }).raisedBy, "");
});

test("pickNextStep: an open dispute comes first", () => {
  const result = step({
    details: baseDetails({
      project: { status: { label: "Issue Raised" }, isSopApprovedByPM: false },
      rest: { freelancerProfile: null, logs: [{ id: "dispute-d1", type: "Issue Raised", actor: "Rohit Bansal", content: "Late delivery." }] },
    }),
    record: baseRecord({ status: "PAUSED", disputes: [{ id: "d1", status: "OPEN" }] }),
  });
  assert.equal(result.key, "dispute");
  assert.equal(result.title, "An issue was raised by Rohit Bansal");
  assert.match(result.detail, /^"Late delivery\." /);
  assert.deepEqual(result.action, { label: "Open dispute", kind: "link", href: "/project-manager/disputes?projectId=prj_1" });
});

test("pickNextStep: paused comes before everything but a dispute", () => {
  const result = step({
    details: baseDetails({ project: { isSopApprovedByPM: false }, rest: { freelancerProfile: null } }),
    record: baseRecord({ status: "PAUSED" }),
  });
  assert.equal(result.key, "paused");
  assert.equal(result.title, "This project is paused");
  assert.deepEqual(result.action, { label: "Resume project", kind: "resume" });
});

test("pickNextStep: a finished project says when it finished", () => {
  const byRecord = step({
    details: baseDetails({ rest: { milestones: milestones(["Completed", "Approved", "Approved", "Approved"]), handoverChecklist: allTicked } }),
    record: baseRecord({ status: "COMPLETED", closureVerifiedAt: "2026-12-30T10:00:00.000Z" }),
  });
  assert.equal(byRecord.key, "finished");
  assert.equal(byRecord.title, "Finished on 30 Dec 2026");
  assert.equal(byRecord.action, null);

  // The closure checklist alone also means finished (the record could not be read).
  const byChecklist = step({ details: baseDetails({ rest: { handoverChecklist: allTicked } }), record: null });
  assert.equal(byChecklist.key, "finished");
  assert.equal(byChecklist.title, "This project is finished");

  // Completed another way: an earlier partial checklist save is not the finish date.
  const otherWay = step({
    details: baseDetails(),
    record: baseRecord({ status: "COMPLETED", closureVerifiedAt: "2026-12-01T10:00:00.000Z" }),
  });
  assert.equal(otherWay.title, "This project is finished");
});

test("pickNextStep: no expert links to the marketplace invite", () => {
  const result = step({ details: baseDetails({ rest: { freelancerProfile: null } }), record: baseRecord(), hasExpert: false });
  assert.equal(result.key, "find-expert");
  assert.equal(result.title, "Find an expert");
  assert.deepEqual(result.action, { label: "Invite an expert", kind: "link", href: "/project-manager/marketplace?projectId=prj_1" });
  // The page's own answer wins over details.freelancerProfile.
  assert.equal(step({ details: baseDetails({ rest: { freelancerProfile: null } }), hasExpert: true }).key, "idle");
});

test("pickNextStep: round 7: a work plan the PM never approved is not a next step (no PM approval of the plan)", () => {
  const result = step({ details: baseDetails({ project: { isSopApprovedByPM: false } }), record: baseRecord() });
  assert.equal(result.key, "idle");
  assert.doesNotMatch(JSON.stringify(result), /approve the work plan|can't start until you approve/i);
  assert.equal("planApproved" in readProjectFacts({ details: baseDetails({ project: { isSopApprovedByPM: false } }) }), false);
  // A part waiting for the PM's check still comes up with the flag off.
  const part = step({
    details: baseDetails({ project: { isSopApprovedByPM: false }, rest: { milestones: milestones(["Completed", "Pending Approval", "Locked", "Locked"]) } }),
    record: baseRecord(),
  });
  assert.equal(part.key, "check-part");
});

test("pickNextStep: a part waiting for the PM's check comes before a payment", () => {
  const result = step({
    details: baseDetails({ rest: { milestones: milestones(["Completed", "Approved", "Pending Approval", "Locked"]) } }),
    record: baseRecord({
      paymentPlan: { paidAmount: 42500, nextDueInstallment: { sequence: 3, label: "Final", amount: 25500, totalWithGst: 30090 } },
    }),
  });
  assert.equal(result.key, "check-part");
  assert.equal(result.title, "Part 3 is waiting for your check");
  assert.equal(result.detail, '"Part title 3" is ready. Check the work and approve the part.');
  assert.deepEqual(result.action, { label: "Open part 3", kind: "phase", phase: 3 });
});

test("pickNextStep: a payment due shows the amount before GST", () => {
  const result = step({
    details: baseDetails(),
    record: baseRecord({
      paymentPlan: {
        paidAmount: 17000,
        nextDueInstallment: { sequence: 2, label: "Core Execution & 50% Delivery", amount: 25500, gstAmount: 4590, totalWithGst: 30090 },
      },
    }),
  });
  assert.equal(result.key, "payment-due");
  assert.equal(result.title, "Part 2 payment is due (₹25,500 + GST)");
  assert.equal(result.detail, "Core Execution & 50% Delivery: ₹30,090 with GST. Send the client a payment link if they need one.");
  assert.deepEqual(result.action, { label: "Open payments", kind: "payments" });
  // A subadmin project has no client payments.
  const bypassed = step({
    details: baseDetails(),
    record: baseRecord({ paymentPlan: { isSubadminBypassed: true, nextDueInstallment: { sequence: 1, amount: 1000 } } }),
  });
  assert.equal(bypassed.key, "idle");
});

test("pickNextStep: all parts done and not closed asks to close", () => {
  const result = step({
    details: baseDetails({ rest: { milestones: milestones(["Completed", "Approved", "Approved", "Approved"]) } }),
    record: baseRecord(),
  });
  assert.equal(result.key, "close");
  assert.equal(result.title, "Everything is done. Close the project.");
  assert.equal(result.action.kind, "close");
  // The details status "Completed" (4 parts done) means the same.
  const mapped = step({ details: baseDetails({ project: { status: { label: "Completed" } } }), record: baseRecord() });
  assert.equal(mapped.key, "close");
});

test("pickNextStep: otherwise the next meeting, or nothing", () => {
  const withMeeting = step({
    details: baseDetails(),
    record: baseRecord(),
    meetings: [{ title: "Cart page review", startsAt: "2026-12-30T17:30:00.000Z" }],
  });
  assert.equal(withMeeting.key, "moving");
  assert.equal(withMeeting.title, "Work is moving. Next check-in: Today, 11:00 PM IST");
  assert.equal(withMeeting.detail, '"Cart page review"');
  assert.equal(withMeeting.action.kind, "meetings");

  const idle = step({ details: baseDetails(), record: baseRecord() });
  assert.equal(idle.key, "idle");
  assert.equal(idle.title, "Nothing needs you right now.");
  assert.equal(idle.action, null);
});

test("pickNextStep: works with nothing loaded", () => {
  const result = pickNextStep(readProjectFacts({}), { now: NOW });
  assert.equal(result.key, "find-expert");
  assert.equal(pickNextStep(null, { now: NOW }).key, "find-expert");
});

test("projectBadge: dispute, pause and finish first, then the raw status", () => {
  const facts = (input) => readProjectFacts({ projectId: "prj_1", ...input });
  assert.deepEqual(
    projectBadge(facts({ details: baseDetails({ project: { status: { label: "Issue Raised" } } }), record: baseRecord({ status: "PAUSED" }) })),
    { status: "ISSUE_RAISED" }
  );
  assert.deepEqual(projectBadge(facts({ details: baseDetails(), record: baseRecord({ status: "PAUSED" }) })), { status: "PAUSED" });
  assert.deepEqual(projectBadge(facts({ details: baseDetails(), record: baseRecord({ status: "COMPLETED" }) })), { status: "COMPLETED" });
  assert.equal(
    projectBadge(facts({ details: baseDetails({ project: { status: { label: "Completed" } } }), record: baseRecord() })).label,
    "All parts done"
  );
  assert.deepEqual(projectBadge(facts({ details: baseDetails(), record: baseRecord({ status: "AWAITING_PAYMENT" }) })), {
    status: "AWAITING_PAYMENT",
  });
  // No record: the details label.
  assert.deepEqual(projectBadge(facts({ details: baseDetails(), record: null })), { status: "In Progress" });
  assert.deepEqual(projectBadge(null), { status: "IN_PROGRESS" });
});

// ---- the shared project health (GET /pm/projects/:id/health) ----

const health = (overrides = {}) => ({
  status: "ON_TRACK",
  reason: "",
  waitingOn: "NONE",
  waitingSince: null,
  daysWaiting: 0,
  tasks: { total: 24, done: 12, late: 0 },
  lateTasks: [],
  progressPercent: 50,
  endDate: null,
  openIssues: { disputes: 0, decisions: 0, total: 0 },
  decisionsWaiting: 0,
  drafts: 0,
  silent: null,
  managedBy: { mode: "AI", pmId: "", pmName: "" },
  ...overrides,
});

test("readHealthFacts: reads the parts the next step needs, null without a health", () => {
  assert.equal(readHealthFacts(null), null);
  assert.equal(readHealthFacts("nope"), null);
  const facts = readHealthFacts(
    health({
      status: "late",
      waitingOn: "expert",
      daysWaiting: 3.7,
      tasks: { total: 24, done: 12, late: 1 },
      lateTasks: [{ title: "Logo", dueDate: "2026-12-28T06:30:00.000Z", role: "EXPERT" }, null, { title: "Menu" }],
      openIssues: { disputes: 0, decisions: 2, total: 2 },
      silent: { flagged: true, party: "CLIENT", days: 7 },
    })
  );
  assert.equal(facts.status, "LATE");
  assert.equal(facts.waitingOn, "EXPERT");
  assert.equal(facts.daysWaiting, 3);
  assert.equal(facts.lateCount, 2); // the list is longer than the count: the list wins
  assert.equal(facts.decisionsWaiting, 2);
  assert.deepEqual(facts.silent, { party: "CLIENT", days: 7 });
  // Unknown words fall back to on track / nobody; a silent flag without a party is ignored.
  const odd = readHealthFacts({ status: "WEIRD", waitingOn: "BOSS", silent: { flagged: true } });
  assert.equal(odd.status, "ON_TRACK");
  assert.equal(odd.waitingOn, "NONE");
  assert.equal(odd.silent, null);
});

test("pickNextStep: no reply from the expert comes right after a dispute and a pause", () => {
  const stuck = health({
    status: "STUCK",
    waitingOn: "EXPERT",
    daysWaiting: 3,
    reason: "Waiting on the expert: 4 tasks are still to do.",
  });
  // Before "a part waiting for your check".
  const result = step({
    details: baseDetails({
      project: { isSopApprovedByPM: false },
      rest: { milestones: milestones(["Completed", "Pending Approval", "Locked", "Locked"]) },
    }),
    record: baseRecord(),
    health: stuck,
  });
  assert.equal(result.key, "stuck");
  assert.equal(result.tone, "red");
  assert.equal(result.title, "No reply from the expert for 3 days");
  assert.equal(result.detail, "Waiting on the expert: 4 tasks are still to do.");
  assert.deepEqual(result.action, { label: "Message the expert", kind: "messages", scope: "FREELANCER" });

  // A dispute and a pause still come first.
  const disputed = step({
    details: baseDetails({ project: { status: { label: "Issue Raised" } } }),
    record: baseRecord({ disputes: [{ id: "d1", status: "OPEN" }] }),
    health: stuck,
  });
  assert.equal(disputed.key, "dispute");
  assert.equal(step({ details: baseDetails(), record: baseRecord({ status: "PAUSED" }), health: stuck }).key, "paused");
  // A finished project is finished, whatever an old health says.
  assert.equal(step({ details: baseDetails(), record: baseRecord({ status: "COMPLETED" }), health: stuck }).key, "finished");
});

test("pickNextStep: stuck on the client asks to message the client", () => {
  const result = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({ status: "STUCK", waitingOn: "CLIENT", daysWaiting: 2, reason: "Waiting on the client: 6 finished tasks need their check" }),
  });
  assert.equal(result.title, "No reply from the client for 2 days");
  assert.equal(result.detail, "Waiting on the client: 6 finished tasks need their check");
  assert.deepEqual(result.action, { label: "Message the client", kind: "messages", scope: "CLIENT" });
});

test("pickNextStep: stuck on the PM opens the decisions, or the work plan", () => {
  const withDecisions = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({ status: "STUCK", waitingOn: "PM", daysWaiting: 4, decisionsWaiting: 1, reason: "Waiting on you: 1 decision from the AI." }),
  });
  assert.equal(withDecisions.title, "Waiting on you for 4 days");
  assert.deepEqual(withDecisions.action, { label: "See the decisions", kind: "link", href: "/project-manager/ai-pm/prj_1" });

  const approval = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({ status: "STUCK", waitingOn: "PM", daysWaiting: 1 }),
  });
  assert.equal(approval.title, "Waiting on you for 1 day");
  assert.equal(approval.detail, "Something on this project needs your answer.");
  assert.deepEqual(approval.action, { label: "Open the work plan", kind: "work-plan" });
});

test("pickNextStep: a silent party comes before stuck and late", () => {
  const result = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({
      status: "STUCK",
      waitingOn: "CLIENT",
      daysWaiting: 9,
      tasks: { total: 10, done: 2, late: 3 },
      silent: { flagged: true, party: "CLIENT", days: 7 },
      reason: "Waiting on the client: the logo files.",
    }),
  });
  assert.equal(result.key, "silent");
  assert.equal(result.title, "No reply from the client for 7 days");
  assert.equal(result.detail, "Waiting on the client: the logo files.");
  assert.deepEqual(result.action, { label: "Message the client", kind: "messages", scope: "CLIENT" });

  const expert = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({ status: "STUCK", waitingOn: "EXPERT", silent: { flagged: true, party: "EXPERT", days: 2 } }),
  });
  assert.equal(expert.title, "No reply from the expert for 2 days");
  assert.match(expert.detail, /has not said or done anything/);
  assert.equal(expert.action.scope, "FREELANCER");
});

test("pickNextStep: late tasks open the work plan", () => {
  const result = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({
      status: "LATE",
      waitingOn: "EXPERT",
      tasks: { total: 24, done: 12, late: 2 },
      lateTasks: [
        { title: "Logo design", dueDate: "2026-12-28T06:30:00.000Z", role: "EXPERT" },
        { title: "Menu page", dueDate: "2026-12-29T06:30:00.000Z", role: "EXPERT" },
      ],
    }),
  });
  assert.equal(result.key, "late");
  assert.equal(result.tone, "amber");
  assert.equal(result.title, "2 tasks are late");
  assert.equal(result.detail, '"Logo design" was due 28 Dec 2026. 1 more is late too.');
  assert.deepEqual(result.action, { label: "Open the work plan", kind: "work-plan" });

  const one = step({
    details: baseDetails(),
    record: baseRecord(),
    health: health({ status: "LATE", tasks: { total: 3, done: 1, late: 1 }, reason: "1 task is past its due date." }),
  });
  assert.equal(one.title, "1 task is late");
  assert.equal(one.detail, "1 task is past its due date.");
});

test("pickNextStep: on track health keeps the old order; no health is the old behaviour", () => {
  const onTrack = step({ details: baseDetails({ project: { isSopApprovedByPM: false } }), record: baseRecord(), health: health() });
  assert.equal(onTrack.key, "idle"); // round 7 (S2): no plan approval step
  const paused = step({ details: baseDetails(), record: baseRecord(), health: health({ status: "PAUSED" }) });
  assert.equal(paused.key, "idle");
  assert.equal(step({ details: baseDetails(), record: baseRecord(), health: null }).key, "idle");
});
