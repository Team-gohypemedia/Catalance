/**
 * Course artwork data: one colour theme per service group and a short poster label + icon per Catalance service.
 * Used by <CoursePoster> (course thumbnails) and anywhere a course needs its colour (chips, accents, rails).
 * Posters are artwork, so they keep the same colours in light and dark mode.
 */
import {
  AudioLines, Bot, Box, Clapperboard, CodeXml, Database, Gem, GraduationCap, Headset, LayoutTemplate, Magnet,
  Megaphone, MessageCircle, Palette, PenLine, Search, Share2, Smartphone, Sparkles, Target, Video,
} from "lucide-react";
import { groupOf } from "@/components/marketing/launch";

/** Gradient themes. `from`/`to` = poster gradient, `glow` = highlight blob, `ink` = readable text colour on light tints. */
export const GROUP_THEMES = {
  marketing: { label: "Marketing & growth", from: "#ff7a2f", via: "#f0493e", to: "#c81d6b", glow: "#ffd166", ink: "#b8361b", tint: "#fff1e8" },
  creative: { label: "Brand, content & creative", from: "#a855f7", via: "#7c3aed", to: "#4c1d95", glow: "#f0abfc", ink: "#6d28d9", tint: "#f5efff" },
  tech: { label: "Websites, apps & software", from: "#3b82f6", via: "#2563eb", to: "#1e3a8a", glow: "#67e8f9", ink: "#1d4ed8", tint: "#ecf3ff" },
  ai: { label: "AI & customer experience", from: "#14b8a6", via: "#0d9488", to: "#134e4a", glow: "#a7f3d0", ink: "#0f766e", tint: "#e8faf6" },
  other: { label: "More courses", from: "#f59e0b", via: "#ea580c", to: "#7c2d12", glow: "#fde68a", ink: "#b45309", tint: "#fff7e6" },
};

/** serviceKey → poster label (2–3 words), icon and the tools students use. */
export const SERVICE_VISUALS = {
  seo: { short: "SEO", icon: Search, tools: ["Search Console", "GBP", "Ahrefs"] },
  social_media_marketing_organic: { short: "Social Media Marketing", icon: Share2, tools: ["Instagram", "LinkedIn", "Canva"] },
  paid_advertising_performance: { short: "Google & Meta Ads", icon: Target, tools: ["Google Ads", "Meta Ads", "GA4"] },
  lead_generation: { short: "Lead Generation", icon: Magnet, tools: ["Apollo", "Sheets", "LinkedIn"] },
  influencer_marketing: { short: "Influencer Marketing", icon: Megaphone, tools: ["Instagram", "YouTube", "Briefs"] },
  ugc_marketing: { short: "UGC Content", icon: Clapperboard, tools: ["CapCut", "Scripts", "Hooks"] },
  branding: { short: "Brand Identity", icon: Gem, tools: ["Figma", "Illustrator", "Brand book"] },
  creative_design: { short: "Creative Design", icon: Palette, tools: ["Canva", "Figma", "Photoshop"] },
  writing_content: { short: "Content Writing", icon: PenLine, tools: ["SEO copy", "Scripts", "Docs"] },
  video_services: { short: "Video Editing", icon: Video, tools: ["Premiere", "CapCut", "Reels"] },
  modeling_3d: { short: "3D Modeling", icon: Box, tools: ["Blender", "Renders", "Assets"] },
  cgi_video_services: { short: "CGI Product Ads", icon: Sparkles, tools: ["Blender", "After Effects"] },
  website_uiux: { short: "Web Development", icon: LayoutTemplate, tools: ["HTML/CSS", "React", "Figma"] },
  app_development: { short: "Flutter Apps", icon: Smartphone, tools: ["Flutter", "Firebase", "Play Store"] },
  software_development: { short: "Software Development", icon: CodeXml, tools: ["Node.js", "APIs", "Postgres"] },
  crm_erp_integrated_solutions: { short: "CRM & ERP", icon: Database, tools: ["Zoho", "Odoo", "Workflows"] },
  ai_automation: { short: "AI Automation", icon: Bot, tools: ["n8n", "Make", "OpenAI"] },
  whatsapp_chatbot: { short: "WhatsApp Chatbots", icon: MessageCircle, tools: ["WhatsApp API", "Flows"] },
  voice_agent: { short: "AI Voice Agents", icon: AudioLines, tools: ["Voice AI", "Telephony"] },
  customer_support: { short: "Customer Support Ops", icon: Headset, tools: ["Freshdesk", "SOPs", "CSAT"] },
};

const SMALL_WORDS = new Set(["a", "an", "and", "the", "in", "on", "of", "for", "to", "with", "&", "from", "by", "at", "or"]);
/** "UI Design in Figma: …" → "UI Design" (≤ 3 words, never ending on a small word). */
const shortFromTitle = (title = "") => {
  const words = (title.split(/[:—–]|\s-\s/)[0] || title).trim().split(/\s+/).slice(0, 3);
  while (words.length > 1 && SMALL_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(" ");
};

/** Everything a course needs to draw itself: { theme, groupId, short, icon, tools }. */
export function courseVisual(course) {
  const group = groupOf(course);
  const groupId = GROUP_THEMES[group?.id] ? group.id : "other";
  const v = SERVICE_VISUALS[course?.serviceKey] || {};
  return {
    groupId,
    theme: GROUP_THEMES[groupId],
    short: v.short || shortFromTitle(course?.title),
    icon: v.icon || GraduationCap,
    tools: v.tools || (course?.skills || []).slice(0, 3),
  };
}

/** CSS gradient string for a theme. */
export const themeGradient = (t, angle = 135) => `linear-gradient(${angle}deg, ${t.from} 0%, ${t.via} 55%, ${t.to} 100%)`;
