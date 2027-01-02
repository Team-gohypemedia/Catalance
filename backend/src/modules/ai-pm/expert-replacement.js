// round 5 (P3): the AI offers the client a new expert when the expert is silent (senior's doc item 5).
//
// AI PM Control → Rules → Escalations: "The AI offers the client a new expert when the expert is silent"
// (aiOffersNewExpert, OFF by default), "Offer a new expert after (hours of silence)" (newExpertOfferHours, 72,
// Sundays not counted) and "The client and the new expert must answer within (hours)" (newExpertAcceptHours, 24).
// Only silences that START after the switch was turned on count (settings.expertOfferArmedAt).
//
//   arm(ctx)                     every timing check: remembers when the switch was turned on (or clears it)
//   settle(ctx)                  no silence any more (the expert wrote): an open offer is closed (STALE)
//   step(ctx, silence) → { clientSaidYes, status, holdsTakeover }
//       decisions.js expertSilenceLadder. After the hours: the client gets ONE matched expert's card on WhatsApp
//       with [Switch] [Keep waiting] [Talk to a person]. An offer nobody answered within newExpertAcceptHours
//       closes (EXPIRED).
//       Round 8 (P1, senior's 4.2: "at 72 hours the AI still asks a person to take over instead of offering"):
//       the offer REPLACES the takeover. holdsTakeover is true while the offer counts for this silence and has
//       not ended without a yes: not due yet, with the client (OFFERED), or the client said yes (INVITED,
//       SWITCHING, DONE). decisions.js then raises no takeover and sends the client no second note. The takeover
//       follows (Rules, Who handles each event, "Expert silent for days") only after Keep waiting, Talk to a
//       person, no answer in time, no matched expert free, or an offer that could not be sent. The round 5 lead
//       rule ("AI only" on the takeover became "AI and tell the manager" until the client said yes) is gone:
//       AI only is handled and logged (user's decision, 4.1).
//       Root cause before round 8: the offer and the takeover were due at the same hour (72 by default) and
//       ran in the same check, so the takeover (forced to "AI and tell the manager" because the client had not
//       tapped yet) went out next to the offer; in the Test lab no expert finder was wired, so no offer at all.
//   handleReply({ phone, userId, buttonId, text }) → { claimed, reply }
//       the buttons (aipm_xo:<aiProjectId>:<choice>) or the typed words SWITCH / WAIT / PERSON (client) and
//       ACCEPT / DECLINE (the offered expert). whatsapp-agent/index.js calls it before the AI PM bridge.
//   expertOfferInteractive(row)  messenger hook: the WhatsApp buttons of an EXPERT_OFFER row.
//
// Nothing changes until the client taps Switch AND the offered expert accepts. Then the expert is changed with
// the system actor ("AI PM on the client's request", projects/project-expert-change.js: never counted against a
// project manager's 2 direct changes) and attachExpert moves the chat, the brief and the files. Money is fixed
// code: the new expert gets only the parts not approved yet; payouts already released stay with the previous
// expert; their payout requests still pending for parts not approved before the change are declined with a note.
// A decline offers the client the next match (at most 3 experts in all), then the takeover decision.
//
// State: AiPmProject.settings.expertOffer = { id, sinceKey, status, candidateId, candidateName, triedIds,
// offeredAt, invitedAt, decidedAt, how }. No migration.

import { CHANNEL, OUTBOX_KIND, PROJECT_STATUS, RUN_KIND, SENDER_ROLE } from "./constants.js";
import { EXPERT_CARD_FIELDS } from "./brain/settings.js";
import { expertSilence } from "./escalations.js";
import { clientLabelKey, firstNameOf, theProjectName } from "./expert-handoff.js";
import { personReply, personRequestEscalation, routePersonRequest } from "./person-request.js";
import { buildButtons } from "../whatsapp-agent/whatsapp-payloads.js";

