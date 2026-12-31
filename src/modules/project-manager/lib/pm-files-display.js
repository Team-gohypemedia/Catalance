// Plain-words display helpers for the PM Messages, Meetings, Availability and Create project pages.
// Dates and times are always shown in India time (Asia/Kolkata): "30 Dec 2026",
// "30 Dec, 11:00 PM IST". No React and no network, so node:test covers them
// (src/shared/lib/__tests__/pm-files-display.test.mjs).

export const IST_TIME_ZONE = "Asia/Kolkata";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_INDEX = Object.freeze({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 });

const IST_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

const toTime = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (value === null || value === undefined || value === "") return NaN;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
};

const pad = (value) => String(value).padStart(2, "0");

/**
 * The India-time parts of a moment, or null for a bad date.
 * → { year, month (0-11), day, hour (0-23), minute, weekday (0 = Sun), dayKey: "YYYY-MM-DD" }
 */
export const istParts = (value) => {
  const time = toTime(value);
  if (!Number.isFinite(time)) return null;
  const parts = {};
  IST_FORMAT.formatToParts(new Date(time)).forEach((part) => {
    parts[part.type] = part.value;
  });
  const year = Number(parts.year);
  const month = Number(parts.month) - 1;
  const day = Number(parts.day);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    dayKey: `${year}-${pad(month + 1)}-${pad(day)}`,
  };
};

