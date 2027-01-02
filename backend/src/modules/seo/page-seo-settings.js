// round 8 (W2): the admin's page titles and descriptions (Admin → Blogs and SEO → Page titles), with
// Save, History and Restore. Only changed fields are stored; the defaults are in the website
// (src/shared/lib/page-seo.js), so a missing field means "use the default".

import { createVersionedSetting, realPrisma } from "../admin-ops/versioned-setting.js";

export const PAGE_SEO_KEY = "page_seo";
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const MAX_PAGES = 100;

const text = (value, max) =>
  (typeof value === "string" ? value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");

export const normalizePageSeo = (value) => {
  const source = value?.pages && typeof value.pages === "object" ? value.pages : {};
  const pages = {};
  for (const [key, entry] of Object.entries(source).slice(0, MAX_PAGES)) {
    if (!KEY_PATTERN.test(key)) continue;
    const title = text(entry?.title, 120);
    const description = text(entry?.description, 320);
    if (title || description) pages[key] = { ...(title ? { title } : {}), ...(description ? { description } : {}) };
  }
  return { pages };
};

let shared = null;
export const getPageSeoStore = () => {
  if (!shared) shared = createVersionedSetting({ key: PAGE_SEO_KEY, normalize: normalizePageSeo, getPrisma: realPrisma });
  return shared;
};
