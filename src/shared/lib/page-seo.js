// round 8 (W2): the browser title and description of every public page (pure, no imports, so the app,
// the build step and node:test share it). The admin changes them in Admin → Blogs and SEO → Page titles;
// GET /api/page-seo returns only what was changed, everything else comes from here.
// round 8 (lead): the defaults are the titles and descriptions the site already showed before round 8
// (the old seo-config.js and the titles pages set themselves), so nothing changes until the admin saves.

export const SITE_ORIGIN = "https://catalance.in";
export const TITLE_LIMIT = 60;
export const DESCRIPTION_LIMIT = 155;

const page = (key, path, label, title, description, extra = {}) => ({ key, path, label, title, description, ...extra });

// round 8 (lead): the blog writer screens keep the titles they set before round 8.
const BLOG_TOOL_SEO = {
  manage: { title: "Manage Articles & Cards | Catalance Blog", description: "Manage all published and draft articles." },
  articles: { title: "Manage Articles & Cards | Catalance Blog", description: "Manage all published and draft articles." },
  write: { title: "Write & Upload Blog | Catalance", description: "Log in with admin credentials to author, edit, and publish SEO-optimized articles on Catalance." },
  upload: { title: "Write & Upload Blog | Catalance", description: "Log in with admin credentials to author, edit, and publish SEO-optimized articles on Catalance." },
  new: { title: "Write & Upload Blog | Catalance", description: "Log in with admin credentials to author, edit, and publish SEO-optimized articles on Catalance." },
};

