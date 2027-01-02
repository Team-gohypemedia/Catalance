// Who gets the AI project manager's alerts (WS-A). Pure helpers plus small Prisma reads; no sending.
//
// An alert to the Catalance project manager ("PM" outbox rows) goes, at the moment it is sent, to:
//   1. the project's current project manager (Project.managerId),
//   2. else AiPmProject.humanPmId, unless that was only the admin fallback (settings.humanPmFallback),
//   3. else the Rules "Default project manager" (AI PM Control → Rules → Alert contacts),
//   4. else the old fallback: the AI project's admin, or the oldest ADMIN.
// WhatsApp goes to that person's phone, else to the Rules team WhatsApp numbers; email to their email,
// else to the team emails. "Also send every alert to the team" copies the team every time. Phone
// numbers are never stored in full in a log: deliveries keep a masked number (91******8703).

import { alertEmailOf } from "../../lib/alert-email.js"; // round 8 (P2)

export const PM_SOURCE = Object.freeze({
  PROJECT_MANAGER: "project_manager",
  AI_PM: "ai_pm",
  DEFAULT_PM: "default_pm",
  ADMIN: "admin",
  ROUTED: "routed", // round 5 (P2): a request for a person, addressed to the person-request.js choice
});

export const PM_SOURCE_LABELS = Object.freeze({
  project_manager: "the project's project manager",
  ai_pm: "the project manager the AI started with",
  default_pm: "the default project manager (AI PM Control → Rules)",
  admin: "an admin (no project manager is assigned)",
  team: "the team contacts (AI PM Control → Rules)",
  routed: "the manager chosen for a request for a person (the manager of the project's service first)",
});

