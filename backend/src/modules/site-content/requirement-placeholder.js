// The website requirement box placeholder of a service (round 4, E1): Service.requirementPlaceholder,
// edited in Admin → Services, sent with the service catalog (/api/ai/services) and shown in the
// "Write Requirements" box of the website brief. Empty = the website's default text.

export const REQUIREMENT_PLACEHOLDER_MAX = 300;
export const DEFAULT_REQUIREMENT_PLACEHOLDER = "What are you building? Share your goals, audience, and must-have features.";

/** One line, trimmed; null when empty. Throws a plain Error (message for the admin) when too long. */
export const cleanRequirementPlaceholder = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length > REQUIREMENT_PLACEHOLDER_MAX) {
    throw new Error(`Keep the requirement box placeholder under ${REQUIREMENT_PLACEHOLDER_MAX} characters.`);
  }
  return text;
};

/**
 * Reads the placeholder from an Admin → Services save body.
 * → { set: false } when the body has no requirementPlaceholder (an older admin page: keep what is saved),
 *   { set: true, value: string | null } otherwise. Throws (Error with the admin's message) when too long.
 */
export const readRequirementPlaceholderInput = (body) => {
  if (!body || typeof body !== "object" || !Object.prototype.hasOwnProperty.call(body, "requirementPlaceholder")) {
    return { set: false };
  }
  return { set: true, value: cleanRequirementPlaceholder(body.requirementPlaceholder) };
};

/** The text for the requirement box: the service's own placeholder, else the default. */
export const requirementPlaceholderFor = (service) =>
  cleanPlaceholderOrNull(service?.requirementPlaceholder) || DEFAULT_REQUIREMENT_PLACEHOLDER;

const cleanPlaceholderOrNull = (value) => {
  try {
    return cleanRequirementPlaceholder(value);
  } catch {
    return String(value).replace(/\s+/g, " ").trim().slice(0, REQUIREMENT_PLACEHOLDER_MAX) || null;
  }
};
