// WS-E: change the expert (modules/projects/project-expert-change.js) and the project chat re-key
// (lib/project-chat-rekey.js). In-memory fakes only: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import {
  AI_PM_CLIENT_REQUEST_KEY,
  countPmExpertChanges,
  createExpertChangeService,
  expertChangeAccess,
  previousExpertRequestsAfterChange,
  summarizeExpertMoney,
} from "../project-expert-change.js";
import { moveProjectChat, projectChatServiceKey } from "../../../lib/project-chat-rekey.js";

const quiet = { log() {}, info() {}, warn() {}, error() {} };

// ---------------------------------------------------------------------------------------------
// A small fake Prisma with just what the service uses
// ---------------------------------------------------------------------------------------------
const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((sub) => matches(row, sub));
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("in" in cond && !cond.in.includes(value)) return false;
      if ("not" in cond && value === cond.not) return false;
      if ("contains" in cond) {
        const a = String(value ?? "");
        const b = String(cond.contains);
        if (!(cond.mode === "insensitive" ? a.toLowerCase().includes(b.toLowerCase()) : a.includes(b))) return false;
      }
      if ("startsWith" in cond && !String(value ?? "").startsWith(cond.startsWith)) return false;
      if ("is" in cond) return Boolean(value) && matches(value, cond.is);
      if ("has" in cond && !(Array.isArray(value) && value.includes(cond.has))) return false;
      return true;
    }
    return (value ?? null) === (cond ?? null);
  });

