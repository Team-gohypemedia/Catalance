// One list of service names that mean the same service (round 4, C2).
//
// Used by the expert matcher (services/proposal-matching.service.js) and by project manager eligibility
// and "Project manager per service" (services/project-manager-assignment.service.js,
// modules/projects/pm-per-service.js), so a WhatsApp/AI PM project that carries "seo" and the website
// service "SEO / GMB" (slug "seo-gmb") are the same service everywhere.
//
// Each group is one service; the first entry is the key freelancer profiles use. The catalog ids and names
// (Admin → Services) are listed too, so a single-service project such as
// { serviceKey: "website_uiux", serviceType: "Website Development" } resolves to ONE service.

// round 9 (senior's live check, 2 Jan): "I want to sell sarees online", "online saree bechna hai" is an online
// store, whatever is sold. "sell more on Instagram" is not (on, via, through, using, more, with never sit between).
export const SELLS_ONLINE_RE =
  /\b(?:sell|selling|sale of)\s+(?:(?!(?:on|via|through|using|more|with|to|in)\b)[\p{L}'-]+\s+){0,3}?online\b|\bonline\s+(?:(?!(?:on|via|through)\b)[\p{L}'-]+\s+){0,2}?(?:sell\w*|bech\w*)/iu;

export const SERVICE_EQUIVALENCE_GROUPS = Object.freeze([
  [
    "web_development",
    "website_development",
    "web_dev",
    "web_design_development",
    "website_uiux",
    "website_ui_ux",
    "website_ui_ux_design",
    "website_ui_ux_design_2d_3d",
  ],
  [
    "app_development",
    "app_dev",
    "mobile_app_development",
    "android_app_development",
    "ios_app_development",
    "app_development_android_ios_cross_platform",
  ],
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
]);

/** alias → the group's first key. */
export const SERVICE_ALIAS_MAP = Object.freeze(
  SERVICE_EQUIVALENCE_GROUPS.reduce((accumulator, group) => {
    const canonical = group[0];
    group.forEach((value) => {
      accumulator[value] = canonical;
    });
    return accumulator;
  }, {}),
);

/** "SEO / GMB", "seo-gmb", "seo_gmb" → "seo_gmb" (lower case, every other character an underscore). */
export const serviceAliasKey = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** The one key for a service, whatever spelling it comes in ("seo-gmb" → "seo"); "" when blank. */
export const canonicalServiceKey = (value) => {
  const key = serviceAliasKey(value);
  if (!key) return "";
  if (SERVICE_ALIAS_MAP[key]) return SERVICE_ALIAS_MAP[key];
  // A catalog name with a parenthesis ("Website UI/UX (2D/3D)") or a trailing "services".
  const trimmed = key.replace(/_services?$/, "");
  return SERVICE_ALIAS_MAP[trimmed] || key;
};

/** True when the two values name the same service (alias groups applied to both sides). */
export const sameService = (left, right) => {
  const a = canonicalServiceKey(left);
  return Boolean(a) && a === canonicalServiceKey(right);
};
