#!/usr/bin/env node
/**
 * Post-build prerender for public pages.
 *
 * Runs after `vite build` (see the "build" script in package.json). For every
 * public, indexable route it writes dist/<route>/index.html: a copy of the
 * built dist/index.html with that route's own <title>, meta description,
 * canonical, Open Graph / Twitter tags and JSON-LD, plus a static content
 * block (the page's single H1 and its key text) inside <div id="root">.
 *
 * The SPA mounts with createRoot (not hydrateRoot), so React simply replaces
 * the static block once JavaScript loads; there is no hydration mismatch.
 *
 * It also writes:
 *   - dist/spa.html: the plain app shell (no canonical / static content), used
 *     by vercel.json rewrites for app routes such as /client or /blog/:slug.
 *   - dist/404.html: served by Vercel with a real 404 status for unknown URLs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_OG_IMAGE,
  PRERENDER_CONTENT,
  SEO_DATA,
  SITE_URL,
} from "../src/shared/lib/seo-config.js";
import {
  FREE_PROPOSAL_PATH,
  SERVICE_LANDING_PAGES,
  buildServiceLandingJsonLd,
} from "../src/shared/data/service-landing-pages.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const TEMPLATE_PATH = path.join(DIST, "index.html");

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const metaRegex = (attr, key) =>
  new RegExp(`[ \\t]*<meta\\s+${attr}="${escapeRegExp(key)}"\\s+content="[^"]*"\\s*/?>\\r?\\n?`, "i");

const insertBeforeHeadEnd = (html, snippet) => html.replace("</head>", () => `    ${snippet}\n  </head>`);

const setMeta = (html, attr, key, value) => {
  const tag = `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`;
  const re = metaRegex(attr, key);
  if (re.test(html)) {
    return html.replace(re, (match) => {
      const indent = match.match(/^[ \t]*/)[0];
      const newline = /\r?\n$/.test(match) ? match.match(/\r?\n$/)[0] : "";
      return `${indent}${tag}${newline}`;
    });
  }
  return insertBeforeHeadEnd(html, tag);
};

const removeMeta = (html, attr, key) => html.replace(metaRegex(attr, key), "");

const setTitle = (html, title) =>
  html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);

const canonicalRegex = /[ \t]*<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>\r?\n?/i;

const setCanonical = (html, href) => {
  const tag = `<link rel="canonical" href="${escapeHtml(href)}" />`;
  if (canonicalRegex.test(html)) {
    return html.replace(canonicalRegex, (match) => {
      const indent = match.match(/^[ \t]*/)[0];
      const newline = /\r?\n$/.test(match) ? match.match(/\r?\n$/)[0] : "";
      return `${indent}${tag}${newline}`;
    });
  }
  return insertBeforeHeadEnd(html, tag);
};

const setRootContent = (html, content) => {
  const simple = '<div id="root"></div>';
  if (!html.includes(simple)) {
    throw new Error('prerender: could not find <div id="root"></div> in dist/index.html');
  }
  return html.replace(simple, () => `<div id="root">${content}</div>`);
};

const jsonLdScript = (data) =>
  `<script type="application/ld+json" data-seo-ld="page">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

const absoluteUrl = (routePath) => (routePath === "/" ? `${SITE_URL}/` : `${SITE_URL}${routePath}`);

/** Apply all head values for one page to the template. */
const buildHead = (template, { routePath, title, description, keywords, jsonLd, noIndex = false, canonical = true }) => {
  let html = template;
  const url = absoluteUrl(routePath);

  html = setTitle(html, title);
  html = setMeta(html, "name", "description", description);
  html = setMeta(html, "name", "robots", noIndex ? "noindex, nofollow" : "index, follow");

  if (keywords && keywords.length) {
    html = setMeta(html, "name", "keywords", keywords.join(", "));
  } else if (routePath !== "/") {
    html = removeMeta(html, "name", "keywords");
  }

  html = setMeta(html, "property", "og:title", title);
  html = setMeta(html, "property", "og:description", description);
  html = setMeta(html, "property", "og:image", DEFAULT_OG_IMAGE);
  html = setMeta(html, "name", "twitter:title", title);
  html = setMeta(html, "name", "twitter:description", description);
  html = setMeta(html, "name", "twitter:image", DEFAULT_OG_IMAGE);

  if (canonical) {
    html = setCanonical(html, url);
    html = setMeta(html, "property", "og:url", url);
    html = setMeta(html, "name", "twitter:url", url);
  } else {
    html = html.replace(canonicalRegex, "");
    html = removeMeta(html, "property", "og:url");
    html = removeMeta(html, "name", "twitter:url");
  }

  if (jsonLd) {
    html = insertBeforeHeadEnd(html, jsonLdScript(jsonLd));
  }

  return html;
};

