// One language per chat (senior's 31 Dec list, 1.7). The chat takes the first language the client
// clearly writes in (English, Hinglish or Hindi) and keeps it: a short reply with one English word, a
// tap or "ok" never flips it. It changes only when the client asks ("English please", "Hindi mein
// baat karo", "हिंदी में"). Pure helpers, no I/O.
//
//   requestedLanguage("English please") → "en"     requestedLanguage("hindi mein baat karo") → "hinglish"
//   confidentLanguage("kitna lagega") → "hinglish" confidentLanguage("ok") → null
//   chatLanguage({ state, text }) → { lang, locked, changed }   (state: session.state, updated by the caller)

import { detectLanguage, normalizeLanguage } from "./sales/language.js";

// A request about the chat's language. Roman "Hindi mein" reads as Hinglish (the client types Roman
// letters); a request written in Devanagari gets Hindi.
const ASK_ENGLISH_RE = /\b(in english|english (please|plz|pls|only|mein|me|main|me baat|mein baat)|(speak|talk|reply|write|chat|message) (to me )?in english|angrezi (mein|me|main))\b|अंग्रेज़ी में|अंग्रेजी में|इंग्लिश में/i;
const ASK_HINDI_RE = /\b(in hindi|hindi (please|plz|pls|only|mein|me|main)|(speak|talk|reply|write|chat|message) (to me )?in hindi|in hinglish|hinglish (please|plz|pls|only|mein|me|main)|roman hindi)\b|हिंदी में|हिन्दी में/i;
// Words that make it a request about the chat itself, not about the project ("website hindi mein chahiye").
const CHAT_WORDS_RE = /\b(reply|talk|speak|chat|write|message|messages|baat|bolo|boliye|likho|likhiye|samjhao|samjhaiye|please|plz|pls|only|can you|could you|karo|kariye|kijiye)\b|बात|बोलो|बोलिए|लिखो|लिखिए|कीजिए|करो/i;
const PROJECT_WORDS_RE = /\b(website|site|app|content|page|pages|post|posts|logo|video|videos|blog|blogs|ads?|copy|brochure|menu)\b|वेबसाइट|ऐप/i;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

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

/**
 * The chat's language for this message. state: session.state ({ lang, langLocked }); text: what the
 * client typed ("" for a tap). Before the first clear message the chat stays in its language (English
 * by default) without locking; the first clear message locks it; after that only a request changes it.
 * → { lang, locked, changed }. The caller stores lang / langLocked on the session.
 */
export const chatLanguage = ({ state = {}, text = "" } = {}) => {
  const previous = normalizeLanguage(state?.lang);
  const locked = Boolean(state?.langLocked);
  const typed = String(text ?? "").trim();
  if (!typed) return { lang: previous, locked, changed: false };
  const asked = requestedLanguage(typed);
  if (asked) return { lang: asked, locked: true, changed: asked !== previous };
  if (locked) return { lang: previous, locked: true, changed: false };
  const clear = confidentLanguage(typed);
  if (clear) return { lang: clear, locked: true, changed: clear !== previous };
  return { lang: previous, locked: false, changed: false };
};
