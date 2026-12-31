// Round 4 (E2): small helpers of the new admin screens (Emails, Problems, AI cost, Contact inquiries,
// project timeline): a date format and a JSON request helper.

export const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** authFetch + JSON; throws an Error with the server's message. */
export const requestJson = async (authFetch, path, options = {}) => {
  const response = await authFetch(path, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || "Something went wrong. Please try again.");
    error.code = payload?.code || null;
    error.status = response.status;
    throw error;
  }
  return payload?.data ?? payload;
};
