// Service names that mean the same service (round 4). A copy of backend/src/lib/service-aliases.js
// (keep both lists the same): "seo" (WhatsApp / AI PM projects) = "seo-gmb" (Admin → Services slug) =
// "SEO / GMB". Used where the admin screens check which project manager can take a project.

const GROUPS = [
  ["web_development", "website_development", "web_dev", "web_design_development", "website_uiux", "website_ui_ux", "website_ui_ux_design", "website_ui_ux_design_2d_3d"],
  ["app_development", "app_dev", "mobile_app_development", "android_app_development", "ios_app_development", "app_development_android_ios_cross_platform"],
  ["seo", "search_engine_optimization", "seo_gmb"],
  ["social_media_marketing", "smm", "social_media_marketing_organic"],
  ["paid_advertising", "paid_advertising_performance", "performance_marketing", "paid_ads"],
  ["crm_erp", "crm_erp_integrated_solutions", "crm_erp_solutions", "crm_and_erp"],
  ["writing_content", "content_writing", "writing_and_content"],
  ["creative_design", "creative_and_design"],
  ["software_development", "software_development_web_saas_custom_systems"],
  ["lead_generation", "outbound_lead_generation"],
  ["ui_ux_design", "ux_ui_design", "product_design"],
  ["graphic_design", "branding", "brand_design", "branding_kit"],
  ["video_editing", "video_production"],
  ["cgi_video_services", "cgi_videos", "3d_animation_cgi_videos_vfx", "3d_animation", "vfx"],
  ["3d_modeling", "modeling_3d", "3d_modelling"],
];

const ALIAS = new Map(GROUPS.flatMap((group) => group.map((key) => [key, group[0]])));

const aliasKey = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** The one key for a service, whatever spelling it comes in ("seo-gmb" → "seo"); "" when blank. */
export const canonicalServiceKey = (value) => {
  const key = aliasKey(value);
  if (!key) return "";
  return ALIAS.get(key) || ALIAS.get(key.replace(/_services?$/, "")) || key;
};

/** True when a manager whose profile ticks `allowedKeys` may take a project with these service values. */
export const serviceAllowed = (allowedKeys = [], projectValues = []) => {
  const allowed = new Set((Array.isArray(allowedKeys) ? allowedKeys : []).map(canonicalServiceKey).filter(Boolean));
  if (allowed.size === 0) return true;
  const values = (Array.isArray(projectValues) ? projectValues : [projectValues]).map(canonicalServiceKey).filter(Boolean);
  if (values.length === 0) return true;
  return values.some((value) => allowed.has(value));
};
