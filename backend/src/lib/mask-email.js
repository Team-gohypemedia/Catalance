// Email addresses in log lines: "ravi@gmail.com" → "ra***@gmail.com". Logs never carry a full address.

const EMAIL_PATTERN = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

const maskOne = (local, domain) => `${String(local).slice(0, 2)}***@${domain}`;

/**
 * One address, a "Name <address>" string, a comma list or an array of those → the masked text.
 * Anything without an address → "(no address)".
 */
export const maskEmailAddress = (value) => {
  const list = Array.isArray(value) ? value : [value];
  const masked = list
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean)
    .map((entry) => (entry.includes("@") ? maskEmailsInText(entry) : null))
    .filter(Boolean);
  return masked.length ? masked.join(", ") : "(no address)";
};

/** Masks every address inside a longer text (error messages from the mail providers include them). */
export const maskEmailsInText = (text) =>
  String(text ?? "").replace(EMAIL_PATTERN, (_match, local, domain) => maskOne(local, domain));

/** An error (or anything thrown) as one log-safe line: its message with the addresses masked. */
export const describeMailError = (error) => {
  if (error === null || error === undefined) return "unknown error";
  if (typeof error === "string") return maskEmailsInText(error);
  const message = error?.message || error?.name || "";
  if (message) return maskEmailsInText(message);
  try {
    return maskEmailsInText(JSON.stringify(error));
  } catch {
    return "unknown error";
  }
};
