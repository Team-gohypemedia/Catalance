// Website details from Admin → Website content (round 8, W1): contact and business details, the page
// switches (Marketplace, Campus) and the legal pages. The website reads GET /api/site-content/site-info
// and GET /api/site-content/legal/:slug (backend/src/modules/site-content/site-info.js). Pure functions,
// tested in __tests__/site-info.test.mjs (which also checks these defaults match the backend's).

// The details shown until the API answers (or if it fails): the same defaults as the backend.
// round 8 (lead): the details the website already showed before round 8. The team changes them in admin.
export const DEFAULT_SITE_INFO = Object.freeze({
  businessName: "",
  gstin: "",
  address: "New Delhi, India",
  email: "support@catalance.in",
  whatsappNumber: "917056063693",
  callNumber: "917056063693",
  hours: "10:00 am - 6:00 pm",
  marketplacePublic: true,
  campusPublic: true,
});

// Where /marketplace goes while the Marketplace page is off: the services page (/service redirects here too).
export const MARKETPLACE_OFF_REDIRECT = "/services";
// Where the Campus link goes while Campus is off.
export const CAMPUS_OFF_REDIRECT = "/";
// The site's own Campus route (CAMPUS_BRIDGE_PATH in campus.js; not imported so this file stays pure).
export const DEFAULT_CAMPUS_PATH = "/campus-connect";

export const LEGAL_PAGE_PATHS = Object.freeze({
  terms: "/terms",
  privacy: "/privacy",
  refund: "/refund-policy",
  fees: "/fees-pricing",
  security: "/security",
});

const text = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const digitsOf = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 11 && digits.length <= 15 ? digits : "";
};
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** The site info to use: what the API sent, each missing or broken field replaced by its default. */
export const normalizePublicSiteInfo = (data) => {
  const source = data && typeof data === "object" ? data : {};
  const whatsappNumber = digitsOf(source.whatsappNumber) || DEFAULT_SITE_INFO.whatsappNumber;
  const email = text(source.email).toLowerCase();
  return {
    businessName: typeof source.businessName === "string" ? text(source.businessName) : DEFAULT_SITE_INFO.businessName, // round 8 (lead): may be empty
    gstin: typeof source.gstin === "string" ? text(source.gstin).toUpperCase() : DEFAULT_SITE_INFO.gstin,
    address: text(source.address) || DEFAULT_SITE_INFO.address,
    email: EMAIL_RE.test(email) ? email : DEFAULT_SITE_INFO.email,
    whatsappNumber,
    callNumber: digitsOf(source.callNumber) || whatsappNumber,
    hours: text(source.hours) || DEFAULT_SITE_INFO.hours,
    marketplacePublic: typeof source.marketplacePublic === "boolean" ? source.marketplacePublic : DEFAULT_SITE_INFO.marketplacePublic,
    campusPublic: typeof source.campusPublic === "boolean" ? source.campusPublic : DEFAULT_SITE_INFO.campusPublic,
  };
};

/** "917056063693" → "+91 7056063693" (as the site showed it before round 8; others as "+<digits>"). */
export const formatPhoneDisplay = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2)}`;
  return `+${digits}`;
};

/** A wa.me link for the number, with an optional first message. */
export const whatsappHref = (value, message = "") => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const note = text(message);
  return `https://wa.me/${digits}${note ? `?text=${encodeURIComponent(note)}` : ""}`;
};

/** A tel: link for the number ("tel:+918882855425"). */
export const telHref = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits ? `tel:+${digits}` : "";
};

export const mailtoHref = (email) => {
  const value = text(email);
  return EMAIL_RE.test(value) ? `mailto:${value}` : "";
};

