// Approved WhatsApp message templates for the Sales Bot's messages outside the 24 h window (Admin → Sales
// Bot → Follow-ups → Templates, senior's doc control 9). Pure: no env, Prisma or network of its own
// (lib/whatsapp.js passes the config and fetch), so tests run on fakes.
//
//   TEMPLATE_KINDS                        the messages an admin picks a template for (follow-up 1/2/3, expert accepted, ...)
//   followUpTemplateKind(n)               → "followup_1" | "followup_2" | "followup_3"
//   templateValuesFor(kind, text)         → what goes into {{1}}, {{2}}, {{3}} for a kind (shown before a pick)
//   checkTemplatePicks(templates, { catalog, current }) → { ok, templates, errors }   (save-time check)
//   followUpKind(stage)                   → the older pick by stage: "quiet_price" | "quiet_proposal" | null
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

// Round 4 (B2): one template per follow-up number (followup_1/2/3) and "expert accepted". payment_reminder is the
// payment link the team sends from the Inbox (admin-links.js). quiet_price / quiet_proposal are the older picks
// (by stage): still used for follow-ups planned before the sequence, and when a follow-up number has no pick.
export const FOLLOWUP_TEMPLATE_KINDS = Object.freeze(["followup_1", "followup_2", "followup_3"]);
export const TEMPLATE_KINDS = Object.freeze([...FOLLOWUP_TEMPLATE_KINDS, "expert_accepted", "payment_reminder", "quiet_price", "quiet_proposal"]);
export const TEMPLATE_KIND_LABELS = Object.freeze({
  followup_1: "Follow-up 1",
  followup_2: "Follow-up 2",
  followup_3: "Follow-up 3",
  expert_accepted: "Expert accepted",
  payment_reminder: "Payment link sent by the team",
  quiet_price: "Older pick: quiet after the price",
  quiet_proposal: "Older pick: quiet after the proposal",
});
export const BODY_FILLS = Object.freeze(["the client's first name", "the title", "the message"]);
/** The template kind of follow-up number n (1, 2, 3). */
export const followUpTemplateKind = (n) => FOLLOWUP_TEMPLATE_KINDS[Number(n) - 1] || null;

// What each kind sends as {{2}} (the title) and {{3}} (the message): Bot Control → Messages keys.
export const TEMPLATE_TEXT_KEYS = Object.freeze({
  followup_1: { title: "sales.tpl_followup_title", message: "sales.followup_1" },
  followup_2: { title: "sales.tpl_followup_title", message: "sales.followup_2" },
  followup_3: { title: "sales.tpl_followup_title", message: "sales.followup_3" },
  expert_accepted: { title: "sales.tpl_accepted_title", message: "sales.accepted_one" },
  payment_reminder: { title: null, message: "sales.pay_link_resent", fixedTitle: "Payment link" },
  quiet_price: { title: "sales.tpl_followup_title", message: "sales.followup_1" },
  quiet_proposal: { title: "sales.tpl_followup_title", message: "sales.followup_1" },
});

/**
 * What goes into {{1}}, {{2}} and {{3}} for a kind, before any template is picked, so a matching template can
 * be made in Meta: [{ param, gets, example }]. text(key) → the current words of a Bot Control message (or "").
 */
export const templateValuesFor = (kind, text = () => "") => {
  const keys = TEMPLATE_TEXT_KEYS[kind] || TEMPLATE_TEXT_KEYS.followup_1;
  const read = (key) => {
    try {
      return key ? String(text(key) || "").replace(/\s*\n+\s*/g, " ").trim() : "";
    } catch {
      return "";
    }
  };
  return [
    { param: "{{1}}", gets: BODY_FILLS[0], example: "Priya" },
    { param: "{{2}}", gets: `${BODY_FILLS[1]}${keys.title ? ` (Bot Control → Messages: ${keys.title})` : ""}`, example: keys.fixedTitle || read(keys.title) },
    { param: "{{3}}", gets: `${BODY_FILLS[2]} (Bot Control → Messages: ${keys.message})`, example: read(keys.message) },
  ];
};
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

/**
 * A dynamic link button whose fixed part (the text before its {{n}}) is broken in Meta, e.g.
 * "https://catalance.in/%7B%7B1%7D%7D{{1}}": a literal "{{1}}" typed into the fixed part, so every link opens
 * "catalance.in/{{1}}freelancer/..." (404). Also a bare host with no slash before {{n}} (our value has none).
 * Returns null when the button is fine (or there is no dynamic link button), else { url, fixed, reason }.
 */
export const urlButtonProblem = (template) => {
  const buttons = Array.isArray(componentOf(template, "BUTTONS")?.buttons) ? componentOf(template, "BUTTONS").buttons : [];
  for (const entry of buttons) {
    if (String(entry?.type || "").toUpperCase() !== "URL") continue;
    const url = String(entry?.url || "");
    const at = url.indexOf("{{");
    if (at < 0) continue;
    const fixed = url.slice(0, at);
    if (/%7B|%7D|[{}]/i.test(fixed)) return { url, fixed, reason: "The link's fixed part has a typed {{1}} in it" };
    if (/^https?:\/\/[^/]+$/i.test(fixed)) return { url, fixed, reason: "The link has no / between the site and {{1}}" };
  }
  return null;
};

