// Expert list for the WhatsApp sales flow (spec: "Expert list", step 7) and sending the requests.
//
// top() rules:
//   - Fit comes from the existing matcher (matchFreelancersForProposal), so WhatsApp and the website rank
//     the same way. Only approved experts are shown (ACTIVE + onboarding complete, experts/approval.js);
//     experts already invited to the project (any proposal), the owner and `excludeIds` are left out.
//   - Price rule: the expert's own price for this service must be <= the offer the expert would get for
//     the picked amount, i.e. resolveProposalAmountFromClientPrice(project, amount) = amount / 2 on v3
//     (quote-priced) projects, the expert's share. The expert's price is the first number of
//     serviceDetails[service].averageProjectPrice, then .startingPrice, then the profile startingPrice
//     ("INR 5,000 - 10,000" -> 5000, "Under INR 5,000" -> 5000, "10k_50k" -> 10000). A pricingUnit other
//     than "project" (page, word, video, keyword...) means the price is UNKNOWN, not a project price.
//   - Experts above the price are never shown. Experts with an unknown price only fill the list when fewer
//     than `limit` priced experts fit. Without an amount, nobody is filtered by price.
//   - Sort (round 4): Admin → Expert rules → "Matching rules" (sales/matching-rules.js): factors on/off,
//     their order or weights, "internal team first", "hide above the price". The default is the old fixed
//     rule: priced first; then service match, then fit band (matcher match % in 10-point bands, so
//     near-identical scores like 47% and 49% count as the same fit), then the real rating, then the
//     number of reviews, then the matcher's own order. Why each expert was shown is saved as the lead
//     event "experts_shown" (no client ever sees it).
//   - Rating = average of real Review rows over the expert's Marketplace ids, FreelancerProject ids,
//     `profile:<fid>:<key>` and `project:<projectId>` of projects they were hired on. When there are no
//     rows, the FreelancerProfile rating/reviewCount columns are used only if both are > 0; else null
//     (the flow shows "New").
//   - Cards carry no matcher boilerplate (no match %, no generic reasons); a headline shared by several
//     cards is dropped (spec fix 7).

import { resolveProposalAmountFromClientPrice, QUOTE_PRICING_PLAN_VERSION, usesQuotePricing } from "../../projects/project-pricing.js";
import { ALL_SERVICES } from "./constants.js";
import { APPROVED_EXPERT_WHERE } from "../../experts/approval.js";
import { listInternalExpertIds } from "../../experts/internal-team.js";
import { matchingRulesSetting, rankExpertCards } from "./matching-rules.js";

const DEFAULT_POOL = 30;
const PROFILE_DETAILS_RESIDUAL_KEY = "__profileDetails";
const OPEN_STATUSES = new Set(["PENDING", "QUOTED", "ACCEPTED"]);
const PLACEHOLDER_AVATAR_HOSTS = /(^|\.)(unsplash\.com|ui-avatars\.com|dicebear\.com|robohash\.org|placehold\.co|placeholder\.com|via\.placeholder\.com|pravatar\.cc)$/i;

// Same service groups as proposal-matching.service.js (first entry = the key expert profiles use).
const SERVICE_GROUPS = [
  ["web_development", "website_development", "web_dev", "web_design_development", "website_uiux", "website_ui_ux", "website_ui_ux_design", "website_ui_ux_design_2d_3d"],
  ["app_development", "app_dev", "mobile_app_development", "android_app_development", "ios_app_development", "app_development_android_ios_cross_platform"],
  ["seo", "search_engine_optimization", "seo_gmb"],
  ["social_media_marketing", "smm", "social_media_marketing_organic"],
  ["paid_advertising", "paid_advertising_performance", "performance_marketing", "paid_ads"],
  ["graphic_design", "branding", "brand_design", "branding_kit"],
  ["whatsapp_chatbot", "chatbot", "ai_chatbot"],
];
const CANONICAL = new Map(SERVICE_GROUPS.flatMap((group) => group.map((key) => [key, group[0]])));

const normKey = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
export const canonicalServiceKey = (value) => {
  const key = normKey(value);
  return key ? CANONICAL.get(key) || key : "";
};

