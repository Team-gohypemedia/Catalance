// The WhatsApp Inbox lead panel's proposals (admin control "Correct payment for each proposal", 30 Dec review):
// every proposal (project) of the client with its own amount and its own payment links, so a new proposal never
// shows an older one's payment. Pure: the controller (adminWhatsapp.controller.js) reads the rows.
//
//   buildLeadProposals({ session, lead, projects, prepayments, resolvePlan? }) → { currentProjectId, proposals }
//   proposals (newest first): { projectId, title, service, status, madeAt, current, engine, options, chosenOption,
//     amount, unit, payment: { state, links, canResend, resendId, installments } }
//   links (newest first): { id, installment, status, totalAmount, baseAmount, clientPrice, sentAt, paidAt, url,
//     canCancel, canVoid, cancelledByTeam, voided }; url only while the link is open (no Razorpay ids).
//     round 4 (B2): canVoid for a link never paid (created, expired, failed, cancelled: lead-admin.js); voided
//     { at, reason } once the team voided it (status "void").
//   canResend: the proposal is unpaid, nobody is hired, the project is a draft or open and it had a link.

export const PREPAYMENT_STATES = Object.freeze({
  CREATED: "sent",
  PAID: "paid",
  APPLIED: "paid",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
  FAILED: "failed",
  MISMATCH: "failed",
  REFUND_PENDING: "refund_pending",
  REFUNDED: "refunded",
  VOID: "void",
});

const CANCELLABLE = new Set(["CREATED", "FAILED"]);
const VOIDABLE = new Set(["CREATED", "EXPIRED", "FAILED", "CANCELLED"]);
const PAID_LIKE = new Set(["PAID", "APPLIED", "REFUND_PENDING", "REFUNDED", "MISMATCH"]);
const MONEY_IN = new Set(["PAID", "APPLIED"]);
const RESENDABLE_PROJECT = new Set(["DRAFT", "OPEN"]);

const upper = (value) => String(value || "").trim().toUpperCase();
const time = (value) => {
  const ms = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(ms) ? ms : 0;
};
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const optionView = (option) =>
  option && Number(option.amount) > 0
    ? { amount: Number(option.amount), unit: option.unit || null, label: option.label || option.title || null }
    : null;

export const linkView = (row) => ({
  id: row.id,
  installment: row.installment || 1,
  status: PREPAYMENT_STATES[upper(row.status)] || String(row.status || "").toLowerCase(),
  totalAmount: row.totalAmount ?? null,
  baseAmount: row.baseAmount ?? null,
  clientPrice: row.clientPrice ?? null,
  sentAt: row.createdAt || null,
  paidAt: row.paidAt || null,
  url: upper(row.status) === "CREATED" ? row.shortUrl || null : null,
  canCancel: CANCELLABLE.has(upper(row.status)),
  canVoid: VOIDABLE.has(upper(row.status)),
  cancelledByTeam: Boolean(isObject(row.notes) && row.notes.cancelledByAdmin),
  voided: isObject(row.notes) && isObject(row.notes.voided) ? { at: row.notes.voided.at || null, reason: row.notes.voided.reason || null } : null,
});

const installmentsOf = (project, resolvePlan) => {
  if (typeof resolvePlan !== "function") return null;
  try {
    const plan = resolvePlan(project);
    if (!plan?.installments?.length) return null;
    return {
      total: plan.totalAmount,
      paid: plan.paidAmount,
      summary: plan.planSummary || null,
      list: plan.installments.map((entry) => ({
        sequence: entry.sequence,
        label: entry.label,
        percentage: entry.percentage,
        amount: entry.amount,
        totalWithGst: entry.totalWithGst,
        status: entry.status,
      })),
    };
  } catch {
    return null;
  }
};

export const buildLeadProposals = ({ session = null, lead = null, projects = [], prepayments = [], resolvePlan = null } = {}) => {
  const state = isObject(session?.stateJson) ? session.stateJson : {};
  const offer = isObject(state.offer) ? state.offer : null;
  const leadOptions = isObject(lead?.options) ? lead.options : null;
  const currentProjectId = offer?.projectId || lead?.projectId || session?.lastProjectId || null;

  const linksByProject = new Map();
  for (const row of [...(prepayments || [])].sort((a, b) => time(b.createdAt) - time(a.createdAt))) {
    if (!row?.projectId) continue;
    if (!linksByProject.has(row.projectId)) linksByProject.set(row.projectId, []);
    linksByProject.get(row.projectId).push(row);
  }

  const seen = new Set();
  const proposals = [];
  for (const project of [...(projects || [])].sort((a, b) => time(b.createdAt) - time(a.createdAt))) {
    if (!project?.id || seen.has(project.id)) continue;
    seen.add(project.id);
    // Whose options these are: the Bot Control proposal (agent session) or the Sales Bot's (lead).
    const own = offer?.projectId === project.id ? "offer" : lead?.projectId === project.id ? "lead" : null;
    const options =
      own === "offer"
        ? { recommended: optionView(offer.plan?.recommended), basic: optionView(offer.plan?.basic) }
        : own === "lead" && leadOptions
          ? { recommended: optionView(leadOptions.recommended), basic: optionView(leadOptions.basic) }
          : null;
    const chosenOption = own === "offer" ? offer.chosen || null : own === "lead" ? lead.chosenOption || null : null;
    const rows = linksByProject.get(project.id) || [];
    const links = rows.map(linkView);
    const latest = rows[0] || null;
    const amount =
      (chosenOption && options?.[chosenOption]?.amount) ||
      (own === "lead" && Number(lead.amount) > 0 ? Number(lead.amount) : null) ||
      (Number(project.budget) > 0 ? Number(project.budget) : null) ||
      (latest && Number(latest.clientPrice) > 0 ? Number(latest.clientPrice) : null);
    const unit = (own === "offer" ? offer.plan?.unit : own === "lead" ? leadOptions?.unit : null) || null;
    const moneyIn = rows.some((row) => MONEY_IN.has(upper(row.status))) || Number(project.spent) > 0;
    const paidLike = moneyIn || rows.some((row) => PAID_LIKE.has(upper(row.status)));
    const hired = (project.proposals || []).some((proposal) => upper(proposal?.status) === "ACCEPTED");
    const canResend = Boolean(latest) && !paidLike && !hired && RESENDABLE_PROJECT.has(upper(project.status)) && Number(latest.clientPrice) > 0;
    proposals.push({
      projectId: project.id,
      title: project.title || null,
      service: (own === "offer" ? offer.serviceName : null) || project.serviceType || null,
      status: project.status || null,
      madeAt: project.createdAt || null,
      current: project.id === currentProjectId,
      engine: own === "offer" ? "bot_control" : own === "lead" ? "sales_bot" : null,
      options,
      chosenOption,
      amount: amount || null,
      unit,
      payment: {
        state: moneyIn ? "paid" : latest ? linkView(latest).status : "none",
        links,
        canResend,
        resendId: canResend ? latest.id : null,
        installments: moneyIn || hired ? installmentsOf(project, resolvePlan) : null,
      },
    });
  }
  return { currentProjectId, proposals };
};
