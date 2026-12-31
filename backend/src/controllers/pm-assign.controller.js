// HTTP side of "Assign human PM" (PM dashboard checklist). Rules and side effects: modules/projects/pm-handover.js.
// Mounted on /api/pm (requireAuth + requirePm: PROJECT_MANAGER or ADMIN).
//   GET  /api/pm/managers
//        { data: [{ id, name, runningProjects, waitingDecisions, capacity, atCapacity, isYou }] }
//   POST /api/pm/projects/:id/assign-pm { pmId, reason, force? }   (force: ADMIN only)
//        { data: { projectId, manager: { id, name }, mode: "HUMAN" }, history: Entry, notified: { newPm, client, expert }, message }
//   POST /api/pm/projects/:id/give-back-to-ai { note? }
//        { data: { projectId, mode: "AI" }, history: Entry, message }
//   GET  /api/pm/projects/:id/manager-history
//        { data: [Entry] }, newest first
// Entry: { at, kind: "ASSIGNED" | "TAKEN_OVER" | "HANDED_BACK" | "AUTO_REASSIGNED", from, to, by, reason }
//        (from / to / by: { id, name } or null; to = null on HANDED_BACK means the AI).

import { asyncHandler } from "../utils/async-handler.js";
import { getPmHandover } from "../modules/projects/pm-handover.js";

const actorIdOf = (req) => req.user?.id || req.user?.sub || null;
const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});

/** Handlers over a handover service (tests pass a fake; the routes use the real one). */
export const createPmAssignHandlers = (getService = getPmHandover) => ({
  listPmManagers: asyncHandler(async (req, res) => {
    const data = await getService().listManagers({ actorId: actorIdOf(req) });
    res.json({ data });
  }),

  assignProjectPm: asyncHandler(async (req, res) => {
    const body = bodyOf(req);
    const result = await getService().assignPm({
      projectId: req.params?.id,
      actorId: actorIdOf(req),
      pmId: body.pmId,
      reason: body.reason,
      force: body.force,
    });
    res.json({ data: result.data, history: result.history, notified: result.notified, message: result.message });
  }),

  giveProjectBackToAi: asyncHandler(async (req, res) => {
    const result = await getService().giveBackToAi({
      projectId: req.params?.id,
      actorId: actorIdOf(req),
      note: bodyOf(req).note,
    });
    res.json({ data: result.data, history: result.history, message: result.message });
  }),

  getProjectManagerHistory: asyncHandler(async (req, res) => {
    const data = await getService().managerHistory({ projectId: req.params?.id, actorId: actorIdOf(req) });
    res.json({ data });
  }),
});

export const { listPmManagers, assignProjectPm, giveProjectBackToAi, getProjectManagerHistory } = createPmAssignHandlers();
