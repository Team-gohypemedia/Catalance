// Round 4 (F): the project_billing_periods table (Prisma model ProjectBillingPeriod), read and written
// safely: while the migration 20261231124000_monthly_billing is not applied (or the Prisma client is older)
// every call answers "nothing" instead of failing, and monthly billing simply waits.
//
//   createBillingPeriodStore({ prisma, logger })
//     .isAvailable()                       false once the table turned out to be missing
//     .listForProject(projectId)           every month of a project, oldest first
//     .listOpenWork()                      months the scheduler still has work on (open, or paid but the
//                                          month's plan not started / its work not checked yet)
//     .find(id) / .findByNumber(projectId, n)
//     .ensure(draft)                       creates the month once (unique projectId + periodNumber)
//     .update(id, data)
//     .claim(id, where, data)              updateMany with extra conditions → true when this call changed it

import { OPEN_PERIOD_STATUSES, PERIOD_STATUS } from "./billing-periods.js";

export const isMissingBillingTableError = (error) =>
  error?.code === "P2021" ||
  (/does not exist/i.test(String(error?.message || "")) && /project_billing_periods|ProjectBillingPeriod/i.test(String(error?.message || "")));

export const createBillingPeriodStore = ({ prisma, logger = console } = {}) => {
  let missing = false;
  const model = () => (missing ? null : prisma?.projectBillingPeriod || null);

  const run = async (fn, fallback) => {
    const table = model();
    if (!table) return fallback;
    try {
      return await fn(table);
    } catch (error) {
      if (isMissingBillingTableError(error)) {
        missing = true;
        logger.warn?.("[billing] project_billing_periods is not created yet: monthly billing waits until the migration runs.");
        return fallback;
      }
      throw error;
    }
  };

  const isAvailable = () => Boolean(model());

  const listForProject = (projectId) =>
    run((table) => table.findMany({ where: { projectId: String(projectId) }, orderBy: { periodNumber: "asc" } }), []);

  const listOpenWork = ({ take = 500 } = {}) =>
    run(
      (table) =>
        table.findMany({
          where: {
            OR: [
              { status: { in: [...OPEN_PERIOD_STATUSES] } },
              { status: PERIOD_STATUS.PAID, aiPlanStartedAt: null },
              { status: PERIOD_STATUS.PAID, workCheckedAt: null },
            ],
          },
          orderBy: { startsOn: "asc" },
          take,
        }),
      []
    );

  const find = (id) => run((table) => table.findUnique({ where: { id: String(id || "") } }), null);

  const findByNumber = (projectId, periodNumber) =>
    run((table) => table.findFirst({ where: { projectId: String(projectId), periodNumber: Math.trunc(Number(periodNumber)) } }), null);

  /** Creates the month once; a second call (or a race) returns the row that is already there. */
  const ensure = async (draft) => {
    const existing = await findByNumber(draft.projectId, draft.periodNumber);
    if (existing || !isAvailable()) return { period: existing, created: false };
    try {
      const period = await run((table) => table.create({ data: { ...draft, notes: draft.notes || {} } }), null);
      return { period, created: Boolean(period) };
    } catch (error) {
      if (error?.code === "P2002") return { period: await findByNumber(draft.projectId, draft.periodNumber), created: false };
      throw error;
    }
  };

  const update = (id, data) => run((table) => table.update({ where: { id: String(id) }, data }), null);

  const claim = async (id, where, data) => {
    const result = await run((table) => table.updateMany({ where: { id: String(id), ...(where || {}) }, data }), { count: 0 });
    return Number(result?.count) === 1;
  };

  return { isAvailable, listForProject, listOpenWork, find, findByNumber, ensure, update, claim };
};
