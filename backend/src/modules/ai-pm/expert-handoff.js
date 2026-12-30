// Pure helpers for the AI project manager before and when the expert joins (WS-E).
//
// "Waiting for expert" mode: the client paid the first 20% (WhatsApp flow) before an expert was hired.
// The AI project exists without a freelancerId: the plan is made from the SOP and the client gets the
// kickoff, but no expert messages and no expert checks happen until the hire (engine attachExpert).
//
// Everything here is pure (no database) except listSharedFiles, which only reads chat messages.

import { checkOutgoing } from "./guard.js";
import { ESCALATION_TYPE } from "./constants.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/** True while the AI runs a paid project that has no expert yet. */
export const isWaitingForExpert = (aiProject) => Boolean(aiProject) && !aiProject.freelancerId;

export const firstNameOf = (person) => clean(person?.fullName).split(" ")[0] || "there";

/** "the Bloom Bakery website" style name used in expert messages (same rule as the composer). */
export const theProjectName = (project) => {
  const title = clean(project?.title) || "project";
  return /^(the|my|our|your|a|an)\s/i.test(title) ? title : `the ${title}`;
};

// Same patterns as composer.js SERVICE_LABELS (English texts come from the catalog label.*).
const LABEL_KEYS = [
  [/web|site|landing|shop|store|ecom/i, "label.website"],
  [/seo/i, "label.seo"],
  [/social|instagram|content/i, "label.social"],
  [/ads|ppc|marketing|campaign/i, "label.ads"],
  [/app|mobile/i, "label.app"],
];

/** Catalog key of "your website" style words for the client. */
export const clientLabelKey = (project) => {
  const hint = `${project?.serviceKey || ""} ${project?.serviceType || ""} ${project?.title || ""}`;
  return LABEL_KEYS.find(([pattern]) => pattern.test(hint))?.[1] || "label.other";
};

const safeFor = (text, role) => Boolean(text) && checkOutgoing(text, { role }).ok;

const featureText = (item) => {
  if (typeof item === "string") return clean(item);
  if (item && typeof item === "object") return clean(item.title || item.name || item.label || item.text || "");
  return "";
};

/**
 * The client's brief as plain lines for the expert: the project description (sentence by sentence) and
 * the deliverables. Each line passes the safety check on its own (a sentence with a price or a login is
 * left out, so the welcome is never blocked), at most `maxChars` characters in all.
 */
export const briefLinesFor = (project, { maxChars = 700, role = "FREELANCER" } = {}) => {
  const lines = [];
  let used = 0;
  const push = (line) => {
    const text = clean(line);
    if (!text || used + text.length > maxChars || !safeFor(text, role)) return;
    lines.push(text);
    used += text.length;
  };
  const description = clean(project?.description || project?.projectOverview || "");
  const sentences = description.match(/[^.!?]+[.!?]*/g) || [];
  const about = [];
  for (const sentence of sentences) {
    const text = clean(sentence);
    if (!text || !safeFor(text, role)) continue;
    if (about.join(" ").length + text.length > Math.floor(maxChars * 0.6)) break;
    about.push(text);
  }
  if (about.length) push(about.join(" "));
  const told = about.join(" ").toLowerCase();
  const features = (Array.isArray(project?.featuresDeliverables) ? project.featuresDeliverables : [])
    .map(featureText)
    .filter((text) => text && safeFor(text, role))
    .slice(0, 12);
  // Left out when the description already names every deliverable.
  if (features.length && !features.every((text) => told.includes(text.toLowerCase()))) push(`What to deliver: ${features.join(", ")}.`);
  return lines;
};

/** Names of files shared in the project chat (newest last), at most `limit`, never deleted ones. */
export const sharedFileNames = (messages = [], { limit = 10, role = "FREELANCER" } = {}) => {
  const names = [];
  for (const message of messages || []) {
    if (!message || message.deleted) continue;
    const attachment = message.attachment;
    if (!attachment || typeof attachment !== "object") continue;
    const name = clean(attachment.name || attachment.fileName || "").slice(0, 80);
    if (!name || names.includes(name) || !safeFor(name, role)) continue;
    names.push(name);
  }
  return names.slice(-limit);
};

/**
 * Files already shared in this project's chats (website chat CHAT:<projectId>:... and the chat used before
 * the hire, project:<projectId>). Read only; never throws (returns [] on any problem).
 */
export const listSharedFiles = async ({ prisma, projectId, limit = 10, logger = console } = {}) => {
  if (!projectId || typeof prisma?.chatConversation?.findMany !== "function") return [];
  try {
    const [canonical, before] = await Promise.all([
      prisma.chatConversation.findMany({ where: { service: { startsWith: `CHAT:${projectId}:` } }, select: { id: true } }),
      prisma.chatConversation.findMany({ where: { service: `project:${projectId}` }, select: { id: true } }),
    ]);
    const ids = [...new Set([...(canonical || []), ...(before || [])].map((row) => row?.id).filter(Boolean))];
    if (!ids.length) return [];
    const messages = await prisma.chatMessage.findMany({
      where: { conversationId: { in: ids }, deleted: false },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
    return sharedFileNames(messages, { limit });
  } catch (error) {
    logger.warn?.("[AI PM] could not list the files shared in the chat:", error?.message || error);
    return [];
  }
};

/**
 * The block added to the expert's welcome when they join: what changes for them (expert change), the
 * brief, the work already done and the files already shared (so they never ask for them again).
 * `t` is the catalog (ctx.t). Lines that the safety check would stop are left out.
 */
export const expertJoinBlock = ({ t, project, briefLines = [], doneTitles = [], files = [], change = false } = {}) => {
  const parts = [];
  if (change) parts.push(t("expert.change_intro", { project: theProjectName(project) }));
  if (briefLines.length) parts.push([t("expert.brief_intro"), ...briefLines].join("\n"));
  const done = doneTitles.map(clean).filter((title) => safeFor(title, "FREELANCER")).slice(0, 15);
  if (done.length) parts.push([t("expert.done_intro"), ...done.map((title, index) => `${index + 1}. ${title}`)].join("\n"));
  if (files.length) parts.push(`${t("expert.files_intro", { files: files.join(", ") })} ${t("expert.no_repeat")}`);
  return parts.join("\n\n");
};

/** The decision for the project manager when no expert joined in time (the refund itself is done by people). */
export const noExpertEscalation = ({ projectTitle, hours }) => ({
  // CONTRACT (owner WS-B1): REFUND_REQUEST is added to ESCALATION_TYPE by WS-B1; the string is the same.
  type: ESCALATION_TYPE.REFUND_REQUEST || "REFUND_REQUEST",
  dedupeKey: "no-expert",
  title: `No expert has joined ${projectTitle} after ${hours} hours`,
  whatHappened: `The client paid the first 20% ${hours} hours ago and no expert has been hired yet. The client was told they can get the 20% back in full or wait a little longer, and that our team will call them today.`,
  triedSoFar: "The AI sent the client the fixed message from AI PM Control, Messages, Waiting for the expert.",
  decisionNeeded:
    "Please call the client today. If they want the 20% back, open the project in Admin and use Refund. If they wait, hire an expert as usual: the AI brings the expert into the same chat.",
});
