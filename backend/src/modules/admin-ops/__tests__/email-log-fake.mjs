// round 8 (P3): a fake email_logs table for the email health tests (no database).
/** A fake emailLog table: create / update / findUnique / findMany / groupBy / updateMany / deleteMany. */
export const fakeEmailLogDb = ({ failWith = null } = {}) => {
  const rows = [];
  let n = 0;
  const matches = (row, where = {}) => {
    if (where.id && row.id !== where.id) return false;
    if (where.status?.in && !where.status.in.includes(row.status)) return false;
    if (typeof where.status === "string" && row.status !== where.status) return false;
    if (where.createdAt?.gte && !(row.createdAt >= where.createdAt.gte)) return false;
    if (where.createdAt?.lt && !(row.createdAt < where.createdAt.lt)) return false;
    return true;
  };
  const guard = () => {
    if (failWith) throw failWith;
  };
  const emailLog = {
    rows,
    create: async ({ data }) => {
      guard();
      n += 1;
      const row = { id: `log${n}`, attempts: 0, status: "sent", createdAt: new Date(), updatedAt: new Date(), ...data };
      rows.push(row);
      return { id: row.id };
    },
    update: async ({ where, data }) => {
      guard();
      const row = rows.find((entry) => entry.id === where.id);
      if (!row) throw Object.assign(new Error("not found"), { code: "P2025" });
      Object.assign(row, data, { updatedAt: new Date() });
      return row;
    },
    findUnique: async ({ where }) => rows.find((entry) => entry.id === where.id) || null,
    findMany: async ({ where = {}, take = 100 } = {}) => rows.filter((row) => matches(row, where)).slice(0, take),
    groupBy: async ({ where = {} }) => {
      const counts = new Map();
      for (const row of rows.filter((entry) => matches(entry, where))) counts.set(row.status, (counts.get(row.status) || 0) + 1);
      return [...counts.entries()].map(([status, count]) => ({ status, _count: { _all: count } }));
    },
    updateMany: async ({ where, data }) => {
      const hit = rows.filter((row) => matches(row, where));
      for (const row of hit) Object.assign(row, data);
      return { count: hit.length };
    },
    deleteMany: async ({ where }) => {
      const hit = rows.filter((row) => matches(row, where));
      for (const row of hit) rows.splice(rows.indexOf(row), 1);
      return { count: hit.length };
    },
  };
  return { emailLog };
};
