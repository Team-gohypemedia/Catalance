// What an expert sees of the client before they are hired (round 4, privacy): only the business name.
// Fallback when there is no business name: business type + service (e.g. "Restaurant · Website
// Development"), then "Catalance client". Never the client's own name, email or phone.
// Pure: no database. Used by modules/projects/freelancer-view.js and marketplace.controller.js.
//
//   clientBusinessLabel(project)                          → string
//   isExpertHiredOnProject(project, { viewerId, ownProposal }) → boolean (their own proposal is ACCEPTED)
//   presentOwnerForUnhiredExpert(owner, project)          → { id, fullName, name, businessName, clientHidden }
//   hideClientIdentity(value, { names, label })           → text / JSON with "Client: …" lines and the client's
//                                                            own name replaced by the business label

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const first = (...values) => {
  for (const value of values) {
    const out = text(value);
    if (out) return out;
  }
  return "";
};
const upper = (value) => String(value || "").trim().toUpperCase();

export const CLIENT_FALLBACK_LABEL = "Catalance client";

/** The business name of the project's client, else business type + service, else "Catalance client". */
export const clientBusinessLabel = (project = {}) => {
  const p = isPlainObject(project) ? project : {};
  const json = isPlainObject(p.proposalJson) ? p.proposalJson : {};
  const snapshot = isPlainObject(json.contextSnapshot) ? json.contextSnapshot : {};
  const name = first(p.businessName, p.companyName, json.businessName, json.companyName, snapshot.businessName, snapshot.companyName);
  if (name) return name.slice(0, 120);
  const type = first(p.businessCategory, json.businessCategory, json.businessType, snapshot.businessType, snapshot.businessCategory);
  const service = first(p.serviceType, p.serviceName, json.serviceType, json.serviceName);
  const label = [type, service].filter(Boolean).join(" · ");
  return (label || CLIENT_FALLBACK_LABEL).slice(0, 120);
};

/** True when the viewer's own proposal on this project is ACCEPTED (the expert is hired). */
export const isExpertHiredOnProject = (project = {}, { viewerId = null, ownProposal = null } = {}) => {
  if (isPlainObject(ownProposal) && upper(ownProposal.status) === "ACCEPTED") {
    return !viewerId || !ownProposal.freelancerId || String(ownProposal.freelancerId) === String(viewerId);
  }
  if (!viewerId || !Array.isArray(project?.proposals)) return false;
  return project.proposals.some(
    (proposal) => String(proposal?.freelancerId || "") === String(viewerId) && upper(proposal?.status) === "ACCEPTED",
  );
};

/**
 * The project owner as an expert who is not hired yet may see them: the business label in the name
 * fields (old screens keep working), the id (chat keys), nothing else (no email, phone, photo).
 */
export const presentOwnerForUnhiredExpert = (owner, project = {}) => {
  if (!isPlainObject(owner)) return owner ?? null;
  const label = clientBusinessLabel(project);
  return { id: owner.id ?? null, fullName: label, name: label, businessName: label, clientHidden: true };
};

const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "Client: Priya", "- **Client Name:** Priya", "Client name - Priya" (not "Client goals: …").
const CLIENT_LINE = /^(\s*(?:[-*•>]+\s*)?(?:\*\*|__)?\s*client(?:'s)?(?:\s+(?:full\s+)?name)?\s*(?:\*\*|__)?\s*(?::|\s[-–—]\s)(?:\s*(?:\*\*|__))?)(.*)$/gim;

/** The client's own name(s) worth hiding: 3+ characters, longest first. */
export const clientNamesOf = (project = {}) => {
  const p = isPlainObject(project) ? project : {};
  const names = [text(p.owner?.fullName), text(p.clientName), text(p.owner?.name)].filter((name) => name.length >= 3);
  return [...new Set(names)].sort((a, b) => b.length - a.length);
};

/**
 * A text (or JSON value) as an unhired expert may see it: "Client: …" lines say the business label and
 * the client's own name is replaced by it. Depth-limited for JSON.
 */
export const hideClientIdentity = (value, { names = [], label = CLIENT_FALLBACK_LABEL } = {}, depth = 0) => {
  if (depth > 8) return value;
  if (typeof value === "string") {
    let out = value.replace(CLIENT_LINE, (_match, head) => `${head} ${label}`);
    for (const name of names) {
      if (name && name !== label) out = out.replace(new RegExp(escapeRe(name), "gi"), () => label);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((entry) => hideClientIdentity(entry, { names, label }, depth + 1));
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (/^(client(full)?name|ownername|clientemail|clientphone|ownerEmail|ownerPhone)$/i.test(key)) {
      out[key] = /email|phone/i.test(key) ? null : label;
      continue;
    }
    out[key] = hideClientIdentity(entry, { names, label }, depth + 1);
  }
  return out;
};
