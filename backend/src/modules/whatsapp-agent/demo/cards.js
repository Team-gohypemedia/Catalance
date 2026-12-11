// WhatsApp-style reply builders for the /try demo. Reply types: text, buttons, list, cta_url — the same
// shapes the try page renders (and WhatsApp limits: ≤3 buttons, title ≤20, row title ≤24, desc ≤72,
// interactive body ≤1024).
//
// Interactive ids: cat_create · cat_svc_<service> · cat_bud_<amount> · cat_tl_<weeks> · cat_find ·
// cat_back · cat_mine · cat_how · cat_team · cat_call · cat_fl_<id> · cat_prof_<id> · cat_send_<id>

import { resolveFrontendUrl } from "../config.js";
import { AVAILABILITY_LABELS, SENT_STATUS_LABELS, SERVICES, SERVICE_KEYS, money, truncate } from "./core.js";

export const LIMITS = { BODY: 1024, TEXT: 4096, BUTTONS: 3, BUTTON_TITLE: 20, ROW_TITLE: 24, ROW_DESC: 72, ROWS: 10 };
export const FOOTER = "Catalance AI assistant · Demo";

export const btn = (id, title) => ({ id, title: truncate(title, LIMITS.BUTTON_TITLE) });

const clip = (text, max) => {
  const s = String(text || "");
  return s.length <= max ? s : `${s.slice(0, max - 1).trim()}…`;
};

const withIntro = (intro, card) => {
  const i = String(intro || "").trim();
  return i ? `${i}\n\n${card}` : card;
};

export const textReply = (text) => ({ type: "text", text: clip(text, LIMITS.TEXT), payload: null });

/** Interactive message; a body over the limit is split into a text message + a short interactive. */
export const interactive = (type, body, payload, shortBody = "Choose an option 👇") => {
  const text = String(body || "").trim();
  const safePayload = { ...payload, footer: payload.footer || FOOTER };
  if (safePayload.buttons) safePayload.buttons = safePayload.buttons.slice(0, LIMITS.BUTTONS);
  if (text && text.length <= LIMITS.BODY) return [{ type, text, payload: safePayload }];
  const out = [];
  if (text) out.push(textReply(text));
  out.push({ type, text: shortBody, payload: safePayload });
  return out;
};

export const buttonsReply = (body, buttons) => interactive("buttons", body, { buttons });

export const siteUrl = () => resolveFrontendUrl();

export const websiteCta = (text, label, path = "") => {
  const url = `${siteUrl()}${path}`;
  return { type: "cta_url", text: `${text}\n${url}`, payload: { cta: { label: truncate(label, LIMITS.BUTTON_TITLE), url }, footer: FOOTER } };
};

export const menuButtons = () => [btn("cat_create", "Create a proposal"), btn("cat_how", "How it works"), btn("cat_mine", "My proposals")];

// ------------------------------------------------------------------ texts

export const proposalCardText = (p) => {
  const lines = [`📝 *Proposal ${p.id}*${p.status === "draft" ? " (draft)" : ""}`, `*${p.title}*`];
  lines.push(`*Service:* ${p.serviceLabel}`);
  lines.push(`*Budget:* ${money(p.budget)} · ${p.budgetBand}`);
  lines.push(`*Timeline:* ${p.timeline}`);
  if (p.features?.length) lines.push(`*Key features:* ${p.features.slice(0, 5).join(", ")}`);
  lines.push("*Milestones:*");
  p.milestones.forEach((m, i) => lines.push(`${i + 1}. ${m.name} – ${m.percent}% (${money(m.amount)})`));
  lines.push("_Demo · saved in this chat only_");
  return lines.join("\n");
};

const availabilityDot = (f) => (f.availability === "available_now" ? "🟢" : f.availability === "next_week" ? "🟡" : "🔴");

