import test from "node:test";
import assert from "node:assert/strict";
import {
  REPORT_EXPORT_TYPES,
  downloadErrorMessage,
  readDownloadFilename,
  reportFallbackFilename,
  validateReportRange,
} from "../../../modules/project-manager/lib/pm-reports.js";
import { pmExtraApi } from "../../../modules/project-manager/services/pm-extra-api.js";

const NOW = Date.parse("2026-12-30T19:00:00.000Z"); // 31 Dec in India

test("three spreadsheet types", () => {
  assert.deepEqual(REPORT_EXPORT_TYPES.map((entry) => entry.type), ["projects", "payments", "meetings"]);
  assert.deepEqual(REPORT_EXPORT_TYPES.map((entry) => entry.label), ["Projects", "Payments", "Meetings"]);
});

test("fallback file name uses the India date", () => {
  assert.equal(reportFallbackFilename("payments", NOW), "catalance-payments-2026-12-31.csv");
  assert.equal(reportFallbackFilename("bogus", NOW), "catalance-report-2026-12-31.csv");
});

test("readDownloadFilename reads Content-Disposition", () => {
  assert.equal(readDownloadFilename('attachment; filename="catalance-projects-2026-12-30.csv"', "x.csv"), "catalance-projects-2026-12-30.csv");
  assert.equal(readDownloadFilename("attachment; filename=meetings.csv", "x.csv"), "meetings.csv");
  assert.equal(
    readDownloadFilename("attachment; filename=\"plain.csv\"; filename*=UTF-8''pay%C3%A9-list.csv", "x.csv"),
    "payé-list.csv"
  );
  assert.equal(readDownloadFilename('attachment; filename="../../etc/passwd.csv"', "x.csv"), "..-..-etc-passwd.csv");
  assert.equal(readDownloadFilename("attachment", "x.csv"), "x.csv");
  assert.equal(readDownloadFilename(null, "x.csv"), "x.csv");
  assert.equal(readDownloadFilename('attachment; filename=""', "x.csv"), "x.csv");
  assert.equal(readDownloadFilename("attachment; filename*=UTF-8''%E0%A4%A", "x.csv"), "x.csv");
});

test("validateReportRange: both dates optional, From not after To", () => {
  assert.equal(validateReportRange({}), "");
  assert.equal(validateReportRange({ from: "2026-12-01" }), "");
  assert.equal(validateReportRange({ from: "2026-12-01", to: "2026-12-31" }), "");
  assert.equal(validateReportRange({ from: "2026-12-01", to: "2026-12-01" }), "");
  assert.equal(validateReportRange({ from: "2026-12-31", to: "2026-12-01" }), "The From date must be on or before the To date.");
  assert.equal(validateReportRange({ from: "31/12/2026" }), "Pick a valid From date.");
});

test("downloadErrorMessage: 404 means not live yet, else the server's words", () => {
  assert.equal(downloadErrorMessage({ status: 404, message: "Not found" }), "Downloads are not live yet.");
  assert.equal(downloadErrorMessage({ status: 400, message: "type must be projects, payments or meetings." }), "type must be projects, payments or meetings.");
  assert.equal(downloadErrorMessage({ status: 500, message: "Request failed" }), "Could not download the file. Please try again.");
});

const csvResponse = ({ status = 200, disposition = null, body = "a,b\n1,2\n", json = null } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => (String(name).toLowerCase() === "content-disposition" ? disposition : null) },
  blob: async () => ({ size: body.length, text: body }),
  json: async () => {
    if (json === null) throw new Error("not json");
    return json;
  },
});

test("downloadReport fetches with authFetch, names the file and saves it", async () => {
  const calls = [];
  const saved = [];
  const authFetch = async (path, options = {}) => {
    calls.push({ path, options });
    return csvResponse({ disposition: 'attachment; filename="catalance-projects-2026-12-30.csv"' });
  };
  const result = await pmExtraApi.downloadReport(
    authFetch,
    { type: "projects", from: "2026-12-01", to: "" },
    { save: (blob, filename) => saved.push({ blob, filename }), now: NOW }
  );
  assert.equal(calls[0].path, "/pm/reports/export?type=projects&from=2026-12-01");
  assert.equal(calls[0].options.headers.Accept, "text/csv");
  assert.deepEqual(result, { filename: "catalance-projects-2026-12-30.csv", size: 8 });
  assert.equal(saved[0].filename, "catalance-projects-2026-12-30.csv");
});

test("downloadReport falls back to catalance-<type>-<date>.csv", async () => {
  const saved = [];
  await pmExtraApi.downloadReport(
    async () => csvResponse(),
    { type: "meetings" },
    { save: (_blob, filename) => saved.push(filename), now: NOW }
  );
  assert.deepEqual(saved, ["catalance-meetings-2026-12-31.csv"]);
});

test("downloadReport rejects with status and the server message", async () => {
  const save = () => assert.fail("nothing is saved on an error");
  await assert.rejects(
    pmExtraApi.downloadReport(async () => csvResponse({ status: 404 }), { type: "payments" }, { save }),
    (error) => error.status === 404 && downloadErrorMessage(error) === "Downloads are not live yet."
  );
  await assert.rejects(
    pmExtraApi.downloadReport(
      async () => csvResponse({ status: 400, json: { message: "from must be YYYY-MM-DD." } }),
      { type: "payments", from: "bad" },
      { save }
    ),
    (error) => error.status === 400 && error.message === "from must be YYYY-MM-DD."
  );
});

test("dispute calls use the right paths and send only the fields given", async () => {
  const calls = [];
  const authFetch = async (path, options = {}) => {
    calls.push({ path, method: options.method || "GET", body: options.body });
    return { ok: true, status: 200, json: async () => ({ data: path === "/disputes" ? [{ id: "d1" }] : { id: "d 1" } }) };
  };
  assert.deepEqual(await pmExtraApi.listDisputes(authFetch), [{ id: "d1" }]);
  assert.deepEqual(await pmExtraApi.getDispute(authFetch, "d 1"), { id: "d 1" });
  await pmExtraApi.updateDispute(authFetch, "d 1", { status: "IN_PROGRESS" });
  await pmExtraApi.updateDispute(authFetch, "d 1", { status: "RESOLVED", resolutionNotes: "[30 Dec 2026] Done." });
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    ["GET /disputes", "GET /disputes/d%201", "PATCH /disputes/d%201", "PATCH /disputes/d%201"]
  );
  assert.equal(calls[2].body, JSON.stringify({ status: "IN_PROGRESS" }));
  assert.equal(calls[3].body, JSON.stringify({ status: "RESOLVED", resolutionNotes: "[30 Dec 2026] Done." }));
});