// ---------------------------------------------------------------------------
// Static content blocks (replaced by React on mount)
// ---------------------------------------------------------------------------

const p = (text, className = "mt-4 max-w-4xl text-lg leading-relaxed text-muted-foreground") =>
  `<p class="${className}">${escapeHtml(text)}</p>`;

const link = (href, text, className = "text-primary underline-offset-4 hover:underline") =>
  `<a href="${escapeHtml(href)}" class="${className}">${escapeHtml(text)}</a>`;

const serviceLinksBlock = () =>
  `<nav aria-label="Our services" class="mt-8"><ul class="space-y-2">${SERVICE_LANDING_PAGES.map(
    (page) => `<li>${link(page.path, page.h1)}</li>`,
  ).join("")}</ul></nav>`;

const wrapStatic = (inner) =>
  `<main data-prerendered="true" class="min-h-screen bg-background text-foreground"><section class="mx-auto w-full max-w-5xl px-4 pt-28 pb-16 md:px-8 md:pt-32">${inner}</section></main>`;

const simplePageBlock = ({ h1, paragraphs = [] }, extra = "") =>
  wrapStatic(
    `<h1 class="text-4xl font-semibold leading-tight md:text-6xl">${escapeHtml(h1)}</h1>${paragraphs
      .map((text) => p(text))
      .join("")}${extra}`,
  );

const ctaButton = () =>
  `<p class="mt-6">${link(FREE_PROPOSAL_PATH, "Get Free Proposal", "inline-block rounded-md bg-primary px-8 py-3 text-lg font-semibold text-primary-foreground")}</p>`;

const servicePageBlock = (page) => {
  const parts = [];
  parts.push(`<p class="text-sm uppercase tracking-[0.24em] text-primary">${escapeHtml(page.eyebrow)}</p>`);
  parts.push(`<h1 class="text-4xl font-semibold leading-tight md:text-6xl">${escapeHtml(page.h1)}</h1>`);
  parts.push(p(page.promise));
  parts.push(ctaButton());
  page.intro.forEach((text) => parts.push(p(text)));

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">What you get</h2><ul class="mt-4 space-y-4">`);
  page.whatYouGet.forEach((item) => {
    parts.push(`<li><h3 class="text-lg font-semibold">${escapeHtml(item.title)}</h3>${p(item.text, "mt-1 text-base leading-relaxed text-muted-foreground")}</li>`);
  });
  parts.push("</ul>");

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">How it works</h2><ol class="mt-4 space-y-4">`);
  page.howItWorks.forEach((step, index) => {
    parts.push(`<li><h3 class="text-lg font-semibold">Step ${index + 1}: ${escapeHtml(step.title)}</h3>${p(step.text, "mt-1 text-base leading-relaxed text-muted-foreground")}</li>`);
  });
  parts.push("</ol>");

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">${escapeHtml(page.guarantee.title)}</h2>`);
  page.guarantee.paragraphs.forEach((text) => parts.push(p(text)));
  parts.push(`<p class="mt-4">${link("/refund-policy", "Read our refund policy")}</p>`);

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">Work by our team</h2>`);
  parts.push(p(page.workIntro));

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">Frequently asked questions</h2>`);
  page.faqs.forEach((faq) => {
    parts.push(`<h3 class="mt-6 text-lg font-semibold">${escapeHtml(faq.question)}</h3>${p(faq.answer, "mt-1 text-base leading-relaxed text-muted-foreground")}`);
  });

  parts.push(`<h2 class="mt-12 text-3xl font-semibold">${escapeHtml(page.closing.title)}</h2>`);
  parts.push(p(page.closing.text));
  parts.push(ctaButton());

  const otherServices = SERVICE_LANDING_PAGES.filter((other) => other.slug !== page.slug);
  parts.push(
    `<nav aria-label="More services" class="mt-12"><p class="text-sm uppercase tracking-[0.24em] text-primary">More services</p><ul class="mt-2 space-y-2">${otherServices
      .map((other) => `<li>${link(other.path, other.h1)}</li>`)
      .join("")}</ul></nav>`,
  );

  return wrapStatic(parts.join(""));
};

