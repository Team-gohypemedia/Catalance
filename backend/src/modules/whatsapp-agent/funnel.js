// The WhatsApp funnel: one row per step a chat reaches on its way to a paid project
// (table whatsapp_funnel_events, migration 20261229120000_add_whatsapp_admin_controls). Both engines
// call recordFunnelStep; Admin → WhatsApp → Funnel reads the rows.
//
// Recording never throws and never holds up a chat: a failure (for example the migration is not
// applied yet) is logged once in a while and dropped. Store no personal details in `data`: no names,
// emails, messages or other phone numbers; the phone column is enough to count people.
//
//   recordFunnelStep({ phone, engine, step, service?, data? }) → Promise<boolean>
//   listFunnelEvents({ from?, to?, engine?, service? })        → Promise<[{ phone, engine, step, service, createdAt }]>
//   createFunnelStore({ prisma, now?, logger? })               → { record, list }   (tests inject a fake prisma)

import { toStoredPhone } from "./stored-phone.js";

export const FUNNEL_STEPS = Object.freeze([
  "started", // a number started a project chat (Start a project, an ad, or a new project)
  "service_picked", // the service is known
  "price_shown", // a price range was shown
  "proposal_made", // the proposal card with the two options was sent
  "option_picked", // the client picked an option (the payment step starts)
  "paid", // the 20% advance was paid
  "talk_to_human", // the client asked for a person
]);

export const FUNNEL_ENGINES = Object.freeze(["bot_control", "sales_bot"]);

const MAX_ROWS = 50000;
const unavailable = () =>
  new Error("The funnel report is not set up on this server yet: apply the migration 20261229120000_add_whatsapp_admin_controls (npx prisma migrate deploy).");

const cleanData = (data) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out = {};
  for (const [key, value] of Object.entries(data).slice(0, 10)) {
    if (["string", "number", "boolean"].includes(typeof value)) out[String(key).slice(0, 40)] = typeof value === "string" ? value.slice(0, 120) : value;
  }
  return out;
};

export const createFunnelStore = ({ prisma, now = () => new Date(), logger = console } = {}) => {
  let lastWarning = 0;
  const table = () => {
    if (!prisma?.whatsAppFunnelEvent) throw unavailable();
    return prisma.whatsAppFunnelEvent;
  };

  const record = async ({ phone, engine, step, service = null, data = {} } = {}) => {
    const stored = toStoredPhone(phone);
    if (!stored || !FUNNEL_STEPS.includes(step)) return false;
    try {
      await table().create({
        data: {
          phone: stored,
          engine: FUNNEL_ENGINES.includes(engine) ? engine : "bot_control",
          step,
          service: service ? String(service).trim().slice(0, 60) || null : null,
          data: cleanData(data),
          createdAt: now(),
        },
      });
      return true;
    } catch (error) {
      const at = Date.now();
      if (at - lastWarning > 60000) {
        lastWarning = at;
        logger?.warn?.(`[whatsapp-funnel] could not record "${step}": ${error?.message || error}`);
      }
      return false;
    }
  };

  const list = async ({ from = null, to = null, engine = null, service = null } = {}) => {
    const createdAt = {};
    if (from) createdAt.gte = new Date(from);
    if (to) createdAt.lt = new Date(to);
    const where = {};
    if (Object.keys(createdAt).length) where.createdAt = createdAt;
    if (engine && FUNNEL_ENGINES.includes(engine)) where.engine = engine;
    if (service) where.service = String(service);
    return table().findMany({
      where,
      select: { phone: true, engine: true, step: true, service: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: MAX_ROWS,
    });
  };

  return { record, list };
};

let shared = null;
const getFunnelStore = async () => {
  if (!shared) {
    const { prisma } = await import("../../lib/prisma.js");
    shared = createFunnelStore({ prisma });
  }
  return shared;
};

/** Records one funnel step. Never throws; resolves false when nothing was stored. */
export const recordFunnelStep = async (event) => {
  try {
    return await (await getFunnelStore()).record(event);
  } catch {
    return false;
  }
};

/** The raw rows for the report (throws a plain sentence when the table is missing). */
export const listFunnelEvents = async (filters) => (await getFunnelStore()).list(filters);
