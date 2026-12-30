// "When experts reply" (spec step 8): reacts to proposal events on projects that have a WhatsAppLead.
//
// Status meaning (proposal.controller.js updateProposalStatus):
//   expert accepted the invite = toStatus "ACCEPTED" by the FREELANCER: that hires the expert (project →
//     AWAITING_PAYMENT). Older proposals can still be "QUOTED" (expert accepted before this rule, not hired yet)
//   client hired an expert     = toStatus "ACCEPTED" by the CLIENT (project → AWAITING_PAYMENT)
//
// First acceptance: with settings flow.autoHireFirstAcceptance (default true) the expert is hired at once
// through the website's own hire path (platform.updateProposalStatusAs as the project owner), then the lead
// gets accepted_one + [View project]. Without auto-hire: accepted_one + [Hire <name>] [View project].
// More acceptances before a hire: accepted_many with one ws_hire:<proposalId> button per expert (≤ 3).
// Late acceptances after a hire are ignored. Idempotent per proposal (lead events accepted:<id>, hired:<id>).

import { BTN, SETTING_KEYS, STAGES, buttonId, proposalPagePath } from "./constants.js";
import { loadAnswers } from "./handoff.js";
import { buildButtons } from "../whatsapp-payloads.js";
import { adminTemplate, salesLabel, salesText } from "./bot-texts.js";

const upper = (value) => String(value || "").trim().toUpperCase();
const fill = (template, vars = {}) => String(template || "").replace(/\{(\w+)\}/g, (_, key) => (vars[key] ?? "") + "");
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "Your expert";

const EN = {
  accepted_one: "Good news! {expert} accepted your project and can start {start}. Your project manager will message you today.",
  accepted_many: "{count} experts accepted. Pick who you want to work with.",
};
const EN_LABELS = { view_project: "View project", hire: "Hire {name}" };
const START_TOMORROW = { en: "tomorrow", hi: "कल", hinglish: "kal" };

export const projectPagePath = (projectId) => `/client/project/${encodeURIComponent(projectId)}`;

// botT: the Bot Control t of this operation (getBotTexts): an admin's "sales.*" words win.
const sayWith = (answers, key, language, vars, botT = null) => {
  if (adminTemplate(botT, `sales.${key}`) !== null) return salesText(botT, `sales.${key}`, language, vars);
  try {
    const value = answers?.getAnswer?.(key, language, vars);
    const textValue = Array.isArray(value) ? value.join("\n") : value;
    if (textValue && textValue !== key && !/\{\w+\}/.test(textValue)) return String(textValue);
  } catch {
    /* fall back */
  }
  return fill(EN[key], vars);
};
const labelWith = (answers, key, language, vars, botT = null) => {
  if (adminTemplate(botT, `sales.btn_${key}`) !== null) return salesLabel(botT, `sales.btn_${key}`, language, vars);
  try {
    const value = answers?.label?.(key, language, vars);
    if (value && value !== key && !/\{\w+\}/.test(value)) return String(value);
  } catch {
    /* fall back */
  }
  return fill(EN_LABELS[key], vars);
};

