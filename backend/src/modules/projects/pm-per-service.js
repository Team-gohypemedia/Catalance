// "Project manager per service" (round 4, C2): each Admin → Services service can have one project
// manager account. When a project gets its PM at the start (first payment: website, WhatsApp Sales Bot),
// the mapped PM wins when they are active, eligible and under "Max active projects per manager"
// (pm-capacity.js); otherwise today's rules (budget band, fewest projects) choose. The PM can still be
// changed per project (Admin → Projects → project → Project Manager card).
//
// Admin: Admin → Project Managers → "Per service & capacity" card (Save, History, Restore).
// Stored in whatsapp_bot_settings (key "pm_per_service", value { map: { [serviceId]: pmUserId } }); every
// save keeps a copy in whatsapp_setting_versions (same scope).
//
//   readPmPerServiceMap(db)                    → Promise<{ [serviceId]: pmId }>   (never throws, 30 s cache)
//   serviceIdForProject(services, project)     → serviceId | null                  (pure)
//   findMappedManagerId(db, project)           → Promise<{ serviceId, managerId } | null>  (never throws)
//   createPmPerServiceStore({ prisma | getPrisma }) / getPmPerServiceStore()        (admin)

import { canonicalServiceKey } from "../../lib/service-aliases.js";
import { PmSettingError, createKeyedSettingStore } from "./pm-capacity.js";

export const PM_PER_SERVICE_KEY = "pm_per_service";
const CACHE_MS = 30_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ENTRIES = 300;

const caches = new WeakMap();

/** { serviceId: pmId } with only well-formed ids (blank pm = no mapping). */
export const cleanPmPerServiceMap = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [serviceId, pmId] of Object.entries(source).slice(0, MAX_ENTRIES)) {
    const s = String(serviceId ?? "").trim();
    const p = String(pmId ?? "").trim();
    if (ID_RE.test(s) && ID_RE.test(p)) out[s] = p;
  }
  return out;
};

const mapFromRow = (value) => cleanPmPerServiceMap(value && typeof value === "object" ? value.map : null);

/** The stored mapping. Never throws (a read failure keeps the last known map, or none). */
export async function readPmPerServiceMap(db, { fresh = false } = {}) {
  if (!db || typeof db !== "object") return {};
  const cached = caches.get(db);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.map;
  let map = cached ? cached.map : {};
  if (typeof db?.whatsAppBotSetting?.findUnique === "function") {
    try {
      const row = await db.whatsAppBotSetting.findUnique({ where: { key: PM_PER_SERVICE_KEY } });
      map = mapFromRow(row?.value);
    } catch {
      // keep the last known map
    }
  }
  caches.set(db, { at: Date.now(), map });
  return map;
}

export const clearPmPerServiceCache = (db = null) => {
  if (db && typeof db === "object") caches.delete(db);
};

/**
 * The Admin → Services service of a project: its serviceKey or serviceType equals a service's id, or names
 * the same service as its slug or name (alias groups: "seo" = "seo-gmb" = "SEO / GMB"). null when none.
 */
export const serviceIdForProject = (services = [], project = {}) => {
  const list = Array.isArray(services) ? services.filter((service) => service?.id) : [];
  if (!list.length) return null;
  const values = [project?.serviceId, project?.serviceKey, project?.serviceType].map((value) => String(value ?? "").trim()).filter(Boolean);
  if (!values.length) return null;
  for (const value of values) {
    const byId = list.find((service) => String(service.id) === value);
    if (byId) return String(byId.id);
  }
  for (const value of values) {
    const key = canonicalServiceKey(value);
    if (!key) continue;
    const bySlug = list.find((service) => canonicalServiceKey(service.slug) === key);
    if (bySlug) return String(bySlug.id);
    const byName = list.find((service) => canonicalServiceKey(service.name) === key);
    if (byName) return String(byName.id);
  }
  return null;
};

/** The mapped PM for this project's service, or null (no mapping, or the service is unknown). */
export async function findMappedManagerId(db, project = {}) {
  const map = await readPmPerServiceMap(db);
  if (!Object.keys(map).length || typeof db?.service?.findMany !== "function") return null;
  try {
    const services = await db.service.findMany({ where: { id: { in: Object.keys(map) } }, select: { id: true, slug: true, name: true, active: true } });
    const serviceId = serviceIdForProject(services, project);
    return serviceId && map[serviceId] ? { serviceId, managerId: map[serviceId] } : null;
  } catch {
    return null;
  }
}

/** The admin store (value { map }). Unknown ids are dropped; the route checks the PMs and services. */
export const createPmPerServiceStore = ({ prisma = null, getPrisma = null } = {}) =>
  createKeyedSettingStore({
    key: PM_PER_SERVICE_KEY,
    prisma,
    getPrisma,
    read: (value) => (value === undefined ? {} : mapFromRow(value)),
    write: (input) => {
      const raw = input && typeof input === "object" && !Array.isArray(input) && "map" in input ? input.map : input;
      if (raw !== null && raw !== undefined && (typeof raw !== "object" || Array.isArray(raw))) {
        throw new PmSettingError("Send the mapping as { serviceId: projectManagerId }.");
      }
      return { map: cleanPmPerServiceMap(raw) };
    },
    label: (map) => {
      const count = Object.keys(map || {}).length;
      return count ? `${count} service${count === 1 ? "" : "s"} mapped` : "No service mapped";
    },
    onChange: (db) => clearPmPerServiceCache(db),
  });

let store = null;
export const getPmPerServiceStore = () => {
  if (!store) store = createPmPerServiceStore({ getPrisma: async () => (await import("../../lib/prisma.js")).prisma });
  return store;
};
