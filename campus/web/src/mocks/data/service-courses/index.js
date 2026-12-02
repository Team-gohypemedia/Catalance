/**
 * Learn & Earn launch (Dec 2026): one course per Catalance service (20). Content lives in ./<slug>.js;
 * this index fixes the order and maps each course to its track (learning.js) and catalogue skill (catalog.js).
 * Skill slugs here must exist in ../catalog.js; track slugs in ../learning.js TRACK_META.
 */
import branding from "./branding-kit-design";
import web from "./web-development-business-websites";
import seo from "./seo-rank-local-businesses";
import social from "./social-media-marketing-organic";
import paid from "./paid-advertising-google-meta";
import app from "./app-development-flutter";
import software from "./software-development-saas";
import leads from "./lead-generation-campaigns";
import video from "./video-services-reels-ads";
import writing from "./writing-content-that-converts";
import support from "./customer-support-operations";
import influencer from "./influencer-marketing-campaigns";
import ugc from "./ugc-marketing-creator-content";
import aiAutomation from "./ai-automation-business-workflows";
import whatsapp from "./whatsapp-chatbot-business";
import creative from "./creative-design-social-ads";
import modeling from "./3d-modeling-blender";
import cgi from "./cgi-video-product-ads";
import crmErp from "./crm-erp-zoho-odoo";
import voice from "./voice-agent-ai-calls";

/** [course, track slug, skill slug] in the order of the 20 Catalance services. */
const MAP = [
  [branding, "graphic-design", "brand-identity-design"],
  [web, "web-development", "frontend-development"],
  [seo, "digital-marketing", "seo"],
  [social, "digital-marketing", "social-media-management"],
  [paid, "digital-marketing", "paid-advertising"],
  [app, "app-development", "app-development"],
  [software, "web-development", "software-development"],
  [leads, "digital-marketing", "lead-generation"],
  [video, "video-editing", "short-form-video-editing"],
  [writing, "content-writing", "content-writing-ugc"],
  [support, "business-operations", "customer-support"],
  [influencer, "digital-marketing", "influencer-marketing"],
  [ugc, "digital-marketing", "ugc-marketing"],
  [aiAutomation, "ai-automation", "ai-automation-no-code"],
  [whatsapp, "ai-automation", "whatsapp-chatbots"],
  [creative, "graphic-design", "canva-graphic-design"],
  [modeling, "3d-cgi", "3d-cgi-fundamentals"],
  [cgi, "3d-cgi", "cgi-video-production"],
  [crmErp, "business-operations", "crm-erp-solutions"],
  [voice, "ai-automation", "ai-voice-agents"],
];

export const SERVICE_PRICE_INR = 1999;

const serviceCourses = MAP.map(([course, trackSlug, skillSlug], i) => ({ ...course, trackSlug, skillSlug, serviceOrder: i + 1 }));

/** skill slug → Catalance service key (catalog.js publishes these skills and tags clientServices with the key). */
export const SERVICE_SKILLS = Object.fromEntries(serviceCourses.map((c) => [c.skillSlug, c.serviceKey]));

export default serviceCourses;
