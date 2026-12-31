// PM powers: CSV report downloads (pm.module.controller.js exportPmReport). In-memory fakes only.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  exportPmReport,
  toCsv,
  toCsvCell,
} from "../pm.module.controller.js";

/** Runs the handler; resolves with { statusCode, headers, body } once it sends or fails. */
const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: undefined,
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

/** Rows of a CSV this module wrote (BOM, CRLF), split simply: test data has no quoted commas unless noted. */
const lines = (csv) => csv.replace(/^\uFEFF/, "").replace(/\r\n$/, "").split("\r\n");

const matchesWhere = (row, where = {}) => {
  if (where.managerId !== undefined && row.managerId !== where.managerId) return false;
  if (where.createdAt?.lte && !(row.createdAt <= where.createdAt.lte)) return false;
  if (where.updatedAt?.gte && !(row.updatedAt >= where.updatedAt.gte)) return false;
  if (where.date?.gte && !(row.date >= where.date.gte)) return false;
  if (where.date?.lte && !(row.date <= where.date.lte)) return false;
  return true;
};

const makeWorld = ({ projects = [], appointments = [], links = [], audits = [], notifications = [] } = {}) => {
  const calls = { projectFindMany: [], appointmentFindMany: [] };
  const db = {
    project: {
      findMany: async (args) => {
        calls.projectFindMany.push(args);
        return projects
          .filter((row) => matchesWhere(row, args.where))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, args.take)
          .map((row) => structuredClone(row));
      },
    },
    appointment: {
      findMany: async (args) => {
        calls.appointmentFindMany.push(args);
        return appointments.filter((row) => matchesWhere(row, args.where)).slice(0, args.take).map((row) => structuredClone(row));
      },
    },
    projectPaymentLink: {
      findMany: async ({ where }) => links.filter((row) => where.projectId.in.includes(row.projectId) && row.status === where.status),
    },
    engagementAdminAuditLog: {
      findMany: async ({ where }) => audits.filter((row) => where.entityId.in.includes(row.entityId) && row.action === where.action),
    },
    notification: {
      findMany: async ({ where }) => notifications.filter((row) => where.userId.in.includes(row.userId) && row.type === where.type),
    },
  };
  __setPmModuleDepsForTests({ prisma: db, now: () => new Date("2027-01-05T06:00:00Z") });
  return { calls };
};

afterEach(() => {
  __resetPmModuleDepsForTests();
});

const exportAs = (userId, query) => invoke(exportPmReport, { user: { id: userId }, query });

const project = (overrides = {}) => ({
  id: "p1",
  managerId: "pm1",
  title: "Shop website",
  status: "IN_PROGRESS",
  budget: 10000,
  spent: 2000,
  budgetSummary: null,
  proposalJson: null,
  paymentPlanVersion: "v1",
  paymentPlan: null,
  customSop: null,
  verifiedTasks: [],
  createdAt: new Date("2026-12-01T05:00:00Z"),
  updatedAt: new Date("2026-12-20T10:15:00Z"),
  owner: { fullName: "Ravi Client" },
  proposals: [
    { id: "prop1", status: "ACCEPTED", amount: 10000, coverLetter: "", freelancerId: "exp1", freelancer: { fullName: "Esha Expert" } },
  ],
  ...overrides,
});

// ---------------------------------------------------------------- escaping