const pathOnly = (value = "") => {
  const [path] = String(value || "").trim().split(/[?#]/);
  return (path.replace(/\/+$/, "") || "/").toLowerCase();
};

/** /marketplace, /marketplace/anything (not the PM portal's /project-manager/marketplace). */
export const isMarketplacePath = (value) => {
  const path = pathOnly(value);
  return path === "/marketplace" || path.startsWith("/marketplace/");
};

export const isCampusPath = (value, campusPath = DEFAULT_CAMPUS_PATH) => {
  const path = pathOnly(value);
  const target = pathOnly(campusPath);
  return path === target || path.startsWith(`${target}/`);
};

/** Where a public path must go while its page is switched off, or null when it may open. */
export const siteSwitchRedirect = (pathname, info, { campusPath = DEFAULT_CAMPUS_PATH } = {}) => {
  const current = normalizePublicSiteInfo(info);
  if (isMarketplacePath(pathname) && !current.marketplacePublic) return MARKETPLACE_OFF_REDIRECT;
  if (isCampusPath(pathname, campusPath) && !current.campusPublic) return CAMPUS_OFF_REDIRECT;
  return null;
};

// round 9 (2 Jan): while Campus is switched off it is hidden from everyone but the Catalance admins, so the
// team can still open it and fix it (the same admin as the admin panel: role ADMIN).
export const isSiteAdmin = (user) =>
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].some((role) => String(role || "").toUpperCase() === "ADMIN");

/** Whether Campus may open for this user: its switch is on, or the user is an admin. */
export const campusOpenFor = (info, user) => normalizePublicSiteInfo(info).campusPublic || isSiteAdmin(user);

/**
 * A menu without the pages that are switched off. Works for { to } and { link } items; only the path
 * decides (the freelancer "Opportunity" item keeps its place, it is not the Marketplace page).
 */
export const filterSiteNavItems = (items = [], info, { campusPath = DEFAULT_CAMPUS_PATH } = {}) => {
  const list = Array.isArray(items) ? items : [];
  const current = normalizePublicSiteInfo(info);
  return list.filter((item) => {
    const target = item?.to ?? item?.link ?? item?.href ?? "";
    if (!current.marketplacePublic && isMarketplacePath(target)) return false;
    if (!current.campusPublic && isCampusPath(target, campusPath)) return false;
    return true;
  });
};

// ---------------------------------------------------------------- legal pages

/**
 * A legal page body (plain text) → blocks to show: { type: "paragraph", text } and
 * { type: "list", items: [text] }. An empty line starts a new paragraph; a line that starts with
 * "- ", "* " or "• " is a bullet. Nothing is treated as HTML.
 */
export const parseLegalBody = (body = "") => {
  const blocks = [];
  let paragraph = [];
  let list = null;
  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = () => {
    if (list?.length) blocks.push({ type: "list", items: list });
    list = null;
  };
  String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((rawLine) => {
      const line = rawLine.replace(/[ \t]+/g, " ").trim();
      if (!line) {
        flushParagraph();
        flushList();
        return;
      }
      const bullet = /^(?:[-*•])\s+(.*)$/.exec(line);
      if (bullet) {
        flushParagraph();
        if (!list) list = [];
        if (bullet[1]) list.push(bullet[1]);
        return;
      }
      flushList();
      paragraph.push(line);
    });
  flushParagraph();
  flushList();
  return blocks;
};

/** "2027-01-02" → "2 January 2027" (the date as written when it is not a real date). */
export const formatLegalDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return text(value);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const month = months[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[1]}` : text(value);
};

/** The legal page to show from GET /site-content/legal/:slug, or null when the answer is unusable. */
export const normalizePublicLegalPage = (data) => {
  if (!data || typeof data !== "object") return null;
  const title = text(data.title);
  const sections = (Array.isArray(data.sections) ? data.sections : [])
    .map((section) => ({ heading: text(section?.heading), body: typeof section?.body === "string" ? section.body : "" }))
    .filter((section) => section.heading && section.body.trim());
  if (!title || !sections.length) return null;
  const business = data.business && typeof data.business === "object" ? data.business : null;
  const info = business ? normalizePublicSiteInfo(business) : null;
  return {
    title,
    lastUpdated: text(data.lastUpdated),
    sections,
    // round 8 (lead): false until the team saves the page in admin (the old page is shown until then).
    custom: data.custom === true,
    // round 8 (lead): no business block while the business name is empty.
    business: info?.businessName
      ? {
          businessName: info.businessName,
          gstin: typeof business.gstin === "string" ? text(business.gstin).toUpperCase() : info.gstin,
          address: info.address,
          email: info.email,
        }
      : null,
  };
};

// ---------------------------------------------------------------- Marketplace: services switched off

// Catalog ids (Admin → Services) whose Marketplace key is spelled differently.
const MARKETPLACE_KEY_OF_SERVICE = Object.freeze({
  website_uiux: "web_development",
  modeling_3d: "3d_modeling",
  cgi_video_services: "cgi_videos",
  crm_erp_integrated_solutions: "crm_erp",
  social_media_marketing_organic: "social_media_marketing",
  paid_advertising_performance: "paid_advertising",
});

const squash = (value) => String(value ?? "").replace(/[^a-z0-9]/gi, "").toLowerCase();
const shortName = (value) => String(value ?? "").replace(/\(.*?\)/g, " ");

/**
 * Tokens of the services switched off in Admin → Services (from /ai/services?includeInactive=1), so the
 * Marketplace can hide them. Only services with active === false count; an empty or failed list hides nothing.
 */
export const inactiveServiceTokens = (services) => {
  const tokens = new Set();
  (Array.isArray(services) ? services : []).forEach((service) => {
    if (!service || service.active !== false) return;
    const id = String(service.id ?? "");
    [id, MARKETPLACE_KEY_OF_SERVICE[id], service.slug, service.name, shortName(service.name), service.title]
      .map(squash)
      .filter(Boolean)
      .forEach((token) => tokens.add(token));
  });
  return tokens;
};

/** True when a Marketplace service entry (key / value / slug / label / name / text) is switched off. */
export const isHiddenMarketplaceService = (entry, tokens) => {
  if (!entry || !(tokens instanceof Set) || tokens.size === 0) return false;
  const keys = typeof entry === "string" ? [entry] : [entry.key, entry.value, entry.slug, entry.label, entry.name, entry.text];
  return keys.map(squash).filter(Boolean).some((key) => tokens.has(key));
};
