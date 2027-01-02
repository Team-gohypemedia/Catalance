// Pass / fail checks of one Test lab run (Test lab → "Run all"). Pure: they read only what the run shows
// (messages, decisions, plan dates, warnings), never the engine's internals.
//
//   evaluateLabRun(result, { scenarioId, serviceKey, rules, handlingOf }) → [{ id, label, passed, detail }]
//     handlingOf(escalation { type, dedupeKey, triedSoFar }) → "ai" | "ai_tell" | "manager" (Rules "Who handles each event";
//     null or no function: the alert check is left out). Round 8 (P1): an escalation that carries the handling
//     the run recorded (escalation.handling, set by the simulator) uses that one; handlingOf is the fallback.
//   soldTimelineFor(serviceKey) → { timeline, days }   the old fixed sold time, used only for a run that does not
//     say what it was sold at (round 6: the simulator sells at the service's price row time and returns
//     result.soldTime { text, days }, and plan_fits uses those days)

import { istDateKey, isWorkingDay } from "../clock.js";

export const soldTimelineFor = (serviceKey) => {
  if (serviceKey === "website") return { timeline: "3 weeks", days: 21 };
  if (serviceKey === "social_media") return { timeline: "1 month", days: 30 };
  return { timeline: "6 weeks", days: 42 };
};

const DAY_MS = 24 * 60 * 60 * 1000;
const ROUND_NUMBER = /\b(?:change\s+)?round\s*#?\d+|\b\d+\s+(?:change\s+|more\s+)?rounds?\b|\bchange\s+\d+\s+of\s+\d+/i;
const ASKING_KINDS = new Set(["INPUT_REQUEST", "PAYMENT_REQUEST"]);
const NOT_SENT = new Set(["BLOCKED", "DISCARDED"]);

const list = (value) => (Array.isArray(value) ? value : []);
const plain = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const short = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > 140 ? `${text.slice(0, 140)}...` : text;
};

/** Every message of the run that would reach someone, with the step it belongs to. */
const messagesOf = (result) =>
  list(result?.steps).flatMap((step, index) =>
    list(step.messages)
      .filter((message) => !NOT_SENT.has(String(message.status || "").toUpperCase()))
      .map((message) => ({ ...message, step: index }))
  );

const check = (id, label, problems) => ({ id, label, passed: !problems.length, detail: problems.length ? short(problems[0]) : "" });

const ranCleanly = (result) => {
  const problems = [
    ...list(result?.warnings).filter((warning) => /reported a problem|It failed:|time limit/i.test(warning)),
    ...list(result?.steps).map((step) => step.problem).filter((problem) => /It failed|did not start|was not understood/i.test(problem || "")),
  ];
  return check("ran", "The run finished without errors", problems);
};

/** Per phase approval: an approval request belongs to a whole part, and each part is asked for once
 * (again only after the client asked for a change). */
const oneApprovalPerPart = (result) => {
  const problems = [];
  const asked = new Map(); // part name -> asked and no change request since
  list(result?.steps).forEach((step, index) => {
    if (list(step.reads).some((read) => read.type === "CHANGE_REQUEST" || read.type === "QUALITY")) asked.clear();
    const requests = list(step.messages).filter(
      (message) => message.to === "CLIENT" && message.kind === "APPROVAL_REQUEST" && !NOT_SENT.has(String(message.status || "").toUpperCase())
    );
    if (!requests.length) return;
    const parts = list(step.awaiting);
    if (!parts.length) {
      problems.push(`Step ${index + 1} asked the client to approve while no whole part was waiting: ${requests[0].body}`);
      return;
    }
    if (requests.length > parts.length) problems.push(`Step ${index + 1} sent ${requests.length} approval requests for ${parts.length} part(s).`);
    const fresh = parts.filter((part) => !asked.has(part));
    if (!fresh.length) problems.push(`Step ${index + 1} asked again for the approval of "${parts[0]}".`);
    for (const part of parts) asked.set(part, true);
  });
  return check("one_approval_per_part", "One approval for each part", problems);
};

const handoverReached = (result) =>
  check("handover", "The handover reaches the client", messagesOf(result).some((message) => message.to === "CLIENT" && message.kind === "HANDOVER") ? [] : ["No handover message was sent to the client."]);

/** Round 6 (R2): the run's own sold time (result.soldTime, the service's price row) when it has one. */
const soldOf = (result, serviceKey) => {
  const days = Number(result?.soldTime?.days);
  if (Number.isFinite(days) && days > 0) return { days: Math.round(days), text: String(result.soldTime.text || "").trim() };
  return { days: soldTimelineFor(serviceKey).days, text: "" };
};

