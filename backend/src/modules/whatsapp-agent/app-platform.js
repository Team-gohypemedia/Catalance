// "Android, iPhone or both?" before an app's price (round 6, R4; senior's review of 31 Dec 2026).
// When the client never said which phones the app is for, the bot used to pick a price row on its own
// (often Android + iPhone, ₹1,42,000). Now it asks first, with three buttons, and prices the choice:
// one platform → the price table's one-platform row (or the row for that phone), both → the both row.
// When the client already said it ("an Android app", "for iPhone and Android", "dono"), nothing is asked.
// Pure helpers, no I/O (agent.js asks the question and keeps the choice on the draft as draft.platform).
//
//   platformFromText(text)                 → "android" | "iphone" | "both" | null
//   clientPlatformTexts(draft)             → what the client wrote or picked (never the AI's own words)
//   platformOfDraft(draft)                 → the client's words first, else their button choice, else null
//   isAppWork({ serviceKey, row })         → true for App Development (any spelling) or an "app" price row
//   platformRow(table, price, platform)    → the priceFor() result moved to the row of that platform
//   platformQuestion(t)                    → the WhatsApp message with [Android] [iPhone] [Both]

import { canonicalServiceKey } from "../../lib/service-aliases.js";
import { buildButtons } from "./whatsapp-payloads.js";

export const PLATFORMS = Object.freeze(["android", "iphone", "both"]);
export const PLATFORM_BUTTON_PREFIX = "wa_plat:";

const ANDROID_RE = /\bandroid\b|\bplay ?store\b|एंड्रॉइड|एंड्रॉयड/i;
const IPHONE_RE = /\b(?:ios|iphone|iphones|ipad|apple)\b|\bapp ?store\b|आईफोन|आईफ़ोन/i;
// "dono" / "दोनों" alone can be "a website and an app, both": only next to a phone word, or as the whole answer.
const BOTH_RE =
  /\b(?:both|dono|donon)\b[^.?!\n]{0,20}\b(?:platforms?|android|ios|iphone|phones?|mobiles?)\b|\b(?:platforms?|android|ios|iphone|phones?)\b[^.?!\n]{0,20}\b(?:both|dono|donon)\b|दोनों[^.?!\n।]{0,20}(?:प्लेटफ़ॉर्म|प्लेटफॉर्म|फ़ोन|फोन|एंड्रॉइड|आईफोन|android|iphone|ios)|(?:प्लेटफ़ॉर्म|प्लेटफॉर्म|फ़ोन|फोन|एंड्रॉइड|आईफोन|android|iphone|ios)[^.?!\n।]{0,20}दोनों|\bcross[- ]?platform\b|\b(?:flutter|react native)\b|\ball (?:platforms|phones)\b|\bevery phone\b/i;
// "Android or iPhone?" / "android ya iphone" names both phones without choosing: still asked.
const UNDECIDED_RE = /\b(?:android|ios|iphone)\b\s*(?:or|ya|\/|या)\s*(?:android|ios|iphone)\b|\bnot sure\b|\bpata nahi\b/i;
// A whole short answer that is only the choice ("Both", "dono", "दोनों", "Both Android and iOS").
const BOTH_ANSWER_RE = /^(?:both|both of them|dono|donon|dono hi|दोनों|दोनों ही)[\s.!]*$/i;

/** "android" | "iphone" | "both" | null from one text. */
export const platformFromText = (text) => {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!value) return null;
  if (BOTH_ANSWER_RE.test(value) || BOTH_RE.test(value)) return "both";
  const android = ANDROID_RE.test(value);
  const iphone = IPHONE_RE.test(value);
  if (android && iphone) return UNDECIDED_RE.test(value) ? null : "both";
  if (android) return "android";
  if (iphone) return "iphone";
  return null;
};

/**
 * What the client said or picked: their first message, the answers they typed or tapped (never one the
 * bot filled in by itself), and their own messages in the AI questions. The AI's description is left out.
 */
export const clientPlatformTexts = (draft = {}) => {
  const texts = [draft?.seed];
  for (const entry of Object.values(draft?.flow?.answers || {})) {
    if (!entry || entry.auto || entry.a === null || entry.a === undefined) continue;
    texts.push(String(entry.a));
  }
  for (const line of Array.isArray(draft?.flow?.transcript) ? draft.flow.transcript : []) {
    if (line?.role === "user") texts.push(line.content);
  }
  return texts.filter((text) => typeof text === "string" && text.trim());
};