export const MAX_TEAM_CONTACTS = 5;
export const ALERT_USER_SELECT = Object.freeze({ id: true, fullName: true, email: true, phoneNumber: true, phone: true, status: true });
const STAFF_ROLES = ["PROJECT_MANAGER", "ADMIN"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/;

const text = (value) => String(value ?? "").trim();
const digits = (value) => String(value ?? "").replace(/\D/g, "");

/** WhatsApp number with country code (same rule as messenger.whatsappNumber): 10 digits get 91 in front. */
export const whatsappDigits = (value) => {
  const d = digits(value);
  if (d.length === 10) return `91${d}`;
  if (d.length === 11 && d.startsWith("0")) return `91${d.slice(1)}`;
  return d;
};

/** A number WhatsApp can reach: country code + number, 11 to 15 digits. */
export const isWhatsappNumber = (value) => {
  const d = whatsappDigits(value);
  return d.length >= 11 && d.length <= 15 && !/^0/.test(d);
};

/** "918882858703" → "91******8703". Short or empty values are fully hidden. */
export const maskPhone = (value) => {
  const d = digits(value);
  if (!d) return "";
  if (d.length < 7) return "*".repeat(d.length);
  return `${d.slice(0, 2)}${"*".repeat(d.length - 6)}${d.slice(-4)}`;
};

/** "swarn@gmail.com" → "s***@gmail.com". */
export const maskEmail = (value) => {
  const email = text(value);
  const at = email.indexOf("@");
  if (at < 1) return email ? "***" : "";
  return `${email[0]}***${email.slice(at)}`;
};

export const isEmail = (value) => EMAIL_RE.test(text(value)) && text(value).length <= 254;

const firstName = (name) => text(name).split(/\s+/)[0] || "";

/** The person's WhatsApp digits ("" when none). Profile saves both phoneNumber and phone. */
export const phoneOf = (user) => {
  const value = whatsappDigits(user?.phoneNumber || user?.phone);
  return value.length >= 11 ? value : "";
};

export const emailOf = (user) => (isEmail(user?.email) ? text(user.email) : "");

/**
 * Round 3: an Indian mobile number → "+91" and 10 digits (first digit 6 to 9), else "". Spaces, dashes
 * and brackets are fine; "+91", "91" or "0" may come first. Any other country code is refused.
 */
export const normalizeIndianMobile = (value) => {
  const raw = text(value);
  if (!raw || raw.length > 24 || /[^\d\s()+-]/.test(raw)) return "";
  if (raw.includes("+") && !/^\(?\s*\+\s*91/.test(raw)) return "";
  let d = digits(raw);
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : "";
};

/** The person's WhatsApp number masked for a screen or a log ("91******8703"), or "" when none. */
export const maskedPhoneOf = (user) => maskPhone(phoneOf(user));

const isActive = (user) => !user?.status || String(user.status).toUpperCase() === "ACTIVE";

// ------------------------------------------------------------------ settings values

/**
 * Team WhatsApp numbers from the Rules editor → { ok, value, error }. Each number is normalised to
 * country code + number; duplicates are dropped; at most 5.
 */
export const checkPhoneList = (raw, label = "Team WhatsApp numbers") => {
  if (raw === "" || raw === null || raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: `"${label}" must be a list of numbers.` };
  const out = [];
  for (const item of raw) {
    const value = text(item);
    if (!value) continue;
    if (!isWhatsappNumber(value)) {
      return { ok: false, error: `"${label}": "${value.slice(0, 30)}" is not a WhatsApp number. Write the country code and the number, for example 919876543210.` };
    }
    const normal = whatsappDigits(value);
    if (!out.includes(normal)) out.push(normal);
  }
  if (out.length > MAX_TEAM_CONTACTS) return { ok: false, error: `"${label}": at most ${MAX_TEAM_CONTACTS} numbers.` };
  return { ok: true, value: out };
};

/** Team emails → { ok, value, error }. Lowercased, duplicates dropped, at most 5. */
export const checkEmailList = (raw, label = "Team emails") => {
  if (raw === "" || raw === null || raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: `"${label}" must be a list of email addresses.` };
  const out = [];
  for (const item of raw) {
    const value = text(item).toLowerCase();
    if (!value) continue;
    if (!isEmail(value)) return { ok: false, error: `"${label}": "${value.slice(0, 60)}" is not an email address.` };
    if (!out.includes(value)) out.push(value);
  }
  if (out.length > MAX_TEAM_CONTACTS) return { ok: false, error: `"${label}": at most ${MAX_TEAM_CONTACTS} email addresses.` };
  return { ok: true, value: out };
};

/** A user id for the "Default project manager" pick: "" (nobody) or an id. */
export const checkUserId = (raw, label = "Default project manager") => {
  if (raw === "" || raw === null || raw === undefined) return { ok: true, value: "" };
  const value = text(raw);
  return ID_RE.test(value) ? { ok: true, value } : { ok: false, error: `"${label}": choose a person from the list.` };
};

/** The alert contacts part of the Rules (resolved settings), safe defaults when missing. */
export const alertContactsOf = (rules) => ({
  defaultPmId: text(rules?.alertDefaultPmId) || null,
  teamPhones: checkPhoneList(Array.isArray(rules?.alertTeamPhones) ? rules.alertTeamPhones : []).value || [],
  teamEmails: checkEmailList(Array.isArray(rules?.alertTeamEmails) ? rules.alertTeamEmails : []).value || [],
  copyTeam: rules?.alertCopyTeam === true,
});

// ------------------------------------------------------------------ the person

const findUser = async (prisma, id) => {
  if (!id || typeof prisma?.user?.findUnique !== "function") return null;
  try {
    return await prisma.user.findUnique({ where: { id }, select: ALERT_USER_SELECT });
  } catch {
    return null;
  }
};

/**
 * The person a PM alert of this AI project goes to now → { user, source, managerId }.
 * Never throws; `user` is null only when there is no admin at all.
 */
export const resolvePmPerson = async ({ prisma, aiProject, rules = null }) => {
  let managerId = null;
  if (aiProject?.projectId && typeof prisma?.project?.findUnique === "function") {
    try {
      const project = await prisma.project.findUnique({ where: { id: aiProject.projectId }, select: { managerId: true } });
      managerId = project?.managerId || null;
    } catch {
      managerId = null;
    }
  }
  if (managerId) {
    const user = await findUser(prisma, managerId);
    if (user) return { user, source: PM_SOURCE.PROJECT_MANAGER, managerId };
  }
  const settings = aiProject?.settings && typeof aiProject.settings === "object" ? aiProject.settings : {};
  if (aiProject?.humanPmId && !settings.humanPmFallback) {
    const user = await findUser(prisma, aiProject.humanPmId);
    if (user) return { user, source: PM_SOURCE.AI_PM, managerId };
  }
  const { defaultPmId } = alertContactsOf(rules);
  if (defaultPmId) {
    const user = await findUser(prisma, defaultPmId);
    if (user && isActive(user)) return { user, source: PM_SOURCE.DEFAULT_PM, managerId };
  }
  if (aiProject?.humanPmId) {
    const user = await findUser(prisma, aiProject.humanPmId);
    if (user) return { user, source: PM_SOURCE.ADMIN, managerId };
  }
  if (typeof prisma?.user?.findFirst === "function") {
    try {
      const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, select: ALERT_USER_SELECT, orderBy: { createdAt: "asc" } });
      if (admin) return { user: admin, source: PM_SOURCE.ADMIN, managerId };
    } catch {
      // no admin readable: nobody
    }
  }
  return { user: null, source: null, managerId };
};

/**
 * Where one channel of a PM alert goes → { primary: target|null, team: [target], copyTeam }.
 * target = { key, address, masked, name, userId, source, team }
 */
export const alertTargets = ({ channel, person, source, contacts }) => {
  const isWhatsapp = channel === "WHATSAPP";
  // round 8 (P2): email goes to the person's alert email when an admin set one (lib/alert-email.js), else the login email.
  const address = person ? (isWhatsapp ? phoneOf(person) : alertEmailOf(person)) : "";
  const primary = address
    ? {
        key: `user:${person.id}`,
        address,
        masked: isWhatsapp ? maskPhone(address) : maskEmail(address),
        name: text(person.fullName) || "the project manager",
        userId: person.id,
        source,
        team: false,
      }
    : null;
  const list = isWhatsapp ? contacts.teamPhones : contacts.teamEmails;
  const team = list
    .filter((value) => value !== address)
    .map((value) => {
      const masked = isWhatsapp ? maskPhone(value) : maskEmail(value);
      return { key: `team:${masked}`, address: value, masked, name: "Catalance team", userId: null, source: "team", team: true };
    });
  return { primary, team, copyTeam: contacts.copyTeam };
};

