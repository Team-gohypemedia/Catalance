// round 8 (W3): the website chat (Cata) price card. After the questions, a new chat shows ONE price with an
// Accept button (the same price as the WhatsApp bot, from the Sales Bot price table), and the proposal is
// written only after Accept (backend/src/utils/website-chat-price.js builds the message).
//
// The card is a normal chat message: its text, then numbered option lines, the last ones being
// "Accept ₹25,000" (one per price on offer) and "Talk to a human". GuestAIDemo shows it as a card with real
// buttons; an older screen still shows the options as chips. Pure: no React, no I/O.
//
//   parseWebsitePriceCard(content) → null | { blocks: [{ type: "text", text } | { type: "list", title, items }],
//                                             accepts: [{ label, amount }], others: [label] }
//   hasPriceCardBefore(messages, index) → true when an assistant message before `index` is a price card

const OPTION_LINE_RE = /^\s*(\d+)\.\s+(.+?)\s*$/;
const ACCEPT_RE = /^Accept\s+₹\s?([\d,]+)\b/i;
const LIST_ITEM_RE = /^\s*[-•]\s+(.+?)\s*$/;

const toAmount = (digits) => {
  const value = Number(String(digits || "").replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
};

const blocksOf = (text) =>
  String(text || "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map((lines) => {
      const items = lines.filter((line) => LIST_ITEM_RE.test(line));
      if (!items.length) return { type: "text", text: lines.join("\n") };
      const title = lines.filter((line) => !LIST_ITEM_RE.test(line)).join(" ");
      return { type: "list", title, items: items.map((line) => line.match(LIST_ITEM_RE)[1]) };
    });

/** The price card in an assistant message, or null when the message is not one. */
export const parseWebsitePriceCard = (content = "") => {
  if (typeof content !== "string" || !content.includes("₹")) return null;
  const lines = content.replace(/\r/g, "").split("\n");
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end -= 1;
  let start = end;
  while (start > 0 && OPTION_LINE_RE.test(lines[start - 1])) start -= 1;
  const options = lines.slice(start, end).map((line) => line.match(OPTION_LINE_RE)[2]);
  if (!options.length || options.length > 4) return null;
  const accepts = [];
  const others = [];
  for (const label of options) {
    const match = label.match(ACCEPT_RE);
    const amount = match ? toAmount(match[1]) : 0;
    if (amount) accepts.push({ label, amount });
    else others.push(label);
  }
  if (!accepts.length) return null;
  const blocks = blocksOf(lines.slice(0, start).join("\n"));
  if (!blocks.length) return null;
  return { blocks, accepts, others };
};

/** True when an assistant message before `index` is a price card (the proposal then carries the accepted price). */
export const hasPriceCardBefore = (messages = [], index = 0) =>
  (Array.isArray(messages) ? messages : [])
    .slice(0, Math.max(0, index))
    .some((message) => message?.role === "assistant" && parseWebsitePriceCard(message?.content) !== null);
