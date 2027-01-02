// SOP library for the AI project manager (CONTRACTS.md, part A).
//
// An AiPmSop row is the editable "how we deliver this service" list:
//   phases: [{ id, name, order, checklist?, steps: [{ id, title, doneDefinition, typicalDays, description?,
//              needsClientInput?, clientLabel?, clientAsk?, inputDueDays?, clientProvides? }] }]
// Round 5 (P4): clientProvides = the client provides it and the step has no expert work (a "collection"
// step such as "Get the logo and photos from the client"): it closes when the client sends it.
// WS-B2: needsClientInput marks a step the client must send something for (logo, photos, page text,
// access). clientLabel names the step in client messages, clientAsk is what the AI asks the client
// ("Please share {clientAsk} by Wednesday"), inputDueDays how many working days the client gets
// (default 2). A step saved without these fields gets them from its title (stepClientFields); the
// built-in seed has hand-written words (client-wording.js).
// The defaults are seeded from src/shared/data/sopTemplates.js (SOP_TEMPLATES) using THE SAME phase and
// step ids as the templates, so a library step "1"/"w1" lines up with Project.verifiedTasks key "1-w1".
// The stage checklists of src/data/sopComplete.json are attached to each phase as extra guidance.
//
// resolveForProject(project) picks the SOP for one project:
//   1. project.customSop (approved by the PM for this project)            -> source "custom_sop"
//   2. an active AiPmSop matched by serviceKey / serviceType / title words -> source "sop_library:<key>"
//   3. getSopFromTitle(project.title)                                     -> source "template"
// It never reads money fields (budget, amounts): only id, title, serviceKey, serviceType, customSop.

import { createRequire } from "node:module";
import { z } from "zod";

import { SOP_TEMPLATES, getSopFromTitle } from "../../../../src/shared/data/sopTemplates.js";
import { cleanPlanItemName } from "../../../../src/shared/lib/plan-item-name.js"; // round 7 (S2)
import { checkOutgoing } from "./guard.js";
import {
  DEFAULT_INPUT_DUE_DAYS,
  clientAskFromTitle,
  clientInputSeedFor,
  clientLabelFromTitle,
  defaultClientProvides,
  defaultNeedsClientInput,
} from "./client-wording.js";

const require = createRequire(import.meta.url);

const loadSopComplete = () => {
  try {
    const data = require("../../data/sopComplete.json");
    return Array.isArray(data?.sops) ? data.sops : [];
  } catch {
    return [];
  }
};

// ---------------------------------------------------------------------------------------------
// Shape (zod)
// ---------------------------------------------------------------------------------------------

const ID_PATTERN = /^[A-Za-z0-9_]{1,40}$/;
export const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,60}$/;

const stepSchema = z.object({
  id: z.string().trim().regex(ID_PATTERN, "step id: letters, numbers or _ only"),
  title: z.string().trim().min(1).max(300),
  doneDefinition: z.string().trim().min(1).max(600).optional(),
  typicalDays: z.number().int().min(1).max(30).optional(),
  description: z.string().trim().max(2000).optional().nullable(),
  // WS-B2: what the client must send for this step (see the top of this file).
  needsClientInput: z.boolean().optional(),
  clientLabel: z.string().trim().max(80).optional().nullable(),
  clientAsk: z.string().trim().max(300).optional().nullable(),
  inputDueDays: z.number().int().min(1).max(10).optional().nullable(),
  // Round 5 (P4): "the client provides it (no expert work)": the step closes when the client sends it.
  clientProvides: z.boolean().optional(),
});

const phaseSchema = z.object({
  id: z.string().trim().regex(ID_PATTERN, "phase id: letters, numbers or _ only"),
  name: z.string().trim().min(1).max(160),
  order: z.number().int().min(1).max(100).optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  steps: z.array(stepSchema).min(1).max(60),
});

