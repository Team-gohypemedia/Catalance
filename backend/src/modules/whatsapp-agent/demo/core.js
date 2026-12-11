// Pure logic of the catalance.in/try demo: services, parsing, proposals, ranking, simulated replies.
// Ported from the Assured Rewards "catalance-demo" tenant, adapted for Catalance's own site.

import crypto from "crypto";
import { AVAILABILITY_LABELS, SAMPLE_FREELANCERS, getSampleFreelancer } from "./sample-freelancers.js";

export { AVAILABILITY_LABELS, getSampleFreelancer };

// ------------------------------------------------------------------ formatting

const groupIndian = (n) => {
  const value = Math.round(Math.abs(Number(n) || 0));
  const s = String(value);
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
};

const trimNumber = (n) => String(Math.round(n * 100) / 100);

export const formatINR = (n) => `${Number(n) < 0 ? "-" : ""}₹${groupIndian(n)}`;

export const formatINRShort = (n) => {
  const abs = Math.abs(Number(n) || 0);
  if (abs >= 1e7) return `₹${trimNumber(abs / 1e7)} crore`;
  if (abs >= 1e5) return `₹${trimNumber(abs / 1e5)} lakh`;
  return formatINR(abs);
};

export const money = (n) => (Number(n) >= 100000 ? formatINRShort(n) : formatINR(n));

export const truncate = (value, max, ellipsis = "…") => {
  const s = String(value == null ? "" : value);
  if (s.length <= max) return s;
  if (max <= ellipsis.length) return s.slice(0, max);
  const cut = s.slice(0, max - ellipsis.length);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.\-–—·]+$/, "")}${ellipsis}`;
};

export const cleanText = (value, max) => {
  const s = String(value == null ? "" : value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trim()}…` : s;
};

// ------------------------------------------------------------------ services

export const SERVICES = {
  website: {
    label: "Website development",
    short: "Website",
    keywords: [/\b(website|web\s*site|web\s*app|webapp|landing\s*page|e-?commerce|online\s+(store|shop)|shopify|wordpress|portal|site)\b/i],
    deliverables: ["Responsive website (mobile + desktop)", "Content management / admin panel", "Basic on-page SEO set-up", "Deployment and hand-over"],
    milestones: [["Discovery & design", 20], ["Development", 50], ["Testing, launch & hand-over", 30]],
  },
  mobile_app: {
    label: "Mobile app development",
    short: "Mobile app",
    keywords: [/\b(mobile\s*apps?|android|ios|iphone|flutter|react\s*native|play\s*store|app\s*store)\b/i, /(?<!web\s?)\bapps?\b/i],
    deliverables: ["Android and/or iOS app", "Backend / API integration", "Store listing and release support", "Source code hand-over"],
    milestones: [["UX flows & design", 20], ["Core app build", 45], ["Integrations & QA", 20], ["Store release", 15]],
  },
  ai_automation: {
    label: "AI agents & automation",
    short: "AI & automation",
    keywords: [/\b(ai|chat\s*bots?|chatbots?|whatsapp\s+bot|bots?|ai\s+agents?|automation|automate|llm|gpt|rag|workflows?|n8n|zapier)\b/i],
    deliverables: ["Use-case and workflow design", "AI assistant / automation build", "Integrations with your tools", "Testing, guardrails and hand-over"],
    milestones: [["Use-case design", 20], ["Build & integrations", 50], ["Testing & launch", 30]],
  },
  ui_ux: {
    label: "UI/UX design",
    short: "UI/UX design",
    keywords: [/\b(ui|ux|ui\/ux|figma|wireframes?|prototype|redesign|user\s+experience|interface)\b/i],
    deliverables: ["User flows and wireframes", "High-fidelity screens in Figma", "Clickable prototype", "Design hand-off for developers"],
    milestones: [["Research & flows", 25], ["Visual design", 50], ["Prototype & hand-off", 25]],
  },
  seo: {
    label: "SEO",
    short: "SEO",
    keywords: [/\b(seo|search\s+engine|google\s+ranking|rank\s+on\s+google|organic\s+traffic|keywords?)\b/i],
    deliverables: ["SEO audit", "Keyword and content plan", "On-page and technical fixes", "Monthly progress report"],
    milestones: [["Audit & strategy", 30], ["Implementation", 40], ["Content & reporting", 30]],
  },
  digital_marketing: {
    label: "Digital marketing",
    short: "Digital marketing",
    keywords: [/\b(marketing|ads|meta\s+ads|google\s+ads|facebook\s+ads|instagram|social\s+media|campaigns?|leads?|reels|performance\s+marketing)\b/i],
    deliverables: ["Channel and campaign plan", "Ad creatives and copy", "Campaign set-up and management", "Weekly performance reports"],
    milestones: [["Strategy & creatives", 30], ["Campaign launch", 40], ["Optimisation & reporting", 30]],
  },
  branding: {
    label: "Branding & identity",
    short: "Branding",
    keywords: [/\b(branding|rebrand(ing)?|logo|brand\s+identity|visual\s+identity|packaging|brand\s+guidelines?)\b/i],
    deliverables: ["Brand discovery workshop", "Logo and visual identity", "Brand guidelines", "Starter asset kit"],
    milestones: [["Discovery & concepts", 30], ["Design refinement", 45], ["Guidelines & assets", 25]],
  },
};

