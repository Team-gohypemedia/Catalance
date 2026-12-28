// Part B (AI brain): answers the lead's own questions and writes the short "what you get" lists of
// the two options.
//
//   const r = createResponder({ llm, checker, logger, model });
//   await r.answerQuestion({ question, lead, language, settings, vars? }) → { text, handoff, key?, messages? }
//   await r.describeOptions({ brief, options, language })               → { basic, recommended }
//
// answerQuestion: a fixed spec answer when one matches (trust.* / fixed.* / about / price range), else a
// short AI answer ONLY from known facts (answers.js + the price table), checked by checker.guard; when it
// can't answer safely → handoff: true (F offers Talk to an expert; never guess). Never throws.

import { ALL_SERVICES, DEFAULT_PRICE_ROWS, EXPERT_SIGNUP_PATH, GST_RATE, SETTING_KEYS } from "./constants.js";
import { ALL_THAT, MUST_HAVES, OPTION_INCLUDES, factLines, getAnswer, joinList, serviceName } from "./answers.js";
import { createReplyChecker, priceTableOf, ruleProblems } from "./checker.js";
import { detectLanguage, normalizeLanguage } from "./language.js";
import { extractFields, matchTrustKey } from "./understand.js";
import { askJsonWithin, clampText, isQuestionLike, readSetting } from "./validate.js";