export const freelancerCardText = (f, match) => {
  const lines = [
    `👤 *${f.name}*${f.type === "agency" ? " (agency)" : ""}`,
    f.headline,
    `⭐ ${f.rating} · ${f.completedProjects} projects · ${f.location}`,
    `💰 ${f.rateLabel} · ${availabilityDot(f)} ${AVAILABILITY_LABELS[f.availability] || f.availability}`,
    `*Skills:* ${f.skills.slice(0, 6).join(", ")}`,
  ];
  if (match?.reasons?.length) lines.push(`*Why a match:* ${match.reasons.join("; ")}`);
  lines.push("_Sample profile (fictional) for the demo_");
  return lines.join("\n");
};

export const freelancerProfileText = (f) =>
  [
    `👤 *${f.name}*${f.type === "agency" ? " (agency)" : ""} — ${f.headline}`,
    "",
    f.bio,
    "",
    `⭐ ${f.rating} rating · ${f.completedProjects} completed projects`,
    `📍 ${f.location} · 🗣️ ${f.languages.join(", ")}`,
    `⏱️ Usually replies ${f.responseTime}`,
    `${availabilityDot(f)} ${AVAILABILITY_LABELS[f.availability] || f.availability} · 💰 ${f.rateLabel}`,
    "",
    "*Recent work:*",
    ...f.highlights.map((h) => `• ${h}`),
    "",
    "_Sample profile (fictional) for the demo_",
  ].join("\n");

const matchRow = (m) => {
  const f = m.freelancer;
  return {
    id: `cat_fl_${f.id}`,
    title: truncate(f.name, LIMITS.ROW_TITLE),
    description: truncate(`⭐${f.rating} · ${m.score}% match · ${AVAILABILITY_LABELS[f.availability]} · ${f.headline}`, LIMITS.ROW_DESC),
  };
};

// ------------------------------------------------------------------ cards

export const serviceMenu = (body) => {
  const rows = SERVICE_KEYS.map((key) => ({
    id: `cat_svc_${key}`,
    title: truncate(SERVICES[key].label, LIMITS.ROW_TITLE),
    description: truncate(SERVICES[key].deliverables.slice(0, 2).join(" · "), LIMITS.ROW_DESC),
  }));
  return interactive("list", String(body || "").trim() || "What do you need help with? 👇", {
    list: { buttonLabel: "Choose service", sections: [{ title: "Services", rows }] },
  }, "Tap *Choose service* 👇");
};

export const proposalCard = (proposal, body) => [
  ...interactive(
    "buttons",
    withIntro(body, proposalCardText(proposal)),
    { buttons: [btn("cat_find", "Find freelancers"), btn("cat_create", "Edit proposal"), btn("cat_mine", "My proposals")] },
    "What would you like to do next? 👇"
  ),
  websiteCta("Prefer the website? Post this project on Catalance:", "Open Catalance"),
];

export const freelancerList = ({ proposal, matches }, body, { withProposal = null } = {}) => {
  const out = [];
  if (withProposal) out.push(textReply(proposalCardText(withProposal)));
  if (!matches.length) {
    out.push(
      ...buttonsReply(withIntro(body, "No sample freelancer matched this proposal closely. Try adjusting the budget or scope."), [
        btn("cat_create", "Edit proposal"),
        btn("cat_team", "Talk to the team"),
      ])
    );
    return out;
  }
  const intro = String(body || "").trim() || `Top matches for *${proposal.title}* 👇`;
  out.push(
    ...interactive(
      "list",
      `${intro}\n_Sample profiles for the demo. Tap one to see details and send your proposal._`,
      { list: { buttonLabel: "View freelancers", sections: [{ title: "Top matches", rows: matches.slice(0, LIMITS.ROWS).map(matchRow) }] } },
      "Tap *View freelancers* to pick one 👇"
    )
  );
  return out;
};

export const freelancerCard = ({ freelancer: f, match }, body) =>
  interactive("buttons", withIntro(body, freelancerCardText(f, match)), {
    buttons: [btn(`cat_send_${f.id}`, "Send proposal"), btn(`cat_prof_${f.id}`, "View profile"), btn("cat_back", "Back")],
  });