export const SERVICE_KEYS = Object.keys(SERVICES);

const SERVICE_ALIASES = {
  web: "website",
  web_development: "website",
  website_development: "website",
  app: "mobile_app",
  mobile: "mobile_app",
  app_development: "mobile_app",
  mobile_app_development: "mobile_app",
  ai: "ai_automation",
  automation: "ai_automation",
  ai_agents: "ai_automation",
  chatbot: "ai_automation",
  design: "ui_ux",
  uiux: "ui_ux",
  ui: "ui_ux",
  ux: "ui_ux",
  marketing: "digital_marketing",
  ads: "digital_marketing",
  social_media: "digital_marketing",
  brand: "branding",
  logo: "branding",
};

/** Best service for free text (specific before generic "app"/"site"). */
export const detectService = (text) => {
  const s = String(text || "");
  if (!s.trim()) return null;
  for (const key of ["ai_automation", "ui_ux", "seo", "digital_marketing", "branding", "mobile_app", "website"]) {
    if (SERVICES[key].keywords.some((re) => re.test(s))) return key;
  }
  if (/\b(brand|clothing\s+brand)\b/i.test(s) && /\b(store|shop|sell)\b/i.test(s)) return "website";
  if (/\bbrand\b/i.test(s)) return "branding";
  return null;
};

export const normalizeServiceKey = (value) => {
  const v = String(value || "").trim().toLowerCase().replace(/[\s/&-]+/g, "_");
  if (SERVICES[v]) return v;
  if (SERVICE_ALIASES[v]) return SERVICE_ALIASES[v];
  return detectService(value);
};

export const looksLikeProjectRequest = (text) => {
  const s = String(text || "");
  if (detectService(s)) return true;
  return /\b(hire|freelancer|developer|designer|agency|build|proposal|project|need\s+someone|looking\s+for)\b/i.test(s);
};

// ------------------------------------------------------------------ amounts / timeline

const MULTIPLIERS = { k: 1e3, thousand: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

/** "5k", "₹1,50,000", "1.5 lakh", "2 crore" -> numbers (ignores weeks/months/days/% numbers). */
export const extractAmounts = (text) => {
  const out = [];
  const s = String(text || "").toLowerCase();
  const re = /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|crores?|cr)?\b(?!\s*(?:weeks?|wks?|months?|days?|years?|%|pages?|screens?))/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const raw = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(raw)) continue;
    const mult = m[2] ? MULTIPLIERS[m[2]] || 1 : 1;
    out.push(Math.round(raw * mult));
  }
  return out;
};

