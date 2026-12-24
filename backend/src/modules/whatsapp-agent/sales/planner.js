// Part B (AI brain): step 2b. The AI chooses and words the next question or recommendation for this
// lead (their business, what they already said, their language). COVERAGE is direction, not a script.
//
//   const { next } = createPlanner({ llm, logger, model });
//   await next({ lead, brief, language: "en", minQuestions: 2, maxQuestions: 5 })
//   → { done: true } | { done: false, kind: "question"|"recommendation", topic, text, options: [{ title }], items?, by, checked }
//
// Never asks a topic in brief.asked / brief.topics, never a FORBIDDEN topic, never more than maxQuestions.
// The AI text passes the checker (rules; the judge too when a judge-enabled checker is passed in);
// otherwise the fixed QUESTION_BANK[topic][language] is used. Works without an LLM. Never throws.

import { COVERAGE, FORBIDDEN_TOPICS, MAX_QUESTIONS, MIN_QUESTIONS, TOPIC_HINTS } from "./constants.js";
import { LABELS, MUST_HAVES, QUESTION_BANK, bankQuestion, businessName, label, serviceName } from "./answers.js";
import { createReplyChecker, ruleProblems } from "./checker.js";
import { normalizeLanguage } from "./language.js";
import { askJsonWithin, clampText, isNotSure } from "./validate.js";

export { QUESTION_BANK };

/** Topics that must be known before step 2b is done (enough to pick the price row and the inspiration). */
export const ESSENTIAL_TOPICS = Object.freeze({
  website: ["goal", "must_haves", "look"],
  store: ["products", "product_count", "look"],
  app: ["app_purpose", "platforms"],
  social: ["social_platforms", "tone"],
  seo: ["website_url", "area"],
  ads: ["promote", "area", "ads_goal"],
  logo: ["business_name", "feel"],
  fix: ["website_url", "problem"],
  chatbot: ["bot_purpose", "bot_channel"],
  ai_automation: ["automate_what"],
  creative_design: ["creative_what", "creative_count"],
  software: ["software_purpose", "software_users"],
  lead_generation: ["lead_target", "area"],
  video: ["video_type", "video_use"],
  cgi_video: ["video_type", "video_use"],
  modeling_3d: ["model_what", "model_use"],
  influencer: ["promote", "social_platforms"],
  ugc: ["promote", "video_count"],
  writing: ["writing_what", "writing_count"],
  customer_support: ["support_channel", "support_volume"],
  crm_erp: ["crm_purpose", "crm_users"],
  voice_agent: ["voice_purpose", "voice_language"],
  other: ["need"],
});

/** Topics the brief already answers without asking (a link, a business name, a city, ...). */
export const knownTopics = (brief = {}) => {
  const known = new Set([...(Array.isArray(brief.asked) ? brief.asked : []), ...Object.keys(brief.topics || {})]);
  const primary = (brief.services || [])[0] || "other";
  if (brief.websiteUrl) known.add("website_url");
  if (brief.businessName) known.add("business_name");
  if (brief.city) known.add("area");
  if (brief.serviceText) known.add("need");
  if (primary === "store" && (brief.businessText || (brief.business && brief.business !== "other"))) known.add("products");
  if (brief.recommendation && brief.recommendation.accepted !== null && brief.recommendation.accepted !== undefined) known.add("must_haves");
  return known;
};

const unsureTopics = (brief = {}) =>
  Object.entries(brief.topics || {})
    .filter(([, v]) => v && (v.unsure === true || v.a === null || v.a === undefined || isNotSure(v.a)))
    .map(([k]) => k);

const businessWord = (brief, language) => brief.businessText || (brief.business ? businessName(brief.business, language) : businessName("other", language));

const toOptions = (list) => list.map((title) => ({ title }));

