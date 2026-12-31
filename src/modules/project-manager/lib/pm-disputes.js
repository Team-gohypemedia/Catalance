// Disputes for the PM Disputes page, from GET /api/disputes (dispute.controller.js listDisputes).
// A PM may set status (OPEN | IN_PROGRESS | RESOLVED) and resolutionNotes with PATCH /api/disputes/:id.
// Reassigning the expert (POST /api/disputes/:id/reassign) is ADMIN only, so this page never offers it.
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-disputes.test.mjs).

import { formatDateIST } from "./pm-plain.js";

export const DISPUTE_STATUSES = Object.freeze(["OPEN", "IN_PROGRESS", "RESOLVED"]);

export const DISPUTE_TABS = Object.freeze([
  { key: "OPEN", label: "Open" },
  { key: "IN_PROGRESS", label: "Being handled" },
  { key: "RESOLVED", label: "Sorted" },
]);

const DISPUTE_WORDS = Object.freeze({
  OPEN: { label: "Open", tone: "red", help: "Nobody has picked this up yet." },
  IN_PROGRESS: { label: "Being handled", tone: "blue", help: "You are sorting this out with both sides." },
  RESOLVED: { label: "Sorted", tone: "green", help: "Closed. The note says what was agreed." },
});

const upper = (value) => String(value ?? "").trim().toUpperCase();
const text = (value) => String(value ?? "").trim();

/** A dispute status the server knows, or OPEN. */
export const normalizeDisputeStatus = (status) => {
  const key = upper(status).replace(/[^A-Z]+/g, "_");
  return DISPUTE_STATUSES.includes(key) ? key : "OPEN";
};

/** { key, label, tone, help } for a dispute status. */
export const disputeStatusInfo = (status) => {
  const key = normalizeDisputeStatus(status);
  return { key, ...DISPUTE_WORDS[key] };
};

const ROLE_WORDS = Object.freeze({
  CLIENT: "Client",
  FREELANCER: "Expert",
  PROJECT_MANAGER: "Project manager",
  ADMIN: "Admin",
});

/** "Client", "Expert", "Project manager", "Admin", or "" when unknown. */
export const roleWord = (role) => ROLE_WORDS[upper(role)] || "";

const firstExpert = (project) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  const accepted = proposals.find((proposal) => upper(proposal?.status) === "ACCEPTED" && proposal?.freelancer);
  return (accepted || proposals.find((proposal) => proposal?.freelancer))?.freelancer || null;
};

/** One short line for a list row: the first line of the description, cut at about `max` characters. */
export const summarizeDispute = (description, max = 140) => {
  const firstLine = text(description).split(/\r?\n/).find((line) => line.trim()) || "";
  const line = firstLine.trim().replace(/\s+/g, " ");
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:]+$/, "")}…`;
};

/** A row the page can show, from a GET /disputes (or /disputes/:id) dispute. */
export const normalizeDispute = (raw, { viewerId } = {}) => {
  const project = raw?.project || null;
  const raisedBy = raw?.raisedBy || null;
  const expert = firstExpert(project);
  const raisedById = text(raisedBy?.id || raw?.raisedById);
  return {
    id: text(raw?.id),
    status: normalizeDisputeStatus(raw?.status),
    projectId: text(raw?.projectId || project?.id),
    projectTitle: text(project?.title) || "Untitled project",
    raisedByName: text(raisedBy?.fullName) || "Someone",
    raisedByRole: roleWord(raisedBy?.role),
    raisedByYou: Boolean(viewerId) && raisedById === text(viewerId),
    clientName: text(project?.owner?.fullName),
    expertName: text(expert?.fullName),
    managerName: text(raw?.manager?.fullName),
    description: text(raw?.description),
    summary: summarizeDispute(raw?.description),
    resolutionNotes: text(raw?.resolutionNotes),
    meetingDate: raw?.meetingDate || null,
    meetingLink: text(raw?.meetingLink),
    createdAt: raw?.createdAt || null,
    updatedAt: raw?.updatedAt || null,
  };
};

/** { OPEN: [...], IN_PROGRESS: [...], RESOLVED: [...] }, newest first in each. */
export const groupDisputesByStatus = (rows) => {
  const groups = { OPEN: [], IN_PROGRESS: [], RESOLVED: [] };
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    groups[normalizeDisputeStatus(row?.status)].push(row);
  });
  const newest = (left, right) =>
    (new Date(right?.createdAt).getTime() || 0) - (new Date(left?.createdAt).getTime() || 0);
  Object.values(groups).forEach((list) => list.sort(newest));
  return groups;
};

/**
 * The resolutionNotes to send when the PM writes a note. PATCH replaces the field, so earlier notes
 * (an admin's, or a "[System]" line) are kept and the new one goes under them with the day:
 * "[30 Dec 2026] Refund agreed for part 2."
 */
export const appendResolutionNote = (existing, note, now = Date.now()) => {
  const line = text(note);
  if (!line) return text(existing);
  const entry = `[${formatDateIST(now)}] ${line}`;
  const before = text(existing);
  return before ? `${before}\n\n${entry}` : entry;
};

/**
 * Which dispute to open from the URL: ?id= wins, else the newest dispute of ?projectId= that is
 * not sorted (or its newest sorted one). Returns the row or null.
 */
export const pickDisputeFromQuery = (rows, { id, projectId } = {}) => {
  const list = Array.isArray(rows) ? rows : [];
  const wantedId = text(id);
  if (wantedId) return list.find((row) => row.id === wantedId) || null;
  const wantedProject = text(projectId);
  if (!wantedProject) return null;
  const forProject = list
    .filter((row) => row.projectId === wantedProject)
    .sort((left, right) => (new Date(right.createdAt).getTime() || 0) - (new Date(left.createdAt).getTime() || 0));
  return forProject.find((row) => row.status !== "RESOLVED") || forProject[0] || null;
};