const makeDb = ({ managerId = "pm_1", status = "IN_PROGRESS", coverLetter = "Proposal text", priorPmChanges = 0, pendingApproval = null } = {}) => {
  let seq = 0;
  const id = (prefix) => `${prefix}_${++seq}`;
  const at = (n) => new Date(Date.UTC(2027, 0, 1, 10, n));
  const db = {
    users: [
      { id: "admin_1", fullName: "Asha Admin", role: "ADMIN", status: "ACTIVE", email: "admin@example.com" },
      { id: "pm_1", fullName: "Swarn PM", role: "PROJECT_MANAGER", status: "ACTIVE", email: "pm@example.com" },
      { id: "pm_2", fullName: "Other PM", role: "PROJECT_MANAGER", status: "ACTIVE", email: "pm2@example.com" },
      { id: "client_1", fullName: "Priya Sharma", role: "CLIENT", status: "ACTIVE", email: "priya@example.com" },
      { id: "fl_old", onboardingComplete: true, fullName: "Arjun Mehta", role: "FREELANCER", status: "ACTIVE", email: "arjun@example.com", freelancerProfile: { services: ["website"], serviceTitle: "Web developer", profileRole: null, rating: 4.5, openToWork: false, isVerified: true, serviceKeywords: [] } },
      { id: "fl_new", onboardingComplete: true, fullName: "Neha Rao", role: "FREELANCER", status: "ACTIVE", email: "neha@example.com", freelancerProfile: { services: ["website", "wordpress"], serviceTitle: "WordPress expert", profileRole: null, rating: 4.8, openToWork: true, isVerified: true, serviceKeywords: ["react"] } },
      { id: "fl_off", fullName: "Sita Off", role: "FREELANCER", status: "SUSPENDED", email: "sita@example.com" },
    ],
    projects: [
      { id: "p1", title: "Bloom Bakery website", ownerId: "client_1", managerId, status, budget: 40000, spent: 8000, verifiedTasks: [], completedTasks: [], customSop: null, freelancerChangeRequests: [{ id: "r1", status: "PENDING", reason: "slow" }] },
    ],
    proposals: [
      { id: "prop_old", projectId: "p1", freelancerId: "fl_old", amount: 40000, coverLetter, status: "ACCEPTED", createdAt: at(5) },
      ...Array.from({ length: priorPmChanges }, (_, index) => ({ id: `prop_prior_${index}`, projectId: "p1", freelancerId: `fl_prior_${index}`, amount: 40000, coverLetter: "x", status: "REPLACED", rejectionReasonKey: "project_manager_reassignment", createdAt: at(index) })),
    ],
    payments: [
      { id: "pay_done", projectId: "p1", freelancerId: "fl_old", amount: 4000, freelancerAmount: 4000, status: "COMPLETED", payoutSequence: 2 },
      { id: "pay_pending", projectId: "p1", freelancerId: "fl_old", amount: 6000, freelancerAmount: 6000, status: "PENDING", payoutSequence: 3 },
    ],
    escalations: pendingApproval ? [{ id: "esc_1", projectId: "p1", raisedById: "pm_1", status: "OPEN", notes: JSON.stringify({ source: "PM_FREELANCER_REASSIGNMENT_APPROVAL", ...pendingApproval }) }] : [],
    audits: [],
    payoutRequests: [{ id: "po_1", projectId: "p1", freelancerId: "fl_old", amount: 6000, status: "PENDING" }],
    conversations: [{ id: "conv_1", service: "CHAT:p1:client_1:fl_old", createdAt: at(1), updatedAt: at(1) }],
    messages: [{ id: "m1", conversationId: "conv_1", content: "Here is the logo" }],
  };
  const userOf = (userId) => db.users.find((user) => user.id === userId) || null;
  const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key] ?? null])) : row ? { ...row } : null);
  const prisma = {
    db,
    user: {
      findUnique: async ({ where, select }) => pick(userOf(where.id), select),
      findMany: async ({ where = {}, take } = {}) => db.users.filter((user) => matches(user, where)).slice(0, take || 100).map((user) => ({ ...user })),
    },
    project: {
      findUnique: async ({ where }) => {
        const project = db.projects.find((row) => row.id === where.id);
        if (!project) return null;
        return {
          ...structuredClone(project),
          owner: pick(userOf(project.ownerId), { id: true, fullName: true }),
          proposals: db.proposals
            .filter((row) => row.projectId === project.id)
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((row) => ({ ...row, freelancer: pick(userOf(row.freelancerId), { id: true, fullName: true, email: true }) })),
          payments: db.payments.filter((row) => row.projectId === project.id).map((row) => ({ ...row })),
        };
      },
      update: async ({ where, data }) => Object.assign(db.projects.find((row) => row.id === where.id), data),
    },
    proposal: {
      updateMany: async ({ where, data }) => {
        const list = db.proposals.filter((row) => matches(row, where));
        for (const row of list) Object.assign(row, data);
        return { count: list.length };
      },
      create: async ({ data }) => {
        const row = { id: id("prop"), createdAt: new Date(), ...data };
        db.proposals.push(row);
        return { ...row };
      },
    },
    adminEscalation: {
      findFirst: async ({ where }) => db.escalations.find((row) => matches(row, where)) || null,
      create: async ({ data }) => {
        const row = { id: id("esc"), ...data };
        db.escalations.push(row);
        return { ...row };
      },
      update: async ({ where, data }) => Object.assign(db.escalations.find((row) => row.id === where.id), data),
    },
    engagementAdminAuditLog: { create: async ({ data }) => (db.audits.push(data), data) },
    payoutRequest: { findMany: async ({ where }) => db.payoutRequests.filter((row) => matches(row, where)).map((row) => ({ ...row })) },
    chatConversation: {
      findMany: async ({ where }) => db.conversations.filter((row) => matches(row, where)).map((row) => ({ ...row })),
      findFirst: async ({ where }) => db.conversations.find((row) => matches(row, where)) || null,
      update: async ({ where, data }) => ({ ...Object.assign(db.conversations.find((row) => row.id === where.id), data) }),
    },
    chatMessage: {
      updateMany: async ({ where, data }) => {
        const list = db.messages.filter((row) => matches(row, where));
        for (const row of list) Object.assign(row, data);
        return { count: list.length };
      },
    },
    $transaction: async (work) => work(prisma),
  };
  return prisma;
};

const makeService = (prisma) => {
  const notes = [];
  const synced = [];
  const aiCalls = [];
  const service = createExpertChangeService({
    prisma,
    notifyUser: async (userId, notification) => notes.push({ userId, ...notification }),
    syncOpenToWork: async (userId) => synced.push(userId),
    onExpertChanged: async (args) => aiCalls.push(args),
    now: () => new Date("2027-01-04T05:00:00Z"),
    logger: quiet,
  });
  return { service, notes, synced, aiCalls };
};

