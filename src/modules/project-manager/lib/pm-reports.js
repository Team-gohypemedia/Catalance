// Spreadsheet (CSV) downloads for the PM Reports page:
// GET /api/pm/reports/export?type=projects|payments|meetings&from=YYYY-MM-DD&to=YYYY-MM-DD
// answers text/csv with a Content-Disposition file name.
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-reports.test.mjs).

import { istDateKey } from "./pm-plain.js";

export const REPORT_EXPORT_TYPES = Object.freeze([
  { type: "projects", label: "Projects", help: "One row for each project you manage." },
  { type: "payments", label: "Payments", help: "One row for each payment on your projects." },
  { type: "meetings", label: "Meetings", help: "One row for each of your meetings." },
]);

const TYPES = new Set(REPORT_EXPORT_TYPES.map((entry) => entry.type));
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const isReportType = (type) => TYPES.has(String(type || ""));

/** "catalance-projects-2026-12-30.csv": the name used when the server does not send one. */
export const reportFallbackFilename = (type, now = Date.now()) =>
  `catalance-${isReportType(type) ? type : "report"}-${istDateKey(now)}.csv`;

const safeName = (name) =>
  String(name || "")
    .replace(/[\\/]+/g, "-")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f"<>:|?*]+/g, "")
    .trim();

/**
 * The file name from a Content-Disposition header. filename*= (RFC 5987, UTF-8) wins over
 * filename=. Folders and characters a file name cannot hold are dropped. Falls back to `fallback`.
 */
export const readDownloadFilename = (header, fallback = "download.csv") => {
  const value = String(header || "");
  const extended = value.match(/filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i);
  if (extended) {
    try {
      const name = safeName(decodeURIComponent(extended[2].trim().replace(/^"|"$/g, "")));
      if (name) return name;
    } catch {
      // A broken escape: try the plain filename= below.
    }
  }
  const plain = value.match(/filename\s*=\s*("([^"]*)"|[^;]+)/i);
  if (plain) {
    const name = safeName(plain[2] ?? plain[1]);
    if (name) return name;
  }
  return fallback;
};

/** "" when the range is fine (both dates are optional), else what to fix, in plain words. */
export const validateReportRange = ({ from, to } = {}) => {
  const start = String(from || "").trim();
  const end = String(to || "").trim();
  if (start && !DAY_PATTERN.test(start)) return "Pick a valid From date.";
  if (end && !DAY_PATTERN.test(end)) return "Pick a valid To date.";
  if (start && end && start > end) return "The From date must be on or before the To date.";
  return "";
};

/** The words for a failed download: 404 means the export is not built on this server yet. */
export const downloadErrorMessage = (error) => {
  if (Number(error?.status) === 404) return "Downloads are not live yet.";
  const message = String(error?.message || "").trim();
  return message && message !== "Request failed" ? message : "Could not download the file. Please try again.";
};