export const parseNumeric = (value) => {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const s = String(value).trim().toLowerCase().replace(/[,₹\s]/g, "").replace(/^rs\.?/, "").replace(/^inr/, "");
  const m = /^(\d+(?:\.\d+)?)(k|l|lakh|lakhs|lac|cr|crore|crores)?$/.exec(s);
  if (!m) return NaN;
  return Number(m[1]) * (MULTIPLIERS[m[2]] || 1);
};

export const pickBudget = (text) => {
  const amounts = extractAmounts(text).filter((a) => a >= 5000 && a <= 1e9);
  if (amounts.length) return Math.max(...amounts);
  const bare = parseNumeric(String(text || "").replace(/(budget|is|of|around|about|approx|rs|inr|₹)/gi, "").trim());
  return Number.isFinite(bare) && bare >= 5000 && bare <= 1e9 ? Math.round(bare) : null;
};

/** "6 weeks" / "2 months" / "45 days" / "asap" -> weeks or null */
export const parseTimelineWeeks = (text) => {
  const s = String(text || "").toLowerCase();
  let m = /(\d+(?:\.\d+)?)\s*(weeks?|wks?|hafte|hafta)\b/.exec(s);
  if (m) return Math.min(104, Math.max(1, Math.round(Number(m[1]))));
  m = /(\d+(?:\.\d+)?)\s*(months?|mahin[ae]|mo)\b/.exec(s);
  if (m) return Math.min(104, Math.max(1, Math.round(Number(m[1]) * 4.3)));
  m = /(\d+)\s*(days?|din)\b/.exec(s);
  if (m) return Math.min(104, Math.max(1, Math.round(Number(m[1]) / 7)));
  if (/\b(asap|urgent|jaldi|immediately|this\s+week)\b/.test(s)) return 2;
  return null;
};

export const pickTimeline = (text) => {
  const weeks = parseTimelineWeeks(text);
  if (weeks) return weeks;
  const m = /^\s*(\d{1,3})\s*$/.exec(String(text || ""));
  return m && Number(m[1]) > 0 && Number(m[1]) <= 104 ? Number(m[1]) : null;
};

/** Removes budget / timeline clauses from a project description. */
export const stripMeta = (text) =>
  String(text || "")
    .replace(/[,;]?\s*(?:with\s+(?:a\s+)?|my\s+|our\s+)?budget\s*(?:is|of|around|about|:)?\s*(?:₹|rs\.?|inr)?\s*[\d.,]+\s*(?:k|l|lakhs?|lacs?|cr|crores?)?\b/gi, "")
    .replace(/[,;]?\s*(?:for\s+|around\s+|about\s+)?(?:₹|rs\.?|inr)\s*[\d.,]+\s*(?:k|l|lakhs?|lacs?|cr|crores?)?\b/gi, "")
    .replace(/[,;]?\s*(?:in|within|by)?\s*(?:the\s+next\s+)?\d+\s*(?:weeks?|wks?|months?|days?)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/[\s,;]+$/, "")
    .trim();

/** "store with product catalogue, razorpay checkout and order tracking" -> features */
export const pickFeatures = (summary) => {
  const m = /\b(?:with|including|features?:?)\s+(.+)$/i.exec(stripMeta(summary));
  if (!m) return [];
  return m[1]
    .split(/,|\band\b|\+|;/i)
    .map((x) => x.replace(/[.!]+$/, "").trim())
    .filter((x) => x.length >= 3 && x.length <= 80)
    .slice(0, 6);
};

// ------------------------------------------------------------------ proposals

const BUDGET_BANDS = [
  { max: 50000, key: "starter", label: "Starter (under ₹50,000)" },
  { max: 200000, key: "standard", label: "Standard (₹50,000 – ₹2 lakh)" },
  { max: 1000000, key: "premium", label: "Premium (₹2 lakh – ₹10 lakh)" },
  { max: Infinity, key: "enterprise", label: "Enterprise (₹10 lakh+)" },
];

export const budgetBand = (amount) => BUDGET_BANDS.find((b) => (Number(amount) || 0) < b.max) || BUDGET_BANDS[BUDGET_BANDS.length - 1];

