// Website content helpers (round 4, E1). The homepage reads GET /api/site-content (Admin → Website
// content); the service cards read the active services of /api/ai/services; the brief's requirement box
// reads each service's placeholder (Admin → Services). Pure functions, tested in __tests__/site-content.test.mjs.

export const DEFAULT_HERO_TITLE = "We don't just find you experts. We get your work done. Or your money back.";
export const DEFAULT_HERO_SUBTITLE = "A dedicated project manager runs your project from start to finish.";
export const DEFAULT_REQUIREMENT_PLACEHOLDER = "What are you building? Share your goals, audience, and must-have features.";

const text = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** The homepage content to show. Missing or broken parts fall back to the agreed texts, no badge and no reviews. */
export const normalizePublicSiteContent = (data) => {
  const source = data && typeof data === "object" ? data : {};
  const count = Number(source?.projectsDelivered?.count);
  const show = source?.projectsDelivered?.show === true && Number.isInteger(count) && count > 0;
  const testimonials = (Array.isArray(source.testimonials) ? source.testimonials : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const name = text(entry.name);
      const quote = typeof entry.text === "string" ? entry.text.trim() : "";
      if (!name || !quote) return null;
      const rating = Number(entry.rating);
      const photoUrl = text(entry.photoUrl);
      return {
        id: text(entry.id) || `review-${index}`,
        name,
        role: text(entry.role),
        quote,
        image: /^(https?:\/\/|\/(?!\/))/i.test(photoUrl) ? photoUrl : "",
        rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
      };
    })
    .filter(Boolean);
  return {
    heroTitle: text(source.heroTitle) || DEFAULT_HERO_TITLE,
    heroSubtitle: typeof source.heroSubtitle === "string" ? text(source.heroSubtitle) : DEFAULT_HERO_SUBTITLE,
    projectsDelivered: { show, count: show ? count : null },
    testimonials,
  };
};

/** The average rating of the reviews that have one, to one decimal ("4.8"), or "" when none has a rating. */
export const averageRatingLabel = (testimonials = []) => {
  const ratings = (Array.isArray(testimonials) ? testimonials : []).map((entry) => entry?.rating).filter((value) => Number.isInteger(value));
  if (!ratings.length) return "";
  const average = ratings.reduce((sum, value) => sum + value, 0) / ratings.length;
  return (Math.round(average * 10) / 10).toFixed(1);
};

/** Two initials for a reviewer without a photo ("Priya Shah" → "PS"). */
export const initialsOf = (name = "") =>
  String(name)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "?";

// The homepage card ids and the service names they stand for (same map as the /service page).
export const HOME_CARD_SERVICE_TITLES = Object.freeze({
  "website-development": "Website Development",
  "mobile-app-development": "Mobile App Development",
  "ai-automation": "AI Automation",
  "crm-erp-integrated-solutions": "CRM & ERP Integrated Solutions",
  "seo-gmb": "SEO / GMB",
  "influencer-marketing": "Influencer Marketing",
  "social-media-marketing": "Social Media Marketing",
  "ugc-marketing": "UGC Marketing",
  "creative-design": "Creative & Design",
  "branding-kit": "Branding Kit",
  "paid-advertising": "Paid Advertising",
  "writing-content": "Writing & Content",
  "video-services": "Video Services",
  "ai-video-generation": "AI Video Generation",
  "3d-animation": "3D Animation/CGI Videos/VFX",
  "voice-agent": "Voice Agent / AI Calling",
});

const squash = (value) => String(value || "").replace(/[^a-z0-9]/gi, "").toLowerCase();

/** True when the homepage card matches one of the services (by id, slug or name). */
export const cardMatchesService = (card, service) => {
  if (!card || !service) return false;
  const cardKeys = [card.id, card.title, HOME_CARD_SERVICE_TITLES[card.id]].map(squash).filter(Boolean);
  const serviceKeys = [service.id, service.slug, service.name, service.title].map(squash).filter(Boolean);
  return cardKeys.some((key) => serviceKeys.includes(key));
};

/**
 * The homepage cards to show: only those with an active service in Admin → Services.
 * activeServices = the list from /api/ai/services (active only); null, not a list or an empty list
 * (the call failed or the catalog is empty) → every card, as before.
 */
export const filterActiveHomeCards = (cards = [], activeServices = null) => {
  const list = Array.isArray(cards) ? cards : [];
  if (!Array.isArray(activeServices) || activeServices.length === 0) return list;
  const active = activeServices.filter((service) => service && service.active !== false);
  return list.filter((card) => active.some((service) => cardMatchesService(card, service)));
};

/** A chat or proposal title without raw markdown marks ("**Bakery** website" → "Bakery website"). */
export const cleanChatTitle = (value, fallback = "") => {
  const cleaned = String(value ?? "")
    .replace(/\*\*|__/g, "")
    .replace(/`/g, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
};

/** The requirement box placeholder for a service (Admin → Services), else the default text. */
export const requirementPlaceholderFor = (service) => text(service?.requirementPlaceholder) || DEFAULT_REQUIREMENT_PLACEHOLDER;
