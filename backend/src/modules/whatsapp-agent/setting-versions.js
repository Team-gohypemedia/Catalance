// Undo for admin settings that have no version history of their own: a copy of the value is saved
// before each change (table whatsapp_setting_versions, migration 20261229120000_add_whatsapp_admin_controls).
// Used for the Sales Bot price table (scope "price_table") and a service's questions
// (scope "service_questions:<serviceId>"). The newest KEEP copies per scope are kept.
//
// Saving a copy never throws: if it fails (for example the migration is not applied yet) the admin's
// change still goes through and the failure is logged. Listing and reading say plainly what is wrong.
//
//   saveSettingVersion({ scope, value, note?, userId? }) → Promise<id | null>
//   listSettingVersions(scope, { limit? })                → Promise<[{ id, scope, note, createdById, createdAt }]>
//   getSettingVersion(id)                                 → Promise<{ id, scope, value, note, createdById, createdAt } | null>
//   createSettingVersionStore({ prisma, keep?, logger? }) → { save, list, get }   (tests inject a fake prisma)

export const KEEP_VERSIONS = 30;

const unavailable = () =>
  new Error("Version history is not set up on this server yet: apply the migration 20261229120000_add_whatsapp_admin_controls (npx prisma migrate deploy).");

const cleanScope = (scope) => String(scope ?? "").trim().slice(0, 120);

export const createSettingVersionStore = ({ prisma, keep = KEEP_VERSIONS, logger = console } = {}) => {
  const table = () => {
    if (!prisma?.whatsAppSettingVersion) throw unavailable();
    return prisma.whatsAppSettingVersion;
  };

  const save = async ({ scope, value, note = null, userId = null } = {}) => {
    const name = cleanScope(scope);
    if (!name || value === undefined) return null;
    try {
      const row = await table().create({
        data: { scope: name, value: value ?? null, note: note ? String(note).slice(0, 200) : null, createdById: userId ? String(userId) : null },
        select: { id: true },
      });
      const old = await table().findMany({ where: { scope: name }, orderBy: { createdAt: "desc" }, skip: keep, select: { id: true } });
      if (old.length) await table().deleteMany({ where: { id: { in: old.map((entry) => entry.id) } } });
      return row.id;
    } catch (error) {
      logger?.warn?.(`[setting-versions] could not save a copy of "${name}": ${error?.message || error}`);
      return null;
    }
  };

  const list = async (scope, { limit = 20 } = {}) =>
    table().findMany({
      where: { scope: cleanScope(scope) },
      orderBy: { createdAt: "desc" },
      take: Math.max(1, Math.min(Number(limit) || 20, keep)),
      select: { id: true, scope: true, note: true, createdById: true, createdAt: true },
    });

  const get = async (id) => (id ? table().findUnique({ where: { id: String(id) } }) : null);

  return { save, list, get };
};

let shared = null;
const getStore = async () => {
  if (!shared) {
    const { prisma } = await import("../../lib/prisma.js");
    shared = createSettingVersionStore({ prisma });
  }
  return shared;
};

export const saveSettingVersion = async (entry) => {
  try {
    return await (await getStore()).save(entry);
  } catch {
    return null;
  }
};
export const listSettingVersions = async (scope, options) => (await getStore()).list(scope, options);
export const getSettingVersion = async (id) => (await getStore()).get(id);
