// "Talk to an expert" (spec: "Talk to an expert"), high-value alerts and team alerts.
//
// talkLink opens a WhatsApp chat with the admin number (settings talk_to_expert.number, default
// +91 84477 88703) with the details already typed (answers.js talk_prefill). Alerts go to every
// talk_to_expert.alertWhatsapp number (approved template) and every alertEmails address; when there is
// no alert email, the existing admin handoff notification (in-app) is used as well.

import {
  BUSINESS_HOURS,
  BUSINESSES,
  ALL_SERVICES,
  DEFAULT_TALK_TO_EXPERT_NUMBER,
  HIGH_VALUE_THRESHOLD,
  QUIET_HOURS,
  SETTING_KEYS,
  proposalPagePath,
} from "./constants.js";

export const TALK_DEDUPE_MS = 10 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata, no daylight saving

const DEFAULT_TALK = Object.freeze({
  number: DEFAULT_TALK_TO_EXPERT_NUMBER,
  alertWhatsapp: [DEFAULT_TALK_TO_EXPERT_NUMBER],
  alertEmails: [],
  highValueThreshold: HIGH_VALUE_THRESHOLD,
});

const EN_TALK_PREFILL = "Hi, my Catalance proposal {id}: {business} {service}, ₹{amount}. I'd like to talk to an expert.";

const digits = (value) => String(value || "").replace(/\D/g, "");
const fill = (template, vars = {}) => String(template || "").replace(/\{(\w+)\}/g, (_, key) => (vars[key] ?? "") + "");
const toDate = (value) => (value ? new Date(value) : null);

/** Wall-clock parts in IST for a Date. */
export const istParts = (date) => {
  const shifted = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  return { day: shifted.getUTCDay(), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(), shifted };
};

/** Mon–Sat, 9:00–21:00 IST. */
export const isBusinessHoursAt = (date) => {
  const { day, hour } = istParts(date);
  return BUSINESS_HOURS.days.includes(day) && hour >= BUSINESS_HOURS.startHour && hour < BUSINESS_HOURS.endHour;
};

/** 21:00–9:00 IST (every day): no follow-ups. */
export const isQuietHoursAt = (date) => {
  const { hour } = istParts(date);
  return hour >= QUIET_HOURS.startHour || hour < QUIET_HOURS.endHour;
};

/** "919876543210" → "+91 98765 43210". */
export const formatPhone = (phone) => {
  const d = digits(phone);
  if (d.length === 12 && d.startsWith("91")) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  return d ? `+${d}` : "";
};

/** Short proposal reference used in the prefilled text and the alert ("A1B2C3"). */
export const proposalRef = (id) => String(id || "").replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase();

const formatAmount = (amount) => (Number(amount) > 0 ? Math.round(Number(amount)).toLocaleString("en-IN") : "");

let answersModulePromise = null;
/** answers.js (Part B) when present; null in tests / before it exists. */
export const loadAnswers = () => {
  if (!answersModulePromise) answersModulePromise = import("./answers.js").catch(() => null);
  return answersModulePromise;
};

const serviceLabel = (answers, key, language) => {
  try {
    const value = answers?.serviceName?.(key, language);
    if (value) return String(value);
  } catch {
    /* fall back */
  }
  const svc = ALL_SERVICES.find((s) => s.key === key);
  if (!svc) return "";
  return language === "hi" ? svc.hi : language === "hinglish" ? svc.hinglish : svc.title.toLowerCase();
};

const businessLabel = (answers, brief = {}, language) => {
  if (brief.businessName) return String(brief.businessName);
  if (brief.businessText) return String(brief.businessText);
  try {
    const value = answers?.businessName?.(brief.business, language);
    if (value) return String(value);
  } catch {
    /* fall back */
  }
  const biz = BUSINESSES.find((b) => b.key === brief.business);
  if (!biz) return "";
  return language === "hi" ? biz.hi : language === "hinglish" ? biz.hinglish : biz.title.toLowerCase();
};

const leadAmount = (lead = {}, amount = null) =>
  Number(amount) > 0
    ? Number(amount)
    : Number(lead.amount) > 0
      ? Number(lead.amount)
      : Number(lead.options?.recommended?.price) > 0
        ? Number(lead.options.recommended.price)
        : Number(lead.options?.total) > 0
          ? Number(lead.options.total)
          : null;

/** Real senders (lazy imports so tests never load env/DB). F wires this. */
export const createRealNotify = ({ logger = console } = {}) => ({
  whatsappTemplate: async ({ to, title, message, link = null, userName = "Team", templateName = null }) => {
    const { sendWhatsappNotification } = await import("../../../lib/whatsapp.js");
    return sendWhatsappNotification({ to, userName, title, message, link, ...(templateName ? { overrideTemplateName: templateName } : {}) });
  },
  email: async ({ to, subject, text, html }) => {
    const { sendEmail } = await import("../../../lib/email-service.js");
    return sendEmail({ to, subject, title: subject, text, html });
  },
  adminHandoff: async ({ phone, name, note }) => {
    const { notifyAdminsOfHandoff } = await import("../platform.js");
    return notifyAdminsOfHandoff({ phone, name, note });
  },
  logger,
});

