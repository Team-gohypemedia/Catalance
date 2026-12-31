// Decision routes of the AI project manager (WS-C), registered by router.js (staff only; a project
// manager sees and acts on their own projects, admins on all):
//   GET  /decision-actions              the buttons of each kind of decision, with previews of the texts
//   GET  /decisions?status=OPEN         the problems queue: decisions with project, owner (the project
//                                       manager), age and the buttons this decision offers
//   GET  /workload                      per project manager: live AI projects and open decisions
//   POST /escalations/bulk-resolve      { ids: [id], note? } closes many at once
//   POST /escalations/:id/action        { action, date?, text?, note?, tellClient?, close? }
// See decisions.js for what each button does.

import { z } from "zod";
import { AppError } from "../../utils/app-error.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { ESCALATION_STATUS, PROJECT_STATUS } from "./constants.js";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ROWS = 500;

const parse = (schema, body) => {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw new AppError("Please check the details you sent.", 400, result.error.flatten());
  return result.data;
};

const actionSchema = z
  .object({
    action: z.string().trim().regex(/^[a-z_]{2,40}$/),
    date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    text: z.string().max(4000).optional(),
    note: z.string().max(2000).optional(),
    tellClient: z.boolean().optional(),
    close: z.boolean().optional(),
  })
  .strict();

const bulkSchema = z
  .object({
    ids: z.array(z.string().regex(ID_PATTERN)).min(1).max(MAX_ROWS),
    note: z.string().trim().max(2000).optional(),
  })
  .strict();

const ownerOf = (aiProject) => aiProject?.project?.managerId || aiProject?.humanPmId || null;
const timeOf = (value) => (value ? new Date(value).getTime() : null);

/**
 * @param {import("express").Router} router
 * @param {object} helpers from createAiPmRouter: db, loadActor, requireStaff, visibleWhere, canSeeAiProject,
 *   loadScopedRow, aiProjectAccessSelect, send, callEngine
 */
