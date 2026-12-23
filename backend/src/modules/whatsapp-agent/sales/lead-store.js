// Storage of WhatsApp sales leads (tables whatsapp_leads, whatsapp_lead_events).
// Two implementations with the same interface: Prisma (production) and memory (tests, no DB).
//
// Lead fields: see model WhatsAppLead in prisma/schema.prisma. `brief` is the JSON described in
// CONTRACTS.md ("Lead brief"). Phones are stored as digits only, exactly as Meta sends them.

const digits = (value) => String(value || "").replace(/\D/g, "");

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);

/** Deep-merges plain objects (arrays and other values are replaced). */
export const mergeBrief = (base = {}, patch = {}) => {
  const out = { ...(isPlainObject(base) ? base : {}) };
  for (const [key, value] of Object.entries(isPlainObject(patch) ? patch : {})) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? mergeBrief(out[key], value) : value;
  }
  return out;
};

const LEAD_DEFAULTS = Object.freeze({
  userId: null,
  projectId: null,
  stage: "hello",
  language: "en",
  displayName: null,
  ctwaClid: null,
  referral: null,
  brief: {},
  options: null,
  chosenOption: null,
  amount: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  followUpStage: null,
  followUpCount: 0,
  nextFollowUpAt: null,
  followUpsStopped: false,
  remindAt: null,
  remindSentAt: null,
  talkToExpertAt: null,
  highValueAlertAt: null,
  leadEventSentAt: null,
  addOnOfferedAt: null,
  requestsSentAt: null,
  noAcceptNotifiedAt: null,
});

/**
 * Interface (both implementations):
 *   get(phone)                    → lead | null
 *   getById(id)                   → lead | null
 *   getByProjectId(projectId)     → lead | null   (latest lead for that proposal)
 *   ensure(phone, init?)          → lead          (creates with init on first contact; never overwrites)
 *   update(id, patch)             → lead          (patch.brief is MERGED into the stored brief)
 *   replaceBrief(id, brief)       → lead          (brief replaced as a whole)
 *   addEvent(leadId, type, data?) → event
 *   listEvents(leadId, { type?, limit? }) → events (newest first)
 *   hasEvent(leadId, type, { sinceMs? }) → boolean
 */
export const createPrismaLeadStore = ({ prisma }) => {
  if (!prisma?.whatsAppLead) throw new Error("createPrismaLeadStore needs a Prisma client with the whatsAppLead model");

  const get = (phone) => prisma.whatsAppLead.findUnique({ where: { phone: digits(phone) } });
  const getById = (id) => (id ? prisma.whatsAppLead.findUnique({ where: { id } }) : null);
  const getByProjectId = (projectId) =>
    projectId ? prisma.whatsAppLead.findFirst({ where: { projectId: String(projectId) }, orderBy: { updatedAt: "desc" } }) : null;

  const ensure = async (phone, init = {}) => {
    const clean = digits(phone);
    if (!clean) throw new Error("ensure: phone is required");
    const existing = await get(clean);
    if (existing) return existing;
    try {
      return await prisma.whatsAppLead.create({ data: { phone: clean, ...init, brief: init.brief || {} } });
    } catch (error) {
      // Two first messages at once: the other one created it.
      if (error?.code === "P2002") return get(clean);
      throw error;
    }
  };

  const update = async (id, patch = {}) => {
    const data = { ...patch };
    if (patch.brief !== undefined) {
      const current = await prisma.whatsAppLead.findUnique({ where: { id }, select: { brief: true } });
      data.brief = mergeBrief(current?.brief || {}, patch.brief || {});
    }
    return prisma.whatsAppLead.update({ where: { id }, data });
  };

  const replaceBrief = (id, brief) => prisma.whatsAppLead.update({ where: { id }, data: { brief: brief || {} } });

  const addEvent = (leadId, type, data = {}) => prisma.whatsAppLeadEvent.create({ data: { leadId, type: String(type), data: data || {} } });

  const listEvents = (leadId, { type = null, limit = 50 } = {}) =>
    prisma.whatsAppLeadEvent.findMany({ where: { leadId, ...(type ? { type } : {}) }, orderBy: { createdAt: "desc" }, take: limit });

  const hasEvent = async (leadId, type, { sinceMs = null } = {}) =>
    Boolean(
      await prisma.whatsAppLeadEvent.findFirst({
        where: { leadId, type, ...(sinceMs ? { createdAt: { gte: new Date(Date.now() - sinceMs) } } : {}) },
        select: { id: true },
      })
    );

  return { kind: "prisma", get, getById, getByProjectId, ensure, update, replaceBrief, addEvent, listEvents, hasEvent };
};

export const createMemoryLeadStore = ({ now = () => Date.now() } = {}) => {
  const leads = new Map(); // id → lead
  const events = [];
  let seq = 0;
  const clone = (value) => (value == null ? value : structuredClone(value));

  const get = async (phone) => clone([...leads.values()].find((lead) => lead.phone === digits(phone)) || null);
  const getById = async (id) => clone(leads.get(id) || null);
  const getByProjectId = async (projectId) =>
    clone(
      [...leads.values()]
        .filter((lead) => projectId && lead.projectId === String(projectId))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0] || null
    );

  const ensure = async (phone, init = {}) => {
    const clean = digits(phone);
    if (!clean) throw new Error("ensure: phone is required");
    const existing = await get(clean);
    if (existing) return existing;
    seq += 1;
    const at = new Date(now());
    const lead = { ...structuredClone(LEAD_DEFAULTS), ...clone(init), id: `lead_${seq}`, phone: clean, brief: clone(init.brief) || {}, createdAt: at, updatedAt: at };
    leads.set(lead.id, lead);
    return clone(lead);
  };

  const update = async (id, patch = {}) => {
    const lead = leads.get(id);
    if (!lead) throw new Error(`lead ${id} not found`);
    const next = { ...lead, ...clone(patch), updatedAt: new Date(now()) };
    if (patch.brief !== undefined) next.brief = mergeBrief(lead.brief || {}, clone(patch.brief) || {});
    leads.set(id, next);
    return clone(next);
  };

  const replaceBrief = async (id, brief) => {
    const lead = leads.get(id);
    if (!lead) throw new Error(`lead ${id} not found`);
    const next = { ...lead, brief: clone(brief) || {}, updatedAt: new Date(now()) };
    leads.set(id, next);
    return clone(next);
  };

  const addEvent = async (leadId, type, data = {}) => {
    seq += 1;
    const event = { id: `evt_${seq}`, leadId, type: String(type), data: clone(data) || {}, createdAt: new Date(now()) };
    events.push(event);
    return clone(event);
  };

  const listEvents = async (leadId, { type = null, limit = 50 } = {}) =>
    clone(
      events
        .filter((event) => event.leadId === leadId && (!type || event.type === type))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit)
    );

  const hasEvent = async (leadId, type, { sinceMs = null } = {}) =>
    events.some((event) => event.leadId === leadId && event.type === type && (!sinceMs || event.createdAt.getTime() >= now() - sinceMs));

  return { kind: "memory", get, getById, getByProjectId, ensure, update, replaceBrief, addEvent, listEvents, hasEvent, _leads: leads, _events: events };
};