export const sopInputSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    phases: z.array(phaseSchema).min(1).max(12),
    keywords: z.array(z.string().trim().min(1).max(60)).max(80).optional().default([]),
    active: z.boolean().optional().default(true),
  })
  .superRefine((value, ctx) => {
    const phaseIds = new Set();
    const stepIds = new Set();
    value.phases.forEach((phase, pIndex) => {
      if (phaseIds.has(phase.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phases", pIndex, "id"], message: `duplicate phase id ${phase.id}` });
      }
      phaseIds.add(phase.id);
      phase.steps.forEach((step, sIndex) => {
        if (stepIds.has(step.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["phases", pIndex, "steps", sIndex, "id"],
            message: `duplicate step id ${step.id}`,
          });
        }
        stepIds.add(step.id);
        // WS-B2: these words go to the client, so they must pass the same safety check as every message.
        for (const field of ["clientLabel", "clientAsk"]) {
          // Checked alone and as it is sent ("please share <words> by Wednesday").
          const words = step[field];
          if (words && !(checkOutgoing(words, { role: "CLIENT" }).ok && checkOutgoing(`Please share ${words} by Wednesday.`, { role: "CLIENT" }).ok)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["phases", pIndex, "steps", sIndex, field],
              message: "talks about money, prices, payments or passwords: the AI never asks the client for that",
            });
          }
        }
      });
    });
  });

// ---------------------------------------------------------------------------------------------
// Plain-words defaults for "done means..." and typical working days, by step title
// ---------------------------------------------------------------------------------------------

// Order matters: the first matching rule wins.
const STEP_RULES = [
  { test: /homepage|home page/, done: "Homepage shared as a link and matches the agreed style", days: 3 },
  { test: /present .*(50%|half)|50% milestone|half.?way/, done: "Half-way work shared as a link so the client can check it", days: 1 },
  {
    test: /present .*(100%|final|fully|complete)|final approval|obtain final approval/,
    done: "Finished work shared as a link and sent to the client for final approval",
    days: 1,
  },
  {
    test: /\bdeliver\b|handover|hand over|\bclose\b|closure/,
    done: "All final files and access are handed over and the client confirms they have them",
    days: 1,
  },
  {
    test: /credential|access|login|api key/,
    done: "All needed access is received and the expert has checked that it works",
    days: 1,
  },
  {
    test: /review client proposal|requirement|scope|define|finali[sz]e|decide|lock|brief|roadmap|plan\b|strategy|sitemap|calendar/,
    done: "A short written plan is shared in the chat and the client agrees with it",
    days: 2,
  },
  { test: /research|analy[sz]e|audit|competitor|trend/, done: "Findings shared as a doc or sheet link with clear points", days: 2 },
  {
    test: /\btest|qa\b|quality|uat|check/,
    done: "Testing is done and a short list of what was checked and fixed is shared",
    days: 2,
  },
  { test: /\bfix|bug|revision|error|glitch/, done: "Every reported issue is fixed and the updated work is shared as a link", days: 2 },
  {
    test: /deploy|go live|live production|make .*live|launch|publish|submit/,
    done: "It is live and the link opens for everyone",
    days: 1,
  },
  {
    test: /report|summary|insight/,
    done: "Report shared as a link with the main results explained in simple words",
    days: 2,
  },
  {
    test: /set ?up|configure|install/,
    done: "Work shared as a link or screenshot that shows this part is set up and working",
    days: 2,
  },
  { test: /schedul/, done: "Posts are scheduled and a calendar link or screenshot is shared", days: 1 },
  { test: /monitor|track|optimi[sz]e|maintain/, done: "A short update is shared with what was checked and what was improved", days: 2 },
  {
    test: /caption|copy|content|article|script|write|draft|blog/,
    done: "Written content shared as a doc link, ready for the client to read",
    days: 2,
  },
  {
    test: /design|graphic|creative|logo|mockup|wireframe|moodboard|ui\b|ux\b|visual/,
    done: "Design shared as a link (Figma, Canva or image) that opens without a login",
    days: 3,
  },
  {
    test: /develop|build|implement|integrat|setup|set up|configure|create|model|generate|onboard|setting/,
    done: "Work shared as a link that opens and shows this part working",
    days: 3,
  },
];

const normalizeTitle = (title) => String(title || "").toLowerCase().replace(/[_-]/g, " ");

export const defaultDoneDefinition = (title) => {
  const t = normalizeTitle(title);
  const rule = STEP_RULES.find((item) => item.test.test(t));
  if (rule) return rule.done;
  const clean = String(title || "This step").trim().replace(/\.$/, "");
  return `"${clean}" is finished and shared as a link the client can open`;
};

export const defaultTypicalDays = (title) => {
  const t = normalizeTitle(title);
  const rule = STEP_RULES.find((item) => item.test.test(t));
  return rule ? rule.days : 2;
};

// Some template titles carry money words ("Finalize budget allocation and KPIs") or read like a request
// for secrets ("Request API keys"). Task titles are sent to the expert and the client, and the outgoing
// guard (guard.js) blocks those words, so we use wording that keeps the meaning and passes the guard.
const passesGuard = (text) => ["FREELANCER", "CLIENT"].every((role) => checkOutgoing(text, { role }).ok);