export const registerDecisionRoutes = (router, helpers) => {
  const { db, loadActor, requireStaff, visibleWhere, canSeeAiProject, loadScopedRow, aiProjectAccessSelect, send, callEngine } = helpers;

  /** The engine's button catalog, or null when the engine is older (the page then shows Close only). */
  const catalogOrNull = async () => {
    try {
      return await callEngine("decisionActions");
    } catch {
      return null;
    }
  };

  const namesOf = async (client, ids) => {
    const list = [...new Set(ids.filter(Boolean))];
    if (!list.length) return new Map();
    const users = await client.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
    return new Map((users || []).map((user) => [user.id, user.fullName || null]));
  };

  router.get(
    "/decision-actions",
    requireStaff,
    asyncHandler(async (_req, res) => send(res, await callEngine("decisionActions")))
  );

  router.get(
    "/decisions",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const rawStatus = String(req.query.status || ESCALATION_STATUS.OPEN).toUpperCase();
      const statusFilter = rawStatus === "ALL" ? {} : Object.values(ESCALATION_STATUS).includes(rawStatus) ? { status: rawStatus } : null;
      if (!statusFilter) throw new AppError("Invalid status", 400);
      const client = await db();
      const rows = await client.aiPmEscalation.findMany({
        where: { ...statusFilter, aiProject: visibleWhere(actor) },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS,
        select: {
          id: true,
          aiProjectId: true,
          type: true,
          title: true,
          whatHappened: true,
          triedSoFar: true,
          decisionNeeded: true,
          relatedTaskId: true,
          relatedPhaseId: true,
          status: true,
          pmDecision: true,
          pmInstruction: true,
          resolvedAt: true,
          createdAt: true,
          aiProject: { select: { projectId: true, humanPmId: true, status: true, takeoverById: true, project: { select: { title: true, managerId: true } } } },
        },
      });
      const names = await namesOf(client, (rows || []).map((row) => ownerOf(row.aiProject)));
      const catalog = await catalogOrNull();
      const now = Date.now();
      return send(
        res,
        (rows || []).map(({ aiProject, ...row }) => {
          const ownerId = ownerOf(aiProject);
          const created = timeOf(row.createdAt);
          return {
            ...row,
            projectId: aiProject?.projectId || null,
            projectTitle: aiProject?.project?.title || null,
            ownerId,
            ownerName: ownerId ? names.get(ownerId) || null : null,
            takenOver: Boolean(aiProject?.takeoverById), // the home panel shows Take over or Hand back
            ageHours: created ? Math.max(0, Math.floor((now - created) / 3600000)) : null,
            actions: catalog?.byType?.[row.type] || catalog?.fallback || ["close"],
          };
        })
      );
    })
  );

  router.get(
    "/workload",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const where = visibleWhere(actor);
      const [projects, open] = await Promise.all([
        client.aiPmProject.findMany({ where, select: { id: true, status: true, humanPmId: true, project: { select: { managerId: true } } } }),
        client.aiPmEscalation.findMany({
          where: { status: ESCALATION_STATUS.OPEN, aiProject: where },
          select: { id: true, aiProjectId: true, type: true, createdAt: true },
        }),
      ]);
      const ownerByProject = new Map((projects || []).map((row) => [row.id, ownerOf(row)]));
      const people = new Map();
      const entry = (pmId) => {
        const key = pmId || "";
        if (!people.has(key)) people.set(key, { pmId: pmId || null, name: null, liveProjects: 0, projects: 0, openDecisions: 0, oldestOpenAt: null, byType: {} });
        return people.get(key);
      };
      if (actor.isAdmin) {
        const pms = await client.user.findMany({ where: { role: "PROJECT_MANAGER" }, select: { id: true, fullName: true, status: true } });
        for (const pm of pms || []) if (String(pm.status || "ACTIVE").toUpperCase() === "ACTIVE") entry(pm.id);
      } else {
        entry(actor.id);
      }
      for (const row of projects || []) {
        const item = entry(ownerByProject.get(row.id));
        item.projects += 1;
        if (row.status === PROJECT_STATUS.ACTIVE) item.liveProjects += 1;
      }
      for (const row of open || []) {
        const item = entry(ownerByProject.get(row.aiProjectId));
        item.openDecisions += 1;
        item.byType[row.type] = (item.byType[row.type] || 0) + 1;
        if (!item.oldestOpenAt || timeOf(row.createdAt) < timeOf(item.oldestOpenAt)) item.oldestOpenAt = row.createdAt;
      }
      let list = [...people.values()];
      if (!actor.isAdmin) list = list.filter((item) => item.pmId === actor.id);
      const names = await namesOf(client, list.map((item) => item.pmId));
      for (const item of list) item.name = item.pmId ? names.get(item.pmId) || "Project manager" : "No project manager";
      list.sort((a, b) => (a.pmId ? 0 : 1) - (b.pmId ? 0 : 1) || b.openDecisions - a.openDecisions || b.liveProjects - a.liveProjects || String(a.name).localeCompare(String(b.name)));
      return send(res, list);
    })
  );

  router.post(
    "/escalations/bulk-resolve",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const body = parse(bulkSchema, req.body);
      const ids = [...new Set(body.ids)];
      const client = await db();
      const rows = await client.aiPmEscalation.findMany({
        where: { id: { in: ids } },
        select: { id: true, aiProjectId: true, aiProject: { select: aiProjectAccessSelect } },
      });
      const visible = new Set((rows || []).filter((row) => canSeeAiProject(actor, row.aiProject)).map((row) => row.id));
      const result = (await callEngine("bulkResolveEscalations", [...visible], { note: body.note || null, userId: actor.id })) || {};
      const skipped = [...(result.skipped || []), ...ids.filter((id) => !visible.has(id)).map((id) => ({ id, reason: "not_found" }))];
      return send(res, { closed: result.closed || [], skipped });
    })
  );

  router.post(
    "/escalations/:id/action",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmEscalation", "id", "escalation", { status: true });
      const body = parse(actionSchema, req.body);
      if (row.status !== ESCALATION_STATUS.OPEN) throw new AppError("This decision is already closed.", 409);
      const result = await callEngine("escalationAction", row.id, body, { userId: actor.id, isAdmin: actor.isAdmin });
      return send(res, result ?? { ok: true });
    })
  );
};
