// Admin API for "Project manager per service" and "Max active projects per manager" (round 4, C2).
// Mounted at /api/admin/pm-settings behind requireAuth + requireAdmin (admin.routes.js).
// Screen: Admin → Project Managers → "Per service & capacity" card (AdminPmServiceSettingsCard.jsx).
//
//   GET  /                        → { data: { capacity, perService, services, managers } }
//        capacity:   { limit: number | null, defaultLimit, isDefault, updatedAt, history: [{ id, value, summary, note, createdByName, createdAt }] }
//        perService: { map: { [serviceId]: pmId }, isDefault, updatedAt, history }
//        services:   [{ id, name, slug, active }]   (Admin → Services)
//        managers:   [{ id, name, avatar, status, runningProjects, atCapacity }]   (PROJECT_MANAGER accounts)
//   PUT  /capacity                { limit: number | null | "", note? }   (blank / null / 0 = no limit) → same shape
//   POST /capacity/restore        { versionId }                         → same shape
//   PUT  /per-service             { map: { [serviceId]: pmId | "" }, note? } → same shape
//   POST /per-service/restore     { versionId }                         → same shape

import { Router } from "express";
import {
  ACTIVE_PROJECT_EXCLUDED_STATUSES,
  DEFAULT_MAX_ACTIVE_PROJECTS,
  PmSettingError,
  getPmCapacityStore,
  isCountAtCapacity,
} from "../modules/projects/pm-capacity.js";
import { cleanPmPerServiceMap, getPmPerServiceStore } from "../modules/projects/pm-per-service.js";

const PM_ROLE = "PROJECT_MANAGER";

export const createAdminPmSettingsRouter = ({
  getCapacityStore = getPmCapacityStore,
  getPerServiceStore = getPmPerServiceStore,
  getPrisma = async () => (await import("../lib/prisma.js")).prisma,
} = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const loadCatalog = async () => {
    const db = await getPrisma();
    const [services, managers, running] = await Promise.all([
      db.service.findMany({ select: { id: true, name: true, slug: true, active: true }, orderBy: { name: "asc" } }),
      db.user.findMany({
        where: { role: PM_ROLE },
        select: { id: true, fullName: true, avatar: true, status: true },
        orderBy: { fullName: "asc" },
        take: 500,
      }),
      db.project.groupBy
        ? db.project.groupBy({
            by: ["managerId"],
            where: { managerId: { not: null }, status: { notIn: [...ACTIVE_PROJECT_EXCLUDED_STATUSES] } },
            _count: { _all: true },
          })
        : [],
    ]);
    const counts = new Map((running || []).map((row) => [String(row.managerId), Number(row?._count?._all || 0)]));
    return { services: services || [], managers: managers || [], counts };
  };

  const respond = async (res) => {
    const capacityStore = getCapacityStore();
    const perServiceStore = getPerServiceStore();
    const [capacity, capacityHistory, perService, perServiceHistory, catalog] = await Promise.all([
      capacityStore.get(),
      capacityStore.history({ limit: 20 }).catch(() => []),
      perServiceStore.get(),
      perServiceStore.history({ limit: 20 }).catch(() => []),
      loadCatalog(),
    ]);
    const limit = capacity.value;
    res.json({
      data: {
        capacity: { limit, defaultLimit: DEFAULT_MAX_ACTIVE_PROJECTS, isDefault: capacity.isDefault, updatedAt: capacity.updatedAt, history: capacityHistory },
        perService: { map: perService.value || {}, isDefault: perService.isDefault, updatedAt: perService.updatedAt, history: perServiceHistory },
        services: catalog.services.map((service) => ({ id: service.id, name: service.name, slug: service.slug, active: service.active !== false })),
        managers: catalog.managers.map((manager) => {
          const runningProjects = catalog.counts.get(String(manager.id)) || 0;
          return {
            id: manager.id,
            name: manager.fullName || "Project manager",
            avatar: manager.avatar || null,
            status: manager.status,
            runningProjects,
            atCapacity: isCountAtCapacity(runningProjects, limit),
          };
        }),
      },
    });
  };

  const handle = (work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      if (error instanceof PmSettingError) return res.status(error.statusCode || 400).json({ message: error.message });
      console.error("[admin-pm-settings]", error?.message || error);
      return res.status(500).json({ message: "Could not load or save the project manager settings. Please try again." });
    }
  };

  /** Only PROJECT_MANAGER accounts and Admin → Services ids may be saved. */
  const checkMap = async (input) => {
    if (input !== undefined && input !== null && (typeof input !== "object" || Array.isArray(input))) {
      throw new PmSettingError("Send the mapping as { serviceId: projectManagerId }.");
    }
    const map = cleanPmPerServiceMap(input || {});
    const serviceIds = Object.keys(map);
    if (!serviceIds.length) return map;
    const db = await getPrisma();
    const [services, managers] = await Promise.all([
      db.service.findMany({ where: { id: { in: serviceIds } }, select: { id: true } }),
      db.user.findMany({ where: { id: { in: [...new Set(Object.values(map))] }, role: PM_ROLE }, select: { id: true, status: true } }),
    ]);
    const knownServices = new Set(services.map((row) => String(row.id)));
    const knownManagers = new Set(managers.map((row) => String(row.id)));
    for (const [serviceId, pmId] of Object.entries(map)) {
      if (!knownServices.has(serviceId)) throw new PmSettingError("One of the services no longer exists. Refresh and try again.");
      if (!knownManagers.has(pmId)) throw new PmSettingError("Choose a project manager account for each service (or leave it on Automatic).");
    }
    return map;
  };

  router.get("/", handle(async (_req, res) => respond(res)));

  router.put(
    "/capacity",
    handle(async (req, res) => {
      await getCapacityStore().set(req.body?.limit ?? null, { userId: userIdOf(req), note: req.body?.note });
      await respond(res);
    }),
  );

  router.post(
    "/capacity/restore",
    handle(async (req, res) => {
      await getCapacityStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await respond(res);
    }),
  );

  router.put(
    "/per-service",
    handle(async (req, res) => {
      const map = await checkMap(req.body?.map);
      await getPerServiceStore().set({ map }, { userId: userIdOf(req), note: req.body?.note });
      await respond(res);
    }),
  );

  router.post(
    "/per-service/restore",
    handle(async (req, res) => {
      await getPerServiceStore().restore(req.body?.versionId, { userId: userIdOf(req) });
      await respond(res);
    }),
  );

  return router;
};

export const adminPmSettingsRouter = createAdminPmSettingsRouter();
