#!/usr/bin/env node
/**
 * accept-quoted-proposals.js: one-time fix for proposals stuck in "Quote Received".
 *
 * Background: for a while, a freelancer's "Accept" on a v3 project only set the proposal to QUOTED and the
 * client then had to press "Hire Now". Now a freelancer's Accept hires them. This script moves the old
 * QUOTED proposals through that same accept path, as if each freelancer pressed Accept again today.
 *
 * !!! This script talks to whatever DATABASE_URL backend/.env points to.                     !!!
 * !!! Take a database backup / Neon branch snapshot before using --confirm.                   !!!
 *
 * USAGE (run from backend/):
 *   node scripts/accept-quoted-proposals.js                     # DRY RUN (default): prints the plan, writes nothing
 *   node scripts/accept-quoted-proposals.js --confirm           # apply the plan
 *   node scripts/accept-quoted-proposals.js --project-ids=a,b   # only these projects (works with or without --confirm)
 *   node scripts/accept-quoted-proposals.js --price-from-budget # quotes saved with no price (₹0) use the project budget
 *
 * FOR EACH PROJECT THAT HAS QUOTED PROPOSALS
 *   Skipped (reported only): the project already has an ACCEPTED proposal, is already paid (spent > 0),
 *   or its status is not DRAFT / OPEN / AWAITING_PAYMENT.
 *   No price: a quote saved with amount 0 (sent before the project had a budget) is skipped, because hiring it
 *   would set the project price to ₹0. With --price-from-budget its amount is first set from the project's
 *   budget (same conversion as sending: on v3 projects the expert gets half of the client price).
 *   Duplicates: the same client's OPEN / DRAFT projects with the same title are one project saved twice, and
 *   accepting one removes the others (normal accept cleanup). Only one per group is accepted: a quote with
 *   its own price first, then the higher client price, then the latest quote. The others are listed as REMOVE.
 *   Otherwise the earliest quote (the first freelancer who accepted) is accepted through
 *   proposal.controller.updateProposalStatus as that freelancer, with the same effects as a live accept:
 *     - that proposal becomes ACCEPTED; the project's other PENDING / QUOTED proposals become REJECTED
 *       ("awarded to another") and those freelancers are notified
 *     - the project becomes AWAITING_PAYMENT with budget = client price
 *     - the client is notified: "Proposal Accepted! ... Pay the initial 20% to start the project."
 *     - OPEN / DRAFT duplicate projects of the same client with the same title are removed (normal accept
 *       cleanup, listed in the dry run; a duplicate holding a WhatsApp prepayment is kept)
 *     - proposal events run: with the WhatsApp sales flow on, the lead is marked hired and a WhatsApp
 *       20% prepayment that was already paid is applied (project goes IN_PROGRESS)
 */
import { prisma } from "../src/lib/prisma.js";
import {
  resolveClientPriceForProposal,
  resolveProposalAmountFromClientPrice,
} from "../src/modules/projects/project-pricing.js";

const args = process.argv.slice(2);
const confirm = args.includes("--confirm");
const priceFromBudget = args.includes("--price-from-budget");
const listArg = (name) => {
  const raw = args.find((arg) => arg.startsWith(`--${name}=`));
  return raw
    ? raw
        .slice(name.length + 3)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
};
const onlyProjectIds = listArg("project-ids");

const HIREABLE_PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "AWAITING_PAYMENT"]);
const SIBLING_STATUSES = ["OPEN", "DRAFT"];

const upper = (value) => String(value || "").trim().toUpperCase();
const inr = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;
const databaseHost = () => {
  try {
    return new URL(process.env.DATABASE_URL || "").hostname || "(not set)";
  } catch {
    return "(unreadable DATABASE_URL)";
  }
};

