// Approved WhatsApp message templates for the Sales Bot's messages outside the 24 h window (Admin → Sales
// Bot → Follow-ups → Templates, senior's doc control 9). Pure: no env, Prisma or network of its own
// (lib/whatsapp.js passes the config and fetch), so tests run on fakes.
//
//   TEMPLATE_KINDS                        the four follow-ups an admin picks a template for
//   followUpKind(stage)                   → "quiet_price" (stage options) | "quiet_proposal" (name, proposal) | null
//   fetchApprovedTemplates({ wabaId, accessToken, graphVersion, fetchImpl, maxPages })
//                                         → { ok: true, templates } | { ok: false, reason, error }   (never throws)
//   templateShape(template)               → { bodyParams, paramNames, header, button, buttonIndex }
//   describeTemplate(template)            → { name, language, category, body, shape, fills, warnings, usable }
//   pickedTemplate(followups, kind)       → the admin's pick for `kind`, ready to send, or null (use the default)
//   templateComponents({ shape, firstName, title, message, link }) → the Meta `components` of one send
//
// What we fill, in order: body {{1}} the client's first name, {{2}} the title, {{3}} the message (a named
// template gets the same values in the order its names appear). A text header with a value gets the
// title; a URL button with a value gets the page path (the proposal page, or "client" when there is none).
// A template needing more than 3 body values, a picture/video/document header or another button value
// can't be filled: it is listed with a warning and the default template goes out instead.

export const TEMPLATE_KINDS = Object.freeze(["quiet_price", "quiet_proposal", "payment_reminder", "expert_accepted"]);
export const TEMPLATE_KIND_LABELS = Object.freeze({
  quiet_price: "Quiet after the price",
  quiet_proposal: "Quiet after the proposal",
  payment_reminder: "Payment reminder",
  expert_accepted: "Expert accepted",
});
export const BODY_FILLS = Object.freeze(["the client's first name", "the title", "the message"]);
export const NO_LINK_PATH = "client"; // a URL button's value when the message has no page of its own
export const DEFAULT_GRAPH_VERSION = "v21.0";
const MAX_BODY_FILLS = BODY_FILLS.length;

/** The follow-up kind of a lead's stage: options = quiet after the price; name / proposal = quiet after the proposal. */
export const followUpKind = (stage) => {
  if (stage === "options") return "quiet_price";
  if (stage === "name" || stage === "proposal") return "quiet_proposal";
  return null;
};

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const placeholdersOf = (text) => [...String(text || "").matchAll(PLACEHOLDER_RE)].map((match) => match[1]);
const componentOf = (template, type) => (Array.isArray(template?.components) ? template.components : []).find((c) => String(c?.type || "").toUpperCase() === type) || null;

/** What a template needs at send time: body values (and their names), a header value, a button value. */
export const templateShape = (template) => {
  const body = componentOf(template, "BODY");
  const names = [...new Set(placeholdersOf(body?.text))];
  const named = names.some((name) => !/^\d+$/.test(name));
  const header = componentOf(template, "HEADER");
  const headerFormat = String(header?.format || "TEXT").toUpperCase();
  let headerNeed = "";
  if (header && headerFormat === "TEXT" && placeholdersOf(header.text).length) headerNeed = "text";
  else if (header && ["IMAGE", "VIDEO", "DOCUMENT", "LOCATION"].includes(headerFormat)) headerNeed = "media";
  let button = "";
  let buttonIndex = 0;
  const buttons = Array.isArray(componentOf(template, "BUTTONS")?.buttons) ? componentOf(template, "BUTTONS").buttons : [];
  buttons.forEach((entry, index) => {
    const type = String(entry?.type || "").toUpperCase();
    if (type === "URL" && placeholdersOf(entry.url).length) {
      if (!button) {
        button = "url";
        buttonIndex = index;
      } else button = "other"; // two dynamic buttons: we only fill one
    } else if (["COPY_CODE", "OTP", "CATALOG", "MPM"].includes(type)) button = "other";
  });
  return {
    bodyParams: named ? names.length : names.reduce((max, name) => Math.max(max, Number(name) || 0), 0),
    ...(named ? { paramNames: names } : {}),
    header: headerNeed,
    button,
    buttonIndex,
  };
};