export const freelancerProfile = ({ freelancer: f }, body) => [
  ...interactive("buttons", withIntro(body, freelancerProfileText(f)), {
    buttons: [btn(`cat_send_${f.id}`, "Send proposal"), btn("cat_back", "Back to list")],
  }),
  websiteCta("Browse real freelancers on the Catalance marketplace:", "Open marketplace", "/marketplace"),
];

export const sentCard = ({ proposal, freelancer: f, entry, reply, alreadySent }, body) => {
  if (alreadySent) {
    return buttonsReply(
      withIntro(body, `ℹ️ Proposal *${proposal.id}* was already sent to *${f.name}* — status: ${SENT_STATUS_LABELS[entry.status] || entry.status}.`),
      [btn("cat_back", "Send to another"), btn("cat_mine", "My proposals")]
    );
  }
  const confirmation = withIntro(body, [`✅ *Proposal sent to ${f.name}*`, `${proposal.id} · ${proposal.title}`, "_They were notified (simulated for the demo)._"].join("\n"));
  const replyText = `💬 *${f.name}* replied _(simulated)_:\n“${reply.message}”`;
  let buttons;
  if (entry.status === "interested") buttons = [btn("cat_call", "Book kickoff call"), btn("cat_back", "Send to another"), btn("cat_mine", "My proposals")];
  else if (entry.status === "counter_offer") buttons = [btn("cat_create", "Edit proposal"), btn("cat_back", "Send to another"), btn("cat_mine", "My proposals")];
  else buttons = [btn("cat_back", "Send to another"), btn("cat_mine", "My proposals"), btn("cat_team", "Talk to the team")];
  return [textReply(confirmation), ...buttonsReply(replyText, buttons)];
};

export const mineCard = ({ proposals, activeProposalId }, body) => {
  let card;
  if (!proposals.length) {
    card = "You don't have any proposals yet. Tell me what you'd like to build and I'll draft one.";
  } else {
    const lines = ["📋 *Your proposals*"];
    proposals.slice(-5).reverse().forEach((p, i) => {
      lines.push(`${i + 1}. *${p.id}*${p.id === activeProposalId ? " (active)" : ""} · ${clip(p.title, 50)} — ${money(p.budget)} · ${p.timeline}`);
      lines.push(p.sentTo.length ? `   Sent to: ${p.sentTo.map((s) => `${s.name} (${SENT_STATUS_LABELS[s.status] || s.status})`).join(", ")}` : "   Not sent yet");
    });
    card = lines.join("\n");
  }
  const buttons = proposals.length
    ? [btn("cat_find", "Find freelancers"), btn("cat_create", "New proposal"), btn("cat_team", "Talk to the team")]
    : [btn("cat_create", "Create a proposal"), btn("cat_how", "How it works")];
  return buttonsReply(withIntro(body, card), buttons);
};

/**
 * Turns the events a turn produced into replies (most specific first). `body` is the assistant text
 * (AI answer or guided-flow line) shown above the card. Returns null when there is no card.
 */
export const composeCards = (events, body) => {
  if (!events || !events.lastKind) return null;
  if (events.lastKind === "services") return serviceMenu(body);
  if (events.sent) return sentCard(events.sent, body);
  if (events.freelancers) {
    const fresh = events.proposal && events.proposal.id === events.freelancers.proposal.id ? events.proposal : null;
    return freelancerList(events.freelancers, body, { withProposal: fresh });
  }
  if (events.lastKind === "profile" && events.profile) return freelancerProfile(events.profile, body);
  if (events.card) return freelancerCard(events.card, body);
  if (events.profile) return freelancerProfile(events.profile, body);
  if (events.proposal) return proposalCard(events.proposal, body);
  if (events.mine) return mineCard(events.mine, body);
  return null;
};
