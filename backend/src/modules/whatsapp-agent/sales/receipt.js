// Receipt email for the first 20% paid from WhatsApp (sales flow, CONTRACTS.md "D").
// Pure: builds { subject, title, html, text } for the existing sender (lib/email-service.js sendEmail,
// which wraps `html` in the Catalance email layout). Says to keep it as the payment receipt (no GST invoice exists) and uses
// the admin `company` setting only (a detail left empty is left out). Never mentions refunds (the spec: only when the lead asks).
// The words are the "sales.receipt_*" texts (sales-messages.js; an admin's Bot Control text wins through `t`), the
// payment line is the Bot Control "proposal.plan" (options-api planText), and ads plans get the ad spend line.

import { proposalPagePath } from "./constants.js";
import { salesText } from "./bot-texts.js";
import { planText } from "./options-api.js";
// round 8 (B4): a payment made without GST (a client outside India, export of services) says so.
import { isProjectGstExempt } from "../../projects/project-payment-plan.js";
import { createTexts } from "../brain/messages.js";
import { stripGstWords } from "./international.js";

/** True when this payment was made without GST: the project's decision, the link's note, or GST 0 on a real fee. */
export const receiptHasNoGst = ({ prepayment = null, project = null } = {}) =>
  isProjectGstExempt(project) ||
  Boolean(prepayment?.notes && typeof prepayment.notes === "object" && prepayment.notes.noGst) ||
  (Number(prepayment?.baseAmount) > 0 && prepayment?.gstAmount !== null && prepayment?.gstAmount !== undefined && Number(prepayment.gstAmount) === 0);

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const formatInr = (amount) => `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;

const formatIstDate = (date) => {
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(date);
  } catch {
    return new Date(date).toISOString();
  }
};

const pick = (botT, language, { serviceKey = null, project = null, plan = null, noGst = false } = {}) => {
  const say = (key, vars = {}) => salesText(botT, `sales.${key}`, language, vars);
  // round 8 (B4): the Bot Control text of an "intl.*" key (the admin's, else the built-in one in this language).
  const intl = (key, vars = {}) => {
    try {
      const text = typeof botT === "function" ? String(botT(key, vars) ?? "").trim() : "";
      if (text && text !== key) return text;
    } catch {
      // the built-in text below
    }
    return createTexts({}, language)(key, vars);
  };
  const plainPlan = () => {
    const line = planText({ t: botT, language, serviceKey, project, plan });
    return noGst ? stripGstWords(line).text : line;
  };
  return {
    subject: ({ total, title }) => say("receipt_subject", { total, title }),
    title: say("receipt_title"),
    hello: ({ name }) => say("receipt_hello", { name }),
    intro: ({ total, title }) => say("receipt_intro", { total, title }),
    amountPaid: say("receipt_amount_paid"),
    breakup: ({ base, gst, pct }) => (noGst ? intl("intl.receipt_no_gst", { base, pct: String(pct) }) : say("receipt_breakup", { base, gst, pct: String(pct) })),
    projectPrice: say("receipt_project_price"),
    priceValue: ({ price }) => (noGst ? price : `${price} + GST`),
    paymentId: say("receipt_payment_id"),
    date: say("receipt_date"),
    nextTitle: say("receipt_next_title"),
    next: [say("receipt_next_1"), say("receipt_next_2"), plainPlan()],
    invoice: say("receipt_keep"),
    view: say("receipt_view"),
    adSpend: say("ad_spend"),
    gstin: "GSTIN",
  };
};

/**
 * @param {object} input
 * @param {object} input.prepayment  WhatsAppPrepayment row (baseAmount, gstAmount, totalAmount, clientPrice, razorpayPaymentId, paidAt, projectId)
 * @param {object} [input.project]   { id, title }
 * @param {object} [input.company]   settings `company`: { legalName, gstin, address } (empty ones are left out)
 * @param {Function} [input.t]       Bot Control t (bot-texts.js): the admin's words for "sales.receipt_*" and the plan
 * @param {boolean} [input.adSpendNote] an ads plan: "Ad spend is paid by you directly to Meta or Google."
 * @param {object} [input.plan]     the payment plan ({ parts }) when known: project.paymentPlan wins (options-api planText)
 * @param {string} [input.serviceKey] the Sales Bot service key (the default plan of website work)
 * @returns {{ subject: string, title: string, html: string, text: string }}
 */
export const buildReceiptEmail = ({ prepayment, project = null, company = {}, language = "en", frontendUrl = "", name = "", now = Date.now, t: botT = null, adSpendNote = false, plan = null, serviceKey = null } = {}) => {
  const lang = language === "hi" || language === "hinglish" ? language : "en";
  const t = pick(botT, lang, { serviceKey, project, plan, noGst: receiptHasNoGst({ prepayment, project }) }); // round 8 (B4)
  const title = String(project?.title || "your project").trim().slice(0, 140) || "your project";
  const total = formatInr(prepayment?.totalAmount);
  const base = formatInr(prepayment?.baseAmount);
  const gst = formatInr(prepayment?.gstAmount);
  const price = formatInr(prepayment?.clientPrice);
  const pct = prepayment?.clientPrice > 0 ? Math.round((Number(prepayment.baseAmount) * 100) / Number(prepayment.clientPrice)) : 20;
  const paidAt = prepayment?.paidAt ? new Date(prepayment.paidAt) : new Date(now());
  const cleanName = String(name || "").trim().slice(0, 80);
  const projectId = prepayment?.projectId || project?.id || "";
  const link = frontendUrl && projectId ? `${String(frontendUrl).replace(/\/+$/, "")}${proposalPagePath(projectId)}` : "";
  const legalName = String(company?.legalName || "").trim();
  const gstin = String(company?.gstin || "").trim();
  const address = String(company?.address || "").trim();

  const rows = [
    [t.amountPaid, `${total}`],
    ["", t.breakup({ base, gst, pct })],
    [t.projectPrice, t.priceValue({ price })],
    ...(prepayment?.razorpayPaymentId ? [[t.paymentId, String(prepayment.razorpayPaymentId)]] : []),
    [t.date, formatIstDate(paidAt)],
  ];

  const companyLines = [legalName, gstin ? `${t.gstin}: ${gstin}` : "", address].filter(Boolean);

  const html = [
    `<p>${escapeHtml(t.hello({ name: cleanName }))}</p>`,
    `<p>${escapeHtml(t.intro({ total, title }))}</p>`,
    `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px">`,
    ...rows.map(
      ([label, value]) =>
        `<tr><td style="padding:6px 0;color:#6b7280;vertical-align:top">${escapeHtml(label)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${escapeHtml(value)}</td></tr>`
    ),
    `</table>`,
    adSpendNote ? `<p>${escapeHtml(t.adSpend)}</p>` : "",
    `<p style="margin-bottom:6px;font-weight:600">${escapeHtml(t.nextTitle)}</p>`,
    `<ul style="padding-left:18px;margin-top:0">${t.next.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
    `<p><strong>${escapeHtml(t.invoice)}</strong></p>`,
    link ? `<p><a class="button" href="${escapeHtml(link)}">${escapeHtml(t.view)}</a></p>` : "",
    companyLines.length ? `<p style="font-size:12px;color:#6b7280;margin-top:24px">${companyLines.map(escapeHtml).join("<br>")}</p>` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const text = [
    t.hello({ name: cleanName }),
    "",
    t.intro({ total, title }),
    "",
    ...rows.map(([label, value]) => (label ? `${label}: ${value}` : `  ${value}`)),
    ...(adSpendNote ? ["", t.adSpend] : []),
    "",
    `${t.nextTitle}:`,
    ...t.next.map((line) => `• ${line}`),
    "",
    t.invoice,
    ...(link ? ["", `${t.view}: ${link}`] : []),
    ...(companyLines.length ? ["", ...companyLines] : []),
  ].join("\n");

  return { subject: t.subject({ total, title }), title: t.title, html, text };
};
