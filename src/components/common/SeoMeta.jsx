import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { matchSeoPage, seoForPage } from "@/shared/lib/page-seo";
import { claimHead, usePageSeoOverrides } from "@/shared/lib/page-seo-store";
import { setCanonical, setMeta, setTitleAndDescription } from "./head-tags";

// round 8 (W2): on a page listed in page-seo.js the title and description come from there (or from
// Admin → Blogs and SEO → Page titles). A blog post or a service keeps its own: pass seoName to fill
// the admin's title template. RouteSeo resets these tags on the next route, so they are not restored here.
const EXTRA_TAGS = [
  'meta[property="og:type"]',
  'meta[name="keywords"]',
  'meta[property="og:image"]',
  'meta[name="twitter:image"]',
  'script[data-seo-ld="blog"]'
];

const resolveAbsoluteUrl = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw || typeof window === "undefined") return raw;
  try {
    return new URL(raw, window.location.origin).toString();
  } catch {
    return raw;
  }
};

const SeoMeta = ({
  title,
  description,
  seoName,
  keywords = [],
  canonicalUrl,
  image,
  type = "website",
  jsonLd = null,
  noIndex = false
}) => {
  const { pathname } = useLocation();
  const overrides = usePageSeoOverrides();

  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const previous = EXTRA_TAGS.map((selector) => ({
      selector,
      node: document.head.querySelector(selector)?.cloneNode(true) || null
    }));

    const page = matchSeoPage(pathname);
    let release = null;
    let head = { title, description };
    if (page?.page.ownTitle) {
      const own = seoForPage(page.page, overrides, seoName);
      head = { title: seoName ? own.title : title || own.title, description: description || own.description };
      release = claimHead(pathname);
    } else if (page) {
      // round 8 (lead): the page's own title and description stay, as before round 8, unless the admin
      // changed this page in Page titles.
      const changed = overrides?.[page.page.key] || {};
      const fromList = seoForPage(page.page, overrides, page.params.name, page.params);
      head = {
        title: changed.title ? fromList.title : title || fromList.title,
        description: changed.description ? fromList.description : description || fromList.description
      };
      release = claimHead(pathname);
    }

    setTitleAndDescription(head.title, head.description);
    setMeta("og:type", type, "property");
    setMeta("twitter:card", image ? "summary_large_image" : "summary");
    if (keywords.length) setMeta("keywords", keywords.join(", "));
    if (image) {
      setMeta("og:image", resolveAbsoluteUrl(image), "property");
      setMeta("twitter:image", resolveAbsoluteUrl(image));
    }
    if (canonicalUrl) setCanonical(resolveAbsoluteUrl(canonicalUrl));
    if (jsonLd) {
      let script = document.head.querySelector('script[data-seo-ld="blog"]');
      if (!script) {
        script = document.createElement("script");
        script.type = "application/ld+json";
        script.setAttribute("data-seo-ld", "blog");
        document.head.appendChild(script);
      }
      script.textContent = JSON.stringify(jsonLd);
    }
    setMeta("robots", noIndex || page?.page.noIndex ? "noindex, nofollow" : "index, follow");

    return () => {
      release?.();
      previous.forEach(({ selector, node }) => {
        const current = document.head.querySelector(selector);
        if (!node) current?.remove();
        else current?.replaceWith(node);
      });
    };
  }, [canonicalUrl, description, image, jsonLd, keywords, noIndex, overrides, pathname, seoName, title, type]);

  return null;
};

export default SeoMeta;
