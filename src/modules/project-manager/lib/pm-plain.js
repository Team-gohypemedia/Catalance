// Plain words for the Project Manager portal: money, dates and project status.
// Pure functions with no React, no aliases and no network, so node:test can cover them
// (src/shared/lib/__tests__/pm-plain.test.mjs). Other PM pages may copy these words: keep the API small.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// India Standard Time is UTC+5:30 all year (no daylight saving), so a fixed offset is exact.
const IST_OFFSET_MS = 330 * MINUTE_MS;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

const toTime = (value) => {
  const date = toDate(value);
  return date ? date.getTime() : NaN;
};

const istParts = (date) => {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
};

const pad2 = (value) => String(value).padStart(2, "0");

/** "₹85,000" with Indian grouping ("₹2,40,000"). Paise show only when there are any. Bad input is "₹0". */
export const formatRupees = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "₹0";
  const rounded = Math.round(Math.abs(amount) * 100) / 100;
  if (rounded === 0) return "₹0";
  const whole = Math.floor(rounded);
  const paise = Math.round((rounded - whole) * 100);
  const digits = String(whole);
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${lastThree}` : lastThree;
  return `${amount < 0 ? "-" : ""}₹${grouped}${paise ? `.${pad2(paise)}` : ""}`;
};

/** The India-time calendar day as "YYYY-MM-DD" (for file names and date inputs), or "" for a bad date. */
export const istDateKey = (value = Date.now()) => {
  const date = toDate(value);
  if (!date) return "";
  const { year, month, day } = istParts(date);
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
};

/** "30 Dec 2026" in India time, whatever the browser's time zone. "" for a bad date. */
export const formatDateIST = (value) => {
  const date = toDate(value);
  if (!date) return "";
  const { year, month, day } = istParts(date);
  return `${day} ${MONTHS[month]} ${year}`;
};

/** "11:00 PM IST". "" for a bad date. */
export const formatTimeIST = (value) => {
  const date = toDate(value);
  if (!date) return "";
  const { hour, minute } = istParts(date);
  return `${hour % 12 || 12}:${pad2(minute)} ${hour < 12 ? "AM" : "PM"} IST`;
};

/** "30 Dec, 11:00 PM IST". The year is added when it is not this year: "2 Jan 2027, 9:30 AM IST". */
export const formatDateTimeIST = (value, now = Date.now()) => {
  const date = toDate(value);
  if (!date) return "";
  const { year, month, day } = istParts(date);
  const nowDate = toDate(now);
  const sameYear = nowDate ? istParts(nowDate).year === year : true;
  return `${day} ${MONTHS[month]}${sameYear ? "" : ` ${year}`}, ${formatTimeIST(date)}`;
};

/** "Today, 11:00 PM IST", "Tomorrow, 11:00 AM IST", "Yesterday, …", else "30 Dec, 11:00 PM IST". */
export const formatDayTimeIST = (value, now = Date.now()) => {
  const date = toDate(value);
  if (!date) return "";
  const nowTime = toTime(now);
  if (Number.isFinite(nowTime)) {
    const dayKey = istDateKey(date);
    const names = [
      [istDateKey(nowTime), "Today"],
      [istDateKey(nowTime + DAY_MS), "Tomorrow"],
      [istDateKey(nowTime - DAY_MS), "Yesterday"],
    ];
    const match = names.find(([key]) => key === dayKey);
    if (match) return `${match[1]}, ${formatTimeIST(date)}`;
  }
  return formatDateTimeIST(date, now);
};

const countWords = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;

/** "just now", "5 minutes ago", "2 hours ago", "yesterday", "3 days ago"; older than 30 days: "3 Nov 2026". */
export const timeAgo = (value, now = Date.now()) => {
  const time = toTime(value);
  const nowTime = toTime(now);
  if (!Number.isFinite(time) || !Number.isFinite(nowTime)) return "";
  const diff = nowTime - time;
  const ahead = diff < 0;
  const gap = Math.abs(diff);
  if (gap < MINUTE_MS) return "just now";
  const say = (text) => (ahead ? `in ${text}` : `${text} ago`);
  if (gap < HOUR_MS) return say(countWords(Math.floor(gap / MINUTE_MS), "minute"));
  if (gap < DAY_MS) return say(countWords(Math.floor(gap / HOUR_MS), "hour"));
  const days = Math.floor(gap / DAY_MS);
  if (days === 1) return ahead ? "tomorrow" : "yesterday";
  if (days < 30) return say(countWords(days, "day"));
  return formatDateIST(time);
};

// ---------------------------------------------------------------------------------------------
// Project status

const STATUS_WORDS = Object.freeze({
  starting: { label: "Getting started", tone: "blue", help: "Setting up the plan and the expert." },
  working: { label: "Work in progress", tone: "blue", help: "The expert is working on it." },
  payment: { label: "Waiting for payment", tone: "amber", help: "Work moves on once the client pays." },
  paused: { label: "Paused", tone: "amber", help: "Nothing moves until you resume it." },
  issue: {
    label: "Issue raised",
    tone: "red",
    help: "Someone reported a problem. Sort it out on the Disputes page.",
  },
  finished: { label: "Finished", tone: "green", help: "The work is done and handed over." },
  cancelled: { label: "Cancelled", tone: "grey", help: "This project was stopped." },
  draft: { label: "Draft", tone: "grey", help: "The project is not live yet." },
});

// Raw Project.status enums and the display strings the PM API sends (pm.controller.js
// mapAssignedProjectStatus, pm.module.controller.js mapProjectStatusForPm), after normalizing.
const STATUS_ALIASES = Object.freeze({
  OPEN: "starting",
  STARTED: "starting",
  IN_PROGRESS: "working",
  AWAITING_PAYMENT: "payment",
  PAUSED: "paused",
  ON_HOLD: "paused",
  DISPUTED: "issue",
  ISSUE_RAISED: "issue",
  ISSUE: "issue",
  COMPLETED: "finished",
  FINISHED: "finished",
  CANCELLED: "cancelled",
  CANCELED: "cancelled",
  DRAFT: "draft",
  PROPOSAL: "draft",
});

const normalizeStatusKey = (status) =>
  String(status ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const prettify = (status) => {
  const text = String(status ?? "").trim().replace(/[_-]+/g, " ").toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Unknown";
};

/**
 * { key, label, tone, help } for any project status the PM pages see: raw enums (IN_PROGRESS) and
 * display strings ("In Progress", "Issue Raised"). tone is green | blue | amber | red | grey.
 * An unknown status keeps its own words with a grey tone and no help.
 */
export const projectStatusInfo = (status) => {
  const key = STATUS_ALIASES[normalizeStatusKey(status)];
  if (key) return { key, ...STATUS_WORDS[key] };
  return { key: "other", label: prettify(status), tone: "grey", help: "" };
};

/**
 * Progress in plain words. The PM API counts 4 parts per project and sends done/4 as a percent,
 * so 50 is "2 of 4 parts done". Anything that is not a whole part stays a percent: "30% done".
 */
export const partsDoneLabel = (percent, totalParts = 4) => {
  const value = Number(percent);
  if (!Number.isFinite(value)) return "Not started";
  const clamped = Math.min(100, Math.max(0, value));
  const done = (clamped / 100) * totalParts;
  if (Number.isInteger(totalParts) && totalParts > 0 && Math.abs(done - Math.round(done)) < 1e-9) {
    return `${Math.round(done)} of ${totalParts} parts done`;
  }
  return `${Math.round(clamped)}% done`;
};
