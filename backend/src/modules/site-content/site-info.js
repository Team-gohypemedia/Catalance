// Website details the team edits in Admin → Website content (round 8, W1). Pure: no Prisma, no env.
//
//   business  → the contact and business details shown on the contact page, the footer, the help button
//               and the legal pages: business name, GSTIN, address, email, WhatsApp number, phone for
//               calls (empty = the WhatsApp number) and hours. Edited once, used everywhere.
//   switches  → which public pages are on: the Marketplace page (off for launch) and the Campus page (on).
//   legal     → the five legal pages (terms, privacy, refund, fees, security): a title, a "last updated"
//               date and sections (a heading and a plain-text body: paragraphs and "- " bullet lines).
//
//   validateBusiness / validateSwitches / validateLegalPage(input, slug) → { value, errors: [{ field, message }] }
//   normalizeBusiness / normalizeSwitches / normalizeLegalPage(raw, slug) → value (lenient, never throws)
//   toPublicSiteInfo(business, switches)   → what GET /api/site-content/site-info returns (public fields only)
//   toPublicLegalPage(slug, page, business) → what GET /api/site-content/legal/:slug returns
//
// The default business details are the public details the senior asked for (2 Jan 2027, items 2.1 and
// 6.2): they show on the website until the Catalance LLP is registered and the team changes them here.
// src/shared/lib/site-info.js keeps the same defaults for the website (its test checks they match).

import { DEFAULT_LEGAL_PAGES, LEGAL_PAGE_SLUGS } from "./legal-defaults.js";

export { DEFAULT_LEGAL_PAGES, LEGAL_PAGE_SLUGS };

export const DEFAULT_BUSINESS = Object.freeze({
  businessName: "Go Hype Media",
  gstin: "07BWXPG9832Q2ZA",
  address: "1st Floor, 149, Kilokri Mandir Road, Kilokri, New Delhi 110014",
  email: "gourav@gohypemedia.com",
  // The Sales Bot's WhatsApp number (the one Admin → WhatsApp Inbox shows), with the country code.
  whatsappNumber: "918882855425",
  callNumber: "",
  hours: "Monday to Saturday, 9am to 9pm",
});

export const DEFAULT_SWITCHES = Object.freeze({
  // Off for launch (6.6): the page lists experts and services that are switched off.
  marketplacePublic: false,
  // On: the Campus link and /campus-connect work as today.
  campusPublic: true,
});

export const SITE_INFO_LIMITS = Object.freeze({
  businessName: 120,
  address: 300,
  email: 160,
  hours: 120,
  phoneDigits: { min: 10, max: 15 },
  title: 120,
  heading: 160,
  body: 8000,
  sections: { min: 1, max: 40 },
});

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Plain text only: anything that looks like an HTML tag is refused (the website shows text, never HTML).
const HTML_TAG_RE = /<\s*\/?\s*[a-z!][^>]*>/i;

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const multiLine = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** "+91 88828 55425", "088828 55425", "8882855425" → digits with the country code ("91..."), or "" when not a phone number. */
export const cleanPhoneNumber = (value) => {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  const { min, max } = SITE_INFO_LIMITS.phoneDigits;
  return digits.length >= min + 1 && digits.length <= max ? digits : "";
};