/** "https://catalance.in/%7B%7B1%7D%7D{{1}}" -> "https://catalance.in" (null when it can't be read). */
const originOf = (url) => {
  try {
    return new URL(String(url || "").split("{{")[0]).origin;
  } catch {
    return null;
  }
};

/**
 * How a notification's page link goes out with `templateName`, given Meta's approved templates:
 *   { mode: "button" }: on the template's link button (as before; also when the list can't be read);
 *   { mode: "text", templateName, origin, problem }: the button's link is broken in Meta, so the message goes
 *     out with `textTemplateName` (no link button, the same 3 values: first name, title, message) and the full
 *     link at the end of the message. Once the template is fixed in Meta this returns "button" again.
 */
export const notificationLinkRoute = ({ templates, templateName, textTemplateName = "catalance_notification" } = {}) => {
  const list = Array.isArray(templates) ? templates : [];
  const named = list.find((entry) => entry?.name === templateName);
  const problem = named ? urlButtonProblem(named) : null;
  if (!problem) return { mode: "button" };
  const textTemplate = list.find((entry) => entry?.name === textTemplateName);
  const origin = originOf(problem.url);
  if (!textTemplate || !origin) return { mode: "button", problem };
  const shape = templateShape(textTemplate);
  const fits = shape.bodyParams === MAX_BODY_FILLS && !shape.paramNames && shape.header !== "media" && shape.header !== "text" && !shape.button;
  return fits ? { mode: "text", templateName: textTemplateName, origin, problem } : { mode: "button", problem };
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
  const linkProblem = urlButtonProblem(template);
  if (linkProblem) warnings.push(`Its link button is broken in Meta (${linkProblem.url}): ${linkProblem.reason}, so every link would open a wrong page. Fix the button link in WhatsApp Manager to the site address followed by {{1}}, e.g. https://catalance.in/{{1}}.`);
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

/** Why a template's shape can't be filled (a plain sentence for the admin), or null when it can. */
export const unusableReason = (shape, name = "This template") => {
  const label = `"${name}"`;
  if (Number(shape?.bodyParams) > MAX_BODY_FILLS) {
    return `${label} needs ${shape.bodyParams} values, but this message fills only ${MAX_BODY_FILLS}: {{1}} ${BODY_FILLS[0]}, {{2}} ${BODY_FILLS[1]}, {{3}} ${BODY_FILLS[2]}. Pick a template with at most ${MAX_BODY_FILLS} values.`;
  }
  if (shape?.header === "media") return `${label} has a picture, video, document or location header, which this message can't send. Pick a template with a text header or none.`;
  if (shape?.button === "other") return `${label} has a button that needs a value this message can't fill (a code, a catalogue or a second link). Pick another template.`;
  return null;
};

/**
 * Round 4 (B2): checks the admin's template picks before they are saved. catalog: Meta's approved list
 * ({ ok, templates }), or null when it can't be read. A pick that is in Meta's list gets Meta's real shape (so
 * the saved number of values is always right); a pick missing from a list Meta did send, or one that can't be
 * filled, is refused. Only picks that changed (vs `current`) are checked against Meta.
 * → { ok, templates, errors: [{ path, message }] }
 */
export const checkTemplatePicks = (templates = {}, { catalog = null, current = {} } = {}) => {
  const out = {};
  const errors = [];
  const list = catalog?.ok && Array.isArray(catalog.templates) ? catalog.templates : null;
  for (const [kind, raw] of Object.entries(templates || {})) {
    const pick = raw && typeof raw === "object" ? { ...raw } : { name: "", language: "" };
    const name = cleanName(pick.name);
    if (!name) {
      out[kind] = { name: "", language: "" };
      continue;
    }
    const before = current?.[kind] || {};
    const changed = cleanName(before.name) !== name || cleanLanguage(before.language) !== cleanLanguage(pick.language);
    const label = TEMPLATE_KIND_LABELS[kind] || kind;
    let shape = {
      bodyParams: Number.isInteger(pick.bodyParams) ? pick.bodyParams : MAX_BODY_FILLS,
      ...(Array.isArray(pick.paramNames) && pick.paramNames.length ? { paramNames: pick.paramNames.map(String) } : {}),
      header: pick.header || "",
      button: pick.button || "",
      buttonIndex: Number.isInteger(pick.buttonIndex) ? pick.buttonIndex : 0,
    };
    if (list && changed) {
      const found = list.find((entry) => entry?.name === name && (!cleanLanguage(pick.language) || entry?.language === cleanLanguage(pick.language)));
      if (!found) {
        errors.push({ path: `templates.${kind}`, message: `${label}: "${name}" (${cleanLanguage(pick.language) || "no language"}) is not in WhatsApp's approved list. Refresh the list and pick again.` });
        continue;
      }
      shape = templateShape(found);
      pick.language = found.language;
    }
    const reason = changed ? unusableReason(shape, name) : null;
    if (reason) {
      errors.push({ path: `templates.${kind}`, message: `${label}: ${reason}` });
      continue;
    }
    out[kind] = {
      name,
      language: cleanLanguage(pick.language),
      bodyParams: shape.bodyParams,
      ...(shape.paramNames ? { paramNames: shape.paramNames } : {}),
      header: shape.header || "",
      button: shape.button || "",
      buttonIndex: shape.buttonIndex || 0,
    };
  }
  return { ok: errors.length === 0, templates: out, errors };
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