export const createAcceptanceHandler = ({ prisma, leadStore, settings = null, sendToLead, platform, logger = console, now = () => Date.now(), getBotTexts = null } = {}) => {
  const log = logger || console;
  const loadBotTexts = async () => {
    try {
      return typeof getBotTexts === "function" ? (await getBotTexts("en")) || null : null;
    } catch {
      return null;
    }
  };
  const templateTitle = (botT, language) => salesText(botT, "sales.tpl_accepted_title", language, {});

  const autoHireEnabled = async () => {
    try {
      const flow = settings?.get ? await settings.get(SETTING_KEYS.FLOW) : null;
      return flow?.autoHireFirstAcceptance !== false;
    } catch {
      return true;
    }
  };

  const hasHire = async (projectId) =>
    Boolean(await prisma.proposal.findFirst({ where: { projectId, status: "ACCEPTED" }, select: { id: true } }));

  const loadProposal = (proposalId) =>
    prisma.proposal.findUnique({
      where: { id: proposalId },
      select: {
        id: true, status: true, projectId: true, freelancerId: true,
        freelancer: { select: { fullName: true } },
        project: { select: { id: true, ownerId: true, status: true } },
      },
    });

  const startText = (language) => START_TOMORROW[language] || START_TOMORROW.en; // Proposal has no start date field

  const acceptedOneMessage = async ({ lead, expertName, projectId, withHireButton = null }) => {
    const [answers, botT] = await Promise.all([loadAnswers(), loadBotTexts()]);
    const language = lead.language || "en";
    const body = sayWith(answers, "accepted_one", language, { expert: firstName(expertName), start: startText(language) }, botT);
    const buttons = [];
    if (withHireButton) buttons.push({ id: buttonId(BTN.HIRE, withHireButton), title: labelWith(answers, "hire", language, { name: firstName(expertName) }, botT) });
    buttons.push({ id: buttonId(BTN.VIEW_PROJECT), title: labelWith(answers, "view_project", language, {}, botT) });
    return {
      messages: [buildButtons({ body, buttons })],
      template: { title: templateTitle(botT, language), message: body, link: withHireButton ? proposalPagePath(projectId) : projectPagePath(projectId), kind: "expert_accepted" },
      body,
    };
  };

  const send = async (lead, built) => {
    try {
      return (await sendToLead(lead, built.messages, { template: built.template })) || { sent: false, via: "none" };
    } catch (error) {
      log.error?.("[sales/acceptance] sending to lead failed:", error?.message || error);
      return { sent: false, via: "none" };
    }
  };

  const markHired = async (lead, proposalId, data = {}) => {
    if (!(await leadStore.hasEvent(lead.id, `hired:${proposalId}`))) {
      await leadStore.addEvent(lead.id, `hired:${proposalId}`, data);
    }
    const current = (await leadStore.getById(lead.id)) || lead;
    if (current.stage !== STAGES.HIRED) {
      return leadStore.update(lead.id, { stage: STAGES.HIRED, nextFollowUpAt: null });
    }
    return current;
  };

  /**
   * Hires the expert of `proposalId` for the lead's project as the client (owner), then tells the lead
   * (accepted_one + [View project]) unless notify is false. Used for ws_hire taps and the auto-hire.
   * Returns { ok, reason?, already?, proposalId, freelancerId, expertName, sent }.
   */
  const hire = async ({ lead, user = null, proposalId, notify = true, source = "button" } = {}) => {
    if (!lead?.id || !proposalId) return { ok: false, reason: "invalid" };
    const proposal = await loadProposal(proposalId);
    if (!proposal || !lead.projectId || String(proposal.projectId) !== String(lead.projectId)) return { ok: false, reason: "not_found" };
    const expertName = proposal.freelancer?.fullName || "";
    const base = { proposalId, freelancerId: proposal.freelancerId, expertName };
    const status = upper(proposal.status);

    if (status !== "ACCEPTED") {
      const otherHire = await prisma.proposal.findFirst({ where: { projectId: proposal.projectId, status: "ACCEPTED", id: { not: proposalId } }, select: { id: true } });
      if (otherHire) return { ok: false, reason: "already_hired", ...base };
      if (status !== "QUOTED") return { ok: false, reason: "not_accepted", ...base };

      const ownerId = proposal.project?.ownerId;
      let client = user;
      if (client?.id && String(client.id) !== String(ownerId)) return { ok: false, reason: "not_owner", ...base };
      if (!client?.id) client = await prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, role: true, email: true } });
      if (!client?.id) return { ok: false, reason: "owner_not_found", ...base };
      try {
        await platform.updateProposalStatusAs({ user: client, proposalId, status: "ACCEPTED" });
      } catch (error) {
        log.error?.("[sales/acceptance] hire failed:", error?.message || error);
        const conflict = Number(error?.statusCode) === 409;
        return { ok: false, reason: conflict && (await hasHire(proposal.projectId)) ? "already_hired" : conflict ? "conflict" : "error", ...base };
      }
    }

    const hiredLead = await markHired(lead, proposalId, { source, freelancerId: proposal.freelancerId });
    let sent = false;
    if (notify && !(await leadStore.hasEvent(lead.id, `hire_msg:${proposalId}`))) {
      await leadStore.addEvent(lead.id, `hire_msg:${proposalId}`, { source });
      const built = await acceptedOneMessage({ lead: hiredLead || lead, expertName, projectId: proposal.projectId });
      sent = Boolean((await send(hiredLead || lead, built)).sent);
    }
    return { ok: true, already: status === "ACCEPTED", sent, ...base };
  };

  const onExpertAccepted = async (event, lead) => {
    const proposalId = event.proposalId;
    const legacyAward = upper(event.toStatus) === "ACCEPTED";

    if (!legacyAward && (lead.stage === STAGES.HIRED || (await hasHire(event.projectId)))) {
      log.info?.(`[sales/acceptance] late acceptance ignored (project ${event.projectId}, proposal ${proposalId})`);
      return;
    }
    if (await leadStore.hasEvent(lead.id, `accepted:${proposalId}`)) return; // already handled
    await leadStore.addEvent(lead.id, `accepted:${proposalId}`, { freelancerId: event.freelancerId, toStatus: upper(event.toStatus) });

    if (legacyAward) {
      // Older non-v3 project: the expert accepting already awarded the project.
      if (lead.stage === STAGES.HIRED) return;
      const proposal = await loadProposal(proposalId);
      const hiredLead = await markHired(lead, proposalId, { source: "expert_award", freelancerId: event.freelancerId });
      if (!(await leadStore.hasEvent(lead.id, `hire_msg:${proposalId}`))) {
        await leadStore.addEvent(lead.id, `hire_msg:${proposalId}`, { source: "expert_award" });
        await send(hiredLead, await acceptedOneMessage({ lead: hiredLead, expertName: proposal?.freelancer?.fullName, projectId: event.projectId }));
      }
      return;
    }

    const quoted = await prisma.proposal.findMany({
      where: { projectId: event.projectId, status: "QUOTED" },
      select: { id: true, freelancerId: true, updatedAt: true, freelancer: { select: { fullName: true } } },
      orderBy: { updatedAt: "asc" },
    });
    if (!quoted.some((p) => p.id === proposalId)) return; // no longer open (rejected/hired meanwhile)
    const autoHire = await autoHireEnabled();

    if (quoted.length === 1) {
      if (autoHire) {
        const result = await hire({ lead, proposalId, notify: true, source: "auto" });
        if (result.ok || result.reason === "already_hired") return;
        log.warn?.(`[sales/acceptance] auto-hire did not go through (${result.reason}); asking the lead to pick`);
      }
      const updated = await leadStore.update(lead.id, { stage: STAGES.ACCEPTED });
      const built = await acceptedOneMessage({ lead: updated || lead, expertName: quoted[0].freelancer?.fullName, projectId: event.projectId, withHireButton: proposalId });
      await send(updated || lead, built);
      return;
    }

    // Several experts accepted and nobody is hired yet: one button per expert.
    if (await hasHire(event.projectId)) return;
    const [answers, botT] = await Promise.all([loadAnswers(), loadBotTexts()]);
    const updated = (await leadStore.update(lead.id, { stage: STAGES.ACCEPTED })) || lead;
    const language = updated.language || "en";
    const body = sayWith(answers, "accepted_many", language, { count: quoted.length }, botT);
    const buttons = quoted.slice(0, 3).map((p) => ({ id: buttonId(BTN.HIRE, p.id), title: labelWith(answers, "hire", language, { name: firstName(p.freelancer?.fullName) }, botT) }));
    await leadStore.addEvent(lead.id, "accepted_many", { count: quoted.length, proposalIds: quoted.slice(0, 3).map((p) => p.id) });
    await send(updated, {
      messages: [buildButtons({ body, buttons })],
      template: { title: templateTitle(botT, language), message: body, link: proposalPagePath(event.projectId), kind: "expert_accepted" },
    });
  };

  /** Proposal event hook (F: registerProposalEventHook("whatsapp-sales-acceptance", h.onProposalEvent)). */
  const onProposalEvent = async (event) => {
    if (!event || event.type !== "proposal.status_changed" || !event.projectId || !event.proposalId) return;
    const to = upper(event.toStatus);
    const role = upper(event.actorRole);
    const expertAccepted = role === "FREELANCER" && (to === "QUOTED" || to === "ACCEPTED");
    const clientHired = role === "CLIENT" && to === "ACCEPTED";
    if (!expertAccepted && !clientHired) return;

    const lead = await leadStore.getByProjectId(event.projectId);
    if (!lead) return;

    if (clientHired) {
      await markHired(lead, event.proposalId, { source: "client", freelancerId: event.freelancerId, at: new Date(now()).toISOString() });
      return;
    }
    await onExpertAccepted(event, lead);
  };

  return { onProposalEvent, hire };
};