export const EXPERT_OFFER_KIND = OUTBOX_KIND.EXPERT_OFFER || "EXPERT_OFFER";
export const OFFER_BUTTON_PREFIX = "aipm_xo:";
export const OFFER_STATUS = Object.freeze({
  OFFERED: "OFFERED", // the client has the card and the buttons
  INVITED: "INVITED", // the client tapped Switch: the offered expert was asked
  SWITCHING: "SWITCHING", // the offered expert accepted: the expert is being changed
  DONE: "DONE",
  KEEP_WAITING: "KEEP_WAITING",
  PERSON: "PERSON",
  NO_CANDIDATE: "NO_CANDIDATE",
  EXPIRED: "EXPIRED",
  STALE: "STALE", // the expert wrote again, so the offer is closed
  FAILED: "FAILED",
  CANCELLED: "CANCELLED", // the team switched the offer off
});
const OPEN_STATUSES = new Set([OFFER_STATUS.OFFERED, OFFER_STATUS.INVITED, OFFER_STATUS.SWITCHING]);
export const MAX_OFFERED_EXPERTS = 3;
const HOUR_MS = 60 * 60 * 1000;
const CLIENT_CHOICES = new Set(["switch", "wait", "person"]);
const EXPERT_CHOICES = new Set(["accept", "decline"]);
// Typed replies: the whole message must be one of these (a normal sentence is never taken for a choice).
const TYPED = [
  ["switch", /^(?:switch|switch expert|yes switch)$/i],
  ["wait", /^(?:wait|keep waiting)$/i],
  ["person", /^(?:person|talk to a person)$/i],
  ["accept", /^accept$/i],
  ["decline", /^decline$/i],
];
// The WhatsApp buttons (at most 20 characters each).
const BUTTONS = Object.freeze({
  switch: "Switch",
  wait: "Keep waiting",
  person: "Talk to a person",
  accept: "Accept",
  decline: "Decline",
});
const PHOTO_LINE_RE = /\n?Photo: (https:\/\/\S+)[ \t]*$/m;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clip = (value, max) => {
  const text = clean(value);
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
};
const timeOf = (value) => (value ? new Date(value).getTime() || 0 : 0);
const digits = (value) => String(value ?? "").replace(/\D/g, "");

/** The choice in a WhatsApp reply → { aiProjectId, choice, typed } or null. Pure. */
export const parseOfferReply = ({ buttonId = null, text = null } = {}) => {
  const button = String(buttonId || "").trim();
  if (button) {
    if (!button.startsWith(OFFER_BUTTON_PREFIX)) return null;
    const [aiProjectId, choice] = button.slice(OFFER_BUTTON_PREFIX.length).split(":");
    return aiProjectId && (CLIENT_CHOICES.has(choice) || EXPERT_CHOICES.has(choice)) ? { aiProjectId, choice, typed: false } : null;
  }
  const words = clean(text).replace(/[.!]+$/, "");
  const hit = TYPED.find(([, rule]) => rule.test(words));
  return hit ? { aiProjectId: null, choice: hit[0], typed: true } : null;
};
export const isExpertOfferReply = (input) => Boolean(parseOfferReply(input || {}));

