// Client-held conversation state for the stateless /try demo (Vercel serverless: no server memory).
//
// The browser sends back whatever the last response returned. It is untrusted: everything is
// re-validated here, unknown fields are dropped, and anything shown to the user is re-derived from the
// compact records (see core.hydrateProposal). The demo state never reaches the database.

import { PROPOSAL_ID_RE, SERVICES, cleanText, getSampleFreelancer } from "./core.js";

export const STATE_VERSION = 1;
export const MAX_STATE_BYTES = 24 * 1024;
export const MAX_PROPOSALS = 5;
export const MAX_HISTORY = 12;
export const HISTORY_TEXT_MAX = 600;
const FLOW_STEPS = new Set(["service", "summary", "budget", "timeline"]);
const SENT_STATUSES = new Set(["interested", "counter_offer", "declined"]);
const FREELANCER_ID_RE = /^fl\d{2}$/;

export const emptyState = () => ({
  v: STATE_VERSION,
  flow: null,
  proposals: [],
  activeProposalId: null,
  lastSearch: null,
  history: [],
});

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const num = (v, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
};
const isoOrNull = (v) => {
  const d = new Date(String(v || ""));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const knownFreelancer = (id) => typeof id === "string" && FREELANCER_ID_RE.test(id) && Boolean(getSampleFreelancer(id));

const sanitizeDraft = (draft) => {
  if (!isObj(draft)) return {};
  const out = {};
  if (SERVICES[draft.service]) out.service = draft.service;
  const summary = cleanText(draft.summary, 600);
  if (summary) out.summary = summary;
  if (Array.isArray(draft.features)) {
    const features = draft.features.map((f) => cleanText(f, 80)).filter(Boolean).slice(0, 8);
    if (features.length) out.features = features;
  }
  const budget = num(draft.budget, 1000, 1e9);
  if (budget) out.budget = budget;
  const weeks = num(draft.timelineWeeks, 1, 104);
  if (weeks) out.timelineWeeks = weeks;
  return out;
};

const sanitizeProposal = (p) => {
  if (!isObj(p) || !PROPOSAL_ID_RE.test(String(p.id || "")) || !SERVICES[p.service]) return null;
  const budget = num(p.budget, 1000, 1e9);
  if (!budget) return null;
  const summary = cleanText(p.summary, 600);
  const title = cleanText(p.title, 70);
  if (!summary || !title) return null;
  const seen = new Set();
  const sentTo = (Array.isArray(p.sentTo) ? p.sentTo : [])
    .filter((s) => isObj(s) && knownFreelancer(s.freelancerId) && SENT_STATUSES.has(s.status) && !seen.has(s.freelancerId) && seen.add(s.freelancerId))
    .slice(0, 12)
    .map((s) => ({ freelancerId: s.freelancerId, status: s.status, sentAt: isoOrNull(s.sentAt) || new Date().toISOString() }));
  return {
    id: p.id,
    service: p.service,
    title,
    summary,
    features: (Array.isArray(p.features) ? p.features : []).map((f) => cleanText(f, 80)).filter(Boolean).slice(0, 8),
    budget,
    timelineWeeks: num(p.timelineWeeks, 1, 104),
    createdAt: isoOrNull(p.createdAt) || new Date().toISOString(),
    sentTo,
  };
};

/** Returns a clean state from untrusted input (string or object). Never throws. */
export const sanitizeState = (input) => {
  let raw = input;
  try {
    if (typeof raw === "string") {
      if (raw.length > MAX_STATE_BYTES) return emptyState();
      raw = JSON.parse(raw);
    } else if (raw != null && JSON.stringify(raw).length > MAX_STATE_BYTES) {
      return emptyState();
    }
  } catch {
    return emptyState();
  }
  if (!isObj(raw) || raw.v !== STATE_VERSION) return emptyState();

  const state = emptyState();
  const ids = new Set();
  state.proposals = (Array.isArray(raw.proposals) ? raw.proposals : [])
    .map(sanitizeProposal)
    .filter((p) => p && !ids.has(p.id) && ids.add(p.id))
    .slice(-MAX_PROPOSALS);
  if (ids.has(raw.activeProposalId)) state.activeProposalId = raw.activeProposalId;
  else if (state.proposals.length) state.activeProposalId = state.proposals[state.proposals.length - 1].id;

  if (isObj(raw.lastSearch) && ids.has(raw.lastSearch.proposalId) && Array.isArray(raw.lastSearch.freelancerIds)) {
    const freelancerIds = [...new Set(raw.lastSearch.freelancerIds.filter(knownFreelancer))].slice(0, 10);
    if (freelancerIds.length) state.lastSearch = { proposalId: raw.lastSearch.proposalId, freelancerIds };
  }

  if (isObj(raw.flow) && FLOW_STEPS.has(raw.flow.step)) state.flow = { step: raw.flow.step, draft: sanitizeDraft(raw.flow.draft) };

  state.history = (Array.isArray(raw.history) ? raw.history : [])
    .filter((h) => isObj(h) && (h.role === "user" || h.role === "assistant") && typeof h.content === "string")
    .map((h) => ({ role: h.role, content: cleanText(h.content, HISTORY_TEXT_MAX) }))
    .filter((h) => h.content)
    .slice(-MAX_HISTORY);
  return state;
};

/** Trims the state so the serialised form stays under the cap (drops history first, then old proposals). */
export const finalizeState = (state) => {
  const out = {
    v: STATE_VERSION,
    flow: state.flow || null,
    proposals: state.proposals.slice(-MAX_PROPOSALS),
    activeProposalId: state.activeProposalId || null,
    lastSearch: state.lastSearch || null,
    history: state.history.slice(-MAX_HISTORY),
  };
  while (JSON.stringify(out).length > MAX_STATE_BYTES - 512 && out.history.length) out.history.shift();
  while (JSON.stringify(out).length > MAX_STATE_BYTES - 512 && out.proposals.length > 1) {
    const dropped = out.proposals.shift();
    if (out.lastSearch?.proposalId === dropped.id) out.lastSearch = null;
  }
  return out;
};

export const findProposal = (state, id) => {
  const key = String(id || "").trim().toUpperCase();
  if (key) return state.proposals.find((p) => p.id === key) || null;
  return state.proposals.find((p) => p.id === state.activeProposalId) || state.proposals[state.proposals.length - 1] || null;
};

export const pushHistory = (state, role, content) => {
  const text = cleanText(content, HISTORY_TEXT_MAX);
  if (!text) return;
  state.history.push({ role, content: text });
  if (state.history.length > MAX_HISTORY) state.history.splice(0, state.history.length - MAX_HISTORY);
};