const REASON = "The expert stopped replying for a week";

// ---------------------------------------------------------------------------------------------
// permissions and checks
// ---------------------------------------------------------------------------------------------

test("expert change: only an admin or the project's own project manager", async () => {
  assert.equal(expertChangeAccess({ id: "a", role: "ADMIN" }, { managerId: "x" }), "ADMIN");
  assert.equal(expertChangeAccess({ id: "pm_1", role: "PROJECT_MANAGER" }, { managerId: "pm_1" }), "PM");
  assert.equal(expertChangeAccess({ id: "pm_2", role: "PROJECT_MANAGER" }, { managerId: "pm_1" }), null);
  assert.equal(expertChangeAccess({ id: "client_1", role: "CLIENT" }, { managerId: "pm_1" }), null);
  for (const actorId of ["client_1", "pm_2", "fl_old"]) {
    const prisma = makeDb();
    const { service } = makeService(prisma);
    await assert.rejects(() => service.changeExpert({ projectId: "p1", actorId, freelancerId: "fl_new", reason: REASON }), (error) => error.statusCode === 403, actorId);
    await assert.rejects(() => service.listCandidates({ projectId: "p1", actorId }), (error) => error.statusCode === 403, actorId);
    assert.equal(prisma.db.proposals.find((row) => row.id === "prop_old").status, "ACCEPTED");
  }
});

test("expert change: reason, an active expert, not the same one, a running project with an expert", async () => {
  const cases = [
    [{ reason: "bad" }, 400],
    [{ freelancerId: "fl_off" }, 400],
    [{ freelancerId: "client_1" }, 404],
    [{ freelancerId: "nobody" }, 404],
    [{ freelancerId: "fl_old" }, 400],
  ];
  for (const [input, statusCode] of cases) {
    const { service } = makeService(makeDb());
    await assert.rejects(
      () => service.changeExpert({ projectId: "p1", actorId: "admin_1", freelancerId: "fl_new", reason: REASON, ...input }),
      (error) => error.statusCode === statusCode,
      JSON.stringify(input)
    );
  }
  {
    const { service } = makeService(makeDb({ status: "COMPLETED" }));
    await assert.rejects(() => service.changeExpert({ projectId: "p1", actorId: "admin_1", freelancerId: "fl_new", reason: REASON }), (error) => error.statusCode === 400);
  }
  {
    const prisma = makeDb();
    prisma.db.proposals[0].status = "PENDING";
    const { service } = makeService(prisma);
    await assert.rejects(() => service.changeExpert({ projectId: "p1", actorId: "admin_1", freelancerId: "fl_new", reason: REASON }), (error) => error.statusCode === 400);
  }
  {
    const { service } = makeService(makeDb());
    await assert.rejects(() => service.changeExpert({ projectId: "missing", actorId: "admin_1", freelancerId: "fl_new", reason: REASON }), (error) => error.statusCode === 404);
  }
});

// ---------------------------------------------------------------------------------------------
// the change itself
// ---------------------------------------------------------------------------------------------

