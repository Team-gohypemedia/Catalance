// Admin dashboard numbers (round 4, D, items 4.22 and 4.13): real numbers only.
//
// Left out of every number here: deleted / cancelled projects, internal projects, projects of test accounts
// (User.isTest), AI PM test projects (ai-pm/test-projects.js) and voided payments (project_payment_voids).
// Counted on the server by status, with "awaiting payment" apart from "in progress":
//   awaitingPayment = AWAITING_PAYMENT + DRAFT / OPEN projects with an open WhatsApp pay link (20% link sent,
//                     not paid yet)
//   inProgress = IN_PROGRESS, completed = COMPLETED, paused = PAUSED, proposals = DRAFT + OPEN without an open link
// Revenue = Σ Project.spent of the counted projects − their active voids (never below 0 per project).

import { countableProjectWhere } from "./project-flags.js";
import { revenueAfterVoids, sumActiveVoids } from "./payment-voids.js";

const quiet = async (promise, fallback) => {
  try {
    return await promise;
  } catch (error) {
    console.warn("[dashboard numbers] query failed:", error?.message || error);
    return fallback;
  }
};

export const emptyStatusCounts = () => ({ draft: 0, open: 0, inProgress: 0, awaitingPayment: 0, completed: 0, paused: 0 });

/** [{ status, _count: { _all } }] → { draft, open, inProgress, awaitingPayment (status only), completed, paused } */
export const statusCountsFromGroups = (rows = []) => {
  const out = emptyStatusCounts();
  const key = { DRAFT: "draft", OPEN: "open", IN_PROGRESS: "inProgress", AWAITING_PAYMENT: "awaitingPayment", COMPLETED: "completed", PAUSED: "paused" };
  for (const row of rows || []) {
    const name = key[String(row?.status || "").toUpperCase()];
    if (name) out[name] += Number(row?._count?._all ?? row?._count ?? 0) || 0;
  }
  return out;
};

export const computeDashboardNumbers = async ({ prisma, testProjectIds = [] } = {}) => {
  const where = countableProjectWhere({ testProjectIds });
  const realUser = { isTest: false, deletedAt: null };

  const [totalProjects, statusGroups, spentSum, activeVoids, openPrepayments, totalUsers, clients, freelancers, totalProposals] = await Promise.all([
    quiet(prisma.project.count({ where }), 0),
    quiet(prisma.project.groupBy({ by: ["status"], where, _count: { _all: true } }), []),
    quiet(prisma.project.aggregate({ where, _sum: { spent: true } }), null),
    typeof prisma.projectPaymentVoid?.findMany === "function"
      ? quiet(prisma.projectPaymentVoid.findMany({ where: { undoneAt: null }, select: { projectId: true, amount: true, undoneAt: true } }), [])
      : [],
    typeof prisma.whatsAppPrepayment?.findMany === "function"
      ? quiet(prisma.whatsAppPrepayment.findMany({ where: { status: "CREATED" }, select: { projectId: true } }), [])
      : [],
    quiet(prisma.user.count({ where: { role: { not: "ADMIN" }, ...realUser } }), 0),
    quiet(prisma.user.count({ where: { role: "CLIENT", ...realUser } }), 0),
    quiet(prisma.user.count({ where: { OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }], ...realUser } }), 0),
    quiet(prisma.proposal.count({ where: { project: where } }), 0),
  ]);

  const statuses = statusCountsFromGroups(statusGroups);

  // DRAFT / OPEN projects with an open WhatsApp pay link wait for the client's payment.
  const linkProjectIds = [...new Set((openPrepayments || []).map((row) => String(row.projectId || "")).filter(Boolean))];
  const waitingWithLink = linkProjectIds.length
    ? await quiet(prisma.project.count({ where: { AND: [where, { status: { in: ["DRAFT", "OPEN"] } }, { id: { in: linkProjectIds } }] } }), 0)
    : 0;

  // Voids only count against projects that are counted at all.
  const voidsByProject = sumActiveVoids(activeVoids);
  const voidProjectIds = [...voidsByProject.keys()];
  const voidProjects = voidProjectIds.length
    ? await quiet(prisma.project.findMany({ where: { AND: [where, { id: { in: voidProjectIds } }] }, select: { id: true, spent: true } }), [])
    : [];
  const { voided } = revenueAfterVoids(voidProjects, voidsByProject);
  const gross = Math.max(0, Number(spentSum?._sum?.spent) || 0);

  return {
    totalUsers,
    clients,
    freelancers,
    totalProjects,
    totalProposals,
    totalRevenue: Math.max(0, gross - voided),
    grossRevenue: gross,
    voidedRevenue: voided,
    projectsByStatus: {
      ...statuses,
      awaitingPayment: statuses.awaitingPayment + waitingWithLink,
      awaitingPaymentStatusOnly: statuses.awaitingPayment,
      waitingWithOpenLink: waitingWithLink,
      proposals: Math.max(0, statuses.draft + statuses.open - waitingWithLink),
    },
    activeProjects: statuses.inProgress,
  };
};

/** What the numbers leave out (a small note under the dashboard cards). */
export const computeExcludedSummary = async ({ prisma, testProjectIds = [] } = {}) => {
  const [testAccounts, internalProjects, deletedProjects, testOwnedProjects, voids] = await Promise.all([
    quiet(prisma.user.count({ where: { isTest: true } }), 0),
    quiet(prisma.project.count({ where: { isInternal: true, deletedAt: null } }), 0),
    quiet(prisma.project.count({ where: { deletedAt: { not: null } } }), 0),
    quiet(prisma.project.count({ where: { deletedAt: null, owner: { is: { isTest: true } } } }), 0),
    typeof prisma.projectPaymentVoid?.count === "function" ? quiet(prisma.projectPaymentVoid.count({ where: { undoneAt: null } }), 0) : 0,
  ]);
  return { testAccounts, testAccountProjects: testOwnedProjects, internalProjects, deletedProjects, aiPmTestProjects: (testProjectIds || []).length, voidedPayments: voids };
};
