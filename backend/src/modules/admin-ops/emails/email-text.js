// Small pure helpers for automatic emails (round 4, E2): no emojis, placeholders, plain text to HTML.

// Pictographs (emoji) and their joiners. Kept: (c), (r), TM and the simple arrows some texts use.
const EMOJI_RE = /(?![\u00A9\u00AE\u2122\u2194-\u2199\u21A9\u21AA])\p{Extended_Pictographic}/gu;
const JOINERS_RE = /\u200D|\uFE0E|\uFE0F|\u20E3|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}]/gu;

/** The text without emojis (and without the double spaces they leave). */
export const stripEmojis = (value) => {
  if (value === null || value === undefined) return value;
  const text = String(value);
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200D|\uFE0F/u.test(text)) return text;
  return text
    .replace(EMOJI_RE, "")
    .replace(JOINERS_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([!.,:;?])/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .trim();
};

export const hasEmoji = (value) => /\p{Extended_Pictographic}/u.test(String(value ?? "").replace(/[\u00A9\u00AE\u2122\u2194-\u2199\u21A9\u21AA]/g, ""));

/** "{name}" style placeholders. Unknown names become "" (never the raw braces). */
export const renderPlaceholders = (template, vars = {}) =>
  String(template ?? "").replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (_match, name) => {
    const value = vars?.[name];
    return value === null || value === undefined ? "" : String(value);
  });

export const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// round 6 (R3): web links in the team's text are clickable (the password reset and meeting links).
const URL_IN_ESCAPED_RE = /https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+/g;
const linkify = (escaped) =>
  escaped.replace(URL_IN_ESCAPED_RE, (url) => {
    const tail = (url.match(/[.,;:!?)\]]+$/) || [""])[0];
    const clean = tail ? url.slice(0, -tail.length) : url;
    return `<a href="${clean}">${clean}</a>${tail}`;
  });

/** Plain text (paragraphs split by blank lines, single new lines kept) as simple HTML. */
export const textToHtml = (text) =>
  String(text ?? "")
    .trim()
    .split(/\n{2,}/)
    .map((block) => `<p>${linkify(escapeHtml(block)).replace(/\n/g, "<br>")}</p>`)
    .join("\n");

/** HTML as one line of plain text (for {message} and merged emails). */
export const htmlToText = (html) =>
  String(html ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

/** The first "quoted" name in a notification message (usually the project title), or "". */
export const quotedName = (message) => {
  const match = String(message ?? "").match(/"([^"\n]{1,160})"/);
  return match ? match[1] : "";
};

export const clip = (value, max = 300) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
