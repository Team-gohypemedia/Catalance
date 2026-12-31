// Edit details and Change price on the PM project page, in plain words:
// PATCH /pm/projects/:id/edit and GET /pm/projects/:id/edit-preview?budget=N
// (pm.module.controller.js editPmProject / previewPmProjectEdit). Pure: no React and no network,
// so node:test covers it (src/shared/lib/__tests__/pm-project-price.test.mjs).

import { formatRupees } from "./pm-plain.js";

// The server's limits (pm.module.controller.js).
export const PRICE_MIN = 1000;
export const PRICE_MAX = 2147483647;
export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 5000;
export const TIMELINE_MAX = 120;
export const PRICE_REASON_MAX = 500;
export const PAUSE_REASON_MAX = 300;

const asArray = (value) => (Array.isArray(value) ? value : []);
const upper = (value) => String(value ?? "").trim().toUpperCase();
const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export const INSTALLMENT_STATUS_WORDS = Object.freeze({ PAID: "Paid", DUE: "Due now", UPCOMING: "Later" });

/** "Paid", "Due now", "Later"; an unknown status keeps its own words. */
export const installmentStatusLabel = (status) => {
  const key = upper(status);
  if (INSTALLMENT_STATUS_WORDS[key]) return INSTALLMENT_STATUS_WORDS[key];
  return key ? key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, " ") : "";
};

/**
 * A typed price ("₹85,000", "85000", "85,000") → { ok: true, value } or { ok: false, message }.
 * Whole rupees before GST, at least ₹1,000, like the server.
 */
export const parsePriceInput = (input) => {
  const cleaned = String(input ?? "")
    .replace(/[₹,\s]/g, "")
    .replace(/^(?:rs\.?|inr)/i, "");
  if (!cleaned) return { ok: false, empty: true, message: "Type the new price." };
  if (!/^\d{1,10}$/.test(cleaned)) {
    return { ok: false, message: "Type the price in whole rupees, for example 25000." };
  }
  const value = Number(cleaned);
  if (value > PRICE_MAX) return { ok: false, message: "That price is too big." };
  if (value < PRICE_MIN) {
    return { ok: false, message: `The price must be at least ${formatRupees(PRICE_MIN)} (before GST).` };
  }
  return { ok: true, value };
};

/**
 * The parts of a payment plan before and after a new price, matched by sequence.
 * → [{ sequence, label, percentage, oldAmount, newAmount, status, statusLabel, changed }]
 * oldAmount / newAmount are null when a part is missing on that side.
 */
export const buildPriceRows = (before, after) => {
  const oldParts = asArray(before?.installments);
  const newParts = asArray(after?.installments);
  const sequences = [];
  [...oldParts, ...newParts].forEach((part) => {
    const sequence = Number(part?.sequence);
    if (Number.isFinite(sequence) && !sequences.includes(sequence)) sequences.push(sequence);
  });
  sequences.sort((left, right) => left - right);

  return sequences.map((sequence) => {
    const oldPart = oldParts.find((part) => Number(part?.sequence) === sequence) || null;
    const newPart = newParts.find((part) => Number(part?.sequence) === sequence) || null;
    const source = newPart || oldPart || {};
    const oldAmount = toNumber(oldPart?.amount);
    const newAmount = toNumber(newPart?.amount);
    const status = upper(source.status) || (source.isPaid ? "PAID" : source.isDue ? "DUE" : "UPCOMING");
    return {
      sequence,
      label: String(source.label || `Part ${sequence}`),
      percentage: toNumber(source.percentage),
      oldAmount,
      newAmount,
      status,
      statusLabel: installmentStatusLabel(status),
      changed: oldAmount !== newAmount,
    };
  });
};

/** What the client already paid (before GST), from a plan or the project's spent. 0 when nothing. */
export const paidSoFar = (plan, spent) => {
  const fromPlan = toNumber(plan?.paidAmount);
  if (fromPlan !== null) return Math.max(0, fromPlan);
  const fromSpent = toNumber(spent);
  return fromSpent !== null ? Math.max(0, fromSpent) : 0;
};

/** "" when the price can change here; else why not (the server refuses a change after a payment). */
export const priceChangeBlockedMessage = (paid) => {
  const amount = toNumber(paid) || 0;
  return amount > 0 ? `The client has already paid ${formatRupees(amount)}. To change the price now, ask an admin.` : "";
};

/** One payment link that will be (or was) cancelled: "Part 2 · ₹30,090". */
export const describeCancelledLink = (link) => {
  const label = String(link?.label || (link?.installment ? `Part ${link.installment}` : "Payment link"));
  const total = toNumber(link?.oldAmount?.total);
  return total ? `${label} · ${formatRupees(total)}` : label;
};

/** "Expert's share: ₹40,000 → ₹45,000", or "" when there is no share to show. */
export const describeExpertShare = (share) => {
  if (!share || typeof share !== "object") return "";
  const from = toNumber(share.from);
  const to = toNumber(share.to);
  if (from === null && to === null) return "";
  return `Expert's share: ${from === null ? "unknown" : formatRupees(from)} → ${to === null ? "unknown" : formatRupees(to)}`;
};

const FIELD_WORDS = Object.freeze({
  title: "Title",
  description: "Description",
  timeline: "Deadline / timeline",
  budget: "Price",
});

const quoteShort = (value, max = 60) => {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "none";
  return `"${clean.length > max ? `${clean.slice(0, max - 1)}…` : clean}"`;
};

/** One server change ({ field, from, to }) in words: 'Title: "Old" → "New"', "Price: ₹85,000 → ₹90,000". */
export const describeChange = (change) => {
  const field = String(change?.field || "");
  const name = FIELD_WORDS[field] || field;
  if (field === "budget") {
    const from = toNumber(change?.from);
    return `${name}: ${from === null ? "none" : formatRupees(from)} → ${formatRupees(change?.to)}`;
  }
  if (field === "description") return `${name} updated`;
  if (field === "timeline" && (change?.to === null || change?.to === "")) return `${name} cleared`;
  return `${name}: ${quoteShort(change?.from)} → ${quoteShort(change?.to)}`;
};

/** All changes as one line for a toast. */
export const summarizeChanges = (changes) => asArray(changes).map(describeChange).filter(Boolean).join(" · ");

/**
 * The Edit details form against the values it opened with.
 * → { payload: only the changed fields (trimmed; an empty timeline is "" = cleared), errors: { field: text } }
 */
export const diffEditForm = (initial, form) => {
  const start = initial || {};
  const next = form || {};
  const errors = {};
  const payload = {};

  const title = String(next.title ?? "").trim();
  if (title !== String(start.title ?? "").trim()) {
    if (title.length < TITLE_MIN) errors.title = `The title must be at least ${TITLE_MIN} characters.`;
    else if (title.length > TITLE_MAX) errors.title = `The title can be at most ${TITLE_MAX} characters.`;
    else payload.title = title;
  }

  const description = String(next.description ?? "").trim();
  if (description !== String(start.description ?? "").trim()) {
    if (!description) errors.description = "The description can't be empty.";
    else if (description.length > DESCRIPTION_MAX) errors.description = `The description can be at most ${DESCRIPTION_MAX} characters.`;
    else payload.description = description;
  }

  const timeline = String(next.timeline ?? "").trim();
  if (timeline !== String(start.timeline ?? "").trim()) {
    if (timeline.length > TIMELINE_MAX) errors.timeline = `The deadline can be at most ${TIMELINE_MAX} characters.`;
    else payload.timeline = timeline;
  }

  return { payload, errors };
};
