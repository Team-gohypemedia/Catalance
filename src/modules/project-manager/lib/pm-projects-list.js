// Health and the extra filters on the Projects page (ProjectsPage).
// Round 7 (S1): the "Waiting for a decision" tab counts the same projects as Home's "Projects waiting for a
// decision" (isWaitingForDecision in src/shared/lib/project-attention.js: at least one open AI decision).
// A /pm/projects row may carry its own health (health: { status, openIssues } or healthStatus /
// openIssues); otherwise the /pm/home row with the same project id gives it.
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-projects-list.test.mjs).

import { toFilterOptions } from "./pm-home-filters.js";
import { isWaitingForDecision } from "../../../shared/lib/project-attention.js"; // round 7 (S1)

const upper = (value) => String(value ?? "").trim().toUpperCase();

export const PROJECT_HEALTH_OPTIONS = [
  { value: "ALL", label: "Any health" },
  { value: "STUCK", label: "Stuck" },
  { value: "LATE", label: "Late" },
  { value: "ON_TRACK", label: "On track" },
  { value: "PAUSED", label: "Paused" },
  { value: "FINISHED", label: "Finished" },
];

const readIssueTotal = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string") {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, number) : null;
  }
  if (typeof value === "object") {
    const total = Number(value.total);
    if (Number.isFinite(total)) return Math.max(0, total);
    const parts = (Number(value.disputes) || 0) + (Number(value.decisions) || 0);
    return Math.max(0, parts);
  }
  return null;
};

/**
 * { healthStatus, openIssuesTotal, waitingForDecision, healthReason, managerPmId, managerName } for a project;
 * null when nothing says.
 */
export const projectHealthFields = (project, homeRow) => {
  const own = project?.health && typeof project.health === "object" ? project.health : null;
  const fromHome = homeRow?.health && typeof homeRow.health === "object" ? homeRow.health : null;
  const status = upper(own?.status ?? project?.healthStatus ?? fromHome?.status);
  const managedBy = own?.managedBy || fromHome?.managedBy || null;
  const health = own || fromHome;
  return {
    healthStatus: status || null,
    openIssuesTotal: readIssueTotal(own?.openIssues ?? project?.openIssues ?? fromHome?.openIssues),
    waitingForDecision: health ? isWaitingForDecision(health) : null, // round 7 (S1)
    healthReason: String(own?.reason ?? fromHome?.reason ?? "").trim(),
    managerPmId: managedBy?.pmId ?? null,
    managerName: String(managedBy?.pmName ?? "").trim(),
  };
};

/** True when the project waits for a decision (the same projects Home counts). No health: false. */
export const waitsForDecision = (row) => row?.waitingForDecision === true;

const entriesFrom = (rows, idKey, nameKey) =>
  (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row[idKey])
    .map((row) => ({ id: row[idKey], name: row[nameKey] }));

/** Client choices from the rows ([{ value, label }], "Any client" first). */
export const clientFilterOptions = (rows) => toFilterOptions(entriesFrom(rows, "clientId", "clientName"), "Any client");

/**
 * Project manager choices: the PMs from GET /pm/managers, else the ones named in the rows
 * (health.managedBy, when it is the project's own manager). "Any project manager" first.
 */
export const managerFilterOptions = (managers, rows) => {
  const fromApi = (Array.isArray(managers) ? managers : []).map((manager) => ({ id: manager?.id, name: manager?.name }));
  if (fromApi.some((entry) => entry.id)) return toFilterOptions(fromApi, "Any project manager");
  const fromRows = (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.managerId && String(row.managerPmId ?? "") === String(row.managerId))
    .map((row) => ({ id: row.managerId, name: row.managerName }));
  return toFilterOptions(fromRows, "Any project manager");
};

/** Expert choices from the rows that have an expert ([{ value, label }], no "any" entry). */
export const expertFilterOptions = (rows) =>
  toFilterOptions(entriesFrom(rows, "expertId", "freelancerName"), "").slice(1);

// The Expert select mixes "Has an expert" / "No expert yet" (?assignment=) with one expert (?expertId=).
const EXPERT_PREFIX = "expert:";

/** The Expert select's value: "expert:<id>", "ASSIGNED", "UNASSIGNED" or "ALL". */
export const expertSelectValue = ({ assignment, expertId } = {}) => {
  if (String(expertId ?? "").trim()) return `${EXPERT_PREFIX}${String(expertId).trim()}`;
  const value = upper(assignment);
  return value === "ASSIGNED" || value === "UNASSIGNED" ? value : "ALL";
};

/** The URL params for an Expert select value: { assignment, expertId } (empty strings are removed). */
export const parseExpertSelectValue = (value) => {
  const text = String(value ?? "").trim();
  if (text.startsWith(EXPERT_PREFIX)) return { assignment: "", expertId: text.slice(EXPERT_PREFIX.length) };
  const assignment = upper(text);
  return { assignment: assignment === "ASSIGNED" || assignment === "UNASSIGNED" ? assignment : "", expertId: "" };
};

/** The client, expert, project manager and health filters together. "" or "ALL" lets every row through. */
export const matchesProjectFilters = (row, { clientId, expertId, managerId, health } = {}) => {
  const wanted = (value) => {
    const text = String(value ?? "").trim();
    return text && text.toUpperCase() !== "ALL" ? text : "";
  };
  if (wanted(clientId) && String(row?.clientId ?? "") !== wanted(clientId)) return false;
  if (wanted(expertId) && String(row?.expertId ?? "") !== wanted(expertId)) return false;
  if (wanted(managerId) && String(row?.managerId ?? "") !== wanted(managerId)) return false;
  if (wanted(health) && upper(row?.healthStatus) !== upper(health)) return false;
  return true;
};