/** Short "who" for a delivery: "Swarn (91******8703)". */
export const describeTarget = (target) => (target ? `${target.name}${target.masked ? ` (${target.masked})` : ""}` : "");

// ------------------------------------------------------------------ staff list for the Rules pick

/**
 * Active project managers and admins for the "Default project manager" pick: name and whether they
 * have WhatsApp / email. Never the numbers themselves. → [{ value, label, role, hasWhatsapp, hasEmail }]
 */
export const listAlertStaff = async ({ prisma, limit = 300 } = {}) => {
  if (typeof prisma?.user?.findMany !== "function") return [];
  try {
    const rows = await prisma.user.findMany({
      where: { status: "ACTIVE", OR: [{ role: { in: STAFF_ROLES } }, { roles: { hasSome: STAFF_ROLES } }] },
      select: { id: true, fullName: true, email: true, phoneNumber: true, phone: true, role: true, roles: true },
      orderBy: { fullName: "asc" },
      take: limit,
    });
    return (rows || []).map((user) => {
      const roles = [user.role, ...(Array.isArray(user.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
      return {
        value: user.id,
        label: text(user.fullName) || "Unnamed",
        role: roles.includes("PROJECT_MANAGER") ? "PROJECT_MANAGER" : "ADMIN",
        hasWhatsapp: Boolean(phoneOf(user)),
        hasEmail: Boolean(emailOf(user)),
      };
    });
  } catch {
    return [];
  }
};

// ------------------------------------------------------------------ plain reasons

const lower = (value) => String(value ?? "").toLowerCase();

/**
 * One failed delivery in plain words for the team. `delivery` is an outbox deliveries entry;
 * `name` the person it was for; `role` the outbox toRole.
 */
export const plainDeliveryReason = (delivery = {}, { name = "", role = "PM" } = {}) => {
  const who = text(delivery?.recipient?.name) || text(name) || (role === "PM" ? "the project manager" : role === "CLIENT" ? "the client" : role === "FREELANCER" ? "the expert" : "this person");
  const error = lower(delivery?.error);
  const channel = String(delivery?.channel || "").toUpperCase();
  const pm = role === "PM";
  if (channel === "WHATSAPP") {
    if (error.includes("no_phone")) {
      return pm
        ? `No WhatsApp number for ${who}. Add it to their profile or set a team number in AI PM Control → Rules.`
        : `No WhatsApp number for ${who}. Add it to their profile.`;
    }
    if (error.includes("missing_config") || error === "not_configured") return "WhatsApp is not set up on this server (the WhatsApp settings are missing).";
    if (error.includes("window_closed") || delivery?.code === 131047) {
      const why = error.split("template:")[1]?.trim();
      return `${who} has not written to the business number in the last 24 hours, and the WhatsApp notification template was not delivered${why ? ` (${why})` : ""}.`;
    }
    if (error.includes("template:")) return `WhatsApp did not deliver it to ${who}${delivery?.to ? ` (${delivery.to})` : ""}: ${error.slice(0, 160)}.`;
    return `WhatsApp did not send it to ${who}${delivery?.to ? ` (${delivery.to})` : ""}${error ? `: ${error.slice(0, 160)}` : ""}.`;
  }
  if (channel === "EMAIL") {
    if (error.includes("no_email")) {
      return pm
        ? `No email address for ${who}. Add it to their profile or set a team email in AI PM Control → Rules.`
        : `No email address for ${who}. Add it to their profile.`;
    }
    if (error === "not_configured") return "Email is not set up on this server.";
    if (error === "not_sent") return `The email server did not accept the email to ${who}. Check the email settings.`;
    return `The email to ${who} was not sent${error ? `: ${error.slice(0, 160)}` : ""}.`;
  }
  if (channel === "CHAT") {
    if (error.includes("no_conversation")) return "The project chat could not be found.";
    return `The project chat message was not saved${error ? `: ${error.slice(0, 160)}` : ""}.`;
  }
  if (error.includes("no_channels")) return "No way to send this message was chosen.";
  return error ? `Not sent: ${error.slice(0, 160)}.` : "Not sent.";
};

/** Every failed delivery of an outbox row in plain words (duplicates removed). */
export const plainRowReasons = (row = {}, { name = "" } = {}) => {
  const list = Array.isArray(row.deliveries) ? row.deliveries : [];
  const failed = list.filter((delivery) => delivery && delivery.ok === false);
  const reasons = failed.map((delivery) => plainDeliveryReason(delivery, { name, role: row.toRole }));
  if (!reasons.length && row.error && (row.status === "FAILED" || row.status === "PARTIAL")) reasons.push(`Not sent: ${String(row.error).slice(0, 200)}.`);
  return [...new Set(reasons)];
};

export const __testables = { firstName, isActive };
