// Round 8 (B1), senior's 2 Jan 2027 list: who is writing to the WhatsApp bot. Pure helpers for agent.js, no I/O.
//
//   2.2  A number with a live project (or the hired expert on one) never gets a sales reply about it: its
//        message goes to the project chat (agent.js claimForLiveProject). inOpenFlow says when a message is
//        the answer to a question the bot just asked (a new project the client chose) and passes.
//   2.6  A new service request while a price waits starts a new quote; the old one is kept (keepSavedQuote)
//        and its Accept button still works (takeSavedQuote).
//   3.2  The price range line goes only to a new lead asking about a service, once: never for a complaint
//        (isComplaintText); the AI never repeats it (rangeRule for the prompt, withoutRepeatedRange after).
//
//   isComplaintText("my project is delayed, I want a refund") → true
//   withoutRepeatedRange("Websites cost ₹10,000 to ₹25,000. Which pages do you need?", line) → "Which pages do you need?"

// A complaint about work or money (English, Hinglish, Hindi). Narrow on purpose: "my website is broken, I
// need it fixed" is a new lead for a fix, not a complaint.
const COMPLAINT_RE =
  /\b(delay(?:ed|s|ing)?|refund(?:s|ed)?|money back|(?:want|return|give)(?: me)? (?:back )?(?:my|the) money|complain(?:t|ts|ed|ing)?|not happy|unhappy|disappointed|frustrated|still waiting|waiting (?:since|for (?:days|weeks))|no (?:response|reply|update)s?|not (?:responding|replying|answering)|(?:nobody|no one|no-one) (?:is )?(?:replies|responds|answers|replying|responding|answering)|fraud|scam|cheat(?:ed|ing)?|worst|(?:very|so|too|running) late|cancel (?:my|the) (?:project|order|work)|shikayat|paise? (?:wapas|vapas)|der (?:ho|lag) (?:rahi|gayi|raha|gaya)|jawab nahi|reply nahi|koi update nahi|dhok?ha)\b|रिफंड|रिफ़ंड|शिकायत|पैसे वापस|देर हो|जवाब नहीं|धोखा/i;

/** True for a complaint about a project or money ("my project is delayed", "refund chahiye", "शिकायत"). */
export const isComplaintText = (text) => COMPLAINT_RE.test(String(text ?? ""));

// ---------------------------------------------------------------- 2.2: the bot waits for an answer
// Steps where the bot asked something and the next typed message is the answer (a project's questions, its
// price, the email asked after the proposal). Only while the chat is fresh: a session left at a step for
// days is not a conversation any more.
export const LIVE_FLOW_STEPS = Object.freeze(new Set(["q_flow", "q_ai", "wiz_service", "wiz_description", "wiz_budget", "wiz_timeline", "edit", "draft_review", "ask_email", "exp_email"]));
export const LIVE_FLOW_FRESH_MS = 6 * 60 * 60 * 1000;

/** True when the typed message answers the bot's open question (sign-up, or a project step in the last 6 hours). */
export const inOpenFlow = ({ mode = null, step = null, lastSeenAt = 0, at = Date.now() } = {}) =>
  mode === "onboarding" || (LIVE_FLOW_STEPS.has(step) && Number(lastSeenAt) > 0 && at - Number(lastSeenAt) <= LIVE_FLOW_FRESH_MS);

/** When the client last wrote before this message: the agent's own mark, else the previous typed text kept by the bot guard. */
export const previousSeenAt = (state = {}) => {
  const inbound = Array.isArray(state?.inbound) ? state.inbound : [];
  const previousTyped = inbound.length >= 2 ? Number(inbound[inbound.length - 2]?.at) || 0 : 0;
  return Math.max(Number(state?.lastSeenAt) || 0, previousTyped);
};

// Buttons of the live-project replies: wa_lp:about | wa_lp:new | wa_lp:pick:<projectId> | wa_lp:human[:<projectId>] | wa_lp:open:<projectId>
export const LIVE_BUTTON_RE = /^wa_lp:(about|new|pick|human|open)(?::(.{1,200}))?$/;
export const liveButtonId = (action, projectId = "") => `wa_lp:${action}${projectId ? `:${projectId}` : ""}`;

