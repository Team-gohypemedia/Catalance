// round 8 (W2): titles and descriptions now live in page-seo.js (and in Admin → Blogs and SEO → Page titles).
// SEO_DATA keeps its old shape for the pages that import it; SeoMeta applies the admin's values.
import { CATEGORY_KEYS, SEO_PAGES, canonicalFor, resolvePageSeo } from "./page-seo.js";

const entryFor = (path) => {
  const { title, description } = resolvePageSeo(path);
  return { url: path, title, description };
};

export const SEO_DATA = {
  ...Object.fromEntries(
    SEO_PAGES.filter((item) => !item.path.includes(":") && !item.hidden).map((item) => [item.key, entryFor(item.path)]),
  ),
  marketplaceCategories: Object.fromEntries(CATEGORY_KEYS.map((key) => [key, entryFor(`/marketplace/${key}`)])),
};

/**
 * Get category SEO metadata by raw slug or key.
 */
export const getCategorySeoMeta = (slug = "") => {
  if (!slug) return null;
  const key = String(slug).toLowerCase().trim().replace(/-/g, "_");
  return SEO_DATA.marketplaceCategories[key] || null;
};

export { canonicalFor };
