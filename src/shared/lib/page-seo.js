// round 8 (W2): the browser title and description of every public page (pure, no imports, so the app,
// the build step and node:test share it). The admin changes them in Admin → Blogs and SEO → Page titles;
// GET /api/page-seo returns only what was changed, everything else comes from here.

export const SITE_ORIGIN = "https://catalance.in";
export const TITLE_LIMIT = 60;
export const DESCRIPTION_LIMIT = 155;

const page = (key, path, label, title, description, extra = {}) => ({ key, path, label, title, description, ...extra });

// Order matters: the first match wins.
export const SEO_PAGES = [
  page("home", "/", "Home", "We get your work done, or your money back | Catalance",
    "We don't just find you experts. We get your work done, or your money back. A dedicated project manager runs your project from start to finish."),
  page("services", "/services", "Services", "Websites, apps and marketing, done for you | Catalance",
    "Tell us what you need. A project manager runs your website, app, design or marketing project. Pay in parts, with our money-back promise."),
  page("about", "/about", "About", "About Catalance | Managed projects",
    "Catalance delivers your digital projects. A dedicated project manager runs the work from start to finish, with our money-back promise."),
  page("contact", "/contact", "Contact", "Contact Catalance | Tell us about your project",
    "Share what you need, your budget and your timeline. We reply with a plan, a price you can pay in parts and a project manager."),
  page("enterprise", "/enterprise", "Enterprise", "Managed projects for larger teams | Catalance",
    "Hand over bigger digital projects to us. A project manager plans and runs the work, you pay in parts, with our money-back promise."),
  page("blog", "/blog", "Blog", "Business and project guides | Catalance Blog",
    "Practical guides on planning websites, apps, design and marketing projects, and getting them delivered on time."),
  page("help", "/help", "Help centre", "Catalance Help Centre",
    "Answers about your project, your project manager, paying in parts, refunds and your account."),
  page("feesPricing", "/fees-pricing", "Fees and pricing", "Fees and pricing | Catalance",
    "How Catalance prices a project, how paying in parts works and which taxes and charges apply."),
  page("security", "/security", "Security", "Security | Catalance",
    "How Catalance protects your account, your payments and your project information."),
  page("terms", "/terms", "Terms of service", "Terms of service | Catalance",
    "The terms for using Catalance: projects, payments, delivery and what each side is responsible for."),
  page("privacy", "/privacy", "Privacy policy", "Privacy policy | Catalance",
    "What information Catalance collects, how we use it, how we protect it and the choices you have."),
  page("refundPolicy", "/refund-policy", "Refund policy", "Refund policy | Catalance",
    "When you get your money back, how to ask for a refund and how long it takes."),
  page("marketplace", "/marketplace", "Marketplace", "Services and experts | Catalance",
    "Browse services and experts. Every project is run by a project manager, paid in parts, with our money-back promise."),
  page("opportunity", "/opportunity", "Opportunities (experts)", "Project opportunities for experts | Catalance",
    "Projects for experts in development, design, marketing, content and AI. Create your profile and work with our project managers."),
  page("serviceDetail", "/marketplace/service/:id", "Service page (template)", "{name} | Catalance",
    "{name} done for you, with a dedicated project manager. Pay in parts, with our money-back promise.",
    { ownTitle: true, fallbackName: "Service" }),
  page("marketplaceCategory", "/marketplace/:name", "Service category (template)", "{name} with a project manager | Catalance",
    "Get your {name} project done by a team led by a project manager. Pay in parts, with our money-back promise.",
    { fallbackName: "Services" }),
  page("signin", "/signin/phone", "Sign in (phone)", "Sign in | Catalance",
    "Sign in to Catalance to see your projects, payments and messages.", { noIndex: true }),
  page("signinEmail", "/signin/email", "Sign in (email)", "Sign in with email | Catalance",
    "Sign in to Catalance with your email to see your projects, payments and messages.", { noIndex: true }),
  page("login", "/login", "Log in", "Log in | Catalance",
    "Log in to Catalance to see your projects, payments and messages.", { noIndex: true }),
  page("signup", "/signup", "Sign up", "Create your account | Catalance",
    "Create your Catalance account and start your project with a dedicated project manager.", { noIndex: true }),
  page("getStarted", "/get-started", "Get started", "Get started | Catalance",
    "Start your project on Catalance in a few steps.", { noIndex: true }),
  page("forgotPassword", "/forgot-password", "Forgot password", "Forgot your password | Catalance",
    "Get a link to set a new Catalance password.", { noIndex: true }),
  page("resetPassword", "/reset-password", "Reset password", "Set a new password | Catalance",
    "Set a new password for your Catalance account.", { noIndex: true }),
  page("pmLogin", "/project-manager/login", "Project manager sign in", "Project manager sign in | Catalance",
    "Sign in for Catalance project managers.", { noIndex: true }),
  page("pmRegister", "/project-manager/register", "Project manager sign up", "Project manager sign up | Catalance",
    "Create a Catalance project manager account.", { noIndex: true }),
  page("adminLogin", "/admin/login", "Admin sign in", "Admin sign in | Catalance",
    "Sign in for the Catalance team.", { noIndex: true, hidden: true }),
  page("campus", "/campus-connect", "Campus Connect", "Campus Connect | Catalance",
    "Catalance Campus Connect for colleges and students.", { noIndex: true }),
  page("tryDemo", "/try", "WhatsApp demo", "Try the Catalance assistant | Catalance",
    "See how our assistant understands your project and shares a price.", { noIndex: true }),
  page("aiDemo", "/ai-demo", "Website chat demo", "Chat with Cata | Catalance",
    "Chat with Cata about your project and get a price.", { noIndex: true }),
  page("waContinue", "/wa/continue", "Continue from WhatsApp", "Continue from WhatsApp | Catalance",
    "Continue your Catalance project from WhatsApp.", { noIndex: true, hidden: true }),
  page("notepad", "/notepad", "Notepad", "Notepad | Catalance", "Catalance notepad.", { noIndex: true, hidden: true }),
  ...["manage", "articles", "write", "upload", "new"].map((slug) =>
    page(`blogTool_${slug}`, `/blog/${slug}`, "Blog writer", "Blog writer | Catalance",
      "Write and manage Catalance articles.", { noIndex: true, hidden: true })),
  page("blogPost", "/blog/:name", "Blog post (template)", "{name} | Catalance",
    "Read this article on the Catalance blog.", { ownTitle: true, fallbackName: "Article" }),
];

export const NOT_FOUND_PAGE = page("notFound", "*", "Page not found", "Page not found | Catalance",
  "This page does not exist. Go back to the Catalance homepage.", { noIndex: true });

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
      return { page: entry, params: { name: categoryName(params.name) } };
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
export const seoForPage = (entry, overrides = {}, name = "") => {
  const changed = overrides?.[entry.key] || {};
  const filled = name || entry.fallbackName || "";
  return {
    key: entry.key,
    title: applyTemplate(changed.title || entry.title, filled),
    description: applyTemplate(changed.description || entry.description, filled),
    noIndex: Boolean(entry.noIndex),
    ownTitle: Boolean(entry.ownTitle),
  };
};

export const resolvePageSeo = (pathname, overrides = {}) => {
  const match = matchSeoPage(pathname);
  return match ? seoForPage(match.page, overrides, match.params.name) : null;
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