/** The platform the client chose: their own words win (also when they change an answer), else the button. */
export const platformOfDraft = (draft = {}) => {
  let found = null;
  for (const text of clientPlatformTexts(draft)) {
    const platform = platformFromText(text);
    if (platform === "both") return "both";
    if (platform && found && platform !== found) return "both"; // "Android" in one answer, "iPhone" in another
    found = platform || found;
  }
  if (found) return found;
  return PLATFORMS.includes(draft?.platform) ? draft.platform : null;
};

/** App Development work: the service (app_dev, app_development, "Mobile App Development") or an app price row. */
export const isAppWork = ({ serviceKey = null, serviceName = null, row = null } = {}) =>
  canonicalServiceKey(serviceKey) === "app_development" ||
  canonicalServiceKey(serviceName) === "app_development" ||
  String(row?.service || "").toLowerCase() === "app" ||
  canonicalServiceKey(row?.service) === "app_development";

const BOTH_ROW_RE = /\bboth\b|android\s*(?:\+|&|and|aur)\s*(?:ios|iphone|apple)|(?:ios|iphone)\s*(?:\+|&|and|aur)\s*android|cross[- ]?platform|\bdono\b|दोनों/i;
const ONE_ROW_RE = /\b(?:one|single|1) platform\b|android or (?:ios|iphone)|(?:ios|iphone) or android/i;

const rowsOf = (table) => (Array.isArray(table) ? table : Array.isArray(table?.rows) ? table.rows : []);

/**
 * The priceFor() result for the row of the chosen platform among the same service's rows: both → the
 * "app_both" row (or one whose scenario says Android + iPhone); one phone → a row for that phone, else the
 * one-platform row ("app_one"), else any row that is not the both row. The price itself unchanged when the
 * table has no such row.
 */
export const platformRow = (table, price, platform) => {
  if (!price?.row || !PLATFORMS.includes(platform)) return price;
  const current = price.row;
  const linked = Boolean(table && !Array.isArray(table) && table.linked && current.serviceSlug);
  const siblings = rowsOf(table).filter((row) => row && (linked ? row.serviceSlug === current.serviceSlug : row.service === current.service));
  if (siblings.length < 2) return price;
  const scenario = (row) => String(row.scenario || "");
  const isBoth = (row) => row.id === "app_both" || BOTH_ROW_RE.test(scenario(row));
  let chosen = null;
  if (platform === "both") chosen = siblings.find((row) => row.id === "app_both") || siblings.find(isBoth);
  else {
    const phone = platform === "android" ? ANDROID_RE : IPHONE_RE;
    const single = siblings.filter((row) => !isBoth(row));
    chosen =
      single.find((row) => phone.test(scenario(row)) && !ONE_ROW_RE.test(scenario(row))) ||
      single.find((row) => row.id === "app_one") ||
      single.find((row) => ONE_ROW_RE.test(scenario(row))) ||
      single[0];
  }
  if (!chosen || chosen === current) return price;
  const low = Math.max(0, Math.round(Number(chosen.low) || 0));
  const high = Math.max(low, Math.round(Number(chosen.high) || 0));
  const time = String(chosen.time || "");
  return {
    ...price,
    row: chosen,
    scenario: String(chosen.scenario || "").split(",")[0].trim() || price.scenario,
    range: { low, high, openEnded: Boolean(chosen.openEnded), unit: chosen.unit || "one_time" },
    time: /^[A-Z][a-z]/.test(time) ? time.charAt(0).toLowerCase() + time.slice(1) : time,
  };
};

/** "Android, iPhone or both?" with its three buttons (Bot Control → Messages → Price and Accept). */
export const platformQuestion = (t) =>
  buildButtons({
    body: t("quote.ask_platform"),
    buttons: [
      { id: `${PLATFORM_BUTTON_PREFIX}android`, title: t("quote.btn_android") },
      { id: `${PLATFORM_BUTTON_PREFIX}iphone`, title: t("quote.btn_iphone") },
      { id: `${PLATFORM_BUTTON_PREFIX}both`, title: t("quote.btn_both") },
    ],
  });