/** The card of the offered expert: the name always, then what Rules → "What an expert card shows" allows. */
export const offerCardText = (card = {}, fields = EXPERT_CARD_FIELDS) => {
  const show = new Set(Array.isArray(fields) ? fields : EXPERT_CARD_FIELDS);
  const lines = [`*${clip(card.name || "Expert", 60)}*`];
  if (show.has("HEADLINE") && clean(card.headline)) lines.push(clip(card.headline, 80));
  if (show.has("RATING")) {
    const reviews = Number(card.reviewCount) || 0;
    lines.push(Number(card.rating) > 0 ? `Rating ${Number(card.rating).toFixed(1)}/5 (${reviews} ${reviews === 1 ? "review" : "reviews"})` : "New on Catalance");
  }
  const done = Number(card.projectsDone) || 0;
  if (show.has("PROJECTS") && done > 0) lines.push(`${done} ${done === 1 ? "project" : "projects"} done`);
  if (show.has("PAST_WORK")) {
    for (const link of (Array.isArray(card.links) ? card.links : []).filter((item) => /^https?:\/\//i.test(String(item?.url || ""))).slice(0, 2)) {
      lines.push(`${link.title ? `${clip(link.title, 40)}: ` : ""}${link.url}`);
    }
  }
  if (show.has("DELIVERY") && clean(card.deliveryTime)) lines.push(`Delivery: ${clip(card.deliveryTime, 40)}`);
  if (show.has("PHOTO") && /^https:\/\//i.test(String(card.photoUrl || ""))) lines.push(`Photo: ${card.photoUrl}`);
  return lines.join("\n");
};

/**
 * Messenger hook (createMessenger interactiveFor): an EXPERT_OFFER row goes out on WhatsApp with its buttons
 * (the card's photo as the picture). Any other row → null (plain text as before). Pure.
 */
export const expertOfferInteractive = (row) => {
  if (String(row?.kind || "") !== EXPERT_OFFER_KIND || !row?.aiProjectId) return null;
  const key = String(row.dedupeKey || "");
  const forClient = key.startsWith("expert-offer:");
  if (!forClient && !key.startsWith("expert-invite:")) return null;
  let body = String(row.body || "");
  const photo = PHOTO_LINE_RE.exec(body);
  if (photo) body = body.replace(PHOTO_LINE_RE, "");
  const button = (choice) => ({ id: `${OFFER_BUTTON_PREFIX}${row.aiProjectId}:${choice}`, title: BUTTONS[choice] });
  const buttons = forClient ? ["switch", "wait", "person"].map(button) : ["accept", "decline"].map(button);
  return buildButtons({ body: body.trim(), buttons, image: photo ? photo[1] : null });
};

/**
 * deps (engine.js): prisma, logger, nowFn, withLock, loadContext, runWithLog, logChange, sendMessage,
 * raiseEscalation, attachExpert (expert-flow.js), changeExpert ({ projectId, freelancerId, reason }) → the
 * system actor's change (index.js: projects/project-expert-change.js), findCandidates ({ projectId, excludeIds,
 * limit }) → expert cards (index.js: the WhatsApp Sales Bot's matching, sales/experts.js top).
 */
export const createExpertReplacement = (deps = {}) => {
  const { prisma, logger = console, withLock, loadContext, runWithLog, logChange = () => {}, sendMessage, raiseEscalation } = deps;
  const nowOf = (ctx) => new Date(ctx?.now || (typeof deps.nowFn === "function" ? deps.nowFn() : Date.now()));
  const changeExpert = typeof deps.changeExpert === "function" ? deps.changeExpert : null;
  const findCandidates = typeof deps.findCandidates === "function" ? deps.findCandidates : null;
  const attachExpert = typeof deps.attachExpert === "function" ? deps.attachExpert : null;

  const offerOf = (ctx) => (ctx.settings.expertOffer && typeof ctx.settings.expertOffer === "object" ? ctx.settings.expertOffer : null);
  const setOffer = (ctx, patch, why) => {
    ctx.settings.expertOffer = { ...(offerOf(ctx) || {}), ...patch };
    logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { expertOffer: { status: ctx.settings.expertOffer.status, candidateId: ctx.settings.expertOffer.candidateId || null } }, why });
    return ctx.settings.expertOffer;
  };
  const isOpen = (offer) => Boolean(offer) && OPEN_STATUSES.has(offer.status);
  const label = (ctx) => ctx.t(clientLabelKey(ctx.project));

  // ---------------------------------------------------------------- the switch and the silence
  const arm = (ctx) => {
    const on = ctx.rules?.aiOffersNewExpert === true;
    if (on && !ctx.settings.expertOfferArmedAt) {
      ctx.settings.expertOfferArmedAt = nowOf(ctx).toISOString();
      logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { expertOfferArmedAt: ctx.settings.expertOfferArmedAt }, why: "Rules: the AI offers the client a new expert when the expert is silent (silences from now on)" });
    }
    if (!on && ctx.settings.expertOfferArmedAt) {
      delete ctx.settings.expertOfferArmedAt;
      if (isOpen(offerOf(ctx))) setOffer(ctx, { status: OFFER_STATUS.CANCELLED, decidedAt: nowOf(ctx).toISOString() }, "Rules: the offer of a new expert was switched off");
      else logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { expertOfferArmedAt: null }, why: "Rules: the offer of a new expert was switched off" });
    }
  };

  const settle = (ctx) => {
    const offer = offerOf(ctx);
    if (isOpen(offer) && offer.status !== OFFER_STATUS.SWITCHING) setOffer(ctx, { status: OFFER_STATUS.STALE, decidedAt: nowOf(ctx).toISOString() }, "the expert wrote again, so the offer of a new expert is closed");
  };

  /** The next matched experts (never the current one, an earlier one or one already offered). Never throws. */
  const candidatesFor = async (ctx, triedIds = []) => {
    if (!findCandidates) return [];
    const history = Array.isArray(ctx.settings.expertHistory) ? ctx.settings.expertHistory : [];
    const excludeIds = [...new Set([ctx.aiProject.freelancerId, ...history.flatMap((entry) => [entry?.freelancerId, entry?.previousFreelancerId]), ...triedIds].filter(Boolean).map(String))];
    try {
      const cards = await findCandidates({ projectId: ctx.aiProject.projectId, excludeIds, limit: MAX_OFFERED_EXPERTS });
      return (Array.isArray(cards) ? cards : []).filter((card) => card?.freelancerId && !excludeIds.includes(String(card.freelancerId)));
    } catch (error) {
      logger.warn?.(`[AI PM] no expert candidates for ${ctx.aiProject.id}:`, error?.message || error);
      return [];
    }
  };

  /** One card to the client (WhatsApp, with the buttons). → true when it went out or waits for working hours. */
  const offerTo = async (ctx, { candidate, offerId, sinceKey, since, triedIds }) => {
    const fields = Array.isArray(ctx.rules?.expertCardFields) ? ctx.rules.expertCardFields : EXPERT_CARD_FIELDS;
    const result = await sendMessage(ctx, {
      kind: EXPERT_OFFER_KIND,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id || ctx.aiProject.clientId,
      composed: {
        subject: ctx.t("subject.expert_offer", { title: ctx.project.title }),
        body: ctx.t("expert.offer_client", {
          name: firstNameOf(ctx.client),
          expert: firstNameOf(ctx.freelancer),
          candidate: firstNameOf({ fullName: candidate.name }),
          label: label(ctx),
          since: new Date(since).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }),
          card: offerCardText(candidate, fields),
        }),
      },
      dedupeKey: `expert-offer:${offerId}`,
      channels: [CHANNEL.WHATSAPP],
    });
    const ok = Boolean(result) && !result.skipped && !["BLOCKED", "FAILED", "DISCARDED"].includes(String(result.status || result.outbox?.status || ""));
    setOffer(
      ctx,
      ok
        ? { id: offerId, sinceKey, status: OFFER_STATUS.OFFERED, candidateId: String(candidate.freelancerId), candidateName: clip(candidate.name, 80), triedIds, offeredAt: nowOf(ctx).toISOString(), saidYesAt: null, invitedAt: null, decidedAt: null, how: null }
        : { id: offerId, sinceKey, status: OFFER_STATUS.FAILED, candidateId: String(candidate.freelancerId), triedIds, saidYesAt: null, decidedAt: nowOf(ctx).toISOString(), how: result?.skipped || result?.status || "not_sent" },
      ok ? `the expert is silent: the client was offered ${clip(candidate.name, 80)} (Rules: the AI offers a new expert)` : "the offer of a new expert could not be sent; the takeover follows (Rules, Who handles each event)"
    );
    return ok;
  };

  // The client said yes (tapped Switch) and the change is under way or done.
  const SAID_YES = new Set([OFFER_STATUS.INVITED, OFFER_STATUS.SWITCHING, OFFER_STATUS.DONE]);
  // round 8 (P1): the offer is with the client, or the client said yes: the takeover waits (decisions.js).
  const HOLDS_TAKEOVER = new Set([OFFER_STATUS.OFFERED, ...SAID_YES]);
  const stateOf = (offer, silence) => {
    const mine = Boolean(offer) && offer.sinceKey === silence?.sinceKey;
    return {
      clientSaidYes: mine && Boolean(offer.saidYesAt) && SAID_YES.has(offer.status),
      status: mine ? offer.status : null,
      holdsTakeover: mine && HOLDS_TAKEOVER.has(offer.status),
      // round 8 (P1): the client tapped Switch but the invite could not be sent, and was told "A Catalance project
      // manager will look into it today" (expert.offer_failed_client): a promised person, so the takeover reaches one.
      promisedPerson: mine && offer.status === OFFER_STATUS.FAILED && offer.how === "invite_not_sent",
    };
  };

  /**
   * decisions.js expertSilenceLadder, after the silence is known → { clientSaidYes, status, holdsTakeover }.
   * Sends the offer once the hours are reached and closes an offer nobody answered in time. Never throws for
   * the offer. Round 8 (P1): holdsTakeover also while the offer counts for this silence but is not due yet, so
   * the takeover never goes out before the client had the offer.
   */
  const step = async (ctx, silence) => {
    const none = { clientSaidYes: false, status: null, holdsTakeover: false };
    if (ctx.rules?.aiOffersNewExpert !== true || !silence?.since || !ctx.settings.expertOfferArmedAt) return none;
    // Only a silence that started after the switch was turned on.
    if (timeOf(silence.since) < timeOf(ctx.settings.expertOfferArmedAt)) return none;
    const offer = offerOf(ctx);
    const acceptMs = (Number(ctx.rules.newExpertAcceptHours) || 24) * HOUR_MS;
    if (offer && offer.sinceKey === silence.sinceKey) {
      if (isOpen(offer) && offer.status !== OFFER_STATUS.SWITCHING) {
        const from = timeOf(offer.status === OFFER_STATUS.INVITED ? offer.invitedAt : offer.offeredAt);
        if (from && nowOf(ctx).getTime() - from >= acceptMs) {
          setOffer(ctx, { status: OFFER_STATUS.EXPIRED, decidedAt: nowOf(ctx).toISOString() }, `no answer within ${Math.round(acceptMs / HOUR_MS)} hours: the takeover follows (Rules, Who handles each event)`);
        }
      }
      return stateOf(offerOf(ctx), silence);
    }
    if (silence.hours < (Number(ctx.rules.newExpertOfferHours) || 72)) return { ...none, holdsTakeover: true }; // round 8 (P1): not due yet
    try {
      const [candidate] = await candidatesFor(ctx, []);
      const offerId = `${ctx.aiProject.id}-${silence.sinceKey}`;
      if (!candidate) {
        setOffer(ctx, { id: offerId, sinceKey: silence.sinceKey, status: OFFER_STATUS.NO_CANDIDATE, decidedAt: nowOf(ctx).toISOString() }, "the expert is silent but no matched expert is free: the takeover follows (Rules, Who handles each event)");
      } else {
        await offerTo(ctx, { candidate, offerId, sinceKey: silence.sinceKey, since: silence.since, triedIds: [String(candidate.freelancerId)] });
      }
    } catch (error) {
      logger.warn?.(`[AI PM] the offer of a new expert failed on ${ctx.aiProject.id}:`, error?.message || error);
    }
    return stateOf(offerOf(ctx), silence);
  };

  // ---------------------------------------------------------------- the replies
  const findUser = async ({ userId = null, phone = null }) => {
    const select = { id: true, fullName: true, phoneNumber: true, phone: true };
    if (userId) {
      const user = await prisma.user.findUnique({ where: { id: String(userId) }, select }).catch(() => null);
      if (user) return user;
    }
    const last10 = digits(phone).slice(-10);
    if (last10.length !== 10 || typeof prisma.user?.findFirst !== "function") return null;
    const variants = [...new Set([digits(phone), `91${last10}`, last10, `+91${last10}`])];
    return prisma.user.findFirst({ where: { OR: [{ phoneNumber: { in: variants } }, { phone: { in: variants } }] }, select }).catch(() => null);
  };

  /** Active AI projects with an offer this person can answer now. */
  const openOffersFor = async (user, choice) => {
    const forExpert = EXPERT_CHOICES.has(choice);
    const where = forExpert
      ? { status: PROJECT_STATUS.ACTIVE, settings: { path: ["expertOffer", "candidateId"], equals: String(user.id) } }
      : { status: PROJECT_STATUS.ACTIVE, clientId: String(user.id) };
    const rows = (await prisma.aiPmProject.findMany({ where, select: { id: true, clientId: true, settings: true } }).catch(() => [])) || [];
    return rows.filter((row) => {
      const offer = row?.settings?.expertOffer;
      if (!offer) return false;
      return forExpert ? offer.status === OFFER_STATUS.INVITED && String(offer.candidateId) === String(user.id) : offer.status === OFFER_STATUS.OFFERED && String(row.clientId) === String(user.id);
    });
  };

  const inviteCandidate = async (ctx, offer) => {
    const result = await sendMessage(ctx, {
      kind: EXPERT_OFFER_KIND,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: offer.candidateId,
      composed: {
        subject: ctx.t("subject.expert_invite", { title: ctx.project.title }),
        body: ctx.t("expert.invite_expert", { name: firstNameOf({ fullName: offer.candidateName }), project: theProjectName(ctx.project) }),
      },
      dedupeKey: `expert-invite:${offer.id}:${offer.candidateId}`,
      channels: [CHANNEL.WHATSAPP],
    });
    return Boolean(result) && !result.skipped && !["BLOCKED", "FAILED", "DISCARDED"].includes(String(result.status || result.outbox?.status || ""));
  };

  /** The next expert after a decline (at most MAX_OFFERED_EXPERTS in all): a new card to the client. */
  const offerNext = async (ctx, offer) => {
    const tried = Array.isArray(offer.triedIds) ? offer.triedIds : [];
    if (tried.length >= MAX_OFFERED_EXPERTS) return false;
    const [candidate] = await candidatesFor(ctx, tried);
    if (!candidate) return false;
    const since = ctx.settings.expertSilentSince || offer.offeredAt || ctx.now;
    return offerTo(ctx, { candidate, offerId: `${offer.id.split("~")[0]}~${tried.length + 1}`, sinceKey: offer.sinceKey, since, triedIds: [...tried, String(candidate.freelancerId)] });
  };

  /** Inside the project's lock: what the tap does → { claimed, reply, afterUnlock? }. */
  const decide = async (aiProjectId, choice, user) => {
    const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.MANUAL, trigger: `expert_offer:${choice}` });
    return runWithLog(ctx, async () => {
      const offer = offerOf(ctx);
      const forExpert = EXPERT_CHOICES.has(choice);
      const mine = forExpert ? String(offer?.candidateId || "") === String(user.id) : String(ctx.aiProject.clientId || "") === String(user.id);
      if (!mine) return { claimed: false };
      const wanted = forExpert ? OFFER_STATUS.INVITED : OFFER_STATUS.OFFERED;
      if (ctx.aiProject.status !== PROJECT_STATUS.ACTIVE || !offer || offer.status !== wanted) {
        return { claimed: true, reply: ctx.t(forExpert ? "expert.invite_closed" : "expert.offer_closed", { name: firstNameOf(user) }) };
      }
      const now = nowOf(ctx).toISOString();
      const vars = { name: firstNameOf(ctx.client), expert: firstNameOf(ctx.freelancer), candidate: firstNameOf({ fullName: offer.candidateName }), label: label(ctx), project: theProjectName(ctx.project) };
      // The expert wrote again since the offer: nothing changes.
      const current = expertSilence({ settings: ctx.settings, now: ctx.now, rules: ctx.rules });
      if (!current || current.sinceKey !== offer.sinceKey) {
        setOffer(ctx, { status: OFFER_STATUS.STALE, decidedAt: now }, "the expert wrote again before the choice, so nothing changes");
        return { claimed: true, reply: ctx.t(forExpert ? "expert.invite_closed" : "expert.offer_stale_client", { ...vars, name: forExpert ? firstNameOf(user) : vars.name }) };
      }
      if (choice === "wait") {
        setOffer(ctx, { status: OFFER_STATUS.KEEP_WAITING, decidedAt: now, how: "client_tap" }, "the client chose to keep waiting for the expert");
        return { claimed: true, reply: ctx.t("expert.offer_wait_reply", vars) };
      }
      if (choice === "person") {
        setOffer(ctx, { status: OFFER_STATUS.PERSON, decidedAt: now, how: "client_tap" }, "the client asked to talk to a person about the silent expert");
        const message = { id: `expert-offer-${offer.id}`, senderRole: SENDER_ROLE.CLIENT, content: "Talk to a person (tapped on the offer of a new expert because the expert is silent)" };
        const routed = await routePersonRequest({ prisma, aiProject: ctx.aiProject, project: ctx.project, rules: ctx.rules });
        await raiseEscalation(ctx, personRequestEscalation({ projectTitle: ctx.project.title, message, routed }));
        return { claimed: true, reply: personReply({ role: SENDER_ROLE.CLIENT, project: ctx.project, rules: ctx.rules, brain: ctx.brain, language: "en" }).body };
      }
      if (choice === "switch") {
        const ok = await inviteCandidate(ctx, offer);
        if (!ok) {
          setOffer(ctx, { status: OFFER_STATUS.FAILED, decidedAt: now, how: "invite_not_sent" }, "the invite to the offered expert could not be sent; the takeover follows (Rules, Who handles each event)");
          return { claimed: true, reply: ctx.t("expert.offer_failed_client", vars) };
        }
        setOffer(ctx, { status: OFFER_STATUS.INVITED, invitedAt: now, saidYesAt: now, how: "client_tap" }, `the client tapped Switch: ${offer.candidateName || "the offered expert"} was asked to join`);
        return { claimed: true, reply: ctx.t("expert.offer_switch_reply", vars) };
      }
      if (choice === "decline") {
        setOffer(ctx, { status: OFFER_STATUS.FAILED, decidedAt: now, how: "declined" }, `${offer.candidateName || "the offered expert"} declined`);
        const next = await offerNext(ctx, { ...offer, status: OFFER_STATUS.FAILED });
        if (!next) setOffer(ctx, { status: OFFER_STATUS.NO_CANDIDATE, decidedAt: now, how: "declined" }, "no other matched expert to offer: the takeover follows (Rules, Who handles each event)");
        return { claimed: true, reply: ctx.t("expert.invite_declined_reply", { name: firstNameOf(user) }) };
      }
      // accept: the change itself runs after the lock (attachExpert takes the project's lock).
      setOffer(ctx, { status: OFFER_STATUS.SWITCHING, decidedAt: now, how: "expert_accepted" }, `${offer.candidateName || "the offered expert"} accepted: the expert is changed on the client's request`);
      return {
        claimed: true,
        reply: ctx.t("expert.invite_accepted_reply", { name: firstNameOf(user), project: theProjectName(ctx.project) }),
        afterUnlock: { projectId: ctx.aiProject.projectId, freelancerId: String(user.id), previousFreelancerId: ctx.aiProject.freelancerId || null, offerId: offer.id },
      };
    });
  };

  /** After the lock: change the expert (system actor), then the AI's welcome. Never throws. */
  const completeSwitch = async (aiProjectId, { projectId, freelancerId, previousFreelancerId, offerId }) => {
    let status = OFFER_STATUS.DONE;
    let why = "the expert was changed on the client's request (the offered expert accepted)";
    let money = null;
    try {
      if (!changeExpert) throw new Error("the expert change service is not wired");
      const changed = await changeExpert({ projectId, freelancerId, previousFreelancerId, reason: "The expert was silent. The client chose the expert the AI project manager offered, and that expert accepted." });
      money = changed?.payoutCheck || changed?.money || null;
      if (attachExpert) await attachExpert(projectId, freelancerId, { mode: "change", reason: "AI PM on the client's request", trigger: "ai_pm_expert_offer" });
    } catch (error) {
      status = OFFER_STATUS.FAILED;
      why = `the expert could not be changed (${clip(error?.message || error, 200)}); the takeover follows (Rules, Who handles each event)`;
      logger.error?.(`[AI PM] the expert change on the client's request failed on ${aiProjectId}:`, error?.message || error);
    }
    try {
      await withLock(aiProjectId, async () => {
        const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.MANUAL, trigger: "expert_offer:switched" });
        return runWithLog(ctx, async () => {
          const offer = offerOf(ctx);
          if (offer && offer.id === offerId) setOffer(ctx, { status, doneAt: nowOf(ctx).toISOString(), ...(money ? { money } : {}) }, why);
          return {};
        });
      });
    } catch (error) {
      logger.warn?.(`[AI PM] could not record the expert change on ${aiProjectId}:`, error?.message || error);
    }
    return { status };
  };

  /** A WhatsApp reply to the offer → { claimed, reply }. Not an offer reply (or no open offer): { claimed: false }. */
  const handleReply = async (input = {}) => {
    const parsed = parseOfferReply(input);
    if (!parsed) return { claimed: false };
    try {
      const user = await findUser(input);
      if (!user) return { claimed: false };
      const ids = parsed.aiProjectId ? [parsed.aiProjectId] : (await openOffersFor(user, parsed.choice)).map((row) => row.id);
      for (const aiProjectId of ids) {
        const exists = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId }, select: { id: true } }).catch(() => null);
        if (!exists) continue;
        const result = await withLock(aiProjectId, () => decide(aiProjectId, parsed.choice, user));
        if (!result?.claimed) continue;
        if (result.afterUnlock) await completeSwitch(aiProjectId, result.afterUnlock);
        return { claimed: true, aiProjectId, reply: result.reply || null, choice: parsed.choice };
      }
      return { claimed: false };
    } catch (error) {
      logger.error?.("[AI PM] the reply to the offer of a new expert failed:", error?.message || error);
      return { claimed: false };
    }
  };

  return { arm, settle, step, handleReply, completeSwitch, candidatesFor };
};
