/**
 * Catalance Campus API (campus/api) runs inside this backend's Vercel function, under /campus/*.
 *
 *   browser → catalance.org/campus/api/courses
 *           → root vercel.json proxies to this backend: /campus/api/courses
 *           → isCampusRequest() → the Campus Express app sees /api/courses
 *
 * Campus keeps its own Express app, Prisma client (schema "campus") and dependencies
 * (installed into campus/api by this backend's vercel-build). It is loaded on first use, so a Campus
 * problem answers 503 on /campus/* and can never stop the main API from starting.
 */
const PREFIX = "/campus";
const SITE_ORIGINS = [
  "https://catalance.org",
  "https://www.catalance.org",
  "https://catalance.in",
  "https://www.catalance.in",
].join(",");

let campusAppPromise = null;

/** Sets process.env[key] only when it is unset and a value exists (assigning undefined would store "undefined"). */
const fallback = (key, value) => {
  if (!process.env[key] && value) process.env[key] = value;
};

function applyCampusEnvDefaults() {
  const e = process.env;
  // Campus accepts the main backend's access tokens, so it must use the same secret.
  fallback("CATALANCE_JWT_SECRET", e.JWT_SECRET);
  // Campus tables live in the "campus" schema of the same database.
  fallback("CAMPUS_DATABASE_URL", e.DATABASE_URL);
  fallback("CAMPUS_DIRECT_URL", e.DIRECT_DATABASE_URL || e.CAMPUS_DATABASE_URL);
  // Requests come from the main site (same origin), forwarded by the root vercel.json.
  fallback("CAMPUS_CORS_ORIGIN", SITE_ORIGINS);
  fallback("CAMPUS_WEB_URL", "https://catalance.org/campus");
}

function loadCampusApp() {
  if (!campusAppPromise) {
    applyCampusEnvDefaults();
    campusAppPromise = import("../../../campus/api/src/app.js")
      .then((mod) => mod.default)
      .catch((error) => {
        campusAppPromise = null; // try again on the next request
        throw error;
      });
  }
  return campusAppPromise;
}

export const isCampusRequest = (req) => {
  const url = req.url || "";
  return url === PREFIX || url.startsWith(`${PREFIX}/`) || url.startsWith(`${PREFIX}?`);
};

export async function handleCampusRequest(req, res) {
  let campusApp;
  try {
    campusApp = await loadCampusApp();
  } catch (error) {
    console.error("[campus] Campus API failed to load:", error);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: { message: "Campus is unavailable right now. Please try again shortly." } }));
    return;
  }
  req.url = req.url.slice(PREFIX.length) || "/";
  if (req.url.startsWith("?")) req.url = `/${req.url}`;
  campusApp(req, res);
}