/** Fixed question-bank entry for a topic, filled for this lead. */
const fallbackFor = (topic, brief, language) => {
  const lang = normalizeLanguage(language);
  const business = businessWord(brief, lang);
  const mustHaves = MUST_HAVES[brief.business] || MUST_HAVES.other;
  const items = (mustHaves[lang] || mustHaves.en).core;
  const entry = bankQuestion(topic, lang, { business, items }) || bankQuestion("need", lang, {});
  const out = { done: false, kind: entry.kind, topic: QUESTION_BANK[topic] ? topic : "need", text: entry.text, options: toOptions(entry.options), by: "fallback", checked: "fixed" };
  if (entry.kind === "recommendation") out.items = items.map((i) => i.replace(/^(?:a|an)\s+/i, ""));
  return out;
};

const cleanOptions = (raw, language) => {
  const list = (Array.isArray(raw) ? raw : [])
    .map((o) => (typeof o === "string" ? o : o?.title ?? o?.label ?? ""))
    .map((s) => String(s).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const seen = new Set();
  const unique = list.filter((s) => (seen.has(s.toLowerCase()) ? false : seen.add(s.toLowerCase())));
  const safe = unique.filter((s) => ruleProblems(s, { language, ai: false, label: true }).length === 0);
  if (safe.length >= 2 && safe.length <= 3 && safe.every((s) => s.length <= 20)) return safe;
  const rows = safe.filter((s) => s.length <= 24).slice(0, 10);
  return rows.length >= 2 ? rows : [];
};

const PLANNER_SYSTEM = [
  "You are Catalance's WhatsApp sales assistant (Catalance: businesses hire experts for websites, stores, apps, marketing and design).",
  "Choose the ONE next thing to ask this lead, or one recommendation to confirm, so we understand the project well enough to pick the right plan and examples.",
  "Rules:",
  "- Ask only about one topic from REMAINING (prefer MUST_COVER). Never about budget, the price they can pay, timeline/deadline, or technology/platform/framework choices. Never ask anything in KNOWN.",
  "- One short question: one or two lines, max 200 characters, plain friendly words, no jargon, exactly one question mark.",
  "- Write in LANGUAGE: en = simple English; hi = Hindi in Devanagari script; hinglish = Hindi in Roman letters (simple English words are fine).",
  "- Use their business and what they said. Give 2 or 3 tap options of max 20 characters (or up to 10 options of max 24 characters for a list).",
  '- When the lead seems unsure (UNSURE), or for must_haves, recommend instead of asking: name the 2-3 most useful parts for their business and ask if you should include them, e.g. "For a cafe, the most useful parts are a menu, WhatsApp orders and Google Maps. Shall I include these?" with options like "Yes, add these" and "Something else". Put the parts in items.',
  "- Never promise prices, dates or results.",
  'Return {"done": false, "kind": "question"|"recommendation", "topic": "<one REMAINING topic>", "text": "...", "options": ["..."], "items": ["..."]}, or {"done": true} if enough is known (only allowed when questionsAsked >= min).',
].join("\n");

export const createPlanner = ({ llm = null, logger = console, model = null, checker = null, timeoutMs = 6000 } = {}) => {
  const log = logger || console;
  const guardChecker = checker || createReplyChecker({ llm: null, settings: null, logger: log, judge: false });

  const next = async ({ lead = null, brief = null, language = null, minQuestions = MIN_QUESTIONS, maxQuestions = MAX_QUESTIONS } = {}) => {
    const b = brief || lead?.brief || {};
    const lang = normalizeLanguage(language || lead?.language || "en");
    try {
      const primary = (b.services || [])[0] || "other";
      const coverage = (COVERAGE[primary] || COVERAGE.other).filter((t) => !FORBIDDEN_TOPICS.includes(t));
      const known = knownTopics(b);
      const asked = Math.max(Number(b.questionCount) || 0, 0);
      const min = Math.max(0, Number(minQuestions) || 0);
      const max = Math.max(min, Number(maxQuestions) || MAX_QUESTIONS);
      if (asked >= max) return { done: true };
      const remaining = coverage.filter((t) => !known.has(t));
      if (!remaining.length) return { done: true };
      const essential = (ESSENTIAL_TOPICS[primary] || ESSENTIAL_TOPICS.other).filter((t) => remaining.includes(t));
      if (asked >= min && !essential.length) return { done: true };

      const unsure = unsureTopics(b);
      const order = [...essential, ...remaining.filter((t) => !essential.includes(t))];
      // Unsure lead + must_haves still open → recommend first (spec: "recommend when the lead is unsure").
      if (unsure.length && order.includes("must_haves")) order.splice(order.indexOf("must_haves"), 1) && order.unshift("must_haves");
      const fallback = fallbackFor(order[0], b, lang);
      if (!llm || typeof llm.complete !== "function") return fallback;

      const knownAnswers = Object.fromEntries(Object.entries(b.topics || {}).map(([k, v]) => [k, v?.a ?? v ?? "not sure"]));
      let plan = null;
      const ask = async (problems) => {
        const out = await askJsonWithin(
          llm,
          {
            system: PLANNER_SYSTEM,
            user: {
              LANGUAGE: lang,
              service: serviceName(primary, "en"),
              business: b.businessText || b.business || null,
              businessName: b.businessName || null,
              city: b.city || null,
              KNOWN: { ...knownAnswers, ...(b.websiteUrl ? { website_url: b.websiteUrl } : {}), ...(b.businessName ? { business_name: b.businessName } : {}), ...(b.city ? { area: b.city } : {}) },
              notes: (b.notes || []).slice(0, 5),
              REMAINING: order.map((t) => ({ topic: t, hint: TOPIC_HINTS[t] || t })),
              MUST_COVER: essential,
              UNSURE: unsure,
              questionsAsked: asked,
              min,
              max,
              ...(problems?.length ? { fixThese: problems } : {}),
            },
            maxTokens: 300,
            temperature: 0.4,
            model,
          },
          timeoutMs,
          log
        );
        if (!out || typeof out !== "object") return null;
        if (out.done === true) {
          plan = asked >= min ? { done: true } : null;
          return null;
        }
        const topic = String(out.topic || "").trim();
        const text = typeof out.text === "string" ? out.text.replace(/\s+\n/g, "\n").trim() : "";
        if (!order.includes(topic) || FORBIDDEN_TOPICS.includes(topic) || text.length < 5 || text.length > 350) return null;
        const kind = out.kind === "recommendation" ? "recommendation" : "question";
        let options = cleanOptions(out.options, lang);
        if (options.length < 2 && kind === "recommendation") options = [label("yes_add", lang), label("something_else", lang)];
        if (options.length < 2 && QUESTION_BANK[topic]) options = bankQuestion(topic, lang, {}).options;
        const items = (Array.isArray(out.items) ? out.items : []).map((i) => clampText(i, 40)).filter(Boolean).slice(0, 5);
        plan = { done: false, kind, topic, text, options: toOptions(options), ...(kind === "recommendation" && items.length ? { items } : {}) };
        return text;
      };

      const ctx = { lead, stage: "understand", language: lang, kind: "question", brief: b };
      const guarded = await guardChecker.guard({ generate: ask, fallback: () => fallback.text, ctx, maxAttempts: 2, timeBudgetMs: 9000 });
      if (plan?.done) return { done: true };
      if (guarded.by === "ai" && plan && !plan.done && plan.text === guarded.text) {
        return { ...plan, by: "ai", checked: checker ? "checker" : "rules" };
      }
      if (guarded.problems?.length) log?.info?.("[WhatsApp Sales] planner fell back:", guarded.problems.join(" | "));
      return fallback;
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] planner failed:", error?.message || error);
      try {
        const primary = (b.services || [])[0] || "other";
        const known = knownTopics(b);
        const topic = (COVERAGE[primary] || COVERAGE.other).find((t) => !known.has(t) && !FORBIDDEN_TOPICS.includes(t));
        return topic && (Number(b.questionCount) || 0) < (Number(maxQuestions) || MAX_QUESTIONS) ? fallbackFor(topic, b, lang) : { done: true };
      } catch {
        return { done: true };
      }
    }
  };

  return { next };
};

// Re-exported for tests / other parts that want the labels used by recommendations.
export const RECOMMENDATION_LABELS = Object.freeze({ yes: LABELS.yes_add, else: LABELS.something_else });
