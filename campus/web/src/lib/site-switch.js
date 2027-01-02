/**
 * Round 9 (2 Jan): the main site's switch Admin → Website content → "Campus page public". While it is off, Campus
 * is hidden: a visitor is sent to the Catalance homepage, and a signed-in Catalance admin (role ADMIN, the same
 * as the main admin panel) still opens Campus, so the team can fix it meanwhile.
 *
 * Reads the main site's own endpoints on the same origin (GET /api/site-content/site-info, GET /api/auth/profile
 * with the main site's session). If the switch cannot be read, Campus opens as before (a network hiccup never
 * hides it). Pure apart from the `fetch` and `storage` it is given, so it can be checked without a browser.
 */

// The main Catalance site's session (src/shared/lib/auth-storage.js TOKEN_KEY); same origin in production.
export const MAIN_TOKEN_KEY = "catalance.accessToken";

const unwrap = (payload) => (payload && typeof payload === "object" && "data" in payload ? payload.data : payload);

const readJson = async (response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

/** A Catalance user with the admin role (role or roles). */
export const isCatalanceAdmin = (user) =>
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].some((role) => String(role || "").toUpperCase() === "ADMIN");

/** true: Campus opens. false: the visitor goes to the Catalance homepage. */
export async function campusMayOpen({ baseUrl = "", fetch: doFetch = globalThis.fetch, storage = globalThis.localStorage } = {}) {
  let info = null;
  try {
    const response = await doFetch(`${baseUrl}/api/site-content/site-info`, { headers: { Accept: "application/json" } });
    if (!response?.ok) return true;
    info = unwrap(await readJson(response));
  } catch {
    return true;
  }
  if (!info || info.campusPublic !== false) return true;

  let token = null;
  try {
    token = storage?.getItem?.(MAIN_TOKEN_KEY) || null;
  } catch {
    token = null;
  }
  if (!token) return false;
  try {
    const response = await doFetch(`${baseUrl}/api/auth/profile`, { headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
    if (!response?.ok) return false;
    return isCatalanceAdmin(unwrap(await readJson(response)));
  } catch {
    return false;
  }
}