// Business → words that identify the same niche in case studies / portfolio rows.
const NICHE_WORDS = {
  restaurant: ["restaurant", "cafe", "café", "food", "dhaba", "bakery", "hotel", "kitchen", "bar", "dining", "hospitality"],
  clothing: ["clothing", "fashion", "apparel", "boutique", "garment", "ethnic", "wear", "saree"],
  clinic: ["clinic", "health", "healthcare", "dental", "doctor", "hospital", "medical", "pharma", "wellness"],
  real_estate: ["real estate", "realestate", "property", "realty", "builder", "construction", "housing"],
  coaching: ["coaching", "education", "edtech", "school", "tuition", "academy", "institute", "course", "learning"],
  salon_gym: ["salon", "gym", "fitness", "spa", "beauty", "yoga", "wellness"],
  b2b: ["b2b", "saas", "manufactur", "industrial", "enterprise", "logistics", "wholesale"],
  shop: ["shop", "store", "retail", "ecommerce", "e-commerce", "grocery", "jewel"],
  services: ["service", "agency", "consult", "travel", "event", "legal", "finance"],
};

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const text = (value) => (typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim());

/** First number of a price text, with k / lakh / crore units (same rules as the matcher's parseBudgetPoint). */
export const parsePriceText = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  const match = String(value)
    .toLowerCase()
    .replace(/,/g, "")
    .match(/(\d+(?:\.\d+)?)\s*(k|thousand|lakhs|lakh|lacs|lac|crore|cr|million|m)?/i);
  if (!match) return null;
  const amount = Number.parseFloat(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = String(match[2] || "").toLowerCase();
  let multiplier = 1;
  if (unit === "k" || unit === "thousand") multiplier = 1000;
  if (unit.startsWith("lakh") || unit === "lac" || unit === "lacs") multiplier = 100000;
  if (unit === "crore" || unit === "cr") multiplier = 10000000;
  if (unit === "million" || unit === "m") multiplier = 1000000;
  const result = Math.round(amount * multiplier);
  return result > 0 ? result : null;
};