const buildPlan = async () => {
  const quoted = await prisma.proposal.findMany({
    where: {
      status: "QUOTED",
      ...(onlyProjectIds.length ? { projectId: { in: onlyProjectIds } } : {}),
    },
    orderBy: { updatedAt: "asc" },
    select: {
      id: true,
      projectId: true,
      amount: true,
      updatedAt: true,
      freelancer: { select: { id: true, fullName: true, email: true, role: true } },
    },
  });
  if (!quoted.length) return [];

  const projectIds = [...new Set(quoted.map((proposal) => proposal.projectId))];
  const projects = await prisma.project.findMany({
    where: { id: { in: projectIds } },
    select: {
      id: true,
      title: true,
      status: true,
      spent: true,
      budget: true,
      ownerId: true,
      paymentPlanVersion: true,
      owner: { select: { fullName: true } },
      proposals: { select: { id: true, status: true, freelancerId: true } },
    },
  });
  const projectById = new Map(projects.map((project) => [project.id, project]));

  const plan = [];
  for (const projectId of projectIds) {
    const project = projectById.get(projectId);
    const quotes = quoted.filter((proposal) => proposal.projectId === projectId); // earliest first
    const entry = { project, quotes, winner: null, skipReason: null, siblings: [] };
    plan.push(entry);

    if (!project) {
      entry.skipReason = "project not found";
      continue;
    }
    if (project.proposals.some((proposal) => upper(proposal.status) === "ACCEPTED")) {
      entry.skipReason = "already has a hired (ACCEPTED) freelancer";
      continue;
    }
    if (Number(project.spent || 0) > 0) {
      entry.skipReason = `already paid (spent ${inr(project.spent)})`;
      continue;
    }
    if (!HIREABLE_PROJECT_STATUSES.has(upper(project.status))) {
      entry.skipReason = `project status is ${upper(project.status)}`;
      continue;
    }

    entry.winner = quotes[0];
    const title = String(project.title || "").trim();
    if (project.ownerId && title) {
      entry.siblings = await prisma.project.findMany({
        where: {
          ownerId: project.ownerId,
          title: { equals: title, mode: "insensitive" },
          id: { not: project.id },
          status: { in: SIBLING_STATUSES },
        },
        select: { id: true, status: true, _count: { select: { proposals: true } } },
      });
    }
  }

  // Price: never hire at ₹0.
  for (const entry of plan) {
    if (!entry.winner) continue;
    if (Number(entry.winner.amount || 0) > 0) {
      entry.clientPrice = resolveClientPriceForProposal(entry.project, entry.winner);
      continue;
    }
    const budget = Number(entry.project.budget || 0);
    if (budget <= 0) {
      entry.skipReason = "the quote has no price (₹0) and the project has no budget";
      entry.winner = null;
    } else if (!priceFromBudget) {
      entry.skipReason = `the quote has no price (₹0); the project budget is ${inr(budget)} (add --price-from-budget to use it)`;
      entry.winner = null;
    } else {
      entry.setAmount = resolveProposalAmountFromClientPrice(entry.project, budget);
      entry.clientPrice = resolveClientPriceForProposal(entry.project, { amount: entry.setAmount });
      entry.priceFromBudget = true;
    }
  }

  // Duplicates: accepting a project removes the same client's OPEN / DRAFT projects with the same title,
  // so accept the best one of each group and list the others as removed.
  const rank = (a, b) =>
    Number(Boolean(a.priceFromBudget)) - Number(Boolean(b.priceFromBudget)) ||
    (b.clientPrice || 0) - (a.clientPrice || 0) ||
    b.winner.updatedAt - a.winner.updatedAt;
  const removedBy = new Map(); // removed project id -> the accepted project that removes it
  for (const entry of plan.filter((item) => item.winner).sort(rank)) {
    if (removedBy.has(entry.project.id)) {
      entry.winner = null;
      entry.skipReason = null;
      continue;
    }
    for (const sibling of entry.siblings) {
      if (!removedBy.has(sibling.id)) removedBy.set(sibling.id, entry.project.id);
    }
  }
  for (const entry of plan) {
    if (!entry.winner && entry.project && removedBy.has(entry.project.id)) {
      entry.removedAsDuplicateOf = removedBy.get(entry.project.id);
    }
  }
  return plan;
};

const printPlan = (plan) => {
  const toAccept = plan.filter((entry) => entry.winner);
  const removed = plan.filter((entry) => !entry.winner && entry.removedAsDuplicateOf);
  const skipped = plan.filter((entry) => !entry.winner && !entry.removedAsDuplicateOf);
  const quoteNames = (entry) =>
    entry.quotes.map((proposal) => proposal.freelancer?.fullName || proposal.freelancer?.id).join(", ");

  console.log(`\nProjects with proposals in "Quote Received": ${plan.length}`);
  console.log(`  will be accepted (freelancer hired): ${toAccept.length}`);
  console.log(`  removed as duplicates:               ${removed.length}`);
  console.log(`  skipped:                             ${skipped.length}\n`);

  for (const entry of toAccept) {
    const { project, quotes, winner, siblings } = entry;
    const priceNote = entry.priceFromBudget ? " (from the project budget; the quote had no price)" : "";
    console.log(`ACCEPT  "${project.title}"  (project ${project.id}, ${upper(project.status)})`);
    console.log(`        client: ${project.owner?.fullName || project.ownerId}`);
    console.log(
      `        hire:   ${winner.freelancer?.fullName || winner.freelancer?.id}  (proposal ${winner.id}, quoted ${winner.updatedAt.toISOString().slice(0, 10)})  client price ${inr(entry.clientPrice)}${priceNote}`
    );
    const othersOpen = project.proposals.filter(
      (proposal) => proposal.id !== winner.id && ["PENDING", "QUOTED"].includes(upper(proposal.status))
    );
    if (othersOpen.length) {
      const otherQuotes = quotes.slice(1).map((proposal) => proposal.freelancer?.fullName || proposal.freelancer?.id);
      console.log(
        `        closes: ${othersOpen.length} other open proposal(s)${otherQuotes.length ? `, incl. quotes from ${otherQuotes.join(", ")}` : ""}`
      );
    }
    if (siblings.length) {
      console.log(
        `        removes duplicate project(s) with the same title: ${siblings
          .map((sibling) => `${sibling.id} (${sibling.status}, ${sibling._count.proposals} proposal(s))`)
          .join(", ")}`
      );
    }
  }

  for (const entry of removed) {
    console.log(
      `REMOVE  "${entry.project.title}"  (project ${entry.project.id}): duplicate of project ${entry.removedAsDuplicateOf} (same client and title); deleted with its proposals when that one is accepted. Quotes from: ${quoteNames(entry)}${entry.skipReason ? `. Note: ${entry.skipReason}` : ""}`
    );
  }

  for (const entry of skipped) {
    const title = entry.project?.title || "(missing project)";
    console.log(`SKIP    "${title}"  (project ${entry.project?.id || entry.quotes[0]?.projectId}): ${entry.skipReason}. Quotes from: ${quoteNames(entry)}`);
  }
  console.log("");
};