test("expert change: old proposal closed with the reason, same amount for the new one, chat kept, everyone told", async () => {
  const prisma = makeDb({ coverLetter: "Subadmin assignment for this project" });
  const { service, notes, synced, aiCalls } = makeService(prisma);
  const result = await service.changeExpert({ projectId: "p1", actorId: "pm_1", freelancerId: "fl_new", reason: `  ${REASON}  ` });
  assert.equal(result.changed, true);
  assert.equal(result.previousFreelancer.id, "fl_old");
  assert.equal(result.freelancer.id, "fl_new");

  const old = prisma.db.proposals.find((row) => row.id === "prop_old");
  assert.equal(old.status, "REPLACED");
  assert.equal(old.rejectionReasonKey, "project_manager_reassignment");
  assert.match(old.rejectionReason, /Reason: The expert stopped replying for a week$/);
  const accepted = prisma.db.proposals.filter((row) => row.status === "ACCEPTED");
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].freelancerId, "fl_new");
  assert.equal(accepted[0].amount, 40000, "same amount: the client's payment plan does not change");
  assert.match(accepted[0].coverLetter, /Subadmin/, "a sub-admin assignment stays one");
  assert.equal(prisma.db.projects[0].spent, 8000, "nothing paid is touched");
  assert.equal(prisma.db.projects[0].freelancerChangeRequests[0].status, "RESOLVED");
  assert.equal(prisma.db.projects[0].freelancerChangeRequests[0].replacementFreelancerId, "fl_new");

  // Money: old payments untouched; the summary says what stays with the previous expert and what is left.
  assert.deepEqual(prisma.db.payments.map((row) => row.status), ["COMPLETED", "PENDING"]);
  assert.equal(result.money.releasedToPrevious, 4000);
  assert.equal(result.money.pendingToPrevious, 6000);
  assert.deepEqual(result.money.pendingPaymentIds, ["pay_pending"]);
  assert.deepEqual(result.money.pendingPayoutRequests, [{ id: "po_1", amount: 6000, status: "PENDING" }]);
  // Left for the new expert: the share minus the old expert's payments (4,000 paid + 6,000 pending) and
  // their open payout request (6,000).
  assert.equal(result.money.alreadyCommitted, 16000);
  assert.equal(result.money.remainingForNewExpert, result.money.expertShareTotal - 16000);

  // The same conversation now belongs to the new expert, with its history.
  assert.equal(prisma.db.conversations.length, 1);
  assert.equal(prisma.db.conversations[0].service, "CHAT:p1:client_1:fl_new");
  assert.equal(prisma.db.messages[0].conversationId, "conv_1");
  assert.equal(result.chat.moved, true);

  assert.deepEqual(synced.sort(), ["fl_new", "fl_old"]);
  assert.deepEqual(notes.map((note) => note.userId).sort(), ["client_1", "fl_new", "fl_old"]);
  const clientNote = notes.find((note) => note.userId === "client_1");
  assert.match(clientNote.message, /Neha is now working on "Bloom Bakery website"/);
  assert.ok(!/freelancer/i.test(clientNote.message));
  assert.match(notes.find((note) => note.userId === "fl_old").message, /Payouts already released to you stay with you/);
  assert.deepEqual(aiCalls, [{ projectId: "p1", freelancerId: "fl_new", previousFreelancerId: "fl_old", userId: "pm_1", reason: REASON }]);

  const [audit] = prisma.db.audits;
  assert.equal(audit.action, "PROJECT_EXPERT_CHANGED");
  assert.equal(audit.entityId, "p1");
  assert.equal(audit.oldValue.freelancerId, "fl_old");
  assert.equal(audit.newValue.freelancerId, "fl_new");
  assert.equal(audit.newValue.money.releasedToPrevious, 4000);
  assert.match(audit.reason, /Reason: The expert stopped replying/);
});

test("expert change: a project manager past 2 direct changes asks an admin; the admin's change resolves it", async () => {
  const prisma = makeDb({ priorPmChanges: 2 });
  const { service, notes } = makeService(prisma);
  const asked = await service.changeExpert({ projectId: "p1", actorId: "pm_1", freelancerId: "fl_new", reason: REASON });
  assert.equal(asked.approvalRequired, true);
  assert.equal(prisma.db.proposals.find((row) => row.id === "prop_old").status, "ACCEPTED", "nothing changed yet");
  const [request] = prisma.db.escalations;
  assert.equal(request.status, "OPEN");
  assert.equal(JSON.parse(request.notes).source, "PM_FREELANCER_REASSIGNMENT_APPROVAL");
  assert.equal(JSON.parse(request.notes).requestedFreelancerId, "fl_new");
  assert.ok(notes.some((note) => note.userId === "admin_1" && note.type === "admin_approval_required"));
  // Asking again does not make a second request.
  const again = await service.changeExpert({ projectId: "p1", actorId: "pm_1", freelancerId: "fl_new", reason: REASON });
  assert.equal(again.pendingApprovalId, request.id);
  assert.equal(prisma.db.escalations.length, 1);

  const done = await service.changeExpert({ projectId: "p1", actorId: "admin_1", freelancerId: "fl_new", reason: REASON });
  assert.equal(done.changed, true);
  assert.equal(prisma.db.escalations[0].status, "RESOLVED");
  assert.equal(prisma.db.proposals.find((row) => row.id === "prop_old").rejectionReasonKey, "project_manager_reassignment_admin_approved");
  assert.equal(countPmExpertChanges(prisma.db.proposals), 3);
});