/** Can we fill this shape? */
const usableShape = (shape) => shape.bodyParams <= MAX_BODY_FILLS && shape.header !== "media" && shape.button !== "other";

/** One template as the admin page shows it: what each {{n}} gets, and plain warnings. */
export const describeTemplate = (template) => {
  const shape = templateShape(template);
  const names = shape.paramNames || Array.from({ length: shape.bodyParams }, (_, i) => String(i + 1));
  const fills = names.map((name, i) => ({ param: `{{${name}}}`, gets: BODY_FILLS[i] || null }));
  const warnings = [];
  if (shape.bodyParams > MAX_BODY_FILLS) {
    warnings.push(`It needs ${shape.bodyParams} values but we fill ${MAX_BODY_FILLS} (first name, title, message). It can't be used: the default template goes out instead.`);
  } else if (shape.bodyParams < MAX_BODY_FILLS) {
    warnings.push(
      shape.bodyParams === 0
        ? "It has no values: the client sees only its fixed words, without our message."
        : `It has ${shape.bodyParams} value${shape.bodyParams === 1 ? "" : "s"}: ${BODY_FILLS.slice(shape.bodyParams).join(" and ")} ${shape.bodyParams === 2 ? "is" : "are"} left out.`
    );
  }
  if (shape.header === "media") warnings.push("Its header needs a picture, video, document or location. We can't send that: the default template goes out instead.");
  if (shape.header === "text") warnings.push("Its header has a value: we put the title there.");
  if (shape.button === "other") warnings.push("A button needs a value we can't fill (a code, catalogue or second link). The default template goes out instead.");
  if (shape.button === "url") warnings.push(`Its link button has a value: we put the page path there (the proposal page, or "${NO_LINK_PATH}" when there is none).`);
  return {
    name: String(template?.name || ""),
    language: String(template?.language || ""),
    category: String(template?.category || ""),
    status: String(template?.status || ""),
    body: String(componentOf(template, "BODY")?.text || ""),
    shape,
    fills,
    warnings,
    usable: usableShape(shape),
  };
};

const cleanName = (value) => String(value ?? "").trim();
const cleanLanguage = (value) => String(value ?? "").trim();

/**
 * The admin's template for `kind` (settings followups.templates[kind]) ready to send: { name, language, shape }.
 * null when none is picked or it can't be filled (the caller then uses followups.templateName, then the default).
 * A pick saved without its shape (an older or hand-made setting) is sent like the default template: 3 body values.
 */
export const pickedTemplate = (followups, kind) => {
  const entry = followups?.templates?.[kind];
  const name = cleanName(entry?.name);
  if (!name) return null;
  const shape = {
    bodyParams: Number.isInteger(entry?.bodyParams) ? entry.bodyParams : MAX_BODY_FILLS,
    ...(Array.isArray(entry?.paramNames) && entry.paramNames.length ? { paramNames: entry.paramNames.map(String) } : {}),
    header: entry?.header === "text" || entry?.header === "media" ? entry.header : "",
    button: entry?.button === "url" || entry?.button === "other" ? entry.button : "",
    buttonIndex: Number.isInteger(entry?.buttonIndex) ? entry.buttonIndex : 0,
  };
  if (!usableShape(shape)) return null;
  return { name, language: cleanLanguage(entry?.language) || null, shape };
};

/** A site path for a URL button value: "https://x/client/proposal?id=1" → "client/proposal?id=1". */
export const buttonPath = (link) => String(link || "").replace(/^https?:\/\/[^/]+/i, "").replace(/^\/+/, "") || NO_LINK_PATH;

/**
 * The Meta components for one send of a picked template. Values are already cleaned by the caller
 * (no new lines, no dashes or emojis); an empty one gets a plain word (Meta refuses empty values).
 */