// Order matters: the first match wins.
export const SEO_PAGES = [
  page("home", "/", "Home", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery."),
  page("services", "/services", "Services", "Freelance Services for Businesses | Catalance",
    "Explore freelance services for websites, apps, SEO, branding, advertising, content and AI automation, with clear pricing and managed delivery support."),
  page("about", "/about", "About", "About Catalance | Managed Freelance Marketplace",
    "Learn how Catalance connects businesses with verified freelancers and agencies while supporting communication, milestones, quality and project delivery."),
  page("contact", "/contact", "Contact", "Contact Catalance | Start Your Freelance Project",
    "Contact Catalance to discuss your requirements, budget and timeline. Get help finding the right freelancer or expert agency for your business project."),
  page("enterprise", "/enterprise", "Enterprise", "Enterprise Freelance Talent Solutions | Catalance",
    "Build flexible teams with verified freelancers and specialist agencies. Get support with talent sourcing, project coordination, payments and delivery."),
  page("blog", "/blog", "Blog", "Freelancing, Hiring & Business Guides | Catalance",
    "Read practical guides about hiring freelancers, managing digital projects, choosing agencies, using AI tools and growing your business with expert talent."),
  page("help", "/help", "Help centre", "Catalance Help Centre | Clients & Freelancers",
    "Find answers about hiring, freelance projects, accounts, payments, milestones, communication and support for clients and freelancers on Catalance."),
  page("feesPricing", "/fees-pricing", "Fees and pricing", "Catalance Fees & Pricing | Clients and Freelancers",
    "Understand Catalance fees for clients and freelancers, including transaction charges, contract initiation fees, taxes and currency conversion costs."),
  page("security", "/security", "Security", "Catalance Security | Safe Freelance Payments",
    "Learn how Catalance protects accounts, payments and project information through secure processes, fraud prevention and dispute support."),
  page("terms", "/terms", "Terms of service", "Catalance Terms of Service",
    "Read the terms governing accounts, projects, payments, responsibilities and use of the Catalance freelance marketplace."),
  page("privacy", "/privacy", "Privacy policy", "Catalance Privacy Policy",
    "Learn how Catalance collects, uses, protects and manages personal information belonging to clients, freelancers and website visitors."),
  page("refundPolicy", "/refund-policy", "Refund policy", "Catalance Refund and Cancellation Policy",
    "Understand refund eligibility, cancellation conditions, payment disputes and the process for requesting support on Catalance projects."),
  page("marketplace", "/marketplace", "Marketplace", "Hire Freelancers Online in India | Catalance",
    "Compare verified freelancers for development, design, SEO, marketing and AI projects. Hire confidently with secure payments and managed project support."),
  page("opportunity", "/opportunity", "Opportunities (experts)", "Freelance Opportunities and Projects | Catalance",
    "Discover freelance projects across development, design, SEO, marketing, content and AI. Create your profile and connect with trusted clients."),
  page("serviceDetail", "/marketplace/service/:id", "Service page (template)", "{name} | Catalance Marketplace",
    "Hire a verified freelancer for {name} on Catalance Marketplace.",
    { ownTitle: true, fallbackName: "Service" }),
  page("marketplaceCategory", "/marketplace/:name", "Service category (template)", "Hire Freelancers Online in India | Catalance",
    "Compare verified freelancers for development, design, SEO, marketing and AI projects. Hire confidently with secure payments and managed project support.",
    { fallbackName: "Services" }),
  page("signin", "/signin/phone", "Sign in (phone)", "Sign in | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("signinEmail", "/signin/email", "Sign in (email)", "Sign in | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("login", "/login", "Log in", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("signup", "/signup", "Sign up", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("getStarted", "/get-started", "Get started", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("forgotPassword", "/forgot-password", "Forgot password", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("resetPassword", "/reset-password", "Reset password", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("pmLogin", "/project-manager/login", "Project manager sign in", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("pmRegister", "/project-manager/register", "Project manager sign up", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("adminLogin", "/admin/login", "Admin sign in", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true, hidden: true }),
  page("campus", "/campus-connect", "Campus Connect", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("tryDemo", "/try", "WhatsApp demo", "Try the Catalance AI hiring assistant",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true }),
  page("aiDemo", "/ai-demo", "Website chat demo", "Freelance Services for Businesses | Catalance",
    "Explore freelance services for websites, apps, SEO, branding, advertising, content and AI automation, with clear pricing and managed delivery support.", { noIndex: true }),
  page("waContinue", "/wa/continue", "Continue from WhatsApp", "Hire Verified Freelancers in India | Catalance",
    "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true, hidden: true }),
  page("notepad", "/notepad", "Notepad", "Hire Verified Freelancers in India | Catalance", "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true, hidden: true }),
  ...["manage", "articles", "write", "upload", "new"].map((slug) =>
    page(`blogTool_${slug}`, `/blog/${slug}`, "Blog writer", BLOG_TOOL_SEO[slug].title,
      BLOG_TOOL_SEO[slug].description, { noIndex: true, hidden: true })),
  page("blogPost", "/blog/:name", "Blog post (template)", "{name} | Catalance",
    "Read practical guides about hiring freelancers, managing digital projects, choosing agencies, using AI tools and growing your business with expert talent.", { ownTitle: true, fallbackName: "Article" }),
];

export const NOT_FOUND_PAGE = page("notFound", "*", "Page not found", "Hire Verified Freelancers in India | Catalance",
  "Hire verified freelancers and expert agencies for web development, SEO, design, marketing and AI. Catalance manages communication, quality and delivery.", { noIndex: true });

const PRIVATE_PATH = /^\/(client|freelancer|project-manager|admin|agency|account)(\/|$|-)/;

const CATEGORY_NAMES = {
  web_development: "Web development", ai_automation: "AI automation", seo: "SEO", lead_generation: "Lead generation",
  crm_erp: "CRM and ERP", voice_agent: "Voice agent", app_development: "App development", customer_support: "Customer support",
  branding: "Branding", social_media_marketing: "Social media marketing", paid_advertising: "Paid advertising",
  software_development: "Software development", video_services: "Video", writing_content: "Content writing",
  influencer_marketing: "Influencer marketing", ugc_marketing: "UGC marketing", whatsapp_chatbot: "WhatsApp chatbot",
  creative_design: "Creative design", "3d_modeling": "3D modelling", cgi_videos: "CGI video",
};
export const CATEGORY_KEYS = Object.keys(CATEGORY_NAMES);

// round 8 (lead): each Marketplace category page keeps its old title and description until the admin
// changes the "Service category" entry in Page titles.
export const CATEGORY_SEO = Object.freeze({
  web_development: { title: "Hire Freelance Web Developers in India | Catalance", description: "Hire verified web developers for business websites, ecommerce stores, landing pages and custom web applications, with managed delivery support." },
  ai_automation: { title: "Hire AI Automation Experts in India | Catalance", description: "Hire AI automation experts for chatbots, workflow automation, integrations and intelligent business systems tailored to your operations." },
  seo: { title: "Hire SEO Freelancers in India | Catalance", description: "Hire verified SEO freelancers for technical SEO, keyword research, content, local SEO, link building and rank tracking with managed support." },
  lead_generation: { title: "Hire Lead Generation Specialists | Catalance", description: "Hire lead generation specialists for prospect research, database building, outreach and appointment setting to grow your sales pipeline." },
  crm_erp: { title: "Hire CRM and ERP Specialists | Catalance", description: "Hire CRM and ERP specialists for setup, customisation, automation, data migration and integrations that improve business operations." },
  voice_agent: { title: "Hire AI Voice Agent Developers | Catalance", description: "Hire voice AI specialists to build automated calling agents for lead qualification, customer support, bookings and business follow-ups." },
  app_development: { title: "Hire Freelance App Developers in India | Catalance", description: "Hire app developers for Android, iOS and cross-platform applications, covering planning, UI development, testing and successful launch." },
  customer_support: { title: "Hire Customer Support Professionals | Catalance", description: "Hire customer support professionals for chat, email, calls and ticket management to improve response times and customer satisfaction." },
  branding: { title: "Hire Branding Freelancers in India | Catalance", description: "Hire branding freelancers for logos, visual identity, brand guidelines, packaging and marketing assets that create a consistent brand image." },
  social_media_marketing: { title: "Hire Social Media Marketing Experts | Catalance", description: "Hire social media experts for strategy, content creation, publishing, community management and performance reporting across major platforms." },
  paid_advertising: { title: "Hire Paid Advertising Specialists | Catalance", description: "Hire paid advertising specialists for Google, Meta and LinkedIn campaigns focused on qualified traffic, leads and measurable performance." },
  software_development: { title: "Hire Freelance Software Developers | Catalance", description: "Hire software developers for custom applications, APIs, integrations, dashboards and scalable business platforms with managed delivery." },
  video_services: { title: "Hire Freelance Video Professionals | Catalance", description: "Hire video professionals for editing, motion graphics, reels, corporate films, product videos and promotional content for your brand." },
  writing_content: { title: "Hire Content Writers and Copywriters | Catalance", description: "Hire content writers and copywriters for websites, blogs, social media, product pages and marketing campaigns aligned with your brand." },
  influencer_marketing: { title: "Hire Influencer Marketing Specialists | Catalance", description: "Hire influencer marketing specialists to identify creators, manage collaborations, coordinate campaigns and measure performance." },
  ugc_marketing: { title: "Hire UGC Creators and Strategists | Catalance", description: "Hire UGC creators for authentic product videos, testimonials, demonstrations and social content designed to connect with your audience." },
  whatsapp_chatbot: { title: "Hire WhatsApp Chatbot Developers | Catalance", description: "Hire WhatsApp chatbot experts to automate enquiries, lead qualification, customer support, order updates and business follow-ups." },
  creative_design: { title: "Hire Freelance Creative Designers | Catalance", description: "Hire creative designers for social posts, advertisements, presentations, banners, brochures and professional branded marketing materials." },
  "3d_modeling": { title: "Hire 3D Modelling Freelancers | Catalance", description: "Hire 3D modelling freelancers for product models, architectural assets, visualisations, prototypes and production-ready digital designs." },
  cgi_videos: { title: "Hire CGI and VFX Specialists | Catalance", description: "Hire CGI and VFX specialists for product animations, 3D advertisements, visual effects and cinematic promotional videos." },
});

export const categoryName = (slug = "") => {
  const key = String(slug).toLowerCase().trim().replace(/-/g, "_");
  return CATEGORY_NAMES[key] || "";
};

const cleanPath = (pathname) => {
  const path = String(pathname || "/").split(/[?#]/)[0].toLowerCase().replace(/\/{2,}/g, "/");
  return path.length > 1 ? path.replace(/\/$/, "") : "/";
};

export const isPrivatePath = (pathname) => PRIVATE_PATH.test(cleanPath(pathname));

/** { page, params } for a public path; null for dashboards and other signed-in screens. */
export const matchSeoPage = (pathname) => {
  const path = cleanPath(pathname);
  const parts = path.split("/");
  for (const entry of SEO_PAGES) {
    const pattern = entry.path.split("/");
    if (pattern.length !== parts.length) continue;
    const params = {};
    const matches = pattern.every((piece, index) => {
      if (!piece.startsWith(":")) return piece === parts[index];
      params[piece.slice(1)] = parts[index];
      return Boolean(parts[index]);
    });
    if (!matches) continue;
    if (entry.key === "marketplaceCategory") {
      if (params.name === "all") return { page: SEO_PAGES.find((item) => item.key === "marketplace"), params: {} };
      return { page: entry, params: { name: categoryName(params.name), category: String(params.name).replace(/-/g, "_") } }; // round 8 (lead): category
    }
    // The slug or id is not a readable name; the page itself gives the name once it has loaded.
    return { page: entry, params: {} };
  }
  return isPrivatePath(path) ? null : { page: NOT_FOUND_PAGE, params: {} };
};

const text = (value, max) =>
  (typeof value === "string" ? value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The admin's changes, cleaned: { key: { title?, description? } }. An empty field means "use the default". */
export const normalizeOverrides = (value) => {
  const source = value && typeof value === "object" ? value.pages || value : {};
  const out = {};
  for (const entry of SEO_PAGES) {
    const title = text(source?.[entry.key]?.title, 120);
    const description = text(source?.[entry.key]?.description, 320);
    if (title || description) out[entry.key] = { ...(title ? { title } : {}), ...(description ? { description } : {}) };
  }
  return out;
};

export const applyTemplate = (template, name) => String(template || "").replaceAll("{name}", () => String(name || ""));

/** What a page shows: the admin's value, else the default, with {name} filled in. */
export const seoForPage = (entry, overrides = {}, name = "", params = {}) => {
  const changed = overrides?.[entry.key] || {};
  // round 8 (lead): a Marketplace category page starts from its own old title and description.
  const base = entry.key === "marketplaceCategory" && CATEGORY_SEO[params?.category] ? CATEGORY_SEO[params.category] : entry;
  const filled = name || entry.fallbackName || "";
  return {
    key: entry.key,
    title: applyTemplate(changed.title || base.title, filled),
    description: applyTemplate(changed.description || base.description, filled),
    noIndex: Boolean(entry.noIndex),
    ownTitle: Boolean(entry.ownTitle),
  };
};

export const resolvePageSeo = (pathname, overrides = {}) => {
  const match = matchSeoPage(pathname);
  return match ? seoForPage(match.page, overrides, match.params.name, match.params) : null;
};

export const canonicalFor = (pathname) => {
  const path = cleanPath(pathname);
  return `${SITE_ORIGIN}${path === "/" ? "/" : path}`;
};

const escapeHtml = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The built index.html with one page's head tags (used by the build step). */
export const htmlForPage = (html, { title, description, canonical, noIndex = false }) => {
  const meta = (source, name, value) =>
    source.replace(new RegExp(`(<meta\\s+(?:name|property)="${name}"\\s+content=")[^"]*(")`, "i"),
      (_all, start, end) => `${start}${escapeHtml(value)}${end}`);
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
  for (const name of ["title", "og:title", "twitter:title"]) out = meta(out, name, title);
  for (const name of ["description", "og:description", "twitter:description"]) out = meta(out, name, description);
  for (const name of ["og:url", "twitter:url"]) out = meta(out, name, canonical);
  out = meta(out, "robots", noIndex ? "noindex, nofollow" : "index, follow");
  return out.replace(/(<link\s+rel="canonical"\s+href=")[^"]*(")/i, (_all, start, end) => `${start}${escapeHtml(canonical)}${end}`);
};

/** Every page that gets its own index.html at build time: [{ path, ...head }]. */
export const prerenderPages = (overrides = {}) => {
  const fixed = SEO_PAGES.filter((entry) => !entry.path.includes(":")).map((entry) => [entry.path, seoForPage(entry, overrides)]);
  const categories = CATEGORY_KEYS.map((key) => [`/marketplace/${key}`, resolvePageSeo(`/marketplace/${key}`, overrides)]);
  return [...fixed, ...categories].map(([path, seo]) => ({ ...seo, path, canonical: canonicalFor(path) }));
};