/** Registers the WhatsApp sales proposal-event hooks (as the server does) and tracks their work. */
const registerSalesHooks = async () => {
  const pending = [];
  const registered = [];
  try {
    const sales = await import("../src/modules/whatsapp-agent/sales/index.js");
    if (!sales.isSalesFlowSwitchOn()) return { pending, registered, note: "WhatsApp sales flow is off" };
    const runtime = await sales.loadSalesRuntime();
    if (!runtime) return { pending, registered, note: "WhatsApp sales runtime unavailable" };
    const events = await import("../src/services/proposal-events.service.js");
    const hooks = [
      ["whatsapp-sales-acceptance", runtime.acceptance?.onProposalEvent],
      ["whatsapp-sales-prepayment", runtime.payments?.onProposalEvent],
    ];
    for (const [name, fn] of hooks) {
      if (typeof fn !== "function") continue;
      events.registerProposalEventHook(name, (event) => {
        const work = Promise.resolve().then(() => fn(event));
        pending.push(work.catch(() => null));
        return work;
      });
      registered.push(name);
    }
    return { pending, registered, note: null };
  } catch (error) {
    return { pending, registered, note: `WhatsApp sales hooks not loaded: ${error?.message || error}` };
  }
};

const applyPlan = async (plan) => {
  const { updateProposalStatusAs } = await import("../src/modules/whatsapp-agent/platform.js");
  const hooks = await registerSalesHooks();
  console.log(
    hooks.registered.length
      ? `Proposal event hooks: ${hooks.registered.join(", ")}`
      : `Proposal event hooks: none (${hooks.note})`
  );

  const results = { accepted: [], skipped: [], failed: [] };
  for (const entry of plan.filter((item) => item.winner)) {
    const { project, winner } = entry;
    const label = `"${project.title}" → ${winner.freelancer?.fullName || winner.freelancer?.id}`;

    // Re-check: an earlier accept in this run may have removed or closed it (duplicate-project cleanup).
    const fresh = await prisma.proposal.findUnique({ where: { id: winner.id }, select: { status: true } });
    if (upper(fresh?.status) !== "QUOTED") {
      results.skipped.push(label);
      console.log(`SKIP    ${label}: proposal is now ${fresh ? upper(fresh.status) : "gone"}`);
      continue;
    }

    try {
      if (entry.setAmount > 0) {
        // --price-from-budget: give the ₹0 quote the project's price before hiring.
        await prisma.proposal.update({ where: { id: winner.id }, data: { amount: entry.setAmount } });
        console.log(`PRICE   ${label}: quote set to ${inr(entry.setAmount)} (client price ${inr(entry.clientPrice)})`);
      }
      const updated = await updateProposalStatusAs({
        user: { id: winner.freelancer.id, role: winner.freelancer.role, email: winner.freelancer.email },
        proposalId: winner.id,
        status: "ACCEPTED",
      });
      results.accepted.push(label);
      console.log(`OK      ${label}: proposal ${upper(updated?.status)}, project ${upper(updated?.project?.status)}`);
    } catch (error) {
      results.failed.push(label);
      console.error(`FAILED  ${label}: ${error?.message || error}`);
    }
  }

  // Let the event hooks and fire-and-forget notifications finish before the process exits.
  await Promise.allSettled(hooks.pending);
  await new Promise((resolve) => setTimeout(resolve, 5000));

  console.log(
    `\nDone. Accepted ${results.accepted.length}, skipped ${results.skipped.length}, failed ${results.failed.length}.`
  );
  return results;
};

const main = async () => {
  console.log(`Database host: ${databaseHost()}`);
  console.log(confirm ? "Mode: APPLY (--confirm)" : "Mode: DRY RUN (nothing is written; add --confirm to apply)");
  if (onlyProjectIds.length) console.log(`Only projects: ${onlyProjectIds.join(", ")}`);

  let plan;
  try {
    plan = await buildPlan();
  } catch (error) {
    // A database without migration 20261113120000_add_proposal_quoted_status has no QUOTED value at all.
    if (/invalid input value for enum[^]*QUOTED/i.test(String(error?.message || ""))) {
      console.log('\nThis database has no "QUOTED" proposal status (quote migration not applied), so nothing is stuck in "Quote Received" here.');
      return;
    }
    throw error;
  }
  printPlan(plan);
  if (!confirm || !plan.some((entry) => entry.winner)) return;

  const results = await applyPlan(plan);
  if (results.failed.length) process.exitCode = 1;
};

main()
  .catch((error) => {
    console.error("accept-quoted-proposals failed:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
