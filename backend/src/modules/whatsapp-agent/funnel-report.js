// Admin → WhatsApp → Analytics → Funnel: the funnel rows (funnel.js listFunnelEvents) as counts of
// people. Pure: the controller reads the rows and passes them in.
//
//   funnelRange({ from?, to?, now? })  → { from: "2026-11-30", to: "2026-12-29", gte: Date, lt: Date }
//                                         days in India time; default the last 30 days
//   buildFunnelReport(rows, { from, to, service?, engine?, serviceNames? })
//     → { from, to, engine, service, steps, totals, days, services, rows }
//        totals / each day / each service: { counts: { step: n }, conversion: { step: % | null } }
//
// A count is distinct phone numbers that reached the step (a number that saw two prices counts once).
// Conversion is a step's count over the step before it (talk_to_human: over "started"), as a whole
// percent, null when the step before has nobody. Steps recorded without a service ("started") count
// for the service the same number picked, so each service's funnel starts at "started".

import { ALL_SERVICES } from "./sales/constants.js";
import { FUNNEL_ENGINES, FUNNEL_STEPS } from "./funnel.js";
import { toStoredPhone } from "./stored-phone.js";

export const FUNNEL_STEP_LABELS = Object.freeze({
  started: "Started",
  service_picked: "Service picked",
  price_shown: "Price shown",
  proposal_made: "Proposal made",
  option_picked: "Option picked",
  paid: "20% paid",
  talk_to_human: "Talk to a human",
});

const LINEAR_STEPS = FUNNEL_STEPS.filter((step) => step !== "talk_to_human");
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;
export const NO_SERVICE = "none";

/** "2026-12-29" for a moment, in India time. */
export const istDay = (value) => new Date(new Date(value).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

const dayStart = (day) => new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_OFFSET_MS);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** The report's days (India time), from and to included. Bad or missing dates → the last 30 days. */
export const funnelRange = ({ from = null, to = null, now = Date.now() } = {}) => {
  let end = isDay(to) ? String(to) : istDay(now);
  let start = isDay(from) ? String(from) : istDay(dayStart(end).getTime() - 29 * DAY_MS);
  if (start > end) [start, end] = [end, start];
  if ((dayStart(end) - dayStart(start)) / DAY_MS >= MAX_DAYS) start = istDay(dayStart(end).getTime() - (MAX_DAYS - 1) * DAY_MS);
  return { from: start, to: end, gte: dayStart(start), lt: new Date(dayStart(end).getTime() + DAY_MS) };
};

/** One key per service: the Sales Bot's keys ("website", "store") become the service id (website_uiux). */
export const funnelServiceKey = (service) => {
  const raw = String(service ?? "").trim();
  if (!raw) return NO_SERVICE;
  const sales = ALL_SERVICES.find((entry) => entry.platformKey && (entry.key === raw || entry.priceService === raw));
  return sales?.platformKey || raw;
};

const serviceLabel = (key, names) => {
  if (key === NO_SERVICE) return "No service yet";
  if (names?.[key]) return names[key];
  const sales = ALL_SERVICES.find((entry) => entry.platformKey === key);
  return sales?.platformName || key;
};

const percent = (count, before) => (before > 0 ? Math.round((count / before) * 100) : null);

const emptySets = () => Object.fromEntries(FUNNEL_STEPS.map((step) => [step, new Set()]));

const summarize = (sets) => {
  const counts = Object.fromEntries(FUNNEL_STEPS.map((step) => [step, sets[step].size]));
  const conversion = {};
  LINEAR_STEPS.forEach((step, index) => {
    conversion[step] = index === 0 ? null : percent(counts[step], counts[LINEAR_STEPS[index - 1]]);
  });
  conversion.talk_to_human = percent(counts.talk_to_human, counts.started);
  return { counts, conversion };
};

export const buildFunnelReport = (rows = [], { from = null, to = null, now = Date.now(), service = null, engine = null, serviceNames = {} } = {}) => {
  const range = funnelRange({ from, to, now });
  const wantedEngine = FUNNEL_ENGINES.includes(engine) ? engine : null;
  const wantedService = service ? funnelServiceKey(service) : null;
  const events = (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      phone: toStoredPhone(row?.phone),
      step: row?.step,
      engine: row?.engine,
      service: row?.service ? funnelServiceKey(row.service) : null,
      at: new Date(row?.createdAt),
    }))
    .filter((event) => event.phone && FUNNEL_STEPS.includes(event.step) && !Number.isNaN(event.at.getTime()))
    .filter((event) => event.at >= range.gte && event.at < range.lt)
    .filter((event) => !wantedEngine || event.engine === wantedEngine)
    .sort((a, b) => a.at - b.at);

  // The service of a step recorded without one: the service the number picked (its latest one).
  const phoneService = new Map();
  for (const event of events) if (event.service) phoneService.set(event.phone, event.service);
  for (const event of events) event.service = event.service || phoneService.get(event.phone) || NO_SERVICE;
  const counted = wantedService ? events.filter((event) => event.service === wantedService) : events;

  const total = emptySets();
  const byDay = new Map();
  const byService = new Map();
  for (const event of counted) {
    total[event.step].add(event.phone);
    const day = istDay(event.at);
    if (!byDay.has(day)) byDay.set(day, emptySets());
    byDay.get(day)[event.step].add(event.phone);
    if (!byService.has(event.service)) byService.set(event.service, emptySets());
    byService.get(event.service)[event.step].add(event.phone);
  }

  const days = [];
  for (let at = range.gte.getTime(); at < range.lt.getTime(); at += DAY_MS) {
    const day = istDay(at);
    days.push({ day, ...summarize(byDay.get(day) || emptySets()) });
  }
  const services = [...byService.entries()]
    .map(([key, sets]) => ({ service: key, name: serviceLabel(key, serviceNames), ...summarize(sets) }))
    .sort((a, b) => b.counts.started - a.counts.started || b.counts.service_picked - a.counts.service_picked || a.name.localeCompare(b.name));

  return {
    from: range.from,
    to: range.to,
    engine: wantedEngine,
    service: wantedService,
    steps: FUNNEL_STEPS.map((id) => ({ id, label: FUNNEL_STEP_LABELS[id] })),
    totals: summarize(total),
    days,
    services,
    rows: counted.length,
  };
};