// Used only when a title would be stopped by the guard (other titles keep their exact words).
const GUARD_SAFE_WORDING = [
  [/\bapi\s+(?:keys?|tokens?)\b/gi, "API access details"],
  [/\b(?:secret|access|private)\s+(?:keys?|tokens?)\b/gi, "access details"],
  [/\bpayments?\b(?=\s*(?:,|;|\.|$|\band\b|\bor\b|&))/gi, "payment gateway"],
  [/\bcredentials\b/gi, "access details"],
  [/\b(?:login|log-in|sign[-\s]?in)\s+(?:details|credentials|info)\b/gi, "access details"],
];

export const cleanStepTitle = (title) => {
  // Round 7 (S2): a status word stuck on the end of a title ("... In progress") is no part of the step.
  const text = cleanPlanItemName(
    String(title || "")
      .replace(/\bbudget allocation\b/gi, "campaign split")
      .replace(/\bcampaign budget\b/gi, "campaign size")
      .replace(/\bbudgets?\b/gi, "plan")
      .replace(/\bpayouts?\b/gi, "plan")
      .replace(/\s{2,}/g, " ")
      .trim()
  );
  if (!text || passesGuard(text)) return text;
  const reworded = GUARD_SAFE_WORDING.reduce((value, [pattern, words]) => value.replace(pattern, words), text)
    .replace(/\s{2,}/g, " ")
    .trim();
  return passesGuard(reworded) ? reworded : text;
};

// ---------------------------------------------------------------------------------------------
// Default library (from SOP_TEMPLATES, keyed by the spec service names)
// ---------------------------------------------------------------------------------------------

