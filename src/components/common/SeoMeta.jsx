import { useEffect } from "react";

const SITE_ORIGIN = "https://catalance.in";
const PAGE_JSON_LD_SELECTOR = 'script[data-seo-ld="page"]';

const ensureTag = (tagName, selector, attributes) => {
  let tag = document.head.querySelector(selector);
  if (!tag) {
    tag = document.createElement(tagName);
    document.head.appendChild(tag);
  }

  Object.entries(attributes).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") {
      return;
    }
    tag.setAttribute(key, value);
  });

  return tag;
};

const ensureMetaTag = (selector, attributes) => ensureTag("meta", selector, attributes);
const ensureLinkTag = (selector, attributes) => ensureTag("link", selector, attributes);

const ensureJsonLdTag = (content) => {
  let tag = document.head.querySelector(PAGE_JSON_LD_SELECTOR);
  if (!tag) {
    tag = document.createElement("script");
    tag.type = "application/ld+json";
    tag.setAttribute("data-seo-ld", "page");
    document.head.appendChild(tag);
  }
  tag.textContent = content;
  return tag;
};

const resolveAbsoluteUrl = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw || typeof window === "undefined") return raw;
  try {
    return new URL(raw, window.location.origin).toString();
  } catch {
    return raw;
  }
};

/** Canonical for the current page: production origin + pathname, no query and no trailing slash. */
const getCurrentPageUrl = () => {
  if (typeof window === "undefined") return "";
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  return `${SITE_ORIGIN}${pathname}`;
};

const TRACKED_SELECTORS = [
  'meta[name="description"]',
  'meta[property="og:description"]',
  'meta[name="twitter:description"]',
  'meta[property="og:title"]',
  'meta[name="twitter:title"]',
  'meta[property="og:type"]',
  'meta[property="og:url"]',
  'meta[name="twitter:url"]',
  'meta[name="twitter:card"]',
  'meta[name="keywords"]',
  'meta[property="og:image"]',
  'meta[name="twitter:image"]',
  'meta[name="robots"]',
  'link[rel="canonical"]',
  PAGE_JSON_LD_SELECTOR,
];

const SeoMeta = ({
  title,
  description,
  keywords = [],
  canonicalUrl,
  image,
  type = "website",
  jsonLd = null,
  noIndex = false
}) => {
  const keywordsKey = Array.isArray(keywords) ? keywords.join(", ") : "";
  const jsonLdKey = jsonLd ? JSON.stringify(jsonLd) : "";

  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const previousTitle = document.title;
    // Snapshot the tags we touch so they can be restored exactly on unmount.
    const snapshots = TRACKED_SELECTORS.map((selector) => {
      const node = document.head.querySelector(selector);
      return { selector, node: node ? node.cloneNode(true) : null };
    });

    if (title) {
      document.title = title;
      ensureMetaTag('meta[property="og:title"]', {
        property: "og:title",
        content: title
      });
      ensureMetaTag('meta[name="twitter:title"]', {
        name: "twitter:title",
        content: title
      });
    }

    if (description) {
      ensureMetaTag('meta[name="description"]', {
        name: "description",
        content: description
      });
      ensureMetaTag('meta[property="og:description"]', {
        property: "og:description",
        content: description
      });
      ensureMetaTag('meta[name="twitter:description"]', {
        name: "twitter:description",
        content: description
      });
    }

    ensureMetaTag('meta[property="og:type"]', {
      property: "og:type",
      content: type
    });

    ensureMetaTag('meta[name="twitter:card"]', {
      name: "twitter:card",
      content: "summary_large_image"
    });

    if (keywordsKey) {
      ensureMetaTag('meta[name="keywords"]', {
        name: "keywords",
        content: keywordsKey
      });
    }

    if (image) {
      const absoluteImage = resolveAbsoluteUrl(image);
      ensureMetaTag('meta[property="og:image"]', {
        property: "og:image",
        content: absoluteImage
      });
      ensureMetaTag('meta[name="twitter:image"]', {
        name: "twitter:image",
        content: absoluteImage
      });
    }

    // Canonical always points at the page's own URL (explicit prop wins).
    const pageUrl = canonicalUrl ? resolveAbsoluteUrl(canonicalUrl) : getCurrentPageUrl();
    if (pageUrl) {
      ensureLinkTag('link[rel="canonical"]', {
        rel: "canonical",
        href: pageUrl
      });
      ensureMetaTag('meta[property="og:url"]', {
        property: "og:url",
        content: pageUrl
      });
      ensureMetaTag('meta[name="twitter:url"]', {
        name: "twitter:url",
        content: pageUrl
      });
    }

    if (jsonLdKey) {
      ensureJsonLdTag(jsonLdKey);
    } else {
      // Page-specific structured data from another page must not linger here.
      document.head.querySelector(PAGE_JSON_LD_SELECTOR)?.remove();
    }

    ensureMetaTag('meta[name="robots"]', {
      name: "robots",
      content: noIndex ? "noindex, nofollow" : "index, follow"
    });

    return () => {
      document.title = previousTitle;

      snapshots.forEach(({ selector, node: snapshot }) => {
        const current = document.head.querySelector(selector);
        if (!snapshot) {
          current?.remove();
          return;
        }
        if (current) {
          current.replaceWith(snapshot);
        } else {
          document.head.appendChild(snapshot);
        }
      });
    };
  }, [canonicalUrl, description, image, jsonLdKey, keywordsKey, noIndex, title, type]);

  return null;
};

export default SeoMeta;