export const templateComponents = ({ shape, firstName = "there", title = "Update", message = "", link = null } = {}) => {
  const values = [String(firstName || "there").slice(0, 60), String(title || "Update").slice(0, 60), String(message || title || "Update").slice(0, 500)];
  const components = [];
  if (shape?.header === "text") components.push({ type: "header", parameters: [{ type: "text", text: values[1] }] });
  const count = Math.min(Number(shape?.bodyParams) || 0, MAX_BODY_FILLS);
  if (count > 0) {
    const names = Array.isArray(shape?.paramNames) ? shape.paramNames : null;
    components.push({
      type: "body",
      parameters: values.slice(0, count).map((text, i) => (names ? { type: "text", parameter_name: names[i], text } : { type: "text", text })),
    });
  }
  if (shape?.button === "url") {
    components.push({ type: "button", sub_type: "url", index: String(Number(shape.buttonIndex) || 0), parameters: [{ type: "text", text: buttonPath(link) }] });
  }
  return components;
};

// ------------------------------------------------------------------ listing (Meta Graph API)
const plainError = (reason, error) => ({ ok: false, reason, error });

/** Meta's error → one plain sentence for the admin (never the token). */
const explainMetaError = (status, payload) => {
  const error = payload?.error || {};
  const code = Number(error.code);
  if (code === 190) return plainError("bad_token", "The WhatsApp access token (WHATSAPP_ACCESS_TOKEN) is not valid or has expired.");
  if ([10, 200, 3].includes(code) || status === 403) {
    return plainError("no_permission", "The WhatsApp access token can't read message templates: it needs the whatsapp_business_management permission for this business account.");
  }
  if (code === 100 || status === 404) return plainError("bad_waba", "Meta did not find that WhatsApp Business Account. Check WHATSAPP_WABA_ID on the server.");
  const said = String(error.error_user_msg || error.message || "").replace(/\s+/g, " ").trim().slice(0, 200);
  return plainError("meta_error", said ? `Meta could not list the templates: ${said}` : `Meta could not list the templates (HTTP ${status}).`);
};

const cleanTemplate = (entry) => ({
  name: String(entry?.name || ""),
  language: String(entry?.language || ""),
  status: String(entry?.status || ""),
  category: String(entry?.category || ""),
  components: Array.isArray(entry?.components) ? entry.components : [],
});

/**
 * GET /{WABA_ID}/message_templates?status=APPROVED (name, language, status, category, components), every
 * page (at most `maxPages` of 100). Never throws: a missing id or token, no permission or Meta being down
 * gives { ok: false, reason, error } with a plain sentence for the admin.
 */
export const fetchApprovedTemplates = async ({ wabaId, accessToken, graphVersion = DEFAULT_GRAPH_VERSION, fetchImpl = globalThis.fetch, maxPages = 10 } = {}) => {
  const id = String(wabaId || "").trim();
  const token = String(accessToken || "").trim();
  if (!id) return plainError("no_waba", "Set WHATSAPP_WABA_ID (the WhatsApp Business Account id) on the server to list the approved templates.");
  if (!/^\d{5,25}$/.test(id)) return plainError("bad_waba", "WHATSAPP_WABA_ID on the server doesn't look like a WhatsApp Business Account id (digits only).");
  if (!token) return plainError("no_token", "Set WHATSAPP_ACCESS_TOKEN on the server to list the approved templates.");
  if (typeof fetchImpl !== "function") return plainError("no_fetch", "This server can't reach Meta (no fetch in this Node.js).");
  const version = String(graphVersion || DEFAULT_GRAPH_VERSION).trim().replace(/^\/+|\/+$/g, "") || DEFAULT_GRAPH_VERSION;
  const query = new URLSearchParams({ status: "APPROVED", fields: "name,language,status,category,components", limit: "100" });
  let url = `https://graph.facebook.com/${encodeURIComponent(version)}/${id}/message_templates?${query}`;
  const templates = [];
  for (let page = 0; url && page < Math.max(1, Number(maxPages) || 1); page += 1) {
    let response;
    let payload = null;
    try {
      response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
      payload = await response.json().catch(() => null);
    } catch {
      return plainError("network", "Could not reach Meta to list the templates. Try again in a minute.");
    }
    if (!response?.ok) return explainMetaError(Number(response?.status) || 0, payload);
    for (const entry of Array.isArray(payload?.data) ? payload.data : []) {
      if (String(entry?.status || "APPROVED").toUpperCase() === "APPROVED" && entry?.name) templates.push(cleanTemplate(entry));
    }
    const next = String(payload?.paging?.next || "");
    url = /^https:\/\/graph\.facebook\.com\//.test(next) ? next : "";
  }
  templates.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language));
  return { ok: true, templates };
};