// templateKey -> library serviceKey, display name, matching keywords, sopComplete service_key for checklists.
export const DEFAULT_SOP_CATALOG = Object.freeze([
  {
    templateKey: "WEBSITE",
    serviceKey: "website",
    name: "Website",
    sopCompleteKey: "website_development",
    keywords: [
      "website", "web development", "web dev", "web_development", "web_dev", "website_uiux", "website ui ux",
      "web design", "landing page", "wordpress", "shopify", "ecommerce website", "e-commerce website", "webflow",
    ],
  },
  {
    templateKey: "SOCIAL_MEDIA_MANAGEMENT",
    serviceKey: "social_media",
    name: "Social media",
    sopCompleteKey: "social_media_management",
    keywords: [
      "social media", "social_media", "social media marketing", "social media management", "social_media_marketing_organic",
      "smm", "smo", "instagram", "facebook page", "linkedin page", "content calendar",
    ],
  },
  {
    templateKey: "SEO",
    serviceKey: "seo",
    name: "SEO",
    sopCompleteKey: "seo",
    keywords: ["seo", "search engine", "search engine optimisation", "search engine optimization", "gmb", "google business", "local seo"],
  },
  {
    templateKey: "PERFORMANCE_MARKETING",
    serviceKey: "paid_ads",
    name: "Paid ads",
    sopCompleteKey: "performance_marketing",
    keywords: [
      "paid ads", "paid_ads", "paid advertising", "paid_advertising_performance", "paid_advertising_performance_marketing",
      "performance marketing", "ppc", "google ads", "meta ads", "facebook ads", "instagram ads", "media buying",
    ],
  },
  {
    templateKey: "APP",
    serviceKey: "app_development",
    name: "App development",
    sopCompleteKey: "app_development",
    keywords: ["app development", "app_development", "mobile app", "mobile_app_development", "android app", "ios app", "flutter", "react native"],
  },
  {
    templateKey: "SOFTWARE",
    serviceKey: "software_development",
    name: "Software development",
    sopCompleteKey: "software_development",
    keywords: ["software", "software_development", "saas", "web app", "custom software", "platform"],
  },
  {
    templateKey: "LEAD_GENERATION",
    serviceKey: "lead_generation",
    name: "Lead generation",
    sopCompleteKey: "lead_generation",
    keywords: ["lead generation", "lead_generation", "lead gen", "leads"],
  },
  {
    templateKey: "CREATIVE_DESIGN",
    serviceKey: "creative_design",
    name: "Creative and design",
    sopCompleteKey: "creative_and_design",
    keywords: ["creative", "creative_design", "graphic design", "design", "poster", "banner", "brochure"],
  },
  {
    templateKey: "BRANDING_KIT",
    serviceKey: "branding",
    name: "Branding",
    sopCompleteKey: "branding",
    keywords: ["branding", "brand kit", "branding kit", "brand identity", "logo", "naming"],
  },
  {
    templateKey: "VIDEO_SERVICE",
    serviceKey: "video_services",
    name: "Video",
    sopCompleteKey: "video_service",
    keywords: ["video", "video_services", "video editing", "video production", "reel", "reels", "youtube editing"],
  },
  {
    templateKey: "AI_VIDEO_GENERATION",
    serviceKey: "ai_video_generation",
    name: "AI video",
    sopCompleteKey: null,
    keywords: ["ai video", "ai_video", "ai_video_generation", "video generation", "avatar video", "ai generated video"],
  },
  {
    templateKey: "CGI_3D_VFX",
    serviceKey: "cgi_3d_vfx",
    name: "3D, CGI and VFX",
    sopCompleteKey: "cgi_video_services",
    keywords: ["3d", "3d modeling", "cgi", "vfx", "cgi video", "3d animation"],
  },
  {
    templateKey: "WRITING_CONTENT",
    serviceKey: "writing_content",
    name: "Writing and content",
    sopCompleteKey: "writing_and_content",
    keywords: ["writing", "writing_content", "content writing", "copywriting", "blog", "blogs", "articles"],
  },
  {
    templateKey: "CUSTOMER_SUPPORT",
    serviceKey: "customer_support",
    name: "Customer support",
    sopCompleteKey: "customer_support",
    keywords: ["customer support", "customer_support", "customer service", "helpdesk", "support team"],
  },
  {
    templateKey: "INFLUENCER_MARKETING",
    serviceKey: "influencer_marketing",
    name: "Influencer marketing",
    sopCompleteKey: "influencer_marketing",
    keywords: ["influencer", "influencers", "influencer marketing", "influencer_marketing"],
  },
  {
    templateKey: "UGC_MARKETING",
    serviceKey: "ugc_marketing",
    name: "UGC marketing",
    sopCompleteKey: "ugc_marketing",
    keywords: ["ugc", "ugc_marketing", "user generated content"],
  },
  {
    templateKey: "CRM_ERP",
    serviceKey: "crm_erp",
    name: "CRM and ERP",
    sopCompleteKey: "crm_erp",
    keywords: ["crm", "erp", "crm_erp", "crm_erp_integrated_solutions"],
  },
  {
    templateKey: "AI_AUTOMATION",
    serviceKey: "ai_automation",
    name: "AI automation",
    sopCompleteKey: "ai_automation",
    keywords: ["automation", "ai automation", "ai_automation", "ai agent", "zapier", "n8n", "workflow automation"],
  },
  {
    templateKey: "WHATSAPP_CHATBOT",
    serviceKey: "whatsapp_chatbot",
    name: "WhatsApp chatbot",
    sopCompleteKey: "whatsapp_chatbot",
    keywords: ["whatsapp chatbot", "whatsapp_chatbot", "whatsapp bot", "chatbot"],
  },
  {
    templateKey: "AI_VOICE_AGENT",
    serviceKey: "voice_agent",
    name: "AI voice agent",
    sopCompleteKey: "ai_voice_agent",
    keywords: ["voice agent", "voice_agent", "ai voice agent", "ai calling", "voice bot", "call automation"],
  },
]);

// ---------------------------------------------------------------------------------------------
// WS-B2: what the client must send for a step
// ---------------------------------------------------------------------------------------------

const CLIENT_FIELDS = ["needsClientInput", "clientLabel", "clientAsk", "inputDueDays", "clientProvides"];
const cleanWords = (value) => (typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim() : null);

// "<stepId>|<title>" of every built-in step with hand-written client words, so a library SOP seeded
// before these fields existed still gets them (only for the same step id with the same title).
const SEED_BY_STEP = (() => {
  const map = new Map();
  for (const [templateKey, template] of Object.entries(SOP_TEMPLATES)) {
    for (const task of template.tasks || []) {
      const seed = clientInputSeedFor(templateKey, task.id);
      if (seed) map.set(`${task.id}|${normalizeTitle(cleanStepTitle(task.title))}`, seed);
    }
  }
  return map;
})();

/**
 * The client fields of one step: its own values when it has them, else the built-in words of the same
 * built-in step, else from its title ("Collect…", "Request…", "Gather…" steps need the client).
 * Round 5 (P4): clientProvides = the client provides it and there is no expert work in the step (a
 * "collection" step: it closes when the client sends it). Only for a step that needs the client: its own
 * value, else true for a built-in input step or a collection title ("Get … from the client").
 * → { needsClientInput, clientLabel, clientAsk, inputDueDays, clientProvides }
 */