const avatarUrlOf = (value) => {
  if (!value) return null;
  if (isPlainObject(value)) return avatarUrlOf(value.uploadedUrl || value.url || value.src || value.value || null);
  const raw = text(value);
  if (!/^https:\/\//i.test(raw)) return null;
  try {
    const { hostname } = new URL(raw);
    if (PLACEHOLDER_AVATAR_HOSTS.test(hostname)) return null;
  } catch {
    return null;
  }
  return raw;
};

/** Real uploaded photo only (raw DB values; never sanitizeUser's random portrait). */
export const realPhotoUrl = (user = {}) => {
  const profile = user.freelancerProfile || {};
  const residual = isPlainObject(profile.serviceDetails) ? profile.serviceDetails[PROFILE_DETAILS_RESIDUAL_KEY] : null;
  return avatarUrlOf(user.avatar) || avatarUrlOf(residual?.identity?.profilePhoto) || avatarUrlOf(profile.profilePhoto) || null;
};

const httpsUrl = (value) => {
  const raw = text(value);
  if (!/^https:\/\//i.test(raw)) return null;
  try {
    return new URL(raw).toString();
  } catch {
    return null;
  }
};
const hostTitle = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const serviceEntries = (profile = {}) =>
  Object.entries(isPlainObject(profile.serviceDetails) ? profile.serviceDetails : {}).filter(
    ([key, detail]) => key !== PROFILE_DETAILS_RESIDUAL_KEY && isPlainObject(detail)
  );

/** The expert's service detail for the target service ({ key, detail } | null). */
export const pickServiceDetail = (profile = {}, targetKeys = []) => {
  const entries = serviceEntries(profile);
  const targets = targetKeys.map(canonicalServiceKey).filter(Boolean);
  for (const target of targets) {
    const hit = entries.find(([key, detail]) => canonicalServiceKey(detail.serviceKey || key) === target);
    if (hit) return { key: hit[0], detail: hit[1] };
  }
  if (entries.length === 1) return { key: entries[0][0], detail: entries[0][1] };
  return null;
};

/** The expert's price for this service in rupees, or null when unknown. */
export const expertPrice = (profile = {}, picked = null) => {
  if (picked?.detail) {
    const unit = normKey(picked.detail.pricingUnit);
    if (unit && unit !== "project") return null;
    const fromDetail = parsePriceText(picked.detail.averageProjectPrice) ?? parsePriceText(picked.detail.startingPrice);
    if (fromDetail) return fromDetail;
  }
  return parsePriceText(profile.startingPrice);
};

const nicheWordsFor = (business, businessText) => {
  const words = new Set(NICHE_WORDS[business] || []);
  for (const token of String(businessText || "").toLowerCase().split(/[^a-z\u0900-\u097f]+/)) {
    if (token.length >= 3) words.add(token);
  }
  return [...words];
};
const matchesNiche = (words, ...values) => {
  if (!words.length) return false;
  const hay = values.flat().map((v) => String(v || "").toLowerCase()).join(" | ");
  return Boolean(hay.trim()) && words.some((word) => hay.includes(word));
};

/** Up to 2 past-work links: niche case studies, then same-service+niche portfolio rows, then same service. */
export const pastWorkLinks = ({ picked, portfolioRows = [], nicheWords = [], targetKeys = [], max = 2 }) => {
  const caseStudies = Array.isArray(picked?.detail?.caseStudies)
    ? picked.detail.caseStudies
    : isPlainObject(picked?.detail?.caseStudy)
      ? [picked.detail.caseStudy]
      : [];
  const targets = new Set(targetKeys.map(canonicalServiceKey).filter(Boolean));
  const sameService = (row) => !row.serviceKey || targets.has(canonicalServiceKey(row.serviceKey));
  const out = [];
  const seen = new Set();
  const push = (url, title) => {
    const safe = httpsUrl(url);
    if (!safe || seen.has(safe) || out.length >= max) return;
    seen.add(safe);
    out.push({ url: safe, title: text(title).slice(0, 60) || hostTitle(safe) });
  };
  caseStudies.filter((c) => matchesNiche(nicheWords, c.niche, c.title)).forEach((c) => push(c.projectLink, c.title));
  portfolioRows.filter((r) => sameService(r) && matchesNiche(nicheWords, r.industriesOrNiches, r.title)).forEach((r) => push(r.link, r.title));
  caseStudies.forEach((c) => push(c.projectLink, c.title));
  portfolioRows.filter(sameService).forEach((r) => push(r.link, r.title));
  return out;
};

const ratingFromRows = (rows = []) => {
  const valid = rows.map((r) => Number(r.rating)).filter((n) => Number.isFinite(n) && n > 0);
  if (!valid.length) return { rating: null, reviewCount: 0 };
  return { rating: Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10, reviewCount: valid.length };
};

export const createExpertFinder = ({
  prisma,
  platform = null,
  frontendUrl = "",
  logger = console,
  match = null,
  sendProject = null,
  // Round 4: () → { value, saved } (Admin → Expert rules → Matching rules); tests inject their own.
  getRules = () => matchingRulesSetting.read(prisma),
  getInternalIds = () => listInternalExpertIds(prisma),
} = {}) => {
  const base = String(frontendUrl || "").replace(/\/+$/, "");
  const log = logger || console;
  const readRules = async () => {
    try {
      const entry = await getRules();
      return entry && typeof entry === "object" && entry.value ? entry : { value: entry || null, saved: false };
    } catch {
      return { value: null, saved: false };
    }
  };
  /** Why each card was shown: one lead event "experts_shown" on the project's WhatsApp lead (never throws). */
  const recordShown = async ({ projectId, chosen, rules, source }) => {
    try {
      if (typeof prisma?.whatsAppLead?.findFirst !== "function" || typeof prisma?.whatsAppLeadEvent?.create !== "function") return;
      const lead = await prisma.whatsAppLead.findFirst({ where: { projectId }, select: { id: true } });
      if (!lead?.id) return;
      await prisma.whatsAppLeadEvent.create({
        data: {
          leadId: lead.id,
          type: "experts_shown",
          data: {
            projectId,
            source: source || "whatsapp",
            mode: rules?.mode || "order",
            experts: chosen.map((card) => ({
              freelancerId: card.freelancerId,
              name: card.name,
              position: card.position,
              whyShown: card.whyShown || [],
              ...(card.score !== undefined ? { score: card.score } : {}),
              ...(card.internalTeam ? { internalTeam: true } : {}),
            })),
          },
        },
      });
    } catch (error) {
      log.warn?.("[sales/experts] could not save why the experts were shown:", error?.message || error);
    }
  };

  const runMatch = async (projectId, options) => {
    if (typeof match === "function") return match(projectId, options);
    const { matchFreelancersForProposal } = await import("../../../services/proposal-matching.service.js");
    return matchFreelancersForProposal(projectId, options);
  };
  const runSend = async (input) => {
    if (typeof sendProject === "function") return sendProject(input);
    const { sendProjectToSelectedFreelancers } = await import("../../../services/proposal-auto-send.service.js");
    return sendProjectToSelectedFreelancers(input);
  };

  const loadProject = (projectId) =>
    prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true, ownerId: true, budget: true, serviceKey: true, paymentPlanVersion: true, paymentPlan: true, status: true,
        proposals: { select: { freelancerId: true, status: true } },
      },
    });

  /** The offer the expert gets for `amount` (same pricing as the invite sendProjectToSelectedFreelancers creates). */
  const expertShare = (project, amount) => {
    if (!(Number(amount) > 0)) return null;
    const hasLiveOffers = (project?.proposals || []).some((p) => OPEN_STATUSES.has(String(p.status || "").toUpperCase()));
    const pricingProject =
      project && !usesQuotePricing(project) && !hasLiveOffers ? { ...project, paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION } : project || { paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION };
    return resolveProposalAmountFromClientPrice(pricingProject, Number(amount));
  };

  const top = async ({ projectId, service = null, business = null, businessText = null, amount = null, limit = 5, excludeIds = [], source = null } = {}) => {
    if (!projectId) return [];
    const project = await loadProject(projectId);
    if (!project) return [];
    const clientAmount = Number(amount) > 0 ? Number(amount) : Number(project.budget) > 0 ? Number(project.budget) : null;
    const maxPrice = expertShare(project, clientAmount);

    const excluded = new Set([...(excludeIds || []).map(String), String(project.ownerId)]);
    (project.proposals || []).forEach((p) => excluded.add(String(p.freelancerId)));

    let results = [];
    try {
      const matched = await runMatch(projectId, { limit: DEFAULT_POOL });
      results = Array.isArray(matched?.results) ? matched.results : Array.isArray(matched) ? matched : [];
    } catch (error) {
      log.error?.("[sales/experts] matching failed:", error?.message || error);
      return [];
    }
    const ranked = [];
    const seenIds = new Set();
    results.forEach((result, index) => {
      const id = String(result?.freelancerId || result?.id || "").trim();
      if (!id || excluded.has(id) || seenIds.has(id)) return;
      seenIds.add(id);
      ranked.push({
        id,
        rank: index,
        matchPercent: Number(result?.matchPercent ?? result?.matchScore ?? result?.score) || 0,
        serviceMatch: result?.serviceMatch !== false,
        matchedServiceKey: result?.matchedService?.serviceKey || null,
        matchReasons: Array.isArray(result?.matchReasons) ? result.matchReasons.filter((reason) => typeof reason === "string").slice(0, 2) : [],
      });
    });
    if (!ranked.length) return [];
    const ids = ranked.map((r) => r.id);

    const salesService = ALL_SERVICES.find((s) => s.key === service) || null;
    const [users, marketplaceRows, portfolioRows, hiredProposals, completedRows] = await Promise.all([
      prisma.user.findMany({
        // Round 4 approval gate: approved experts only (ACTIVE + onboarding complete).
        where: { id: { in: ids }, ...APPROVED_EXPERT_WHERE },
        select: {
          id: true, fullName: true, avatar: true, role: true, roles: true,
          freelancerProfile: {
            select: { profilePhoto: true, serviceDetails: true, deliveryTimeline: true, startingPrice: true, rating: true, reviewCount: true, serviceTitle: true, openToWork: true },
          },
        },
      }),
      prisma.marketplace.findMany({ where: { freelancerId: { in: ids } }, select: { id: true, freelancerId: true, serviceKey: true, service: true, isFeatured: true } }),
      prisma.freelancerProject.findMany({
        where: { freelancerId: { in: ids } },
        select: { id: true, freelancerId: true, serviceKey: true, title: true, link: true, industriesOrNiches: true },
        orderBy: { sortOrder: "desc" },
        take: 600,
      }),
      prisma.proposal.findMany({
        where: { freelancerId: { in: ids }, status: "ACCEPTED" },
        select: { projectId: true, freelancerId: true, project: { select: { status: true } } },
        take: 3000,
      }),
      prisma.completedProject.findMany({ where: { freelancerIds: { hasSome: ids } }, select: { id: true, originalProjectId: true, freelancerIds: true }, take: 3000 }),
    ]);

    // Real reviews: every serviceId that belongs to each expert.
    const ownerOfServiceId = new Map();
    marketplaceRows.forEach((row) => ownerOfServiceId.set(row.id, row.freelancerId));
    portfolioRows.forEach((row) => ownerOfServiceId.set(row.id, row.freelancerId));
    hiredProposals.forEach((row) => ownerOfServiceId.set(`project:${row.projectId}`, row.freelancerId));
    const reviewRows = await prisma.review.findMany({
      where: {
        OR: [
          ...(ownerOfServiceId.size ? [{ serviceId: { in: [...ownerOfServiceId.keys()] } }] : []),
          ...ids.map((fid) => ({ serviceId: { startsWith: `profile:${fid}:` } })),
        ],
      },
      select: { serviceId: true, rating: true },
      take: 10000,
    });
    const reviewsByExpert = new Map();
    reviewRows.forEach((row) => {
      const serviceId = String(row.serviceId || "");
      const profileMatch = serviceId.match(/^profile:([^:]+):/);
      const fid = ownerOfServiceId.get(serviceId) || (profileMatch ? profileMatch[1] : null);
      if (!fid) return;
      if (!reviewsByExpert.has(fid)) reviewsByExpert.set(fid, []);
      reviewsByExpert.get(fid).push(row);
    });

    const doneByExpert = new Map();
    const addDone = (fid, key) => {
      if (!doneByExpert.has(fid)) doneByExpert.set(fid, new Set());
      doneByExpert.get(fid).add(key);
    };
    completedRows.forEach((row) => (row.freelancerIds || []).forEach((fid) => addDone(fid, row.originalProjectId || `cp:${row.id}`)));
    hiredProposals
      .filter((row) => String(row.project?.status || "").toUpperCase() === "COMPLETED")
      .forEach((row) => addDone(row.freelancerId, row.projectId));

    const userById = new Map(users.map((u) => [u.id, u]));
    const nicheWords = nicheWordsFor(business, businessText);
    const cards = [];
    for (const entry of ranked) {
      const user = userById.get(entry.id);
      if (!user) continue; // not approved / not found
      const profile = user.freelancerProfile || {};
      const targetKeys = [entry.matchedServiceKey, project.serviceKey, salesService?.platformKey].filter(Boolean);
      const picked = pickServiceDetail(profile, targetKeys);
      const price = expertPrice(profile, picked);
      const ownRows = portfolioRows.filter((row) => row.freelancerId === entry.id);
      const caseTimeline = Array.isArray(picked?.detail?.caseStudies) ? picked.detail.caseStudies.map((c) => text(c?.timeline)).find(Boolean) : null;

      let { rating, reviewCount } = ratingFromRows(reviewsByExpert.get(entry.id));
      if (rating === null && Number(profile.rating) > 0 && Number(profile.reviewCount) > 0) {
        rating = Math.round(Number(profile.rating) * 10) / 10;
        reviewCount = Number(profile.reviewCount);
      }

      const targetCanonical = new Set(targetKeys.map(canonicalServiceKey));
      const ownMarket = marketplaceRows.filter((row) => row.freelancerId === entry.id);
      const marketRow =
        ownMarket.find((row) => targetCanonical.has(canonicalServiceKey(row.serviceKey)) || targetCanonical.has(canonicalServiceKey(row.service))) ||
        null;
      const profileKey = picked?.key || serviceEntries(profile)[0]?.[0] || null;
      const servicePathId = marketRow
        ? marketRow.id
        : profileKey
          ? `profile:${entry.id}:${normKey(profileKey)}`
          : [...ownMarket].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured))[0]?.id || null;

      cards.push({
        freelancerId: entry.id,
        name: text(user.fullName) || "Expert",
        photoUrl: realPhotoUrl(user),
        rating,
        reviewCount,
        projectsDone: doneByExpert.get(entry.id)?.size || 0,
        links: pastWorkLinks({ picked, portfolioRows: ownRows, nicheWords, targetKeys }),
        deliveryTime: text(picked?.detail?.deliveryTime) || text(profile.deliveryTimeline) || caseTimeline || null,
        profileUrl: servicePathId ? `${base}/marketplace/service/${servicePathId}` : null,
        price,
        headline: (text(picked?.detail?.title) || text(profile.serviceTitle) || "").slice(0, 60) || null,
        _rank: entry.rank,
        _band: Math.floor(entry.matchPercent / 10),
        _serviceMatch: entry.serviceMatch,
        _matchPercent: entry.matchPercent,
        _matchReasons: entry.matchReasons,
        _openToWork: profile.openToWork !== false,
      });
    }

    // Round 4: Admin → Expert rules → Matching rules (the default is the old fixed order).
    const max = Math.max(1, Math.min(10, Number(limit) || 5));
    const rulesEntry = await readRules();
    const rules = rulesEntry.value || undefined;
    let internalIds = [];
    if (rules?.internalTeamFirst) {
      try {
        internalIds = await getInternalIds();
      } catch {
        internalIds = [];
      }
    }
    const chosen = rankExpertCards(cards, { rules, maxPrice, internalIds, limit: max });
    await recordShown({ projectId, chosen, rules, source });

    // Never the same boilerplate on several cards.
    const headlineCount = new Map();
    chosen.forEach((card) => card.headline && headlineCount.set(card.headline.toLowerCase(), (headlineCount.get(card.headline.toLowerCase()) || 0) + 1));
    // eslint-disable-next-line no-unused-vars
    return chosen.map(({ _rank, _band, _serviceMatch, _matchPercent, _matchReasons, _openToWork, position, score, internalTeam, whyShown, ...card }) => ({
      ...card,
      headline: card.headline && headlineCount.get(card.headline.toLowerCase()) === 1 ? card.headline : null,
    }));
  };

  /** Admin → Expert rules → "How many experts to show" when saved there; null = Bot Control decides. */
  const showCount = async () => {
    const entry = await readRules();
    const count = Number(entry?.value?.showCount);
    return entry?.saved && Number.isInteger(count) && count >= 1 ? count : null;
  };

  /**
   * Sends the proposal to the chosen experts through the website's service (max 5 open invites,
   * no duplicates, quote pricing) with keepPrivate: the DRAFT project stays private.
   */
  const sendRequests = async ({ user, projectId, freelancerIds = [] } = {}) => {
    const requested = [...new Set((freelancerIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
    if (!requested.length) return { sent: [], skipped: [] };
    if (!user?.id || !projectId) return { sent: [], skipped: requested.map((freelancerId) => ({ freelancerId, reason: "invalid_request" })) };

    const before = await prisma.proposal
      .findMany({ where: { projectId, freelancerId: { in: requested } }, select: { freelancerId: true, status: true } })
      .catch(() => []);
    const alreadyInvited = new Set(before.filter((p) => OPEN_STATUSES.has(String(p.status || "").toUpperCase())).map((p) => String(p.freelancerId)));

    let result;
    try {
      result = await runSend({ projectId, ownerId: user.id, freelancerIds: requested, keepPrivate: true });
    } catch (error) {
      log.error?.("[sales/experts] sending requests failed:", error?.message || error);
      const reason = Number(error?.statusCode) === 403 ? "not_owner" : Number(error?.statusCode) === 404 ? "project_not_found" : "error";
      return { sent: [], skipped: requested.map((freelancerId) => ({ freelancerId, reason })) };
    }

    const sent = (result?.sentProposals || []).map((p) => ({ freelancerId: String(p.freelancerId), proposalId: p.id }));
    const sentIds = new Set(sent.map((s) => s.freelancerId));
    const closed = !["DRAFT", "OPEN", "AWAITING_PAYMENT"].includes(String(result?.status || "").toUpperCase());
    const skipped = requested
      .filter((id) => !sentIds.has(id))
      .map((freelancerId) => ({
        freelancerId,
        reason: alreadyInvited.has(freelancerId)
          ? "already_invited"
          : result?.alreadyHired
            ? "already_hired"
            : result?.limitReached
              ? "limit_reached"
              : closed
                ? "project_closed"
                : "not_available",
      }));
    return { sent, skipped };
  };

  return { top, sendRequests, expertShare, showCount };
};
