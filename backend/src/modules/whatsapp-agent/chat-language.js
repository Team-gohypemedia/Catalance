// The chat's language (round 8 (B1), senior's 2 Jan list 3.6; replaces the 31 Dec "one language per chat"
// lock). The chat follows the client's language:
//   - the first clear message sets it (English, Hinglish or Hindi; English until then);
//   - after that a WHOLE message clearly in another language switches it (4+ words in Roman letters, 3+ in
//     Devanagari, and the same answer whatever the chat was in before);
//   - a short "ok", a number, a name, a tap or a voice note never switches it;
//   - an explicit request ("English please", "Hindi mein baat karo", "हिंदी में") switches it and holds
//     until another request or a restart (a client who asked for Hindi may still type in English);
//   - "restart" / "start over" / "new project" (and a New project tap, see resetChatLanguage) start fresh:
//     the next clear message sets the language again, whatever its length.
// Pure helpers, no I/O.
//
//   requestedLanguage("English please") → "en"     requestedLanguage("hindi mein baat karo") → "hinglish"
//   confidentLanguage("kitna lagega") → "hinglish" confidentLanguage("ok") → null
//   chatLanguage({ state, text }) → { lang, locked, asked, changed, reset }
//   applyChatLanguage(state, result)   writes lang / langLocked / langAsked on session.state
//
// session.state: lang (the chat's language), langLocked (a language was set from the client's words;
// the Sales Bot follows the chat's language while it is set), langAsked (set by an explicit request).

import { detectLanguage, normalizeLanguage } from "./sales/language.js";

// A request about the chat's language. Roman "Hindi mein" reads as Hinglish (the client types Roman
// letters); a request written in Devanagari gets Hindi.
const ASK_ENGLISH_RE = /\b(in english|english (please|plz|pls|only|mein|me|main|me baat|mein baat)|(speak|talk|reply|write|chat|message) (to me )?in english|angrezi (mein|me|main))\b|अंग्रेज़ी में|अंग्रेजी में|इंग्लिश में/i;
const ASK_HINDI_RE = /\b(in hindi|hindi (please|plz|pls|only|mein|me|main)|(speak|talk|reply|write|chat|message) (to me )?in hindi|in hinglish|hinglish (please|plz|pls|only|mein|me|main)|roman hindi)\b|हिंदी में|हिन्दी में/i;
// Words that make it a request about the chat itself, not about the project ("website hindi mein chahiye").
const CHAT_WORDS_RE = /\b(reply|talk|speak|chat|write|message|messages|baat|bolo|boliye|likho|likhiye|samjhao|samjhaiye|please|plz|pls|only|can you|could you|karo|kariye|kijiye)\b|बात|बोलो|बोलिए|लिखो|लिखिए|कीजिए|करो/i;
const PROJECT_WORDS_RE = /\b(website|site|app|content|page|pages|post|posts|logo|video|videos|blog|blogs|ads?|copy|brochure|menu)\b|वेबसाइट|ऐप/i;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
// round 8 (B1): a restart or a new project (the same words as agent.js RESTART_RE, plus "start a project").
export const LANGUAGE_RESET_RE = /^(start over|start again|restart|reset|new project|create new project|start a new project|start a project|start project)[\s!.]*$/i;
// round 8 (B1): a whole message switches a chat already in a language only with this many words.
export const SWITCH_MIN_WORDS = Object.freeze({ roman: 4, devanagari: 3 });

/** The language the client asks the chat to switch to, or null. */
export const requestedLanguage = (text) => {
  const value = String(text ?? "").trim();
  if (!value || value.length > 120) return null;
  const words = value.split(/\s+/).length;
  const aboutChat = !PROJECT_WORDS_RE.test(value) && (words <= 4 || CHAT_WORDS_RE.test(value));
  if (!aboutChat) return null;
  if (ASK_ENGLISH_RE.test(value)) return "en";
  if (ASK_HINDI_RE.test(value)) return DEVANAGARI_RE.test(value) || /\bhindi\b.*\bdevanagari\b/i.test(value) ? "hi" : "hinglish";
  return null;
};

/**
 * The language a message is clearly written in, or null when it could be either (a number, "ok",
 * "haan", a name, a button title). Clear = the same answer whatever the chat was in before.
 */
export const confidentLanguage = (text) => {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const fromEnglish = detectLanguage(value, "en");
  return fromEnglish === detectLanguage(value, "hinglish") && fromEnglish === detectLanguage(value, "hi") ? fromEnglish : null;
};

/** Words in a message (Roman or Devanagari; numbers and emojis do not count). */
export const wordCount = (text) => (String(text ?? "").match(/[\p{L}\p{M}]+/gu) || []).length;

/**
 * round 8 (B1): the language of a whole message that is clearly in one language and long enough to
 * switch a chat that already has one ("I need online orders and a menu page" → "en"); null otherwise
 * ("ok", "haan ji", "50000", "Sweet Crumbs").
 */
export const wholeMessageLanguage = (text) => {
  const clear = confidentLanguage(text);
  if (!clear) return null;
  return wordCount(text) >= (clear === "hi" ? SWITCH_MIN_WORDS.devanagari : SWITCH_MIN_WORDS.roman) ? clear : null;
};

/**
 * The chat's language for this message. state: session.state ({ lang, langLocked, langAsked }); text:
 * what the client typed ("" for a tap). → { lang, locked, asked, changed, reset }; the caller stores it
 * with applyChatLanguage.
 */
export const chatLanguage = ({ state = {}, text = "" } = {}) => {
  const previous = normalizeLanguage(state?.lang);
  const locked = Boolean(state?.langLocked);
  const asked = Boolean(state?.langAsked);
  const typed = String(text ?? "").trim();
  const same = { lang: previous, locked, asked, changed: false, reset: false };
  if (!typed) return same;
  const request = requestedLanguage(typed);
  if (request) return { lang: request, locked: true, asked: true, changed: request !== previous, reset: false };
  if (LANGUAGE_RESET_RE.test(typed)) {
    // A fresh start: the restart words are English; the next clear message sets the language again.
    const lang = confidentLanguage(typed) || "en";
    return { lang, locked: false, asked: false, changed: lang !== previous, reset: true };
  }
  if (!locked) {
    // Nothing set yet: the first clear message sets it, whatever its length.
    const clear = confidentLanguage(typed);
    return clear ? { lang: clear, locked: true, asked: false, changed: clear !== previous, reset: false } : same;
  }
  if (asked) return same; // the client asked for this language: it holds until another request or a restart
  const whole = wholeMessageLanguage(typed);
  return whole && whole !== previous ? { lang: whole, locked: true, asked: false, changed: true, reset: false } : same;
};

/**
 * round 8 (B1): a New project tap (or any fresh start without words): the language is kept for the
 * reply, and the next clear message sets it again.
 */
export const resetChatLanguage = (state = {}) => {
  const lang = normalizeLanguage(state?.lang);
  return { lang, locked: false, asked: false, changed: false, reset: true };
};

/** Writes a chatLanguage / resetChatLanguage result on session.state. */
export const applyChatLanguage = (state, result) => {
  if (!state || !result) return state;
  state.lang = normalizeLanguage(result.lang);
  state.langLocked = Boolean(result.locked);
  if (result.asked) state.langAsked = true;
  else delete state.langAsked;
  return state;
};