export const createHandoff = ({ settings = null, leadStore, notify = {}, frontendUrl = "", now = () => Date.now(), logger = console } = {}) => {
  const base = String(frontendUrl || "").replace(/\/+$/, "");
  const log = logger || console;
  const nowDate = () => new Date(typeof now === "function" ? now() : Date.now());

  const talkSettings = async () => {
    let stored = null;
    try {
      stored = settings?.get ? await settings.get(SETTING_KEYS.TALK_TO_EXPERT) : null;
    } catch (error) {
      log.warn?.("[sales/handoff] settings unavailable:", error?.message || error);
    }
    const merged = { ...DEFAULT_TALK, ...(stored && typeof stored === "object" ? stored : {}) };
    return {
      number: digits(merged.number) || DEFAULT_TALK_TO_EXPERT_NUMBER,
      alertWhatsapp: (Array.isArray(merged.alertWhatsapp) ? merged.alertWhatsapp : []).map(digits).filter(Boolean),
      alertEmails: (Array.isArray(merged.alertEmails) ? merged.alertEmails : []).map((e) => String(e || "").trim()).filter((e) => /\S+@\S+/.test(e)),
      highValueThreshold: Number(merged.highValueThreshold) > 0 ? Number(merged.highValueThreshold) : HIGH_VALUE_THRESHOLD,
    };
  };

  const isBusinessHours = (date = nowDate()) => isBusinessHoursAt(date);

  const talkLinkWith = async (talk, { lead = {}, project = null, amount = null } = {}) => {
    const answers = await loadAnswers();
    const language = lead.language || "en";
    const brief = lead.brief || {};
    const vars = {
      id: proposalRef(project?.id || lead.projectId || lead.id),
      business: businessLabel(answers, brief, language),
      service: serviceLabel(answers, (brief.services || [])[0], language) || String(brief.serviceText || ""),
      amount: formatAmount(leadAmount(lead, amount)),
    };
    let text = null;
    try {
      const value = answers?.getAnswer?.("talk_prefill", language, vars);
      text = Array.isArray(value) ? value.join(" ") : value;
    } catch {
      text = null;
    }
    if (!text || /\{\w+\}/.test(text)) text = fill(EN_TALK_PREFILL, vars);
    if (!vars.amount) text = text.replace(/,?\s*₹\s*(?=[.।,]|$)/u, "");
    text = text.replace(/\s{2,}/g, " ").replace(/\s+([:,.])/g, "$1").trim();
    return { url: `https://wa.me/${talk.number}?text=${encodeURIComponent(text)}`, text };
  };

  const talkLink = async (input = {}) => talkLinkWith(await talkSettings(), input);

  /** Facts for the team alert (same for WhatsApp and email). */
  const alertFacts = async ({ lead = {}, project = null, user = null, amount = null }) => {
    const answers = await loadAnswers();
    const brief = lead.brief || {};
    const services = (brief.services || []).map((key) => serviceLabel(answers, key, "en")).filter(Boolean);
    const scenario = lead.options?.scenario ? ` (${lead.options.scenario})` : "";
    const need = [services.join(" + ") || brief.serviceText || "not said yet", scenario].join("").trim();
    const businessBits = [brief.businessName, brief.businessText || businessLabel(answers, { business: brief.business }, "en"), brief.city].filter(Boolean);
    const value = leadAmount(lead, amount);
    const projectId = project?.id || lead.projectId || null;
    const referral = lead.referral && typeof lead.referral === "object" ? lead.referral : null;
    return {
      name: lead.displayName || user?.fullName || "Unknown",
      phone: formatPhone(lead.phone),
      need,
      business: businessBits.join(", ") || "not said yet",
      amount: value ? `₹${formatAmount(value)} + GST` : "not chosen yet",
      ref: proposalRef(projectId || lead.id),
      adminPath: projectId ? `/admin/projects/${projectId}` : "/admin/whatsapp-inbox",
      adminUrl: `${base}${projectId ? `/admin/projects/${projectId}` : "/admin/whatsapp-inbox"}`,
      proposalUrl: projectId ? `${base}${proposalPagePath(projectId)}` : null,
      ad: referral ? [referral.headline, referral.source_url].filter(Boolean).join(" ") || referral.source_id || "ad (no details)" : "none (not from an ad)",
    };
  };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  /** Sends one alert to every recipient. Returns how many sends were attempted. */
  const sendAlert = async ({ title, facts, extra = null, lead }) => {
    const talk = await talkSettings();
    // Template parameters cannot contain new lines: one line, " · " separated.
    const line = [
      `${facts.name} (${facts.phone})`,
      `Needs: ${facts.need}`,
      `Business: ${facts.business}`,
      `Amount: ${facts.amount}`,
      `Proposal ${facts.ref}: ${facts.adminUrl}`,
      `Ad: ${facts.ad}`,
      extra ? String(extra).replace(/\s*\n+\s*/g, " · ") : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const rows = [
      ["Name", facts.name],
      ["Number", facts.phone],
      ["What they need", facts.need],
      ["Business", facts.business],
      ["Amount", facts.amount],
      ["Proposal (admin)", facts.adminUrl],
      ...(facts.proposalUrl ? [["Proposal (website)", facts.proposalUrl]] : []),
      ["Ad", facts.ad],
      ...(extra ? [["Details", String(extra)]] : []),
    ];
    const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n");
    const html = `<table>${rows.map(([k, v]) => `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`).join("")}</table>`;

    const jobs = [];
    for (const to of talk.alertWhatsapp) {
      if (typeof notify.whatsappTemplate === "function") {
        jobs.push(notify.whatsappTemplate({ to, title, message: line, link: facts.adminPath, userName: "Team" }));
      }
    }
    for (const to of talk.alertEmails) {
      if (typeof notify.email === "function") jobs.push(notify.email({ to, subject: `${title}: ${facts.name} (${facts.phone})`, text, html }));
    }
    if (!talk.alertEmails.length && typeof notify.adminHandoff === "function") {
      jobs.push(notify.adminHandoff({ phone: digits(lead?.phone), name: facts.name, note: `${title}. ${line}`.slice(0, 900) }));
    }
    const settled = await Promise.allSettled(jobs);
    settled
      .filter((r) => r.status === "rejected")
      .forEach((r) => log.error?.("[sales/handoff] alert failed:", r.reason?.message || r.reason));
    return jobs.length;
  };

  const freshLead = async (lead) => {
    if (!lead?.id || !leadStore?.getById) return lead;
    try {
      return (await leadStore.getById(lead.id)) || lead;
    } catch {
      return lead;
    }
  };

  /** Lead tapped/typed "Talk to an expert": returns the wa.me link; alerts the team (deduped 10 min). */
  const talkToExpert = async ({ lead, project = null, user = null, reason = "button" } = {}) => {
    const talk = await talkSettings();
    const { url, text } = await talkLinkWith(talk, { lead, project });
    const at = nowDate();
    const outsideHours = !isBusinessHoursAt(at);
    const current = await freshLead(lead);
    const last = toDate(current?.talkToExpertAt);
    const recent = last && at.getTime() - last.getTime() < TALK_DEDUPE_MS;
    let alerted = false;
    if (!recent && current?.id) {
      await leadStore.update(current.id, { talkToExpertAt: at });
      await leadStore.addEvent(current.id, "talk_to_expert", { reason, outsideHours, text });
      const facts = await alertFacts({ lead: current, project, user });
      await sendAlert({ title: "Talk to an expert", facts, lead: current, extra: outsideHours ? "Asked outside Mon to Sat, 9am to 9pm" : null });
      alerted = true;
    } else if (current?.id) {
      await leadStore.addEvent(current.id, "talk_to_expert_repeat", { reason });
    }
    return { url, text, outsideHours, alerted };
  };

  /** Once per lead when the amount is at or above the threshold (₹30,000 by default). */
  const alertHighValue = async ({ lead, project = null, amount = null } = {}) => {
    const talk = await talkSettings();
    const value = leadAmount(lead || {}, amount);
    if (!lead?.id || !(value >= talk.highValueThreshold)) return false;
    const current = await freshLead(lead);
    if (current?.highValueAlertAt) return false;
    if (leadStore?.hasEvent && (await leadStore.hasEvent(current.id, "high_value_alert"))) return false;
    const at = nowDate();
    await leadStore.update(current.id, { highValueAlertAt: at });
    await leadStore.addEvent(current.id, "high_value_alert", { amount: value, projectId: project?.id || current.projectId || null });
    const facts = await alertFacts({ lead: current, project, amount: value });
    await sendAlert({ title: `₹${formatAmount(talk.highValueThreshold)}+ proposal`, facts, lead: current });
    return true;
  };

  /** Free-form team alert (callers dedupe). */
  const alertTeam = async ({ lead, project = null, subject = "WhatsApp lead needs attention", details = null } = {}) => {
    const current = await freshLead(lead);
    const facts = await alertFacts({ lead: current || {}, project });
    await sendAlert({ title: subject, facts, lead: current, extra: details });
    if (current?.id) await leadStore.addEvent(current.id, "team_alert", { subject, details: details ? String(details).slice(0, 500) : null });
  };

  return { talkLink, talkToExpert, alertHighValue, alertTeam, isBusinessHours };
};
