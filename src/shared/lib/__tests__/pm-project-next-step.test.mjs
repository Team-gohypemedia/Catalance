import test from "node:test";
import assert from "node:assert/strict";
import {
  findOpenDispute,
  isPhaseDone,
  pickNextStep,
  projectBadge,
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

test("pickNextStep: a work plan that is not approved opens the editor", () => {
  const result = step({ details: baseDetails({ project: { isSopApprovedByPM: false } }), record: baseRecord() });
  assert.equal(result.key, "approve-plan");
  assert.equal(result.title, "Check and approve the work plan");
  assert.equal(result.action.kind, "sop-editor");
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