export const timelineLabel = (weeks) => {
  const w = Number(weeks) || 0;
  if (w <= 0) return "Flexible";
  if (w >= 8 && w % 4 === 0) return `${w / 4} months (${w} weeks)`;
  return `${w} week${w === 1 ? "" : "s"}`;
};

export const PROPOSAL_ID_RE = /^CP-[0-9A-F]{5}$/;
export const newProposalId = () => `CP-${crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 5)}`;

const defaultTitle = (serviceKey, summary) => {
  const base = SERVICES[serviceKey] ? SERVICES[serviceKey].short : "Project";
  const core = cleanText(summary, 200)
    .replace(/^(?:hi|hello|hey)[,!.]?\s+/i, "")
    .replace(/^(?:i|we)\s+(?:need|want|would\s+like|am\s+looking\s+for|are\s+looking\s+for)\s+(?:to\s+(?:build|make|create|get)\s+)?(?:someone\s+to\s+(?:build|make|create)\s+)?/i, "")
    .replace(/^(?:an?|the)\s+/i, "");
  const firstClause = core.split(/\s+(?:with|including|that|which|so)\s+|[,;.]/i)[0] || core;
  const words = firstClause.split(" ").slice(0, 7).join(" ");
  const pretty = words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
  return cleanText(pretty ? `${base}: ${pretty}` : `${base} project`, 70);
};

/** The compact record kept in client-held state. Everything shown is derived from it in hydrate(). */
export const createProposalRecord = (input, now = new Date()) => {
  const service = SERVICES[input.service] ? input.service : "website";
  const summary = cleanText(input.summary, 600);
  return {
    id: PROPOSAL_ID_RE.test(String(input.id || "")) ? input.id : newProposalId(),
    service,
    title: cleanText(input.title, 70) || defaultTitle(service, summary),
    summary,
    features: (Array.isArray(input.features) ? input.features : []).map((f) => cleanText(f, 80)).filter(Boolean).slice(0, 8),
    budget: Math.round(Number(input.budget) || 0),
    timelineWeeks: Math.round(Number(input.timelineWeeks) || 0) || null,
    createdAt: (now instanceof Date ? now : new Date()).toISOString(),
    sentTo: [],
  };
};

export const hydrateProposal = (record) => {
  const svc = SERVICES[record.service];
  const budget = record.budget;
  const weeks = record.timelineWeeks || 0;
  let allocated = 0;
  const milestones = svc.milestones.map(([name, pct], i) => {
    const isLast = i === svc.milestones.length - 1;
    const amount = isLast ? budget - allocated : Math.round((budget * pct) / 100 / 100) * 100;
    allocated += amount;
    return { name, percent: pct, amount, weeks: weeks ? Math.max(1, Math.round((weeks * pct) / 100)) : null };
  });
  return {
    ...record,
    serviceLabel: svc.label,
    deliverables: svc.deliverables.slice(),
    budgetBand: budgetBand(budget).label,
    timeline: timelineLabel(weeks),
    milestones,
    status: record.sentTo.length ? "sent" : "draft",
  };
};

/** Compact view given to the LLM as a tool result. */
export const proposalView = (p) => ({
  proposal_id: p.id,
  title: p.title,
  service: p.serviceLabel,
  summary: p.summary,
  features: p.features,
  budget: money(p.budget),
  budget_band: p.budgetBand,
  timeline: p.timeline,
  milestones: p.milestones.map((m) => `${m.name} - ${m.percent}% (${money(m.amount)})`),
  status: p.status,
  sent_to: p.sentTo.map((s) => `${getSampleFreelancer(s.freelancerId)?.name || s.freelancerId}: ${s.status}`),
});

// ------------------------------------------------------------------ ranking

const STOP_WORDS = new Set(["the", "and", "for", "with", "a", "an", "to", "of", "my", "our", "we", "i", "need", "want", "in", "on", "app", "website"]);