test("expert change: candidates are active experts other than the current one, searchable by skill", async () => {
  const prisma = makeDb();
  const { service } = makeService(prisma);
  const all = await service.listCandidates({ projectId: "p1", actorId: "pm_1" });
  assert.equal(all.current.id, "fl_old");
  assert.equal(all.access, "PM");
  assert.deepEqual(all.candidates.map((item) => item.id), ["fl_new"]);
  assert.deepEqual(all.candidates[0].skills, ["website", "wordpress", "react"]);
  assert.equal(all.money.releasedToPrevious, 4000);
  assert.equal(all.pmChangesUsed, 0);
  assert.equal((await service.listCandidates({ projectId: "p1", actorId: "admin_1", search: "wordpress" })).candidates.length, 1);
  assert.equal((await service.listCandidates({ projectId: "p1", actorId: "admin_1", search: "nobody-like-this" })).candidates.length, 0);
});

// round 5 (P3): the AI project manager changes the expert on the client's request (system actor).
const withPayoutUpdates = (prisma) => {
  prisma.payoutRequest.update = async ({ where, data }) => ({ ...Object.assign(prisma.db.payoutRequests.find((row) => row.id === where.id), data) });
  return prisma;
};

test("expert change by the system (AI PM on the client's request): no access check, not counted, audited, pending payout requests settled", async () => {
  const prisma = withPayoutUpdates(makeDb({ priorPmChanges: 2 }));
  prisma.db.payoutRequests.push({ id: "po_paid", projectId: "p1", freelancerId: "fl_old", amount: 4000, status: "PAID" });
  const { service, notes } = makeService(prisma);
  const result = await service.changeExpert({ projectId: "p1", freelancerId: "fl_new", reason: "The expert was silent and the client chose a new one.", system: true });
  assert.equal(result.changed, true, "past the project manager's 2 changes, the system change still runs");
  assert.ok(!result.approvalRequired);
  assert.equal(prisma.db.escalations.length, 0, "no admin approval asked");

  const old = prisma.db.proposals.find((row) => row.id === "prop_old");
  assert.equal(old.status, "REPLACED");
  assert.equal(old.rejectionReasonKey, AI_PM_CLIENT_REQUEST_KEY);
  assert.match(old.rejectionReason, /AI project manager on the client's request/);
  assert.equal(countPmExpertChanges(prisma.db.proposals), 2, "never counted against the project manager");
  const accepted = prisma.db.proposals.find((row) => row.status === "ACCEPTED");
  assert.equal(accepted.freelancerId, "fl_new");
  assert.equal(accepted.amount, 40000);

  // Money: payments untouched; the request for parts not approved is declined; paid ones untouched.
  assert.deepEqual(prisma.db.payments.map((row) => row.status), ["COMPLETED", "PENDING"]);
  assert.equal(prisma.db.payoutRequests.find((row) => row.id === "po_paid").status, "PAID");
  const pendingRequest = prisma.db.payoutRequests.find((row) => row.id === "po_1");
  assert.deepEqual(result.payoutCheck.declined, ["po_1"], "no part was approved before the change");
  assert.equal(pendingRequest.status, "REJECTED");
  assert.match(pendingRequest.adminNote, /on the client's request/);
  assert.ok(pendingRequest.processedAt);

  const [audit] = prisma.db.audits;
  assert.equal(audit.adminId, null, "no person did it");
  assert.equal(audit.newValue.byRole, "SYSTEM");
  assert.deepEqual(audit.newValue.payoutCheck.declined, ["po_1"]);
  assert.match(audit.reason, /AI PM on the client's request/);
  assert.deepEqual(notes.map((note) => note.userId).sort(), ["client_1", "fl_new", "fl_old"]);

  // Without the system flag, the same caller without an id is refused.
  const other = makeService(withPayoutUpdates(makeDb()));
  await assert.rejects(() => other.service.changeExpert({ projectId: "p1", freelancerId: "fl_new", reason: REASON }), (error) => error.statusCode >= 400);
});

test("previousExpertRequestsAfterChange: only PENDING requests, nothing without a plan", () => {
  assert.deepEqual(previousExpertRequestsAfterChange({ project: {}, previousFreelancerId: "x", requests: [{ id: "a", status: "PAID", amount: 10 }], at: new Date() }), { decline: [], check: [] });
  assert.deepEqual(previousExpertRequestsAfterChange({ project: { proposals: [] }, previousFreelancerId: "x", requests: [{ id: "a", status: "PENDING", amount: 10 }], at: new Date() }), { decline: [], check: [], skipped: "no_plan" });
});

test("summarizeExpertMoney: read only, counts only the previous expert's payments", () => {
  const project = { payments: [{ id: "a", freelancerId: "x", freelancerAmount: 100, status: "COMPLETED" }, { id: "b", freelancerId: "y", freelancerAmount: 50, status: "COMPLETED" }, { id: "c", freelancerId: "x", amount: 30, status: "PROCESSING" }, { id: "d", freelancerId: "x", amount: 70, status: "FAILED" }] };
  const money = summarizeExpertMoney({ project, previousFreelancerId: "x" });
  assert.equal(money.releasedToPrevious, 100);
  assert.equal(money.pendingToPrevious, 30);
  assert.deepEqual(money.pendingPaymentIds, ["c"]);
  assert.equal(money.remainingForNewExpert, null, "no accepted proposal: no plan");
});

// ---------------------------------------------------------------------------------------------
// chat re-key
// ---------------------------------------------------------------------------------------------

test("moveProjectChat: renames the old chat when the new key is free, merges into it when not", async () => {
  assert.equal(projectChatServiceKey({ projectId: "p1", ownerId: "c", freelancerId: "f" }), "CHAT:p1:c:f");
  assert.equal(projectChatServiceKey({ projectId: "p1", ownerId: "c" }), "project:p1");
  {
    const prisma = makeDb();
    prisma.db.conversations = [{ id: "pre", service: "project:p1", createdAt: new Date(1) }];
    prisma.db.messages = [{ id: "m1", conversationId: "pre" }];
    const result = await moveProjectChat({ prisma, projectId: "p1", ownerId: "client_1", fromFreelancerId: null, toFreelancerId: "fl_new" });
    assert.equal(result.moved, true);
    assert.equal(result.rekeyed, "pre");
    assert.equal(prisma.db.conversations[0].service, "CHAT:p1:client_1:fl_new");
    assert.equal(prisma.db.messages[0].conversationId, "pre");
  }
  {
    const prisma = makeDb();
    prisma.db.conversations = [
      { id: "old", service: "CHAT:p1:client_1:fl_old", createdAt: new Date(1) },
      { id: "new", service: "CHAT:p1:client_1:fl_new", createdAt: new Date(2) },
    ];
    prisma.db.messages = [{ id: "m1", conversationId: "old" }, { id: "m2", conversationId: "old" }, { id: "m3", conversationId: "new" }];
    const result = await moveProjectChat({ prisma, projectId: "p1", ownerId: "client_1", fromFreelancerId: "fl_old", toFreelancerId: "fl_new" });
    assert.equal(result.messagesMoved, 2);
    assert.deepEqual(result.merged, ["old"]);
    assert.ok(prisma.db.messages.every((row) => row.conversationId === "new"));
  }
  {
    const prisma = makeDb();
    assert.equal((await moveProjectChat({ prisma, projectId: "p1", ownerId: "client_1", fromFreelancerId: "fl_new", toFreelancerId: "fl_new" })).reason, "same_key");
    assert.equal((await moveProjectChat({ prisma, projectId: "p1", ownerId: "client_1", fromFreelancerId: "ghost", toFreelancerId: "fl_new" })).reason, "no_old_chat");
    assert.equal((await moveProjectChat({ prisma, projectId: "p1", ownerId: "", toFreelancerId: "fl_new" })).reason, "missing_ids");
  }
});