export const stepClientFields = (step) => {
  const title = String(step?.title || "");
  const seed = SEED_BY_STEP.get(`${step?.id ?? ""}|${normalizeTitle(cleanStepTitle(title))}`) || null;
  const needsClientInput = typeof step?.needsClientInput === "boolean" ? step.needsClientInput : seed ? true : defaultNeedsClientInput(title);
  const days = Number(step?.inputDueDays);
  const clientProvides = needsClientInput && (typeof step?.clientProvides === "boolean" ? step.clientProvides : seed ? true : defaultClientProvides(title));
  return {
    needsClientInput,
    clientLabel: cleanWords(step?.clientLabel) || seed?.label || (needsClientInput ? clientLabelFromTitle(title) || null : null),
    clientAsk: cleanWords(step?.clientAsk) || seed?.ask || (needsClientInput ? clientAskFromTitle(title) || null : null),
    inputDueDays: Number.isInteger(days) && days >= 1 && days <= 10 ? days : DEFAULT_INPUT_DUE_DAYS,
    clientProvides,
  };
};

/** Only the client fields a step really has (no empty ones). */
const ownClientFields = (source) =>
  Object.fromEntries(
    CLIENT_FIELDS.filter((key) => source && typeof source === "object" && source[key] !== undefined && source[key] !== null && source[key] !== "").map((key) => [
      key,
      source[key],
    ]),
  );

/** The seed's client fields for a built-in step: hand-written for the steps that need the client. */
const seedClientFields = (templateKey, stepId) => {
  const seed = clientInputSeedFor(templateKey, stepId);
  return seed
    ? { needsClientInput: true, clientLabel: seed.label, clientAsk: seed.ask, inputDueDays: DEFAULT_INPUT_DUE_DAYS, clientProvides: true } // round 5: built-in input steps are collection steps
    : { needsClientInput: false };
};

/** A stored SOP row with every step's client fields filled in (what the admin editor shows). */
const withClientFields = (row) =>
  row && Array.isArray(row.phases)
    ? {
        ...row,
        phases: row.phases.map((phase) =>
          phase && Array.isArray(phase.steps)
            ? { ...phase, steps: phase.steps.map((step) => (step && typeof step === "object" ? { ...step, ...stepClientFields(step) } : step)) }
            : phase,
        ),
      }
    : row;

/** Converts a template ({ phases:[{id,name}], tasks:[{id,title,phase}] }) into library phases. */
const templateToPhases = (template, checklists = [], templateKey = null) =>
  (template?.phases || []).map((phase, index) => {
    const phaseId = String(phase.id);
    const steps = (template.tasks || [])
      .filter((task) => String(task.phase) === phaseId)
      .map((task) => {
        const title = cleanStepTitle(task.title);
        return {
          id: String(task.id),
          title,
          doneDefinition: defaultDoneDefinition(title),
          typicalDays: defaultTypicalDays(title),
          ...seedClientFields(templateKey, task.id),
        };
      });
    const checklist = Array.isArray(checklists[index]) ? checklists[index] : undefined;
    return {
      id: phaseId,
      name: String(phase.name || `Phase ${index + 1}`),
      order: index + 1,
      ...(checklist && checklist.length ? { checklist } : {}),
      steps,
    };
  });

/** Pure: the default SOP definitions (what seedDefaults writes). */
export const getDefaultSops = () => {
  const sopComplete = loadSopComplete();
  return DEFAULT_SOP_CATALOG.filter((entry) => SOP_TEMPLATES[entry.templateKey]).map((entry) => {
    const rich = entry.sopCompleteKey ? sopComplete.find((sop) => sop.service_key === entry.sopCompleteKey) : null;
    const checklists = Array.isArray(rich?.stages)
      ? rich.stages.map((stage) => (Array.isArray(stage.steps) ? stage.steps.map((s) => cleanStepTitle(s)).filter(Boolean) : []))
      : [];
    const definition = {
      serviceKey: entry.serviceKey,
      name: entry.name,
      keywords: [...new Set([entry.serviceKey, ...entry.keywords])],
      active: true,
      phases: templateToPhases(SOP_TEMPLATES[entry.templateKey], checklists, entry.templateKey),
    };
    sopInputSchema.parse(definition); // defaults must always be valid
    return definition;
  });
};

