#!/usr/bin/env node
/**
 * wipe-dummy-data.js — remove dummy / test projects, invoices (Payment rows),
 * disputes and test chats before launch.
 *
 * !!! This script talks to whatever DATABASE_URL backend/.env points to.  !!!
 * !!! Take a database backup / Neon branch snapshot before using --confirm. !!!
 *
 * USAGE (run from backend/):
 *   node scripts/wipe-dummy-data.js                 # DRY RUN (default): prints counts + samples, deletes nothing
 *   node scripts/wipe-dummy-data.js --verbose       # DRY RUN, list every matched project / user
 *   node scripts/wipe-dummy-data.js --confirm       # actually delete (single DB transaction)
 *
 * OPTIONS
 *   --confirm                 Perform the deletion. Without it nothing is written.
 *   --emails=a@x.com,b@y.com  Extra owner/user emails to treat as dummy accounts.
 *   --owner-ids=id1,id2       Extra user ids to treat as dummy accounts.
 *   --project-ids=id1,id2     Extra project ids to delete.
 *   --exclude-project-ids=... Never delete these projects (overrides every rule).
 *   --no-title-match          Do not match projects by title keywords (owners/ids only).
 *   --include-paid            Also delete title-matched projects that recorded payments
 *                             (spent > 0). By default those are reported but SKIPPED.
 *   --verbose                 Print every matched record.
 *   Env DUMMY_OWNER_EMAILS="a@x.com,b@y.com" behaves like --emails.
 *
 * WHAT COUNTS AS DUMMY (all criteria printed in the dry run):
 *   Dummy users (never deleted themselves — only their test data):
 *     - emails from seed scripts: seed.freelancer.NN@catalance.dev (prisma/seed-freelancers.js),
 *       manager@example.com (prisma/seed.js), match.freelancerNNN@catalance.test,
 *       matching.client.seed*@catalance.test, target-*@catalance.test (scripts/seed_matching_test_data.js)
 *     - any email @catalance.test, @catalance.dev, @example.com/.org/.net, @test.com, @test.in,
 *       @mailinator.com, or a local part starting with test/dummy/fake/seed
 *     - anything passed with --emails / --owner-ids / DUMMY_OWNER_EMAILS
 *   Dummy projects:
 *     - owned by a dummy user, OR
 *     - title contains a whole word: test, testing, dummy, lorem, asdf, qwerty
 *       (unpaid only unless --include-paid), OR listed in --project-ids
 *   Dummy disputes: on a dummy project, or raised by a dummy user.
 *   Test chats: project chats of dummy projects (service CHAT:<projectId>:* / project:<projectId>),
 *     conversations created by dummy users, and CATA guest sessions linked to dummy users.
 *
 * DELETE ORDER (FK safe, one transaction): chat conversations (messages cascade) ->
 *   guest AI sessions (messages cascade) -> disputes -> proposals -> payments (invoices) ->
 *   payout requests -> milestone approvals -> admin escalations -> internal reviews ->
 *   appointments -> project tasks -> project audits -> AI usage (projectId set to NULL) ->
 *   projects -> archived CompletedProjects of those projects.
 * Users, notifications and service/catalog data are NOT touched.
 */
import { prisma } from "../src/lib/prisma.js";

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(`--${name}`);
const getListArg = (name) => {
  const raw = args.find((arg) => arg.startsWith(`--${name}=`));
  return raw
    ? raw
        .slice(name.length + 3)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
};