// ---------------------------------------------------------------------------
// Route list
// ---------------------------------------------------------------------------

const MARKETPLACE_CATEGORY_LABELS = {
  web_development: "Web Development",
  ai_automation: "AI Automation",
  seo: "SEO",
  lead_generation: "Lead Generation",
  crm_erp: "CRM & ERP",
  voice_agent: "Voice Agent",
  app_development: "App Development",
  customer_support: "Customer Support",
  branding: "Branding",
  social_media_marketing: "Social Media Marketing",
  paid_advertising: "Paid Advertising",
  software_development: "Software Development",
  video_services: "Video Services",
  writing_content: "Writing & Content",
  influencer_marketing: "Influencer Marketing",
  ugc_marketing: "UGC Marketing",
  whatsapp_chatbot: "WhatsApp Chatbot",
  creative_design: "Creative Design",
  "3d_modeling": "3D Modeling",
  cgi_videos: "CGI Videos",
};

/** Simple pages whose metadata lives in SEO_DATA and static content in PRERENDER_CONTENT. */
const SIMPLE_PAGE_KEYS = [
  "home",
  "services",
  "about",
  "contact",
  "marketplace",
  "blog",
  "help",
  "feesPricing",
  "refundPolicy",
  "security",
  "terms",
  "privacy",
];

const buildRoutes = () => {
  const routes = [];

  SIMPLE_PAGE_KEYS.forEach((key) => {
    const seo = SEO_DATA[key];
    const content = PRERENDER_CONTENT[key];
    if (!seo || !content) throw new Error(`prerender: missing SEO_DATA or PRERENDER_CONTENT for "${key}"`);
    const extra = key === "home" || key === "services" ? serviceLinksBlock() : "";
    routes.push({
      routePath: seo.url,
      title: seo.title,
      description: seo.description,
      body: simplePageBlock(content, extra),
    });
  });

  SERVICE_LANDING_PAGES.forEach((page) => {
    routes.push({
      routePath: page.path,
      title: page.seoTitle,
      description: page.metaDescription,
      keywords: page.keywords,
      jsonLd: buildServiceLandingJsonLd(page),
      body: servicePageBlock(page),
    });
  });

  Object.entries(SEO_DATA.marketplaceCategories).forEach(([key, seo]) => {
    const label = MARKETPLACE_CATEGORY_LABELS[key] || key;
    routes.push({
      routePath: seo.url,
      title: seo.title,
      description: seo.description,
      body: simplePageBlock({ h1: label, paragraphs: [seo.description] }),
    });
  });

  return routes;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const writeFile = (relativePath, html) => {
  const target = path.join(DIST, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html);
};

const main = () => {
  if (!fs.existsSync(TEMPLATE_PATH)) {
    throw new Error("prerender: dist/index.html not found. Run `vite build` first.");
  }
  const template = fs.readFileSync(TEMPLATE_PATH, "utf8");

  // 1. Plain app shell for client-only routes (dashboards, auth, blog posts...).
  //    No canonical/og:url here: SeoMeta sets them to the page's own URL at runtime.
  writeFile(
    "spa.html",
    buildHead(template, {
      routePath: "/",
      title: SEO_DATA.home.title,
      description: SEO_DATA.home.description,
      canonical: false,
    }),
  );

  // 2. 404 page (Vercel serves dist/404.html with status 404 for unmatched URLs).
  //    It still boots the SPA, which renders the app's own "Page not found" view.
  writeFile(
    "404.html",
    setRootContent(
      buildHead(template, {
        routePath: "/404",
        title: "Page Not Found | Catalance",
        description: "The page you are looking for does not exist. Explore Catalance services or head back home.",
        canonical: false,
        noIndex: true,
      }),
      simplePageBlock(
        { h1: "Page not found", paragraphs: ["The page you are looking for doesn't exist."] },
        `<p class="mt-6">${link("/", "Go to the homepage")}</p>`,
      ),
    ),
  );

  // 3. Public pages.
  const routes = buildRoutes();
  routes.forEach((route) => {
    const html = setRootContent(buildHead(template, route), route.body);
    const relative = route.routePath === "/" ? "index.html" : path.join(route.routePath.replace(/^\//, ""), "index.html");
    writeFile(relative, html);
  });

  console.log(`prerender: wrote ${routes.length} public pages, spa.html and 404.html`);
};

main();