const PRICE_Q_RE = /\b(?:how much|price|prices|pricing|cost|costs|charges?|rates?|fees?|kitna|kitne|kitni|kharcha)\b|कितना|कितने|कीमत|दाम|खर्च/i;
const TIME_Q_RE = /\b(?:how much|kitna|kitne|kitni)\s+(?:time|din|days?|weeks?|samay)\b|\bhow long\b|कितना समय|कितने दिन/i;
const ABOUT_Q_RE = /\bwhat(?:'s| is) catalance\b|\babout catalance\b|\bcatalance (?:kya|kya hai)\b|\bis (?:this|it|catalance) safe\b|\bsafe hai\b|कैटालेंस क्या|सुरक्षित है/i;

const LANGUAGE_NAMES = { en: "simple English", hi: "Hindi in Devanagari script", hinglish: "Hinglish (Hindi in Roman letters; simple English words are fine)" };
const WORDS = {
  en: { lakh: "lakh", month: "a month", from: (name, price) => `${name} from ${price}` },
  hi: { lakh: "लाख", month: "हर महीने", from: (name, price) => `${name} ${price} से` },
  hinglish: { lakh: "lakh", month: "har mahine", from: (name, price) => `${name} ${price} se` },
};

const priceServiceOf = (salesKey) => ALL_SERVICES.find((s) => s.key === salesKey)?.priceService || null;

/** ₹12,000 · ₹1 lakh (round lakhs) in the language. */
export const rupees = (n, language = "en") => {
  const value = Math.round(Number(n) || 0);
  const w = WORDS[normalizeLanguage(language)];
  if (value >= 100000 && value % 5000 === 0) return `₹${Number((value / 100000).toFixed(2))} ${w.lakh}`;
  return `₹${value.toLocaleString("en-IN")}`;
};

/** Whole range of a sales service from the table: { low, high, openEnded, unit } or null. */
export const serviceRangeOf = (table, salesKey) => {
  const priceService = priceServiceOf(salesKey);
  const rows = priceTableOf(table).rows.filter((r) => r && r.service === priceService);
  if (!rows.length) return null;
  const low = Math.min(...rows.map((r) => Number(r.low) || 0));
  const top = rows.reduce((best, r) => (Number(r.high) > Number(best.high) ? r : best), rows[0]);
  const cheapest = rows.reduce((best, r) => (Number(r.low) < Number(best.low) ? r : best), rows[0]);
  return { low, high: Number(top.high) || low, openEnded: rows.some((r) => r.openEnded && Number(r.high) >= Number(top.high)), unit: cheapest.unit || "one_time" };
};

const priceText = (n, unit, language) => `${rupees(n, language)}${unit === "month" ? ` ${WORDS[normalizeLanguage(language)].month}` : ""}`;

const priceLines = (table) =>
  priceTableOf(table)
    .rows.slice(0, 30)
    .map((r) => `${r.service}: ${r.scenario}, ₹${Number(r.low).toLocaleString("en-IN")} to ₹${Number(r.high).toLocaleString("en-IN")}${r.openEnded ? "+" : ""}${r.unit === "month" ? " a month" : ""}, usual time ${r.time}`)
    .join("\n");

const ANSWER_SYSTEM = [
  "You are Catalance's WhatsApp assistant. Answer the lead's question in LANGUAGE, in one or two short friendly lines (max 300 characters), using ONLY the FACTS and PRICES given.",
  "Never invent prices, promises, numbers, dates, features or guarantees. Never ask for a budget or a deadline. Never say \"freelancer\" (say \"expert\"). Plain words, no jargon. At most one question.",
  "All prices are + 18% GST. If FACTS and PRICES do not clearly answer the question, return canAnswer false.",
  'Return {"canAnswer": true|false, "answer": "..."}.',
].join("\n");

const OPTIONS_SYSTEM = [
  "You write the two short \"what you get\" lists for a Catalance proposal on WhatsApp.",
  "basic: 2 or 3 most useful parts of SERVICE for this lead (like EXAMPLE.basic). recommended: starts with ALL_THAT and adds 1 or 2 more parts of the same service (like EXAMPLE.recommended).",
  "Only parts of SERVICE, never parts of another service (no menu or Google Maps for a logo, no website pages for ads). Both lists name what the lead asked for (a logo request has \"logo\" in both).",
  "Each max 70 characters, lowercase plain words, comma separated, in LANGUAGE, no prices, no numbers unless they are in SCENARIO, no promises, no jargon. Fit the SCENARIO and what the lead said.",
  'Return {"basic": "...", "recommended": "..."}.',
].join("\n");

// Price-table services → the "what you get" list they use (OPTION_INCLUDES keys).
const INCLUDES_ALIAS = Object.freeze({ branding: "logo", automation: "chatbot" });
// What each list must name, so a "logo" plan always says logo in both options.
const MUST_NAME = Object.freeze({ logo: /logo|लोगो/i });
// Website parts that must never show up in another service's lists.
const WEBSITE_PARTS_RE = /\bmenu\b|google maps|table booking|मेन्यू|टेबल बुकिंग/i;

/** The OPTION_INCLUDES key for the options ("website" uses the business's MUST_HAVES). */
export const includesKeyFor = (options, brief) => {
  const raw = options?.salesService || options?.service || brief?.services?.[0] || "other";
  const key = INCLUDES_ALIAS[raw] || raw;
  if (key === "website") return "website";
  return OPTION_INCLUDES[key] ? key : INCLUDES_ALIAS[options?.service] || (OPTION_INCLUDES[options?.service] ? options.service : "other");
};

export const createResponder = ({ llm = null, checker = null, logger = console, model = null, timeoutMs = 6000 } = {}) => {
  const log = logger || console;
  const check = checker || createReplyChecker({ llm, settings: null, logger: log });

  const fixedAnswer = async ({ question, lead, language, settings, vars }) => {
    const brief = lead?.brief || {};
    const fields = extractFields(question, { brief });
    const table = priceTableOf(await readSetting(settings, SETTING_KEYS.PRICE_TABLE, null));
    const service = (fields.services || brief.services || [])[0] || null;

    if (ABOUT_Q_RE.test(question)) {
      const messages = getAnswer("about", language);
      return { text: messages.join("\n\n"), handoff: false, key: "about", messages };
    }
    const key = matchTrustKey(question, { questionLike: isQuestionLike(question) });
    if (key) {
      const links = (await readSetting(settings, SETTING_KEYS.LINKS, null)) || {};
      const v = { ...vars };
      if (key === "trust.reviews") {
        const link = vars?.link || links.reviewsUrl;
        if (!link) return { text: getAnswer("trust.past_work", language), handoff: false, key: "trust.past_work" };
        v.link = link;
      }
      if (key === "trust.freelancer") v.link = vars?.link || links.expertSignupPath || EXPERT_SIGNUP_PATH;
      // The website's Refund Policy page (F passes the live site's link; answers.js has a default).
      if (key === "fixed.refund" && vars?.refundLink) v.link = vars.refundLink;
      if ((key === "trust.details_pdf" || key === "trust.partner") && !vars?.link) return { text: getAnswer("think", language), handoff: false, key: "think" };
      if (key === "trust.improve_site") {
        const row = table.rows.find((r) => r.id === "web_redesign") || table.rows.find((r) => /redesign/i.test(r.scenario || ""));
        if (row) Object.assign(v, { low: rupees(row.low, language), high: rupees(row.high, language) });
      }
      if (key === "trust.why_cheap") {
        const range = serviceRangeOf(table, service || (/\bads?\b|विज्ञापन/i.test(question) ? "ads" : "logo"));
        if (range) v.low = rupees(range.low, language);
      }
      if (key === "trust.fast") {
        const s = service || "website";
        const row = table.rows.find((r) => r.id === brief.scenarioId) || table.rows.find((r) => r.service === priceServiceOf(s));
        if (!row) return null;
        Object.assign(v, { service: s, time: row.time });
      }
      if (key === "trust.cheaper") return { text: getAnswer("trust.cheaper_short", language), handoff: false, key: "trust.cheaper_short" };
      return { text: getAnswer(key, language, v), handoff: false, key };
    }
    if (PRICE_Q_RE.test(question) && !TIME_Q_RE.test(question)) {
      if (service) {
        const range = serviceRangeOf(table, service);
        if (range) {
          const services = serviceName(service, language, { plural: true });
          const low = priceText(range.low, range.unit, language);
          if (range.high > range.low) {
            const high = `${rupees(range.high, language)}${range.openEnded ? "+" : ""}${range.unit === "month" ? ` ${WORDS[language].month}` : ""}`;
            return { text: getAnswer("price_range", language, { services, low, high }), handoff: false, key: "price_range" };
          }
          return { text: getAnswer("price_from", language, { services, low }), handoff: false, key: "price_from" };
        }
      }
      const list = ["website", "app", "logo", "seo", "social", "ads"]
        .map((s) => {
          const range = serviceRangeOf(table, s);
          return range ? WORDS[language].from(serviceName(s, language, { plural: true }), priceText(range.low, range.unit, language)) : null;
        })
        .filter(Boolean)
        .slice(0, 4);
      if (list.length) return { text: getAnswer("price_any", language, { list: joinList(list, language) }), handoff: false, key: "price_any" };
    }
    return null;
  };

  const answerQuestion = async ({ question, lead = null, language = null, settings = null, vars = {} } = {}) => {
    const q = String(question ?? "").trim();
    const lang = normalizeLanguage(language || detectLanguage(q, lead?.language || "en"));
    const handoff = () => ({ text: getAnswer("ask_expert", lang), handoff: true });
    try {
      if (!q) return handoff();
      const fixed = await fixedAnswer({ question: q, lead, language: lang, settings, vars });
      if (fixed) return fixed;
      if (!llm || typeof llm.complete !== "function") return handoff();

      const table = await readSetting(settings, SETTING_KEYS.PRICE_TABLE, null);
      const brief = lead?.brief || {};
      let canAnswer = true;
      const generate = async (problems) => {
        const out = await askJsonWithin(
          llm,
          {
            system: ANSWER_SYSTEM,
            user: {
              question: q,
              LANGUAGE: LANGUAGE_NAMES[lang],
              service: brief.services?.[0] || null,
              business: brief.businessText || brief.business || null,
              FACTS: factLines(),
              PRICES: priceLines(table),
              ...(problems?.length ? { fixThese: problems } : {}),
            },
            maxTokens: 260,
            temperature: 0.2,
            model,
          },
          timeoutMs,
          log
        );
        if (!out || typeof out !== "object") return null;
        if (out.canAnswer === false) {
          canAnswer = false;
          return null;
        }
        return typeof out.answer === "string" ? out.answer.trim() : null;
      };
      const result = await check.guard({
        generate,
        fallback: () => getAnswer("ask_expert", lang),
        ctx: { lead, stage: lead?.stage || null, language: lang, kind: "answer", brief, leadText: q },
        maxAttempts: 2,
      });
      if (result.by === "ai" && canAnswer) return { text: result.text, handoff: false };
      return handoff();
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] answerQuestion failed:", error?.message || error);
      return handoff();
    }
  };

  const fallbackIncludes = (brief, options, language) => {
    const lang = normalizeLanguage(language);
    const key = includesKeyFor(options, brief);
    const strip = (items) => items.map((i) => String(i).replace(/^(?:a|an)\s+/i, ""));
    const accepted = brief?.recommendation?.accepted !== false && Array.isArray(brief?.recommendation?.items) && brief.recommendation.items.length ? brief.recommendation.items : null;
    // The website's must-haves (menu, Google Maps, ...) only ever describe a website.
    const set = key === "website" ? MUST_HAVES[brief?.business] || MUST_HAVES.other : OPTION_INCLUDES[key] || OPTION_INCLUDES.other;
    const lists = set[lang] || set.en;
    let core = strip(accepted || lists.core);
    const extra = strip(lists.extra);
    // What was asked stays in Basic even when an accepted recommendation replaced the list.
    if (MUST_NAME[key] && !core.some((item) => MUST_NAME[key].test(item))) core = [strip(lists.core)[0], ...core];
    return { basic: core.slice(0, 3).join(", "), recommended: `${ALL_THAT[lang]}${extra.slice(0, 2).join(", ")}` };
  };

  /** AI lists that name a part of another service, or leave out what was asked, are not used. */
  const fitsService = (key, basic, recommended) => {
    if (key !== "website" && WEBSITE_PARTS_RE.test(`${basic} ${recommended}`)) return false;
    if (MUST_NAME[key] && !(MUST_NAME[key].test(basic) && MUST_NAME[key].test(recommended))) return false;
    return true;
  };

  const describeOptions = async ({ brief = {}, options = null, language = "en" } = {}) => {
    const lang = normalizeLanguage(language);
    const fallback = fallbackIncludes(brief, options, lang);
    try {
      if (!llm || typeof llm.complete !== "function") return fallback;
      const scenario = String(options?.scenario || "");
      const key = includesKeyFor(options, brief);
      const out = await askJsonWithin(
        llm,
        {
          system: OPTIONS_SYSTEM,
          user: {
            LANGUAGE: LANGUAGE_NAMES[lang],
            ALL_THAT: ALL_THAT[lang].trim(),
            service: options?.service || brief.services?.[0] || null,
            SERVICE: key === "other" ? options?.service || brief.services?.[0] || null : key,
            EXAMPLE: fallbackIncludes(brief, options, "en"),
            SCENARIO: scenario,
            business: brief.businessText || brief.business || null,
            known: Object.fromEntries(Object.entries(brief.topics || {}).map(([k, v]) => [k, v?.a ?? v])),
            recommended_parts: brief.recommendation?.items || [],
            notes: (brief.notes || []).slice(0, 5),
          },
          maxTokens: 160,
          temperature: 0.3,
          model,
        },
        timeoutMs,
        log
      );
      const digitsOk = (s) => (s.match(/\d+/g) || []).every((d) => scenario.includes(d));
      const ok = (s) =>
        typeof s === "string" &&
        s.trim().length >= 3 &&
        s.length <= 90 &&
        !/[?？₹]/.test(s) &&
        digitsOk(s) &&
        ruleProblems(s, { language: lang, ai: false, label: true }).length === 0;
      if (!out || !ok(out.basic) || !ok(out.recommended)) return fallback;
      let recommended = clampText(out.recommended, 90);
      const prefix = ALL_THAT[lang].trim().toLowerCase();
      if (!recommended.toLowerCase().startsWith(prefix.split(" ")[0])) recommended = `${ALL_THAT[lang]}${recommended}`;
      const basic = clampText(out.basic, 90);
      if (!fitsService(key, basic, recommended)) return fallback;
      return { basic, recommended };
    } catch (error) {
      log?.warn?.("[WhatsApp Sales] describeOptions failed:", error?.message || error);
      return fallback;
    }
  };

  return { answerQuestion, describeOptions };
};

export { DEFAULT_PRICE_ROWS, GST_RATE };
