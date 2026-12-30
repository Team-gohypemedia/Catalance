// Price rows ↔ the services of Admin → Services (admin control "Link each service to its price rows").
//
// A price-table row (Admin → Sales Bot → Price table) names the service it is for by that service's id
// (`row.serviceId` = Service.id), so renaming a service or changing its slug never breaks its prices,
// and a new service gets prices without any code. `row.service` stays: it is the row's price group, the
// code the Sales Bot's own matching rules use ("website", "app", "seo"...; a new service's slug).
// A row saved before this control has no serviceId: it is linked by that old code (constants.js
// priceService → platformKey → the service with that slug) until the admin picks its service and saves.
//
//   loadServiceRecords({ prisma, force })     → [{ id, slug, name, active }] (30 s cache; [] when unreadable)
//   linkPriceTable(table, services)           → the table, each row with serviceSlug + linkedBy ("id" | "code" |
//                                               "missing" | null), linked: true (the table as it is without services)
//   loadLinkedPriceTable({ getTable, prisma })→ the admin's table, linked (never throws)
//   describePriceLinks(table, services)       → for the admin: services with their row counts, each row's link,
//                                               and the active services without any row (the warning)
//   prepareRowsForSave(value, services)       → { value, errors }: every row with a serviceId gets its price
//                                               group; an unknown serviceId is an error
//
// Pure apart from loadServiceRecords / loadLinkedPriceTable (Prisma, lazily).

import { ALL_SERVICES } from "./sales/constants.js";

const CACHE_MS = 30_000;
const CODE_RE = /^[a-z0-9_]{1,60}$/;
let cache = { at: 0, list: null, pending: null };

const rowsOf = (table) => (Array.isArray(table) ? table : Array.isArray(table?.rows) ? table.rows : []);
const clean = (value) => String(value ?? "").trim();

/** Admin → Services as plain records. Never throws: [] when the table can't be read. */
export const loadServiceRecords = async ({ prisma = null, force = false, now = Date.now } = {}) => {
  if (!force && cache.list && now() - cache.at < CACHE_MS) return cache.list;
  if (cache.pending) return cache.pending;
  cache.pending = (async () => {
    try {
      const client = prisma || (await import("../../lib/prisma.js")).prisma;
      const list = await client.service.findMany({ select: { id: true, slug: true, name: true, active: true }, orderBy: { name: "asc" } });
      const records = (list || [])
        .map((service) => ({ id: clean(service.id), slug: clean(service.slug), name: clean(service.name) || clean(service.slug), active: service.active !== false }))
        .filter((service) => service.id && service.slug);
      cache = { at: now(), list: records, pending: null };
      return records;
    } catch {
      cache = { ...cache, pending: null };
      return cache.list || [];
    }
  })();
  return cache.pending;
};

/** Forget the cached services (tests; after a service is created or renamed it refreshes within 30 s anyway). */
export const clearServiceRecordsCache = () => {
  cache = { at: 0, list: null, pending: null };
};

// ------------------------------------------------------------------ the old codes
/** Old price code ("app") → the website slugs it stood for (["app_development"]); "store"/"fix" → website_uiux. */
export const legacySlugsForCode = (code) => {
  const value = clean(code).toLowerCase();
  if (!value) return [];
  return [...new Set(ALL_SERVICES.filter((service) => service.priceService === value && service.platformKey).map((service) => service.platformKey))];
};

/** A service slug the old code list knows ("website_uiux") → its main price code ("website"); else null. */
export const legacyCodeForSlug = (slug) => {
  const value = clean(slug);
  return (value && ALL_SERVICES.find((service) => service.platformKey === value && service.priceService)?.priceService) || null;
};

/** A price group for a service without one: its slug, lowercased, letters, digits and _ only. */
export const codeFromSlug = (slug) => {
  const code = clean(slug)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return code || "service";
};

/**
 * The service an unlinked row was meant for by its old code: an active service first. When the old
 * code's service is switched off (App Development replaced by Mobile App Development), the row goes
 * with the rows of the same code the team already moved to an active service; else the switched-off
 * service (the bot then never offers it, and the admin says so), or null.
 */
const serviceByOldCode = (code, services, rows = []) => {
  const slugs = legacySlugsForCode(code);
  const value = clean(code).toLowerCase();
  const matches = services.filter((service) => slugs.includes(service.slug) || service.slug.toLowerCase() === value);
  const active = matches.find((service) => service.active);
  if (active) return active;
  if (value) {
    for (const row of rows) {
      if (clean(row?.service).toLowerCase() !== value || !clean(row?.serviceId)) continue;
      const moved = services.find((service) => service.id === clean(row.serviceId));
      if (moved?.active) return moved;
    }
  }
  return matches[0] || null;
};