/** A real calendar date written YYYY-MM-DD. */
export const isValidDateText = (value) => {
  const match = DATE_RE.exec(String(value ?? "").trim());
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 2000 && year <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

// ---------------------------------------------------------------- business details

const cloneBusiness = () => ({ ...DEFAULT_BUSINESS });

export const validateBusiness = (input) => {
  const errors = [];
  const value = cloneBusiness();
  if (!isPlainObject(input)) return { value, errors: [{ field: "value", message: "Send the business details as an object." }] };
  const L = SITE_INFO_LIMITS;

  if (input.businessName !== undefined) {
    const name = oneLine(input.businessName);
    if (!name) errors.push({ field: "businessName", message: "Add the business name." });
    else if (name.length > L.businessName) errors.push({ field: "businessName", message: `Keep the business name under ${L.businessName} characters.` });
    else value.businessName = name;
  }
  if (input.gstin !== undefined) {
    const gstin = oneLine(input.gstin).toUpperCase().replace(/\s/g, "");
    if (gstin && !GSTIN_RE.test(gstin)) errors.push({ field: "gstin", message: "The GSTIN must be 15 characters, like 07ABCDE1234F1Z5 (or leave it empty)." });
    else value.gstin = gstin;
  }
  if (input.address !== undefined) {
    const address = oneLine(input.address);
    if (!address) errors.push({ field: "address", message: "Add the address." });
    else if (address.length > L.address) errors.push({ field: "address", message: `Keep the address under ${L.address} characters.` });
    else value.address = address;
  }
  if (input.email !== undefined) {
    const email = oneLine(input.email).toLowerCase();
    if (!email || !EMAIL_RE.test(email) || email.length > L.email) errors.push({ field: "email", message: "Add a valid email address." });
    else value.email = email;
  }
  if (input.whatsappNumber !== undefined) {
    const number = cleanPhoneNumber(input.whatsappNumber);
    if (!number) errors.push({ field: "whatsappNumber", message: "Add the WhatsApp number with the country code, like +91 98765 43210." });
    else value.whatsappNumber = number;
  }
  if (input.callNumber !== undefined) {
    const raw = oneLine(input.callNumber);
    const number = raw ? cleanPhoneNumber(raw) : "";
    if (raw && !number) errors.push({ field: "callNumber", message: "The phone number for calls must have 10 to 15 digits (or leave it empty to use the WhatsApp number)." });
    else value.callNumber = number;
  }
  if (input.hours !== undefined) {
    const hours = oneLine(input.hours);
    if (!hours) errors.push({ field: "hours", message: "Add the working hours." });
    else if (hours.length > L.hours) errors.push({ field: "hours", message: `Keep the hours under ${L.hours} characters.` });
    else value.hours = hours;
  }
  return { value, errors };
};

export const normalizeBusiness = (raw) => {
  const value = cloneBusiness();
  if (!isPlainObject(raw)) return value;
  for (const name of Object.keys(DEFAULT_BUSINESS)) {
    if (raw[name] === undefined) continue;
    const { value: checked, errors } = validateBusiness({ [name]: raw[name] });
    if (!errors.length) value[name] = checked[name];
  }
  return value;
};

// ---------------------------------------------------------------- page switches

export const validateSwitches = (input) => {
  const errors = [];
  const value = { ...DEFAULT_SWITCHES };
  if (!isPlainObject(input)) return { value, errors: [{ field: "value", message: "Send the page switches as an object." }] };
  for (const name of Object.keys(DEFAULT_SWITCHES)) {
    if (input[name] === undefined) continue;
    if (typeof input[name] !== "boolean") errors.push({ field: name, message: "A page switch must be on or off." });
    else value[name] = input[name];
  }
  return { value, errors };
};

export const normalizeSwitches = (raw) => {
  const value = { ...DEFAULT_SWITCHES };
  if (!isPlainObject(raw)) return value;
  for (const name of Object.keys(DEFAULT_SWITCHES)) {
    if (typeof raw[name] === "boolean") value[name] = raw[name];
  }
  return value;
};

// ---------------------------------------------------------------- legal pages

export const isLegalPageSlug = (slug) => LEGAL_PAGE_SLUGS.includes(String(slug ?? ""));

const cloneLegalPage = (slug) => {
  const page = DEFAULT_LEGAL_PAGES[slug] || DEFAULT_LEGAL_PAGES.terms;
  return { title: page.title, lastUpdated: page.lastUpdated, sections: page.sections.map((section) => ({ ...section })) };
};

export const validateLegalPage = (input, slug) => {
  const errors = [];
  const value = cloneLegalPage(slug);
  if (!isLegalPageSlug(slug)) return { value, errors: [{ field: "page", message: "That legal page does not exist." }] };
  if (!isPlainObject(input)) return { value, errors: [{ field: "value", message: "Send the page as an object." }] };
  const L = SITE_INFO_LIMITS;

  if (input.title !== undefined) {
    const title = oneLine(input.title);
    if (!title) errors.push({ field: "title", message: "Add the page title." });
    else if (title.length > L.title) errors.push({ field: "title", message: `Keep the title under ${L.title} characters.` });
    else if (HTML_TAG_RE.test(title)) errors.push({ field: "title", message: "Use plain text, not HTML." });
    else value.title = title;
  }
  if (input.lastUpdated !== undefined) {
    const date = oneLine(input.lastUpdated);
    if (!isValidDateText(date)) errors.push({ field: "lastUpdated", message: "The last updated date must be a real date (YYYY-MM-DD)." });
    else value.lastUpdated = date;
  }
  if (input.sections !== undefined) {
    if (!Array.isArray(input.sections)) {
      errors.push({ field: "sections", message: "Sections must be a list." });
    } else if (input.sections.length < L.sections.min || input.sections.length > L.sections.max) {
      errors.push({ field: "sections", message: `Keep between ${L.sections.min} and ${L.sections.max} sections.` });
    } else {
      const sections = [];
      input.sections.forEach((raw, index) => {
        const where = `Section ${index + 1}`;
        if (!isPlainObject(raw)) {
          errors.push({ field: `sections.${index}`, message: `${where}: not a section.` });
          return;
        }
        const heading = oneLine(raw.heading);
        const body = multiLine(raw.body);
        if (!heading) errors.push({ field: `sections.${index}.heading`, message: `${where}: add a heading.` });
        else if (heading.length > L.heading) errors.push({ field: `sections.${index}.heading`, message: `${where}: keep the heading under ${L.heading} characters.` });
        else if (HTML_TAG_RE.test(heading)) errors.push({ field: `sections.${index}.heading`, message: `${where}: use plain text, not HTML.` });
        if (!body) errors.push({ field: `sections.${index}.body`, message: `${where}: add the text.` });
        else if (body.length > L.body) errors.push({ field: `sections.${index}.body`, message: `${where}: keep the text under ${L.body} characters.` });
        else if (HTML_TAG_RE.test(body)) errors.push({ field: `sections.${index}.body`, message: `${where}: use plain text, not HTML. Start a line with "- " for a bullet.` });
        sections.push({ heading, body });
      });
      value.sections = sections;
    }
  }
  return { value, errors };
};

export const normalizeLegalPage = (raw, slug) => {
  const value = cloneLegalPage(slug);
  if (!isLegalPageSlug(slug) || !isPlainObject(raw)) return value;
  for (const name of ["title", "lastUpdated"]) {
    if (raw[name] === undefined) continue;
    const { value: checked, errors } = validateLegalPage({ [name]: raw[name] }, slug);
    if (!errors.length) value[name] = checked[name];
  }
  if (Array.isArray(raw.sections)) {
    const sections = raw.sections
      .slice(0, SITE_INFO_LIMITS.sections.max)
      .map((section) => {
        const { value: checked, errors } = validateLegalPage({ sections: [section] }, slug);
        return errors.length ? null : checked.sections[0];
      })
      .filter(Boolean);
    if (sections.length) value.sections = sections;
  }
  return value;
};

// ---------------------------------------------------------------- public payloads

/** GET /api/site-content/site-info: the public contact and business details and the page switches. */
export const toPublicSiteInfo = (rawBusiness, rawSwitches) => {
  const business = normalizeBusiness(rawBusiness);
  const switches = normalizeSwitches(rawSwitches);
  return {
    businessName: business.businessName,
    gstin: business.gstin,
    address: business.address,
    email: business.email,
    whatsappNumber: business.whatsappNumber,
    callNumber: business.callNumber || business.whatsappNumber,
    hours: business.hours,
    marketplacePublic: switches.marketplacePublic,
    campusPublic: switches.campusPublic,
  };
};

/** GET /api/site-content/legal/:slug: the page and the business details block shown with it. */
export const toPublicLegalPage = (slug, rawPage, rawBusiness) => {
  const page = normalizeLegalPage(rawPage, slug);
  const business = normalizeBusiness(rawBusiness);
  return {
    slug,
    title: page.title,
    lastUpdated: page.lastUpdated,
    sections: page.sections.map(({ heading, body }) => ({ heading, body })),
    business: { businessName: business.businessName, gstin: business.gstin, address: business.address, email: business.email },
  };
};