/** Scores every sample freelancer (0-100): service fit 40 · skills 24 · budget 16 · rating 10 · availability 10. */
export const rankFreelancers = (proposal, { limit = 5 } = {}) => {
  const raw = [proposal.summary, ...(proposal.features || []), proposal.title].join(" ").toLowerCase();
  const text = `${raw} ${raw.replace(/-/g, "")}`;
  const budget = Number(proposal.budget) || 0;
  return SAMPLE_FREELANCERS.map((f) => {
    const reasons = [];
    let score = 0;
    if (f.services[0] === proposal.service) {
      score += 40;
      reasons.push(`specialises in ${SERVICES[proposal.service].short.toLowerCase()}`);
    } else if (f.services.includes(proposal.service)) {
      score += 32;
      reasons.push(`offers ${SERVICES[proposal.service].short.toLowerCase()}`);
    }
    const skillHits = f.skills.filter((skill) => !STOP_WORDS.has(skill) && text.includes(skill));
    score += Math.min(24, skillHits.length * 8);
    if (skillHits.length) reasons.push(`skills: ${skillHits.slice(0, 3).join(", ")}`);
    if (budget) {
      if (budget >= f.minBudget) {
        score += 16;
        reasons.push("fits your budget");
      } else if (budget >= f.minBudget * 0.7) {
        score += 8;
        reasons.push("close to your budget");
      }
    } else score += 8;
    score += Math.max(0, Math.min(10, Math.round((f.rating - 4) * 10)));
    if (f.availability === "available_now") score += 10;
    else if (f.availability === "next_week") score += 5;
    return { freelancer: f, score: Math.min(100, score), reasons };
  })
    .filter((r) => r.score >= 40)
    .sort((a, b) => b.score - a.score || b.freelancer.rating - a.freelancer.rating || a.freelancer.id.localeCompare(b.freelancer.id))
    .slice(0, Math.max(1, Math.min(10, limit)));
};

export const freelancerView = (f, extra = {}) => ({
  freelancer_id: f.id,
  name: f.name,
  type: f.type,
  headline: f.headline,
  rating: f.rating,
  completed_projects: f.completedProjects,
  rate: f.rateLabel,
  location: f.location,
  availability: AVAILABILITY_LABELS[f.availability] || f.availability,
  top_skills: f.skills.slice(0, 5),
  bio: f.bio,
  sample_profile: true,
  ...extra,
});

// ------------------------------------------------------------------ simulated freelancer reply

const shortDate = (date) =>
  date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** Deterministic simulated reply of a sample freelancer (recomputed from state, never stored as text). */
export const simulateFreelancerReply = (f, proposal, sentAt = new Date()) => {
  const at = sentAt instanceof Date && !Number.isNaN(sentAt.getTime()) ? sentAt : new Date();
  const agency = f.type === "agency";
  if (f.availability === "busy") {
    return {
      status: "declined",
      message: `Thanks for thinking of us! We're fully booked for the next few weeks, so we can't take "${proposal.title}" on right now. Happy to look again later.`,
    };
  }
  if (proposal.budget && proposal.budget < f.minBudget * 0.8) {
    return {
      status: "counter_offer",
      message: `Hi! I like the project. To deliver everything in the scope I'd suggest a budget of around ${money(f.minBudget)} - or we can trim the scope to fit ${money(proposal.budget)}. Shall we discuss?`,
    };
  }
  const start = new Date(at.getTime() + (f.availability === "next_week" ? 7 : 2) * 86400000);
  return {
    status: "interested",
    message: `Hi! ${agency ? "Our team has" : "I have"} reviewed "${proposal.title}" and ${agency ? "we'd" : "I'd"} love to work on it. ${agency ? "We" : "I"} can start ${shortDate(start)}. Shall we set up a quick call? – ${agency ? f.name : f.name.split(" ")[0]}`,
  };
};

export const SENT_STATUS_LABELS = {
  interested: "Interested ✅",
  counter_offer: "Counter-offer 💬",
  declined: "Declined",
};
