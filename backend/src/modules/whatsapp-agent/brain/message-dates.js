// Round 8 (B3, senior's 2 Jan list 3.7): when each bot text was last changed, kept in the training content
// itself (content.messageDates, no new table), so Admin → WhatsApp Bot Control → Messages can flag the Hinglish
// and Hindi texts that are older than their English text. The rules are in
// src/shared/lib/bot-translation-status.js (the admin page uses the same file).
//
//   validateMessageDates(value)                       → { key: ISO time } for known texts only
//   datesAfterSave({ previous, next, now })           → next.messageDates for a save or publish: the texts that
//                                                       changed since `previous` get `now`; a newer "Still right"
//                                                       for a Hinglish / Hindi text is kept
//   translationsToUpdateIn(content)                   → the texts with a Hinglish or Hindi text to update

import { cleanMessageDates, stampMessageDates, translationsToUpdate } from "../../../../../src/shared/lib/bot-translation-status.js";
import { getMessageEntry, messageCatalog, splitLanguageKey, TEXT_LANGUAGES, validateMessages } from "./messages.js";

const isKnown = (baseKey) => Boolean(getMessageEntry(baseKey));

/** The dates kept in the content: texts of the catalog (English, Hinglish, Hindi keys), valid times. */
export const validateMessageDates = (value) =>
  Object.fromEntries(
    Object.entries(cleanMessageDates(value, isKnown)).filter(([key]) => {
      const { lang } = splitLanguageKey(key);
      return lang === "en" || TEXT_LANGUAGES.includes(lang);
    })
  );

const messagesOf = (content) => validateMessages(content && typeof content === "object" ? content.messages : null).value;

/**
 * The dates for content about to be saved. previous: the content it replaces (the draft, else the live
 * version; null for the very first save); next: the content being saved (its messageDates are what the editor
 * sent). Stored dates always come from `previous`; the editor can only add a newer "Still right".
 */
export const datesAfterSave = ({ previous = null, next = null, now = Date.now() } = {}) =>
  validateMessageDates(
    stampMessageDates({
      before: messagesOf(previous),
      after: messagesOf(next),
      dates: validateMessageDates(previous?.messageDates),
      claimed: validateMessageDates(next?.messageDates),
      now,
    })
  );

/** The texts with a Hinglish or Hindi text to update in this content. */
export const translationsToUpdateIn = (content) =>
  translationsToUpdate({ catalog: messageCatalog(), messages: messagesOf(content), dates: validateMessageDates(content?.messageDates) });