/** The live project a message names by its title ("the Bloom Bakery website is late"), when exactly one does. */
export const projectNamedIn = (text, projects = []) => {
  const haystack = String(text ?? "").toLowerCase();
  const named = (projects || []).filter((project) => {
    const title = String(project?.title ?? "").trim().toLowerCase();
    return title.length >= 3 && haystack.includes(title);
  });
  return named.length === 1 ? named[0] : null;
};

// ---------------------------------------------------------------- 2.6: quotes kept while a new one starts
export const SAVED_QUOTES_MAX = 3;
export const SAVED_QUOTE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const amountOf = (value) => Math.round(Number(value) || 0);
const clone = (value) => JSON.parse(JSON.stringify(value));
const freshQuotes = (state, at) =>
  (Array.isArray(state?.savedQuotes) ? state.savedQuotes : []).filter((entry) => entry?.draft?.quote && at - Number(entry.at || 0) <= SAVED_QUOTE_KEEP_MS);

/** Keeps a draft whose price waits at Accept (at most 3, for 30 days). */
export const keepSavedQuote = (state, draft, at = Date.now()) => {
  if (!state || !draft?.quote || draft.quote.accepted) return false;
  state.savedQuotes = [...freshQuotes(state, at), { at, draft: clone(draft) }].slice(-SAVED_QUOTES_MAX);
  return true;
};

/** The kept draft whose [Accept ₹X] (or smaller start) has this amount, taken out of the list; null when none. */
export const takeSavedQuote = (state, amount, at = Date.now()) => {
  const wanted = amountOf(amount);
  if (!state || !(wanted > 0)) return null;
  const list = freshQuotes(state, at);
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const quote = list[index].draft.quote;
    if (amountOf(quote.amount) === wanted || amountOf(quote.smaller?.amount) === wanted) {
      const [entry] = list.splice(index, 1);
      state.savedQuotes = list;
      return entry.draft;
    }
  }
  state.savedQuotes = list;
  return null;
};

// ---------------------------------------------------------------- 3.2: the AI never repeats the range
const RUPEE_RE = /(?:₹|rs\.?\s?|inr\s?)(\d[\d,]*(?:\.\d+)?)\s*(lakh|lakhs|lac|लाख|crore|करोड़|k)?/gi;
const RANGE_IN_TEXT_RE = /(?:₹|rs\.?\s?|inr\s?)\d[\d,.]*\s*(?:lakh|lakhs|lac|लाख|crore|करोड़|k)?\+?\s*(?:to|se|से|-|–|and)\s*(?:₹|rs\.?\s?|inr\s?)\d/i;

const rupeeAmounts = (text) => {
  const out = new Set();
  for (const match of String(text ?? "").matchAll(RUPEE_RE)) {
    const number = Number(match[1].replace(/,/g, ""));
    const unit = String(match[2] || "").toLowerCase();
    const factor = /^(lakh|lakhs|lac|लाख)$/.test(unit) ? 100000 : /^(crore|करोड़)$/.test(unit) ? 10000000 : unit === "k" ? 1000 : 1;
    if (Number.isFinite(number) && number > 0) out.add(Math.round(number * factor));
  }
  return out;
};

/** The prompt line that tells the AI the range was already said ("" when none was). */
export const rangeRule = (rangeLine) => {
  const line = String(rangeLine ?? "").replace(/\s+/g, " ").trim();
  return line
    ? `The client already has this price range from us: "${line.slice(0, 300)}". Never repeat it, and never give a price or a price range yourself in your reply.`
    : "";
};

/**
 * The AI's reply without the sentences that repeat the range line (its amounts, or any "₹X to ₹Y" range).
 * The reply is kept as it is when nothing else would be left.
 */
export const withoutRepeatedRange = (reply, rangeLine) => {
  const text = String(reply ?? "");
  if (!text || !rangeLine) return text;
  const said = rupeeAmounts(rangeLine);
  const sentences = text.match(/[^.!?।\n]+(?:[.!?।]+|$)\s*|\n+/g) || [text];
  const kept = sentences.filter((sentence) => {
    if (!/[₹]|\brs\.?\s?\d|\binr\s?\d/i.test(sentence)) return true;
    if (RANGE_IN_TEXT_RE.test(sentence)) return false;
    return ![...rupeeAmounts(sentence)].some((amount) => said.has(amount));
  });
  const out = kept.join("").replace(/\n{3,}/g, "\n\n").trim();
  return out && /[\p{L}]/u.test(out) ? out : text;
};