test("toCsvCell: quotes, commas and line breaks are quoted; numbers stay numbers", () => {
  assert.equal(toCsvCell("plain"), "plain");
  assert.equal(toCsvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(toCsvCell("a,b"), '"a,b"');
  assert.equal(toCsvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(toCsvCell("line1\r\nline2"), '"line1\r\nline2"');
  assert.equal(toCsvCell(1500), "1500");
  assert.equal(toCsvCell(-200), "-200", "a real number is not treated as a formula");
  assert.equal(toCsvCell(null), "");
  assert.equal(toCsvCell(undefined), "");
  assert.equal(toCsvCell(Number.NaN), "");
  assert.equal(toCsvCell("₹10,000"), '"₹10,000"');
});

test("toCsvCell: text a spreadsheet would run as a formula gets a leading quote mark", () => {
  for (const evil of ["=HYPERLINK(\"http://x\")", "+91 98765", "-2+3", "@SUM(A1)", "  =1+1", "\t=1", "\r=1"]) {
    const cell = toCsvCell(evil);
    const unquoted = cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell;
    assert.ok(unquoted.startsWith("'"), `${JSON.stringify(evil)} → ${cell}`);
  }
  assert.equal(toCsvCell("=1,2"), "\"'=1,2\"");
  assert.equal(toCsvCell("Shop - phase 2"), "Shop - phase 2", "a dash inside text is fine");
});

test("toCsv: BOM first, CRLF line ends", () => {
  const csv = toCsv(["A", "B"], [["x", 1], ["y, z", 2]]);
  assert.ok(csv.startsWith("\uFEFFA,B\r\n"));
  assert.equal(csv, '\uFEFFA,B\r\nx,1\r\n"y, z",2\r\n');
});

// ---------------------------------------------------------------- scoping, headers

test("projects export: only the caller's projects, file headers, name with today's India date", async () => {
  const { calls } = makeWorld({
    projects: [project(), project({ id: "p2", managerId: "pm2", title: "Someone else's project" })],
  });
  const res = await exportAs("pm1", { type: "projects" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.headers["content-type"], "text/csv; charset=utf-8");
  assert.equal(res.headers["content-disposition"], 'attachment; filename="catalance-projects-2027-01-05.csv"');
  assert.equal(res.headers["cache-control"], "private, no-store");
  assert.equal(res.headers["x-export-truncated"], undefined);
  assert.ok(res.body.startsWith("\uFEFF"));

  assert.equal(calls.projectFindMany[0].where.managerId, "pm1");
  const rows = lines(res.body);
  assert.equal(rows[0], "Project,Status,Client,Expert,Price (before GST),Paid,Still to pay,Next payment due,Started,Last activity");
  assert.equal(rows.length, 2);
  assert.equal(
    rows[1],
    'Shop website,In progress,Ravi Client,Esha Expert,10000,2000,8000,"Phase 2 completion payment: ₹4,000 + GST (later)",2026-12-01,2026-12-20 15:45'
  );
  assert.doesNotMatch(res.body, /Someone else/);
});

test("an admin's export is their own projects too, not everyone's", async () => {
  const { calls } = makeWorld({ projects: [project({ managerId: "admin1" }), project({ id: "p2", title: "PM's project" })] });
  const res = await exportAs("admin1", {});
  assert.equal(res.statusCode, 200);
  assert.equal(calls.projectFindMany[0].where.managerId, "admin1");
  assert.equal(lines(res.body).length, 2);
  assert.doesNotMatch(res.body, /PM's project/);
});

test("no phone numbers or emails are read for the export", async () => {
  const { calls } = makeWorld({ projects: [project()] });
  await exportAs("pm1", { type: "payments" });
  await exportAs("pm1", { type: "projects" });
  for (const args of calls.projectFindMany) {
    assert.doesNotMatch(JSON.stringify(args.select), /phone|email|whatsapp/i);
  }
});

test("a project title that looks like a formula is made safe in the file", async () => {
  makeWorld({ projects: [project({ title: "=HYPERLINK(\"http://evil\",\"x\")" })] });
  const res = await exportAs("pm1", {});
  assert.match(res.body, /\r\n"'=HYPERLINK\(""http:\/\/evil"",""x""\)",/);
});

test("from / to filter by India days; bad values and from after to are refused", async () => {
  const { calls } = makeWorld({ projects: [project()] });
  const ok = await exportAs("pm1", { from: "2026-12-10", to: "2026-12-31" });
  assert.equal(ok.statusCode, 200);
  const where = calls.projectFindMany[0].where;
  assert.equal(where.updatedAt.gte.toISOString(), "2026-12-09T18:30:00.000Z", "from = start of 10 Dec in India");
  assert.equal(where.createdAt.lte.toISOString(), "2026-12-31T18:29:59.999Z", "to = end of 31 Dec in India");

  assert.equal((await exportAs("pm1", { type: "invoices" })).statusCode, 400);
  assert.equal((await exportAs("pm1", { from: "2026-02-30" })).statusCode, 400);
  assert.equal((await exportAs("pm1", { from: "yesterday" })).statusCode, 400);
  assert.equal((await exportAs("pm1", { from: "2027-01-05", to: "2027-01-01" })).statusCode, 400);
  assert.equal((await exportAs(null, {})).statusCode, 401);
});

// ---------------------------------------------------------------- payments, meetings

test("payments export: one row per installment, with GST and the paid date where recorded", async () => {
  makeWorld({
    projects: [project({ spent: 8000 })],
    links: [{ projectId: "p1", installment: 2, paidAt: new Date("2026-12-18T20:00:00Z"), status: "PAID" }],
    audits: [
      {
        entityId: "p1",
        action: "PROJECT_PAYMENT_MARKED_RECEIVED",
        newValue: { installmentSequence: 1 },
        createdAt: new Date("2026-12-02T04:00:00Z"),
      },
    ],
  });
  const res = await exportAs("pm1", { type: "payments" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.headers["content-disposition"], 'attachment; filename="catalance-payments-2027-01-05.csv"');
  const rows = lines(res.body);
  assert.deepEqual(rows, [
    "Project,Installment,Percent,Amount,GST,Total,Status,Paid on",
    "Shop website,Initial 20% payment,20,2000,360,2360,Paid,2026-12-02",
    "Shop website,Phase 2 completion payment,40,4000,720,4720,Paid,2026-12-19",
    "Shop website,Final project payment,40,4000,720,4720,Later,",
  ]);
});

test("meetings export: India date and times, platform, link, status; only the caller's meetings", async () => {
  const { calls } = makeWorld({
    appointments: [
      {
        id: "m1",
        managerId: "pm1",
        title: "Kick-off",
        description: JSON.stringify({ platform: "GOOGLE_MEET" }),
        date: new Date("2027-01-06T00:00:00.000Z"),
        startHour: 15,
        endHour: 16,
        meetingLink: "https://meet.google.com/abc-defg-hij",
        status: "APPROVED",
        project: { title: "Shop website" },
      },
      {
        id: "m2",
        managerId: "pm2",
        title: "Not mine",
        description: "",
        date: new Date("2027-01-06T00:00:00.000Z"),
        startHour: 10,
        endHour: 11,
        meetingLink: null,
        status: "PENDING",
        project: null,
      },
    ],
  });
  const res = await exportAs("pm1", { type: "meetings", from: "2027-01-01", to: "2027-01-31" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const where = calls.appointmentFindMany[0].where;
  assert.equal(where.managerId, "pm1");
  assert.equal(where.date.gte.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(where.date.lte.toISOString(), "2027-01-31T00:00:00.000Z");
  assert.deepEqual(lines(res.body), [
    "Title,Project,Date (IST),Start,End,Platform,Link,Status",
    "Kick-off,Shop website,2027-01-06,15:00,16:00,Google Meet,https://meet.google.com/abc-defg-hij,Confirmed",
  ]);
});

test("at most 5,000 rows; a longer export says it was cut", async () => {
  const many = Array.from({ length: 5002 }, (_, index) =>
    project({ id: `p${index}`, title: `Project ${index}`, updatedAt: new Date(Date.UTC(2026, 11, 20, 0, 0, index)) })
  );
  makeWorld({ projects: many });
  const res = await exportAs("pm1", { type: "projects" });
  assert.equal(res.statusCode, 200);
  assert.equal(lines(res.body).length, 5001, "header + 5,000 rows");
  assert.equal(res.headers["x-export-truncated"], "true");

  const payments = await exportAs("pm1", { type: "payments" });
  assert.equal(lines(payments.body).length, 5001);
  assert.equal(payments.headers["x-export-truncated"], "true");
});
