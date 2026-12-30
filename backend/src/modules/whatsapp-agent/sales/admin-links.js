// The WhatsApp Inbox's payment actions on one proposal (admin control "Correct payment for each proposal",
// 30 Dec review): every proposal of a client has its own link, and the team can send it again or cancel it.
//
//   createAdminPayLinks({ prisma, payments, leadStore, sendToLead, getBotTexts?, logger? })
//     .resendLink({ phone, prepaymentId, adminId, userIds })
//        → { sent, via, reason?, reused, prepaymentId, total }
//        The proposal's open link again (createLink hands back a fresh open one), or a new one for the same price
//        when it expired, failed or was cancelled; sent in the chat (an approved template outside WhatsApp's 24 h
//        window), also while the team has the chat taken over: the team asked for it.
//     .cancelLink({ phone, prepaymentId, adminId, userIds }) → { status }
//        payments.cancelLink: cancelled at Razorpay, never a paid link, the client is not told it "failed".
//   AdminLinkError: { code, status, message } for the admin API.
//
// Only this chat's own links: sent to this number, or for an account of this client (userIds). Paid, applied
// and refunded links, and projects with a hired expert, are never changed.

import { proposalPagePath } from "./constants.js";
import { buildCtaUrl } from "../whatsapp-payloads.js";
import { salesLabel, salesText } from "./bot-texts.js";
import { formatRupees } from "./pricing.js";

const PAID_LIKE = new Set(["PAID", "APPLIED", "REFUND_PENDING", "REFUNDED", "MISMATCH"]);
const digits = (value) => String(value || "").replace(/\D/g, "");
const last10 = (value) => digits(value).slice(-10);

export class AdminLinkError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "AdminLinkError";
    this.code = code;
    this.status = status;
  }
}

// What the team is told for the payment service's error codes.
const FROM_PREPAYMENT = Object.freeze({
  NOT_FOUND: [404, "That payment link was not found."],
  NOT_OPEN: [409, "This link is no longer open, so there is nothing to cancel."],
  ALREADY_PAID: [409, "This proposal is already paid."],
  ALREADY_HIRED: [409, "An expert is already hired for this proposal: the client pays on the website."],
  RAZORPAY_NOT_CONFIGURED: [503, "Razorpay is not set up on this server."],
  INVALID_INPUT: [400, "This proposal has no price to make a link for."],
});

const toAdminError = (error, fallback) => {
  if (error instanceof AdminLinkError) return error;
  const known = FROM_PREPAYMENT[error?.code];
  if (known) return new AdminLinkError(error.code, known[1], known[0]);
  return new AdminLinkError(error?.code || "ERROR", `${fallback}${error?.message ? `: ${error.message}` : "."}`, 502);
};

export const createAdminPayLinks = ({ prisma, payments, leadStore = null, sendToLead = null, getBotTexts = null, logger = console } = {}) => {
  const quiet = async (work) => {
    try {
      return await work();
    } catch {
      return null;
    }
  };

  /** The link, if it belongs to this chat: sent to this number, or for an account of this client. */
  const ownLink = async ({ phone, prepaymentId, userIds = [] }) => {
    const id = String(prepaymentId || "").trim();
    const row = id ? await prisma.whatsAppPrepayment.findUnique({ where: { id } }) : null;
    if (!row) throw new AdminLinkError("NOT_FOUND", "That payment link was not found.", 404);
    const ids = new Set((userIds || []).map((value) => String(value || "")).filter(Boolean));
    const samePhone = last10(row.phone) && last10(row.phone) === last10(phone);
    if (!samePhone && !ids.has(String(row.userId || ""))) {
      throw new AdminLinkError("NOT_THIS_CHAT", "That payment link belongs to another chat.", 404);
    }
    return row;
  };

  const resendLink = async ({ phone, prepaymentId, adminId = null, userIds = [] } = {}) => {
    if (typeof payments?.createLink !== "function") throw new AdminLinkError("PAYMENTS_OFF", "Payment links are not switched on on this server.", 503);
    const row = await ownLink({ phone, prepaymentId, userIds });
    if (PAID_LIKE.has(String(row.status))) throw new AdminLinkError("ALREADY_PAID", "This proposal is already paid.", 409);
    const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { id: true, title: true, ownerId: true } });
    if (!project) throw new AdminLinkError("NOT_FOUND", "The proposal's project was not found.", 404);

    const lead = leadStore ? await quiet(() => leadStore.get(digits(phone))) : null;
    const to = digits(lead?.phone || phone);
    let link;
    try {
      link = await payments.createLink({
        lead: { ...(lead || {}), phone: to },
        user: { id: row.userId || project.ownerId, phone: to },
        project: { id: project.id, title: project.title },
        clientPrice: row.clientPrice,
      });
    } catch (error) {
      throw toAdminError(error, "Razorpay could not make the link");
    }
    if (!link?.shortUrl) throw new AdminLinkError("NO_LINK", "Razorpay did not return a link. Try again in a moment.", 502);

    const language = lead?.language || "en";
    const botT = typeof getBotTexts === "function" ? await quiet(() => getBotTexts(language)) : null;
    const total = Number(link.amounts?.total) || Number(link.prepayment?.totalAmount) || 0;
    const amount = formatRupees(total, language);
    const body = salesText(botT, "sales.pay_link_resent", language, { project: String(project.title || "your project").trim(), amount });
    const message = buildCtaUrl({ body, displayText: salesLabel(botT, "sales.pay_button", language, { amount }), url: link.shortUrl });
    let result = { sent: false, via: "none", reason: "no_sender" };
    if (typeof sendToLead === "function") {
      try {
        result =
          (await sendToLead(lead?.id ? lead : { phone: to, language }, [message], {
            always: true,
            template: { title: "Payment link", message: body, link: proposalPagePath(project.id), kind: "payment_reminder" },
          })) || result;
      } catch (error) {
        logger?.warn?.("[sales/admin-links] resend failed:", error?.message || error);
        result = { sent: false, via: "none", reason: "send_failed" };
      }
    }
    if (lead?.id && typeof leadStore?.addEvent === "function") {
      await quiet(() =>
        leadStore.addEvent(lead.id, "admin_pay_link_resent", {
          projectId: project.id,
          prepaymentId: link.prepayment?.id || null,
          by: adminId || null,
          sent: Boolean(result.sent),
          via: result.via || "none",
          reused: Boolean(link.reused),
        })
      );
    }
    return {
      sent: Boolean(result.sent),
      via: result.via || "none",
      ...(result.reason ? { reason: result.reason } : {}),
      reused: Boolean(link.reused),
      prepaymentId: link.prepayment?.id || null,
      total,
    };
  };

  const cancelLink = async ({ phone, prepaymentId, adminId = null, userIds = [] } = {}) => {
    if (typeof payments?.cancelLink !== "function") throw new AdminLinkError("PAYMENTS_OFF", "Payment links are not switched on on this server.", 503);
    const row = await ownLink({ phone, prepaymentId, userIds });
    try {
      const result = await payments.cancelLink({ prepaymentId: row.id, adminId });
      return { status: String(result?.status || "CANCELLED") };
    } catch (error) {
      throw toAdminError(error, "Razorpay could not cancel the link");
    }
  };

  return { resendLink, cancelLink };
};
