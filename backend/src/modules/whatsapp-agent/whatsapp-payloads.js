// Pure builders for WhatsApp Cloud API message objects. Every builder clamps to Meta's limits so a
// long project title or freelancer name can never make Meta reject the whole message.

export const LIMITS = Object.freeze({
  TEXT_BODY: 4096,
  INTERACTIVE_BODY: 1024,
  HEADER_TEXT: 60,
  FOOTER_TEXT: 60,
  REPLY_BUTTONS: 3,
  REPLY_BUTTON_TITLE: 20,
  BUTTON_ID: 256,
  LIST_BUTTON_TEXT: 20,
  LIST_ROWS: 10,
  LIST_SECTION_TITLE: 24,
  LIST_ROW_TITLE: 24,
  LIST_ROW_DESCRIPTION: 72,
  CTA_DISPLAY_TEXT: 20,
});

export const clamp = (value, max) => {
  const text = String(value ?? "").replace(/\r/g, "").trim();
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, max);
  return `${text.slice(0, max - 1).trimEnd()}…`;
};

const optionalPart = (text, max) => {
  const clean = clamp(text, max);
  return clean ? { text: clean } : null;
};

export const buildText = (body) => ({
  type: "text",
  text: { preview_url: false, body: clamp(body, LIMITS.TEXT_BODY) || "…" },
});

/**
 * Up to 3 reply buttons: [{ id, title }]. Optional `image` (an https URL) becomes an image header
 * (WhatsApp allows text, image, video or document headers on reply-button messages); it wins over
 * a text `header`.
 */
export const buildButtons = ({ body, buttons = [], header = null, footer = null, image = null }) => {
  const seen = new Set();
  const cleanButtons = buttons
    .filter((button) => button && button.id && button.title)
    .map((button) => ({
      id: String(button.id).slice(0, LIMITS.BUTTON_ID),
      title: clamp(button.title, LIMITS.REPLY_BUTTON_TITLE),
    }))
    .filter((button) => (seen.has(button.id) ? false : seen.add(button.id)))
    .slice(0, LIMITS.REPLY_BUTTONS);

  if (!cleanButtons.length) return buildText(body);

  const interactive = {
    type: "button",
    body: { text: clamp(body, LIMITS.INTERACTIVE_BODY) || "…" },
    action: {
      buttons: cleanButtons.map((button) => ({ type: "reply", reply: button })),
    },
  };
  const headerPart = optionalPart(header, LIMITS.HEADER_TEXT);
  if (headerPart) interactive.header = { type: "text", ...headerPart };
  const imageLink = typeof image === "string" ? image.trim() : String(image?.link || "").trim();
  if (imageLink && /^https:\/\//i.test(imageLink)) interactive.header = { type: "image", image: { link: imageLink } };
  const footerPart = optionalPart(footer, LIMITS.FOOTER_TEXT);
  if (footerPart) interactive.footer = footerPart;
  return { type: "interactive", interactive };
};

/** Single-section list with up to 10 rows: [{ id, title, description }]. */
export const buildList = ({ body, buttonText = "View options", rows = [], sectionTitle = "Options", header = null, footer = null }) => {
  const seen = new Set();
  const cleanRows = rows
    .filter((row) => row && row.id && row.title)
    .map((row) => {
      const entry = {
        id: String(row.id).slice(0, 200),
        title: clamp(row.title, LIMITS.LIST_ROW_TITLE),
      };
      const description = clamp(row.description, LIMITS.LIST_ROW_DESCRIPTION);
      if (description) entry.description = description;
      return entry;
    })
    .filter((row) => (seen.has(row.id) ? false : seen.add(row.id)))
    .slice(0, LIMITS.LIST_ROWS);

  if (!cleanRows.length) return buildText(body);

  const interactive = {
    type: "list",
    body: { text: clamp(body, LIMITS.INTERACTIVE_BODY) || "…" },
    action: {
      button: clamp(buttonText, LIMITS.LIST_BUTTON_TEXT) || "View",
      sections: [{ title: clamp(sectionTitle, LIMITS.LIST_SECTION_TITLE) || "Options", rows: cleanRows }],
    },
  };
  const headerPart = optionalPart(header, LIMITS.HEADER_TEXT);
  if (headerPart) interactive.header = { type: "text", ...headerPart };
  const footerPart = optionalPart(footer, LIMITS.FOOTER_TEXT);
  if (footerPart) interactive.footer = footerPart;
  return { type: "interactive", interactive };
};

/** A message with one URL button (opens the website). */
export const buildCtaUrl = ({ body, displayText = "Open website", url, header = null, footer = null }) => {
  const safeUrl = String(url || "").trim();
  if (!/^https:\/\//i.test(safeUrl) && !/^http:\/\/localhost/i.test(safeUrl)) {
    return buildText(`${body}\n${safeUrl}`.trim());
  }
  const interactive = {
    type: "cta_url",
    body: { text: clamp(body, LIMITS.INTERACTIVE_BODY) || "…" },
    action: {
      name: "cta_url",
      parameters: {
        display_text: clamp(displayText, LIMITS.CTA_DISPLAY_TEXT) || "Open",
        url: safeUrl,
      },
    },
  };
  const headerPart = optionalPart(header, LIMITS.HEADER_TEXT);
  if (headerPart) interactive.header = { type: "text", ...headerPart };
  const footerPart = optionalPart(footer, LIMITS.FOOTER_TEXT);
  if (footerPart) interactive.footer = footerPart;
  return { type: "interactive", interactive };
};

/** Plain-text summary of a message object, used for DB logging and the simulator. */
export const describeMessage = (message = {}) => {
  if (message.type === "text") return message.text?.body || "";
  const interactive = message.interactive || {};
  const body = interactive.body?.text || "";
  if (interactive.type === "button") {
    const titles = (interactive.action?.buttons || []).map((b) => `[${b.reply?.title}]`).join(" ");
    return `${body}\n${titles}`.trim();
  }
  if (interactive.type === "list") {
    const rows = (interactive.action?.sections || [])
      .flatMap((section) => section.rows || [])
      .map((row) => `- ${row.title}${row.description ? ` (${row.description})` : ""}`)
      .join("\n");
    return `${body}\n${rows}`.trim();
  }
  if (interactive.type === "cta_url") {
    return `${body}\n[${interactive.action?.parameters?.display_text}] ${interactive.action?.parameters?.url}`.trim();
  }
  return body;
};

export const formatInr = (amount) => {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return "Not set";
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
};