// Round 6 (R2): the plan builder gives every part at least one working day (plan-builder.js buildPlan), so a
// project with 4 parts sold as "Same or next day" ends on the 4th working day. That floor is allowed, and named.
const floorDaysOf = (startDate, parts) => {
  let cursor = Date.parse(`${istDateKey(startDate)}T06:30:00Z`); // noon, India time
  let days = 0;
  for (let found = 0; found < parts && days < 400; ) {
    cursor += DAY_MS;
    days += 1;
    if (isWorkingDay(new Date(cursor))) found += 1;
  }
  return days;
};

const planFits = (result, serviceKey) => {
  const { startDate, endDate } = result?.plan || {};
  if (!startDate || !endDate) return null;
  const sold = soldOf(result, serviceKey);
  const dayOf = (value) => Date.parse(`${istDateKey(value)}T00:00:00Z`); // calendar days, India time
  const days = Math.round((dayOf(endDate) - dayOf(startDate)) / DAY_MS);
  const parts = list(result?.project?.phases).length;
  const floor = parts > 0 ? floorDaysOf(startDate, parts) : 0;
  const allowed = Math.max(sold.days, floor);
  const label =
    `The plan fits the sold time (${sold.days} days${sold.text ? `, sold as "${sold.text}"` : ""})` +
    (floor > sold.days ? `, or one working day for each of the ${parts} parts (${floor} days)` : "");
  return check("plan_fits", label, days <= allowed ? [] : [`The plan takes ${days} days, but ${allowed} days were sold.`]);
};

/** No person is alerted about something Rules give to the AI alone. */
const alertsFollowRules = (result, handlingOfRules) => {
  // round 8 (P1): the handling the engine recorded for the row wins over the Rules read now
  const handlingOf = (escalation) => (typeof escalation?.handling === "string" && escalation.handling ? escalation.handling : handlingOfRules(escalation));
  const problems = [];
  const aiOnly = [];
  list(result?.steps).forEach((step, index) => {
    const own = list(step.escalations);
    for (const escalation of own) if (handlingOf(escalation) === "ai") aiOnly.push(escalation);
    const alerts = list(step.messages).filter((message) => message.to === "PM" && !NOT_SENT.has(String(message.status || "").toUpperCase()));
    if (!alerts.length) return;
    const named = aiOnly.find((escalation) => escalation.title && alerts.some((message) => plain(`${message.subject || ""} ${message.body}`).includes(plain(escalation.title))));
    const onlyAi = own.length > 0 && own.every((escalation) => handlingOf(escalation) === "ai");
    if (named || onlyAi) problems.push(`Step ${index + 1} alerted a person about "${(named || own[0]).title}", which the AI handles alone.`);
  });
  return check("alerts", "No person alerted outside \"Who handles each event\"", problems);
};

const noRoundNumbers = (result) =>
  check(
    "no_round_numbers",
    "No change round numbers in any message",
    messagesOf(result)
      .filter((message) => ROUND_NUMBER.test(`${message.subject || ""}\n${message.body || ""}`))
      .map((message) => message.body)
  );

/** The same request sent twice, or the same listed item asked for in two requests. Reminders do not count. */
const notAskedTwice = (result) => {
  const problems = [];
  const bodies = new Set();
  const items = new Set();
  for (const message of messagesOf(result)) {
    if (message.to !== "CLIENT" || !ASKING_KINDS.has(message.kind)) continue;
    const body = plain(message.body);
    if (bodies.has(body)) problems.push(`The client got the same request twice: ${message.body}`);
    bodies.add(body);
    if (message.kind !== "INPUT_REQUEST") continue;
    for (const line of String(message.body || "").split("\n")) {
      const item = /^\s*(?:\d{1,2}[.)]|[-•*])\s+(.+)$/.exec(line);
      if (!item) continue;
      const key = plain(item[1]);
      if (items.has(key)) problems.push(`The client was asked twice for: ${item[1]}`);
      items.add(key);
    }
  }
  return check("not_asked_twice", "The client is never asked twice for the same thing", problems);
};

export const evaluateLabRun = (result, { scenarioId = null, serviceKey = null, rules = null, handlingOf = null } = {}) => {
  const perPart = rules?.clientApproves !== "per_task"; // Rules "Client approves"
  return [
    ranCleanly(result),
    perPart ? oneApprovalPerPart(result) : null,
    scenarioId === "final-handover" ? handoverReached(result) : null,
    planFits(result, serviceKey || result?.project?.serviceKey),
    typeof handlingOf === "function" ? alertsFollowRules(result, handlingOf) : null,
    noRoundNumbers(result),
    notAskedTwice(result),
  ].filter(Boolean);
};