const CONFIRM = hasFlag("confirm");
const VERBOSE = hasFlag("verbose");
const TITLE_MATCH = !hasFlag("no-title-match");
const INCLUDE_PAID = hasFlag("include-paid");
const EXTRA_EMAILS = [
  ...getListArg("emails"),
  ...String(process.env.DUMMY_OWNER_EMAILS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
].map((email) => email.toLowerCase());
const EXTRA_OWNER_IDS = getListArg("owner-ids");
const EXTRA_PROJECT_IDS = getListArg("project-ids");
const EXCLUDED_PROJECT_IDS = new Set(getListArg("exclude-project-ids"));

const DUMMY_EMAIL_SUFFIXES = [
  "@catalance.test",
  "@catalance.dev",
  "@example.com",
  "@example.org",
  "@example.net",
  "@test.com",
  "@test.in",
  "@mailinator.com"
];
const DUMMY_EMAIL_LOCAL_PREFIXES = ["test", "dummy", "fake", "seed"];
const DUMMY_TITLE_PATTERN = /\b(test|testing|dummy|lorem|asdf|qwerty)\b/i;

const chunk = (items, size = 500) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const log = (...values) => console.log(...values);

const findDummyUsers = async () => {
  const emailFilters = [
    ...DUMMY_EMAIL_SUFFIXES.map((suffix) => ({ email: { endsWith: suffix, mode: "insensitive" } })),
    ...DUMMY_EMAIL_LOCAL_PREFIXES.map((prefix) => ({ email: { startsWith: prefix, mode: "insensitive" } }))
  ];
  if (EXTRA_EMAILS.length) emailFilters.push({ email: { in: EXTRA_EMAILS } });
  if (EXTRA_OWNER_IDS.length) emailFilters.push({ id: { in: EXTRA_OWNER_IDS } });

  const users = await prisma.user.findMany({
    where: { OR: emailFilters },
    select: { id: true, email: true, role: true }
  });

  // Never treat admins / project managers created for real ops as dummy unless explicitly listed.
  return users.filter((user) => {
    const explicit = EXTRA_EMAILS.includes(String(user.email).toLowerCase()) || EXTRA_OWNER_IDS.includes(user.id);
    if (explicit) return true;
    return user.role !== "ADMIN";
  });
};

const findDummyProjects = async (dummyUserIds) => {
  const orFilters = [];
  if (dummyUserIds.length) orFilters.push({ ownerId: { in: dummyUserIds } });
  if (EXTRA_PROJECT_IDS.length) orFilters.push({ id: { in: EXTRA_PROJECT_IDS } });
  if (TITLE_MATCH) {
    ["test", "testing", "dummy", "lorem", "asdf", "qwerty"].forEach((word) =>
      orFilters.push({ title: { contains: word, mode: "insensitive" } })
    );
  }
  if (!orFilters.length) return { selected: [], skippedPaid: [] };

  const candidates = await prisma.project.findMany({
    where: { OR: orFilters },
    select: { id: true, title: true, ownerId: true, status: true, spent: true, createdAt: true }
  });

  const dummyUserSet = new Set(dummyUserIds);
  const explicitSet = new Set(EXTRA_PROJECT_IDS);
  const selected = [];
  const skippedPaid = [];

  candidates.forEach((project) => {
    if (EXCLUDED_PROJECT_IDS.has(project.id)) return;
    const byOwner = dummyUserSet.has(project.ownerId);
    const byId = explicitSet.has(project.id);
    // `contains` is a coarse DB pre-filter; enforce whole-word title match here.
    const byTitle = TITLE_MATCH && DUMMY_TITLE_PATTERN.test(project.title || "");
    if (!byOwner && !byId && !byTitle) return;

    const reason = byId ? "listed" : byOwner ? "dummy owner" : "title";
    if (reason === "title" && Number(project.spent || 0) > 0 && !INCLUDE_PAID) {
      skippedPaid.push({ ...project, reason });
      return;
    }
    selected.push({ ...project, reason });
  });

  return { selected, skippedPaid };
};

const buildProjectChatFilter = (projectIds) =>
  projectIds.flatMap((projectId) => [
    { service: { startsWith: `CHAT:${projectId}:` } },
    { service: `project:${projectId}` }
  ]);

const collectPlan = async () => {
  const dummyUsers = await findDummyUsers();
  const dummyUserIds = dummyUsers.map((user) => user.id);
  const { selected: projects, skippedPaid } = await findDummyProjects(dummyUserIds);
  const projectIds = projects.map((project) => project.id);

  const conversationIds = new Set();
  for (const ids of chunk(projectIds, 200)) {
    const rows = await prisma.chatConversation.findMany({
      where: { OR: buildProjectChatFilter(ids) },
      select: { id: true }
    });
    rows.forEach((row) => conversationIds.add(row.id));
  }
  if (dummyUserIds.length) {
    const rows = await prisma.chatConversation.findMany({
      where: { createdById: { in: dummyUserIds } },
      select: { id: true }
    });
    rows.forEach((row) => conversationIds.add(row.id));
  }

  const guestSessionIds = new Set();
  if (dummyUserIds.length) {
    const rows = await prisma.clientActivityEvent.findMany({
      where: { userId: { in: dummyUserIds }, sessionId: { not: null } },
      select: { sessionId: true },
      distinct: ["sessionId"]
    });
    rows.forEach((row) => row.sessionId && guestSessionIds.add(row.sessionId));
  }

  const disputeWhere = {
    OR: [
      ...(projectIds.length ? [{ projectId: { in: projectIds } }] : []),
      ...(dummyUserIds.length ? [{ raisedById: { in: dummyUserIds } }] : [])
    ]
  };
  const disputeIds = disputeWhere.OR.length
    ? (await prisma.dispute.findMany({ where: disputeWhere, select: { id: true } })).map((row) => row.id)
    : [];

  const byProject = { projectId: { in: projectIds } };
  const counts = projectIds.length
    ? {
        proposals: await prisma.proposal.count({ where: byProject }),
        payments: await prisma.payment.count({ where: byProject }),
        payoutRequests: await prisma.payoutRequest.count({ where: byProject }),
        milestoneApprovals: await prisma.milestoneApproval.count({ where: byProject }),
        adminEscalations: await prisma.adminEscalation.count({ where: byProject }),
        internalReviews: await prisma.internalFreelancerReview.count({ where: byProject }),
        appointments: await prisma.appointment.count({ where: byProject }),
        projectTasks: await prisma.projectTask.count({ where: byProject }),
        projectAudits: await prisma.projectAudit.count({ where: byProject }),
        aiUsageToDetach: await prisma.aIUsage.count({ where: byProject }),
        completedProjectArchives: await prisma.completedProject.count({
          where: { originalProjectId: { in: projectIds } }
        })
      }
    : {};

  const chatMessages = conversationIds.size
    ? await prisma.chatMessage.count({ where: { conversationId: { in: [...conversationIds] } } })
    : 0;
  const guestMessages = guestSessionIds.size
    ? await prisma.aiGuestMessage.count({ where: { sessionId: { in: [...guestSessionIds] } } })
    : 0;

  return {
    dummyUsers,
    projects,
    skippedPaid,
    projectIds,
    disputeIds,
    conversationIds: [...conversationIds],
    guestSessionIds: [...guestSessionIds],
    counts: { ...counts, chatMessages, guestMessages }
  };
};

const printPlan = (plan) => {
  log("\n=== Dummy data wipe plan ===");
  log(`Mode: ${CONFIRM ? "CONFIRM (will delete)" : "DRY RUN (nothing will be deleted)"}`);
  log(`Title keyword match: ${TITLE_MATCH ? "on" : "off"} | include paid title matches: ${INCLUDE_PAID ? "yes" : "no"}`);
  log(`Dummy users matched (kept, only their test data is removed): ${plan.dummyUsers.length}`);
  const sampleUsers = VERBOSE ? plan.dummyUsers : plan.dummyUsers.slice(0, 15);
  sampleUsers.forEach((user) => log(`  - ${user.email} [${user.role}] ${user.id}`));
  if (!VERBOSE && plan.dummyUsers.length > sampleUsers.length) {
    log(`  ... ${plan.dummyUsers.length - sampleUsers.length} more (use --verbose)`);
  }

  log(`\nProjects to delete: ${plan.projects.length}`);
  const sampleProjects = VERBOSE ? plan.projects : plan.projects.slice(0, 25);
  sampleProjects.forEach((project) =>
    log(`  - ${project.id} | ${JSON.stringify(project.title)} | ${project.status} | spent=${project.spent} | reason=${project.reason}`)
  );
  if (!VERBOSE && plan.projects.length > sampleProjects.length) {
    log(`  ... ${plan.projects.length - sampleProjects.length} more (use --verbose)`);
  }
  if (plan.skippedPaid.length) {
    log(`\nSKIPPED (title matched but has payments; pass --include-paid or --project-ids to delete): ${plan.skippedPaid.length}`);
    plan.skippedPaid.forEach((project) =>
      log(`  - ${project.id} | ${JSON.stringify(project.title)} | spent=${project.spent}`)
    );
  }

  log("\nRelated rows:");
  log(`  disputes:                 ${plan.disputeIds.length}`);
  log(`  chat conversations:       ${plan.conversationIds.length} (messages: ${plan.counts.chatMessages})`);
  log(`  CATA guest sessions:      ${plan.guestSessionIds.length} (messages: ${plan.counts.guestMessages})`);
  Object.entries(plan.counts)
    .filter(([key]) => !["chatMessages", "guestMessages"].includes(key))
    .forEach(([key, value]) => log(`  ${key.padEnd(25)} ${value}`));
};

const executePlan = async (plan) => {
  const { projectIds, disputeIds, conversationIds, guestSessionIds } = plan;
  const byProject = { projectId: { in: projectIds } };

  return prisma.$transaction(
    async (tx) => {
      const result = {};
      result.chatConversations = conversationIds.length
        ? (await tx.chatConversation.deleteMany({ where: { id: { in: conversationIds } } })).count
        : 0;
      result.guestSessions = guestSessionIds.length
        ? (await tx.aiGuestSession.deleteMany({ where: { id: { in: guestSessionIds } } })).count
        : 0;
      result.disputes = disputeIds.length
        ? (await tx.dispute.deleteMany({ where: { id: { in: disputeIds } } })).count
        : 0;

      if (projectIds.length) {
        result.proposals = (await tx.proposal.deleteMany({ where: byProject })).count;
        result.payments = (await tx.payment.deleteMany({ where: byProject })).count;
        result.payoutRequests = (await tx.payoutRequest.deleteMany({ where: byProject })).count;
        result.milestoneApprovals = (await tx.milestoneApproval.deleteMany({ where: byProject })).count;
        result.adminEscalations = (await tx.adminEscalation.deleteMany({ where: byProject })).count;
        result.internalReviews = (await tx.internalFreelancerReview.deleteMany({ where: byProject })).count;
        result.appointments = (await tx.appointment.deleteMany({ where: byProject })).count;
        result.projectTasks = (await tx.projectTask.deleteMany({ where: byProject })).count;
        result.projectAudits = (await tx.projectAudit.deleteMany({ where: byProject })).count;
        result.aiUsageDetached = (
          await tx.aIUsage.updateMany({ where: byProject, data: { projectId: null } })
        ).count;
        result.projects = (await tx.project.deleteMany({ where: { id: { in: projectIds } } })).count;
        result.completedProjectArchives = (
          await tx.completedProject.deleteMany({ where: { originalProjectId: { in: projectIds } } })
        ).count;
      }
      return result;
    },
    { maxWait: 20000, timeout: 180000 }
  );
};

const main = async () => {
  const plan = await collectPlan();
  printPlan(plan);

  if (!CONFIRM) {
    log("\nDRY RUN complete. Nothing was deleted. Re-run with --confirm to delete.");
    return;
  }

  if (!plan.projectIds.length && !plan.disputeIds.length && !plan.conversationIds.length && !plan.guestSessionIds.length) {
    log("\nNothing to delete.");
    return;
  }

  log("\nDeleting inside a single transaction...");
  const result = await executePlan(plan);
  log("Deleted:", result);
};

main()
  .catch((error) => {
    console.error("wipe-dummy-data failed (transaction rolled back if it had started):", error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