/** How one row is linked: { service, linkedBy } (service null when the row has none). rows: the whole table. */
export const linkOfRow = (row, services = [], rows = []) => {
  const id = clean(row?.serviceId);
  if (id) {
    const service = services.find((entry) => entry.id === id) || null;
    return { service, linkedBy: service ? "id" : "missing" };
  }
  const service = serviceByOldCode(row?.service, services, rows);
  return { service, linkedBy: service ? "code" : null };
};

/**
 * The table with every row's service slug (`serviceSlug`, null when the row is linked to nothing) and
 * `linked: true`, so the bot finds a service's rows by the service itself. Without services (the list
 * could not be read) the table is returned as it is and the bot uses the old codes.
 */
export const linkPriceTable = (table, services = []) => {
  if (!table || !Array.isArray(services) || !services.length) return table;
  const all = rowsOf(table);
  const rows = all.map((row) => {
    if (!row || typeof row !== "object") return row;
    const { service, linkedBy } = linkOfRow(row, services, all);
    return { ...row, serviceSlug: service?.slug || null, linkedBy };
  });
  return Array.isArray(table) ? { rows, linked: true } : { ...table, rows, linked: true };
};

/** The admin's price table, linked to Admin → Services. Never throws (the table unlinked, or null). */
export const loadLinkedPriceTable = async ({ getTable = null, prisma = null } = {}) => {
  let table = null;
  try {
    table = getTable ? await getTable() : await (await import("./sales/settings.js")).getSettingsStore().get("price_table");
  } catch {
    return null;
  }
  try {
    return linkPriceTable(table, await loadServiceRecords({ prisma }));
  } catch {
    return table;
  }
};

/**
 * For the admin's price table: every service of Admin → Services with how many rows it has, each row's
 * link (by id, by its old code, to a deleted service, or none) and the active services with no row,
 * which the bot can't price ("Budget: To be discussed", no payment link).
 */
export const describePriceLinks = (table, services = []) => {
  const list = Array.isArray(services) ? services : [];
  const counts = new Map(list.map((service) => [service.id, 0]));
  const rows = {};
  const all = rowsOf(table);
  for (const row of all) {
    if (!row?.id) continue;
    const { service, linkedBy } = linkOfRow(row, list, all);
    rows[row.id] = { serviceId: service?.id || clean(row.serviceId) || null, linkedBy };
    if (service) counts.set(service.id, (counts.get(service.id) || 0) + 1);
  }
  const withCounts = list.map((service) => ({ ...service, rows: counts.get(service.id) || 0 }));
  return {
    available: list.length > 0,
    services: withCounts,
    rows,
    missing: withCounts.filter((service) => service.active && !service.rows).map(({ id, slug, name }) => ({ id, slug, name })),
    unlinked: Object.entries(rows)
      .filter(([, link]) => link.linkedBy !== "id")
      .map(([rowId, link]) => ({ rowId, suggestedServiceId: link.linkedBy === "code" ? link.serviceId : null, linkedBy: link.linkedBy })),
  };
};

/**
 * Before a price table is saved: a row with a serviceId gets its price group (`service`) when it has
 * none (the group of the service's other rows, else the old code of the service's slug, else the slug),
 * and a serviceId that is not in Admin → Services is an error. Rows without a serviceId are kept as they
 * are (linked by their old code). Without services (unreadable) only rows that need a group fail.
 */
export const prepareRowsForSave = (value, services = []) => {
  const errors = [];
  if (!value || typeof value !== "object" || !Array.isArray(value.rows)) return { value, errors };
  const list = Array.isArray(services) ? services : [];
  const byId = new Map(list.map((service) => [service.id, service]));
  const groupOf = (serviceId, rows) =>
    rows.find((row) => clean(row?.serviceId) === serviceId && CODE_RE.test(clean(row?.service)))?.service || null;
  const rows = value.rows.map((row) => (row && typeof row === "object" ? { ...row } : row));
  rows.forEach((row, index) => {
    if (!row || typeof row !== "object") return;
    // Never stored: the bot's own link fields come back on every read.
    delete row.serviceSlug;
    delete row.linkedBy;
    const serviceId = clean(row.serviceId);
    if (!serviceId) {
      delete row.serviceId;
      return;
    }
    row.serviceId = serviceId;
    const service = byId.get(serviceId);
    if (list.length && !service) {
      errors.push({ path: `rows.${index}.serviceId`, message: `Row "${row.id || index + 1}": its service is no longer in Admin → Services. Pick another service.` });
      return;
    }
    if (CODE_RE.test(clean(row.service))) return;
    if (!service) {
      errors.push({ path: `rows.${index}.service`, message: "The services could not be read. Try saving again in a moment." });
      return;
    }
    row.service = groupOf(serviceId, rows) || legacyCodeForSlug(service.slug) || codeFromSlug(service.slug);
  });
  return { value: { ...value, rows }, errors };
};
