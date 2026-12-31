// API calls for the project manager's own alert setup (round 3). Pass authFetch, as in pm-api.js.
// Errors carry .status and .payload.

const send = async (authFetch, path, { method = "GET", body } = {}) => {
  const response = await authFetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      (typeof payload?.message === "string" && payload.message) || (typeof payload?.error === "string" && payload.error) || "Request failed";
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload || {};
};

/** Same rule as the server: +91 and 10 digits, the first one 6 to 9 ("" when it is not one). */
export const normalizeIndianMobile = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 24 || /[^\d\s()+-]/.test(raw)) return "";
  if (raw.includes("+") && !/^\(?\s*\+\s*91/.test(raw)) return "";
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : "";
};

export const pmAlertsApi = {
  /**
   * GET /pm/me/alert-setup
   * → { whatsapp: { hasNumber, masked }, email: { hasEmail }, canSaveNumber, howToFix }
   */
  async getAlertSetup(authFetch) {
    const payload = await send(authFetch, "/pm/me/alert-setup");
    return payload?.data ?? null;
  },

  /** PUT /pm/me/whatsapp { phone } → { data: { hasNumber, masked }, message } */
  saveWhatsapp(authFetch, phone) {
    return send(authFetch, "/pm/me/whatsapp", { method: "PUT", body: { phone } });
  },
};