/** "9:00 AM", "12:00 PM", "12:00 AM" (hour 0 or 24). */
export const formatClock = (hour, minute = 0) => {
  const h = ((Number(hour) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Number(minute) || 0));
  const period = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${pad(m)} ${period}`;
};

/** "11:00 PM" in India time, or "". */
export const formatIstTime = (value) => {
  const parts = istParts(value);
  return parts ? formatClock(parts.hour, parts.minute) : "";
};

/** "30 Dec 2026" in India time, or "". */
export const formatIstDate = (value) => {
  const parts = istParts(value);
  return parts ? `${parts.day} ${MONTHS[parts.month]} ${parts.year}` : "";
};

/** "30 Dec, 11:00 PM IST", or "". */
export const formatIstDateTime = (value) => {
  const parts = istParts(value);
  return parts ? `${parts.day} ${MONTHS[parts.month]}, ${formatClock(parts.hour, parts.minute)} IST` : "";
};

/**
 * "30 Dec, 11:00 PM to 12:00 AM IST"; when the end is on another India day:
 * "30 Dec, 11:00 PM to 31 Dec, 1:00 AM IST". Without a good end, only the start. "" for a bad start.
 */
export const formatIstRange = (startsAt, endsAt) => {
  const start = istParts(startsAt);
  if (!start) return "";
  const startText = `${start.day} ${MONTHS[start.month]}, ${formatClock(start.hour, start.minute)}`;
  const end = istParts(endsAt);
  if (!end || toTime(endsAt) <= toTime(startsAt)) return `${startText} IST`;
  // A meeting that ends at midnight still reads as one evening.
  const endsAtMidnightNextDay =
    end.hour === 0 && end.minute === 0 && toTime(endsAt) - toTime(startsAt) <= 24 * 60 * 60 * 1000;
  const sameDay = end.dayKey === start.dayKey || endsAtMidnightNextDay;
  const endText = sameDay
    ? formatClock(end.hour, end.minute)
    : `${end.day} ${MONTHS[end.month]}, ${formatClock(end.hour, end.minute)}`;
  return `${startText} to ${endText} IST`;
};

/** The India day key ("YYYY-MM-DD") of a moment, or "". */
export const toIstDayKey = (value) => istParts(value)?.dayKey || "";

/**
 * A calendar day ("YYYY-MM-DD", or a Date read as its local day) in words: "Wed 30 Dec 2026".
 * Options: weekday (default true), year (default true).
 */
export const formatDayKey = (value, { weekday = true, year = true } = {}) => {
  let y;
  let m;
  let d;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return "";
    [y, m, d] = [value.getFullYear(), value.getMonth(), value.getDate()];
  } else {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return "";
    [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  }
  const date = new Date(Date.UTC(y, m, d));
  if (!Number.isFinite(date.getTime()) || date.getUTCMonth() !== m) return "";
  const text = `${d} ${MONTHS[m]}${year ? ` ${y}` : ""}`;
  return weekday ? `${WEEKDAYS[date.getUTCDay()]} ${text}` : text;
};

/** "10:00 AM to 1:00 PM IST" for whole hours (24 means midnight at the end of the day). */
export const formatHourRange = (startHour, endHour) =>
  `${formatClock(startHour)} to ${formatClock(endHour)} IST`;

/** Whole hours from `from` up to, but not including, `to`: hoursBetween(10, 13) → [10, 11, 12]. */
export const hoursBetween = (from, to) => {
  const start = Number(from);
  const end = Number(to);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 24 || end <= start) return [];
  return Array.from({ length: end - start }, (_, index) => start + index);
};

/**
 * Hour slots ({ startHour, endHour, isBooked }) joined into ranges, earliest first: back-to-back
 * slots with the same booked state become one range.
 * → [{ startHour, endHour, booked, hours: [startHour of each slot] }]
 */
export const groupHourRanges = (slots) => {
  const rows = (Array.isArray(slots) ? slots : [])
    .map((slot) => ({
      startHour: Number(slot?.startHour),
      endHour: Number(slot?.endHour ?? Number(slot?.startHour) + 1),
      booked: Boolean(slot?.isBooked ?? slot?.booked),
    }))
    .filter((slot) => Number.isInteger(slot.startHour) && Number.isInteger(slot.endHour) && slot.endHour > slot.startHour)
    .sort((left, right) => left.startHour - right.startHour);

  const ranges = [];
  rows.forEach((slot) => {
    const last = ranges[ranges.length - 1];
    if (last && last.booked === slot.booked && last.endHour === slot.startHour) {
      last.endHour = slot.endHour;
      last.hours.push(slot.startHour);
      return;
    }
    if (last && slot.startHour < last.endHour) return; // the same hour twice
    ranges.push({ ...slot, hours: [slot.startHour] });
  });
  return ranges;
};

/**
 * The day ("YYYY-MM-DD") an availability slot belongs to. The API sends the date as
 * "2026-12-30T06:30:00.000Z" (or "2026-12-30"), so its first ten characters are the day.
 * A Date is read as its local day.
 */
export const toSlotDayKey = (value) => {
  if (typeof value === "string") {
    const match = value.match(/^\d{4}-\d{2}-\d{2}/);
    if (match) return match[0];
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * The start hours to save for one day, after adding `add` and taking away `remove`.
 * POST /appointments/availability replaces every open hour of that day, so the list must hold
 * every hour that should stay. Booked hours always stay (the server keeps them anyway).
 * → sorted start hours, no repeats, each 0 to 23.
 */
export const nextAvailabilityHours = (daySlots, { add = [], remove = [] } = {}) => {
  const hours = new Set();
  const booked = new Set();
  (Array.isArray(daySlots) ? daySlots : []).forEach((slot) => {
    const hour = Number(slot?.startHour);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return;
    hours.add(hour);
    if (slot?.isBooked) booked.add(hour);
  });
  (Array.isArray(add) ? add : []).forEach((value) => {
    const hour = Number(value);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) hours.add(hour);
  });
  (Array.isArray(remove) ? remove : []).forEach((value) => {
    const hour = Number(value);
    if (!booked.has(hour)) hours.delete(hour);
  });
  return Array.from(hours).sort((left, right) => left - right);
};

/**
 * Availability slots grouped by day, earliest day first.
 * → [{ dayKey, ranges: groupHourRanges(...), openHours, bookedHours }]
 */
export const groupSlotsByDay = (slots) => {
  const byDay = new Map();
  (Array.isArray(slots) ? slots : []).forEach((slot) => {
    const dayKey = toSlotDayKey(slot?.date);
    if (!dayKey) return;
    const rows = byDay.get(dayKey) || [];
    rows.push(slot);
    byDay.set(dayKey, rows);
  });
  return Array.from(byDay.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dayKey, rows]) => {
      const ranges = groupHourRanges(rows);
      const bookedHours = ranges.filter((range) => range.booked).reduce((total, range) => total + range.hours.length, 0);
      const allHours = ranges.reduce((total, range) => total + range.hours.length, 0);
      return { dayKey, ranges, openHours: allHours - bookedHours, bookedHours };
    });
};

// ---------------------------------------------------------------------------------------------
// Money

/** Whole rupees with Indian grouping: 85000 → "₹85,000", 1234567 → "₹12,34,567". Bad or negative → "₹0". */
export const formatRupeeAmount = (value) => {
  const amount = Number(value);
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `₹${safe.toLocaleString("en-IN")}`;
};

/**
 * A payment plan ({ parts: [{ percentage, label }] }) applied to a total budget:
 * → [{ percentage, label (English words), amount (whole rupees), exact (no rounding needed) }]
 * The amounts add up to the total: the last part takes what rounding leaves.
 * With no total (0 or bad), amount is null.
 */
export const splitBudgetByPlan = (plan, total) => {
  const parts = Array.isArray(plan?.parts) ? plan.parts : [];
  const budget = Number(total);
  const hasBudget = Number.isFinite(budget) && budget > 0;
  let given = 0;
  return parts.map((entry, index) => {
    const percentage = Number(entry?.percentage) || 0;
    const label = typeof entry?.label === "string" ? entry.label : String(entry?.label?.en || "");
    if (!hasBudget) return { percentage, label, amount: null, exact: true };
    const raw = (budget * percentage) / 100;
    const amount = index === parts.length - 1 ? Math.round(budget - given) : Math.round(raw);
    given += amount;
    return { percentage, label, amount, exact: index === parts.length - 1 ? true : Number.isInteger(raw) };
  });
};

// ---------------------------------------------------------------------------------------------
// Meetings

const upper = (value) => String(value || "").trim().toUpperCase();

/** Who is invited, in words: BOTH → "Client and expert", CLIENT → "Client only", FREELANCER → "Expert only". */
export const describeAudience = (scope) => {
  const key = upper(scope);
  if (key === "CLIENT") return "Client only";
  if (key === "FREELANCER") return "Expert only";
  return "Client and expert";
};

/**
 * Where a meeting goes on the Meetings page: "requests" (a booking by a client or expert that
 * waits for the PM's answer), "upcoming" (not ended, not cancelled or declined) or "past".
 */
export const meetingSectionOf = (meeting, { isRequest = false, now = Date.now() } = {}) => {
  const status = upper(meeting?.status);
  if (status === "CANCELLED" || status === "REJECTED") return "past";
  const nowTime = toTime(now);
  const end = toTime(meeting?.endsAt);
  const start = toTime(meeting?.startsAt);
  const ended = Number.isFinite(end) ? end <= nowTime : !(Number.isFinite(start) && start >= nowTime);
  if (ended) return "past";
  return isRequest && status === "PENDING" ? "requests" : "upcoming";
};

/**
 * A meeting's state in plain words with a colour tone for its dot:
 * green done, blue in progress or booked, amber waiting, grey cancelled.
 * → { label, tone }
 */
export const meetingStatusInfo = (meeting, { isRequest = false, now = Date.now() } = {}) => {
  const status = upper(meeting?.status);
  if (status === "CANCELLED") return { label: "Cancelled", tone: "grey" };
  if (status === "REJECTED") return { label: "Declined", tone: "grey" };
  const nowTime = toTime(now);
  const start = toTime(meeting?.startsAt);
  const end = toTime(meeting?.endsAt);
  if (Number.isFinite(end) && end <= nowTime) {
    return status === "PENDING" ? { label: "Not answered in time", tone: "grey" } : { label: "Done", tone: "green" };
  }
  if (status === "PENDING") {
    return isRequest ? { label: "Waiting for your answer", tone: "amber" } : { label: "Waiting for approval", tone: "amber" };
  }
  if (Number.isFinite(start) && start <= nowTime) return { label: "Happening now", tone: "blue" };
  return { label: "Coming up", tone: "blue" };
};

/** Tailwind classes for a status dot of each tone. */
export const STATUS_DOT_CLASS = Object.freeze({
  green: "bg-emerald-500",
  blue: "bg-sky-500",
  amber: "bg-amber-500",
  red: "bg-rose-500",
  grey: "bg-slate-400",
});

const conflictTitle = (conflict) => {
  const title = String(conflict?.title || "").trim();
  if (title) return `'${title}'`;
  return upper(conflict?.type) === "DISPUTE" ? "a dispute call" : "a meeting";
};

const conflictTime = (conflict) => {
  if (conflict?.startsAt && Number.isFinite(toTime(conflict.startsAt))) return `${formatIstTime(conflict.startsAt)} IST`;
  const startHour = conflict?.startHour;
  if (startHour !== null && startHour !== undefined && startHour !== "" && Number.isInteger(Number(startHour))) {
    return `${formatClock(Number(startHour))} IST`;
  }
  if (conflict?.meetingDate && Number.isFinite(toTime(conflict.meetingDate))) return `${formatIstTime(conflict.meetingDate)} IST`;
  return "";
};

/**
 * The clash in one plain sentence plus what to do:
 * "You already have 'Kite Logistics call' at 11:00 AM IST. Pick another time or schedule anyway."
 * action "move" ends with "move it anyway".
 */
export const describeConflictSentence = (conflicts, { action = "schedule" } = {}) => {
  const rows = (Array.isArray(conflicts) ? conflicts : []).filter((row) => row && typeof row === "object");
  const next = action === "move" ? "Pick another time or move it anyway." : "Pick another time or schedule anyway.";
  if (rows.length === 0) return `This time clashes with another meeting. ${next}`;
  const first = rows[0];
  const time = conflictTime(first);
  const more = rows.length - 1;
  const moreText = more > 0 ? ` and ${more} more ${more === 1 ? "meeting" : "meetings"} at this time` : "";
  return `You already have ${conflictTitle(first)}${time ? ` at ${time}` : " at this time"}${moreText}. ${next}`;
};