/** Which SOP_TEMPLATES entry an object is (identity), e.g. the result of getSopFromTitle. */
const templateKeyOf = (template) => Object.keys(SOP_TEMPLATES).find((key) => SOP_TEMPLATES[key] === template) || null;
const serviceKeyForTemplate = (templateKey) =>
  DEFAULT_SOP_CATALOG.find((entry) => entry.templateKey === templateKey)?.serviceKey || (templateKey ? templateKey.toLowerCase() : null);

// Every step id used by a built-in template, to detect a library SOP that is really another service.
const TEMPLATE_STEP_IDS = (() => {
  const map = new Map();
  for (const [key, template] of Object.entries(SOP_TEMPLATES)) {
    for (const task of template.tasks || []) map.set(String(task.id), key);
  }
  return map;
})();

// ---------------------------------------------------------------------------------------------
// Matching a project to a library SOP
// ---------------------------------------------------------------------------------------------

const normalizeText = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[_\-/]+/g, " ")
    .replace(/[^a-z0-9+&.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const containsWord = (text, keyword) => {
  if (!text || !keyword) return false;
  return new RegExp(`(^|\\s)${escapeRegex(keyword)}(?=\\s|$)`).test(text);
};

/**
 * Pure: pick the best active SOP for a project. Precedence: exact serviceKey (or a keyword equal to
 * it), then the longest keyword found in serviceKey, then serviceType, then title. Ties keep list order.
 */
export const matchSop = (project, sops) => {
  const active = (Array.isArray(sops) ? sops : []).filter((sop) => sop && sop.active !== false);
  if (!active.length) return null;
  const serviceKey = normalizeText(project?.serviceKey);
  if (serviceKey) {
    const exact = active.find(
      (sop) =>
        normalizeText(sop.serviceKey) === serviceKey ||
        (Array.isArray(sop.keywords) && sop.keywords.some((keyword) => normalizeText(keyword) === serviceKey)),
    );
    if (exact) return exact;
  }
  for (const field of [project?.serviceKey, project?.serviceType, project?.title]) {
    const text = normalizeText(field);
    if (!text) continue;
    let best = null;
    let bestLength = 0;
    for (const sop of active) {
      const words = [sop.serviceKey, ...(Array.isArray(sop.keywords) ? sop.keywords : [])].map(normalizeText).filter(Boolean);
      for (const word of words) {
        if (word.length > bestLength && containsWord(text, word)) {
          best = sop;
          bestLength = word.length;
        }
      }
    }
    if (best) return best;
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// Resolving the SOP for one project (pure core + DB wrapper)
// ---------------------------------------------------------------------------------------------

const parseCustomSop = (value) => {
  let sop = value;
  if (typeof sop === "string") {
    try {
      sop = JSON.parse(sop);
    } catch {
      return null;
    }
  }
  if (!sop || typeof sop !== "object") return null;
  if (!Array.isArray(sop.phases) || !Array.isArray(sop.tasks) || sop.tasks.length === 0) return null;
  return sop;
};

const libraryPhases = (sop) => (Array.isArray(sop?.phases) ? sop.phases : []);

/** Map "<phaseId>-<stepId>" -> { phase, step } for a library SOP. */
const indexLibrary = (sop) => {
  const map = new Map();
  for (const phase of libraryPhases(sop)) {
    for (const step of Array.isArray(phase?.steps) ? phase.steps : []) {
      map.set(`${phase.id}-${step.id}`, { phase, step });
    }
  }
  return map;
};

const isOtherTemplate = (sop, templateKey) => {
  for (const phase of libraryPhases(sop)) {
    for (const step of phase?.steps || []) {
      const owner = TEMPLATE_STEP_IDS.get(String(step.id));
      if (owner && owner !== templateKey) return true;
    }
  }
  return false;
};

const sameTitle = (a, b) => normalizeText(cleanStepTitle(a)) === normalizeText(cleanStepTitle(b));

const toStep = (task, phaseId, rawEnrich, { keepTitle }) => {
  const baseTitle = cleanStepTitle(task.title || "");
  // A PM-approved customSop keeps its own titles; library details are only used for the same step text.
  const enrich = keepTitle && rawEnrich && !sameTitle(rawEnrich.title, task.title) ? null : rawEnrich;
  const title = !keepTitle && enrich?.title ? cleanStepTitle(enrich.title) : baseTitle || cleanStepTitle(enrich?.title || "Task");
  return {
    sopTaskKey: `${phaseId}-${task.id}`,
    sopTaskId: String(task.id),
    title,
    doneDefinition: enrich?.doneDefinition || defaultDoneDefinition(title),
    typicalDays: Number.isInteger(enrich?.typicalDays) && enrich.typicalDays > 0 ? enrich.typicalDays : defaultTypicalDays(title),
    description: enrich?.description || null,
    // WS-B2: the project's own step words first, then the library's, then the built-in ones.
    ...stepClientFields({ id: task.id, title, ...ownClientFields(enrich), ...ownClientFields(task) }),
  };
};

/**
 * Builds the resolved phases from a key-carrying SOP ({ phases:[{id,name}], tasks:[{id,title,phase}] }).
 * Task keys ALWAYS come from `base`. `library` only enriches (title, doneDefinition, typicalDays).
 *   mode "key":      enrich a step when the library has the same "<phaseId>-<stepId>"
 *   mode "position": enrich by phase order and step order (library written with its own ids)
 *   keepTitle:       keep the base title (used for a PM-approved customSop)
 */
const buildResolvedPhases = (base, library, { mode, keepTitle = false }) => {
  const index = library ? indexLibrary(library) : new Map();
  const libPhases = libraryPhases(library)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return base.phases.map((phase, pIndex) => {
    const phaseId = String(phase.id);
    const tasks = base.tasks.filter((task) => String(task.phase) === phaseId);
    const libPhase =
      mode === "key" ? libPhases.find((item) => String(item.id) === phaseId) : mode === "position" ? libPhases[pIndex] : null;
    const steps = tasks.map((task, sIndex) => {
      let enrich = null;
      if (mode === "key") enrich = index.get(`${phaseId}-${task.id}`)?.step || null;
      else if (mode === "position") enrich = libPhase?.steps?.[sIndex] || null;
      return toStep(task, phaseId, enrich, { keepTitle });
    });
    // Round 7 (S2): nor a status word ("Creative Brief & Planning In progress" → "Creative Brief & Planning").
    const name = cleanPlanItemName(
      String((!keepTitle && libPhase?.name) || phase.name || `Phase ${pIndex + 1}`)
        .replace(/\s*\(\s*Phase-\d+\s*\)/i, "")
        .trim()
    ) || `Phase ${pIndex + 1}`;
    return {
      sopPhaseId: phaseId,
      name,
      order: pIndex + 1,
      ...(Array.isArray(libPhase?.checklist) && libPhase.checklist.length ? { checklist: libPhase.checklist } : {}),
      steps,
    };
  });
};

/**
 * Pure core of resolveForProject. `sops` = the library rows to consider (active ones are used).
 *
 * WHY task keys come from getSopFromTitle when the project has no customSop: the existing payment and
 * verification code (project-payment-plan.js getProjectPhaseCompletionSummary, the PM task approval
 * screens) reads `project.customSop` and, when it is empty, `getSopFromTitle(project.title)`, and stores
 * verified work in Project.verifiedTasks as `${task.phase}-${task.id}`. If the AI PM used other keys,
 * confirming a phase here would tick nothing (or the wrong boxes) in the existing payment flow. So the
 * library SOP only improves wording, "done means..." and typical days; it never invents keys.
 */
export const resolveSop = (project, sops = []) => {
  const library = matchSop(project, sops);
  const custom = parseCustomSop(project?.customSop);
  const notes = [];

  if (custom) {
    return {
      source: "custom_sop",
      serviceKey: library?.serviceKey || serviceKeyForTemplate(templateKeyOf(getSopFromTitle(project?.title || ""))),
      phases: buildResolvedPhases(custom, library, { mode: "key", keepTitle: true }),
      notes,
    };
  }

  const template = getSopFromTitle(project?.title || "");
  const templateKey = templateKeyOf(template);
  const templateServiceKey = serviceKeyForTemplate(templateKey);

  if (!library) {
    return {
      source: "template",
      serviceKey: templateServiceKey,
      phases: buildResolvedPhases(template, null, { mode: "none" }),
      notes,
    };
  }

  const index = indexLibrary(library);
  const keyMatches = (template.tasks || []).filter((task) => index.has(`${task.phase}-${task.id}`)).length;
  if (keyMatches > 0) {
    return {
      source: `sop_library:${library.serviceKey}`,
      serviceKey: library.serviceKey,
      phases: buildResolvedPhases(template, library, { mode: "key" }),
      notes,
    };
  }
  if (isOtherTemplate(library, templateKey)) {
    // The library says this project is another service than the payment system thinks (title-based).
    // Keep the payment system's steps so keys stay correct, and tell the human PM.
    notes.push(
      `Service "${library.serviceKey}" matched, but the payment checklist for this project uses the ` +
        `"${templateServiceKey}" steps (from the project title). Used those steps; set a custom SOP on the project to change it.`,
    );
    return {
      source: "template",
      serviceKey: library.serviceKey,
      phases: buildResolvedPhases(template, null, { mode: "none" }),
      notes,
    };
  }
  return {
    source: `sop_library:${library.serviceKey}`,
    serviceKey: library.serviceKey,
    phases: buildResolvedPhases(template, library, { mode: "position" }),
    notes,
  };
};

// ---------------------------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------------------------

const validationError = (message, details) => {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = "AIPM_INVALID_SOP";
  if (details) error.details = details;
  return error;
};

/** Fills defaults so every stored step has doneDefinition and typicalDays, and phases have order. */
export const normalizeSopInput = (input) => {
  const parsed = sopInputSchema.safeParse(input);
  if (!parsed.success) {
    throw validationError(
      `Invalid SOP: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
      parsed.error.issues,
    );
  }
  const value = parsed.data;
  return {
    name: value.name,
    active: value.active,
    keywords: [...new Set(value.keywords.map((keyword) => keyword.toLowerCase()))],
    phases: value.phases.map((phase, index) => ({
      id: phase.id,
      name: phase.name,
      order: phase.order ?? index + 1,
      ...(phase.checklist && phase.checklist.length ? { checklist: phase.checklist } : {}),
      steps: phase.steps.map((step) => ({
        id: step.id,
        title: step.title,
        doneDefinition: step.doneDefinition || defaultDoneDefinition(step.title),
        typicalDays: step.typicalDays ?? defaultTypicalDays(step.title),
        ...(step.description ? { description: step.description } : {}),
        ...ownClientFields(step), // WS-B2: only what the admin set; missing ones come from the title
      })),
    })),
  };
};

const assertServiceKey = (serviceKey) => {
  const key = String(serviceKey || "").trim();
  if (!SERVICE_KEY_PATTERN.test(key)) throw validationError("serviceKey must be 2-60 lowercase letters, numbers or _");
  return key;
};

export const createSopLibrary = ({ prisma, logger = console } = {}) => {
  // WS-B2: every step shows its client fields (the stored ones, else from the title); nothing is written.
  const list = async () => ((await prisma.aiPmSop.findMany({ orderBy: { serviceKey: "asc" } })) || []).map(withClientFields);

  const get = async (serviceKey) => {
    const key = String(serviceKey || "").trim();
    if (!key) return null;
    return withClientFields((await prisma.aiPmSop.findUnique({ where: { serviceKey: key } })) || null);
  };

  const upsert = async (serviceKey, input = {}, { userId = null } = {}) => {
    const key = assertServiceKey(serviceKey);
    const data = normalizeSopInput(input);
    return prisma.aiPmSop.upsert({
      where: { serviceKey: key },
      create: { serviceKey: key, ...data, updatedById: userId || null },
      update: { ...data, updatedById: userId || null },
    });
  };

  const remove = async (serviceKey) => {
    const key = String(serviceKey || "").trim();
    if (!key) return { deleted: 0 };
    const result = await prisma.aiPmSop.deleteMany({ where: { serviceKey: key } });
    return { deleted: result?.count ?? 0 };
  };

  const seedDefaults = async ({ overwrite = false } = {}) => {
    const summary = { created: [], updated: [], skipped: [] };
    for (const definition of getDefaultSops()) {
      const { serviceKey, ...data } = definition;
      const existing = await prisma.aiPmSop.findUnique({ where: { serviceKey } });
      if (existing && !overwrite) {
        summary.skipped.push(serviceKey);
        continue;
      }
      await prisma.aiPmSop.upsert({
        where: { serviceKey },
        create: { serviceKey, ...data },
        update: data,
      });
      (existing ? summary.updated : summary.created).push(serviceKey);
    }
    return summary;
  };

  const resolveForProject = async (project) => {
    let sops = [];
    try {
      sops = (await prisma.aiPmSop.findMany({ where: { active: true } })) || [];
    } catch (error) {
      logger?.warn?.("[ai-pm] SOP library unavailable, using templates:", error?.message || error);
      sops = [];
    }
    return resolveSop(
      {
        id: project?.id,
        title: project?.title,
        serviceKey: project?.serviceKey,
        serviceType: project?.serviceType,
        customSop: project?.customSop,
      },
      sops,
    );
  };

  return { list, get, upsert, remove, seedDefaults, resolveForProject };
};
