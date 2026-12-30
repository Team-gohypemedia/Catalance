// Working-time helpers in IST (UTC+05:30, no DST). Working days are Monday to Saturday,
// working hours 9 am to 9 pm by default. Every function is pure and takes Date objects (UTC instants).
// isWorkingHours, nextOpening and workingHoursBetween take optional hours `{ startHour, endHour }`
// (AI PM Control → Rules); without them, or when they do not make sense, WORK_START_HOUR and
// WORK_END_HOUR are used.

import { IST_OFFSET_MINUTES, WORKING_DAYS, WORK_END_HOUR, WORK_START_HOUR } from "./constants.js";

const OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const toDate = (value) => (value instanceof Date ? new Date(value.getTime()) : new Date(value));

/** IST wall-clock parts of an instant. weekday: 0 = Sunday. */
export const istParts = (value) => {
  const shifted = new Date(toDate(value).getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
};

/** "YYYY-MM-DD" of the IST calendar day. */
export const istDateKey = (value) => {
  const { year, month, day } = istParts(value);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** The instant for an IST wall-clock time on the IST day of `value` (or a "YYYY-MM-DD" key). */
export const atIst = (value, hour = 0, minute = 0) => {
  let year;
  let month;
  let day;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    [year, month, day] = value.split("-").map(Number);
  } else {
    ({ year, month, day } = istParts(value));
  }
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS);
};

export const isWorkingDay = (value) => WORKING_DAYS.includes(istParts(value).weekday);

const validHour = (value) => Number.isInteger(value) && value >= 0 && value <= 24;

/** The { startHour, endHour } to use: the given ones when they make sense, else the defaults. */
export const resolveWorkHours = (hours) => {
  const start = hours?.startHour ?? WORK_START_HOUR;
  const end = hours?.endHour ?? WORK_END_HOUR;
  return validHour(start) && validHour(end) && start < end
    ? { startHour: start, endHour: end }
    : { startHour: WORK_START_HOUR, endHour: WORK_END_HOUR };
};

export const isWorkingHours = (value, hours) => {
  if (!isWorkingDay(value)) return false;
  const { startHour, endHour } = resolveWorkHours(hours);
  const { hour } = istParts(value);
  return hour >= startHour && hour < endHour;
};

/** `value` itself if inside working hours, else the next opening (9 am IST by default) on a working day. */
export const nextOpening = (value, hours) => {
  const open = resolveWorkHours(hours);
  const date = toDate(value);
  if (isWorkingHours(date, open)) return date;
  let candidate = atIst(date, open.startHour);
  if (candidate.getTime() <= date.getTime()) candidate = new Date(candidate.getTime() + DAY_MS);
  while (!isWorkingDay(candidate)) candidate = new Date(candidate.getTime() + DAY_MS);
  return atIst(candidate, open.startHour);
};

/** Adds n working days (Sundays skipped), keeping the IST time of day. */
export const addWorkingDays = (value, n) => {
  let date = toDate(value);
  let left = Math.max(0, Math.floor(n));
  while (left > 0) {
    date = new Date(date.getTime() + DAY_MS);
    if (isWorkingDay(date)) left -= 1;
  }
  return date;
};

/** Full working days elapsed from a to b (0 when b <= a). Counts working days whose same time has passed. */
export const workingDaysBetween = (a, b) => {
  const start = toDate(a);
  const end = toDate(b);
  if (end <= start) return 0;
  let count = 0;
  let cursor = start;
  for (;;) {
    cursor = new Date(cursor.getTime() + DAY_MS);
    if (cursor > end) break;
    if (isWorkingDay(cursor)) count += 1;
  }
  return count;
};

/** Calendar days elapsed (fractional). */
export const daysBetween = (a, b) => (toDate(b).getTime() - toDate(a).getTime()) / DAY_MS;

/**
 * Hours elapsed from a to b on working days only: time on a Sunday (IST) is not counted, every other
 * hour is (fractional, 0 when b <= a). The same days as workingDaysBetween: 48 hours from Saturday
 * 10:00 is Tuesday 10:00. Used for "the expert has been silent for 48 / 72 hours".
 */
export const workingDayHoursBetween = (a, b) => {
  const start = toDate(a);
  const end = toDate(b);
  if (end <= start) return 0;
  let total = 0;
  let cursor = start;
  while (cursor < end) {
    const nextMidnight = new Date(atIst(cursor, 0).getTime() + DAY_MS);
    const sliceEnd = nextMidnight < end ? nextMidnight : end;
    if (isWorkingDay(cursor)) total += (sliceEnd.getTime() - cursor.getTime()) / HOUR_MS;
    cursor = sliceEnd;
  }
  return total;
};

/** The instant `hours` working-day hours after `value` (inverse of workingDayHoursBetween). */
export const addWorkingDayHours = (value, hours) => {
  let cursor = toDate(value);
  let left = Math.max(0, Number(hours) || 0) * HOUR_MS;
  while (left > 0) {
    const nextMidnight = new Date(atIst(cursor, 0).getTime() + DAY_MS);
    if (!isWorkingDay(cursor)) {
      cursor = nextMidnight;
      continue;
    }
    const slice = nextMidnight.getTime() - cursor.getTime();
    if (slice >= left) return new Date(cursor.getTime() + left);
    left -= slice;
    cursor = nextMidnight;
  }
  return cursor;
};

/** Working hours (Mon–Sat, 9–21 IST by default) elapsed between a and b, in hours (fractional). */
export const workingHoursBetween = (a, b, hours) => {
  const { startHour, endHour } = resolveWorkHours(hours);
  const start = toDate(a);
  const end = toDate(b);
  if (end <= start) return 0;
  let total = 0;
  let dayCursor = atIst(start, 0);
  while (dayCursor < end) {
    if (isWorkingDay(dayCursor)) {
      const open = atIst(dayCursor, startHour);
      const close = atIst(dayCursor, endHour);
      const from = Math.max(open.getTime(), start.getTime());
      const to = Math.min(close.getTime(), end.getTime());
      if (to > from) total += (to - from) / HOUR_MS;
    }
    dayCursor = new Date(dayCursor.getTime() + DAY_MS);
  }
  return total;
};
