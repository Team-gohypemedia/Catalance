/**
 * "Learn & Earn" launch (Dec 2026, API_CONTRACT.md "Batches, cart & payment alerts"): one Campus course per
 * Catalance service, every course ₹1,999 + GST, in dated batches with limited seats.
 * Marketing-side constants and helpers only; prices on checkout always come from the API.
 */
import { formatDate } from "@/lib/utils";

export { TAGLINE } from "@/components/brand/Logo";
export const COURSE_PRICE_INR = 1999;
export const SERVICES_COUNT = 20;

export const priceParts = (gstPercent = 18, fee = COURSE_PRICE_INR) => {
  const gst = Math.round((fee * gstPercent) / 100);
  return { fee, gst, total: fee + gst, gstPercent };
};

/** Catalance service ids (backend/src/data/servicesComplete.json) grouped for the course list. */
export const SERVICE_GROUPS = [
  {
    id: "marketing",
    label: "Marketing & growth",
    services: ["seo", "social_media_marketing_organic", "paid_advertising_performance", "lead_generation", "influencer_marketing", "ugc_marketing"],
    match: /seo|search engine|social media|paid ad|performance|lead gen|influencer|ugc/,
  },
  {
    id: "creative",
    label: "Brand, content & creative",
    services: ["branding", "creative_design", "writing_content", "video_services", "modeling_3d", "cgi_video_services"],
    match: /brand|creative|design|writing|content|video|3d|cgi|model/,
  },
  {
    id: "tech",
    label: "Websites, apps & software",
    services: ["website_uiux", "app_development", "software_development", "crm_erp_integrated_solutions"],
    match: /web|app dev|app development|software|saas|crm|erp/,
  },
  {
    id: "ai",
    label: "AI & customer experience",
    services: ["ai_automation", "whatsapp_chatbot", "voice_agent", "customer_support"],
    match: /\bai\b|automation|whatsapp|chatbot|voice|customer support/,
  },
];
const OTHER = { id: "other", label: "More courses" };

/** Which group a course belongs to: serviceKey first, then the title/skill name, then the catalogue category. */
export function groupOf(course) {
  const key = course?.serviceKey;
  const byKey = key && SERVICE_GROUPS.find((g) => g.services.includes(key));
  if (byKey) return byKey;
  const text = `${course?.skill?.name || ""} ${course?.title || ""}`.toLowerCase();
  // AI first so "AI Automation" isn't caught by the tech pattern, tech before creative so "Web Development" isn't "design"
  for (const id of ["ai", "marketing", "tech", "creative"]) {
    const g = SERVICE_GROUPS.find((x) => x.id === id);
    if (g.match.test(text)) return g;
  }
  return course?.skill?.category?.name ? { id: `cat:${course.skill.category.slug || course.skill.category.name}`, label: course.skill.category.name } : OTHER;
}

/** Courses → [{ id, label, courses }] in SERVICE_GROUPS order, other categories after. */
export function groupCourses(courses = []) {
  const map = new Map();
  for (const c of courses) {
    const g = groupOf(c);
    if (!map.has(g.id)) map.set(g.id, { id: g.id, label: g.label, courses: [] });
    map.get(g.id).courses.push(c);
  }
  const order = SERVICE_GROUPS.map((g) => g.id);
  const rank = (id) => (order.includes(id) ? order.indexOf(id) : order.length + (id === OTHER.id ? 1 : 0));
  return [...map.values()].sort((a, b) => rank(a.id) - rank(b.id));
}

const isPayable = (b) => {
  const s = b?.displayStatus || b?.status;
  return (s === "OPEN" || s === "STARTED") && !b?.isFull;
};

/**
 * Next batch a visitor can still join, when the list response carries batch info
 * (`nextBatch` or `batches[]`; both optional — the list endpoint may omit them).
 */
export function nextBatchOf(course) {
  if (course?.nextBatch) return course.nextBatch;
  const list = Array.isArray(course?.batches) ? course.batches : [];
  return list.filter(isPayable).sort((a, b) => new Date(a.startDate) - new Date(b.startDate))[0] || null;
}

/** "Next batch 5 Jan · 12 seats left" / "Batch full" / null */
export function batchLine(course) {
  const b = nextBatchOf(course);
  if (b) {
    const date = formatDate(b.startDate, { day: "numeric", month: "short" });
    const started = (b.displayStatus || "") === "STARTED";
    const seats = typeof b.seatsLeft === "number" ? ` · ${b.seatsLeft} ${b.seatsLeft === 1 ? "seat" : "seats"} left` : "";
    return { text: `${started ? "Started" : "Next batch"} ${date}${seats}`, low: typeof b.seatsLeft === "number" && b.seatsLeft <= 5 };
  }
  if (Array.isArray(course?.batches) && course.batches.length) return { text: "Current batches full · new dates soon", low: false };
  return null;
}

export const courseHref = (course) => `/app/courses/${course.slug || course.id}`;

export const outcomeOf = (course) => course?.outcome || course?.subtitle || (Array.isArray(course?.outcomes) ? course.outcomes[0] : "") || "";
