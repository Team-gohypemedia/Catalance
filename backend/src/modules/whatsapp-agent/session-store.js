// Conversation state per WhatsApp number. Uses the WhatsAppAgentSession table when it exists and
// falls back to an in-process Map when the migration has not been applied yet (or Prisma client was
// generated without the model). The Map fallback is fine for a single long-running server; on
// serverless it only lasts as long as the warm instance — apply the migration for production.

const MISSING_TABLE_CODES = new Set(["P2021", "P2022"]);

export const createEmptySession = (phone) => ({
  phone,
  userId: null,
  mode: "unknown",
  step: null,
  state: {},
  draft: null,
  lastProjectId: null,
});

const toRecord = (row) =>
  row
    ? {
        phone: row.phone,
        userId: row.userId || null,
        mode: row.mode || "unknown",
        step: row.step || null,
        state: row.stateJson && typeof row.stateJson === "object" ? row.stateJson : {},
        draft: row.draft && typeof row.draft === "object" ? row.draft : null,
        lastProjectId: row.lastProjectId || null,
      }
    : null;

const clone = (value) => JSON.parse(JSON.stringify(value));

export const createSessionStore = ({ prisma = null, forceMemory = false, logger = console } = {}) => {
  const memory = new Map();
  let useMemory = forceMemory || !prisma?.whatsAppAgentSession;
  let warned = false;

  const fallBack = (error) => {
    const code = error?.code || "";
    const message = String(error?.message || "");
    const missing = MISSING_TABLE_CODES.has(code) || /whatsapp_agent_sessions|does not exist/i.test(message);
    if (!missing) return false;
    useMemory = true;
    if (!warned) {
      warned = true;
      logger.warn?.("[WhatsApp Agent] whatsapp_agent_sessions table missing; using in-memory sessions. Apply the migration.");
    }
    return true;
  };

  const store = {
    get kind() {
      return useMemory ? "memory" : "prisma";
    },
    get persistent() {
      return !useMemory;
    },

    /**
     * Checks the table once so `kind` is true before the first message: without this a fresh
     * instance reports "prisma" until a load fails, which hides a missing migration.
     */
    async probe() {
      if (useMemory) return store.kind;
      try {
        await prisma.whatsAppAgentSession.findFirst({ select: { id: true } });
      } catch (error) {
        if (!fallBack(error)) throw error;
      }
      return store.kind;
    },

    async load(phone) {
      if (!useMemory) {
        try {
          const row = await prisma.whatsAppAgentSession.findUnique({ where: { phone } });
          return toRecord(row) || createEmptySession(phone);
        } catch (error) {
          if (!fallBack(error)) throw error;
        }
      }
      const cached = memory.get(phone);
      return cached ? clone(cached) : createEmptySession(phone);
    },

    async save(session) {
      const data = {
        userId: session.userId || null,
        mode: session.mode || "unknown",
        step: session.step || null,
        stateJson: session.state || {},
        draft: session.draft || null,
        lastProjectId: session.lastProjectId || null,
      };
      if (!useMemory) {
        try {
          await prisma.whatsAppAgentSession.upsert({
            where: { phone: session.phone },
            update: data,
            create: { phone: session.phone, ...data },
          });
          return;
        } catch (error) {
          if (!fallBack(error)) throw error;
        }
      }
      memory.set(session.phone, clone(session));
    },
  };

  return store;
};
