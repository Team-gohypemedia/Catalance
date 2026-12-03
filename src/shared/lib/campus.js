// Catalance Campus (campus/web) is part of this site: it is built into dist/campus and served at /campus
// (catalance.org/campus, catalance.in/campus; see vercel.json). It shares Catalance accounts:
// /campus-connect (CampusBridge) hands the signed-in user's session to Campus, so nobody signs up twice.
// In development Campus runs on its own Vite server (port 5180, also under /campus); VITE_CAMPUS_URL overrides it there.
export const CAMPUS_URL = (
  import.meta.env.DEV
    ? import.meta.env.VITE_CAMPUS_URL || "http://localhost:5180/campus"
    : `${window.location.origin}/campus`
).replace(/\/$/, "");

// Not "/campus": that path now belongs to the Campus app itself.
export const CAMPUS_BRIDGE_PATH = "/campus-connect";

export const campusNavItem = { label: "Campus", key: "campus", to: CAMPUS_BRIDGE_PATH };

/** Only same-site Campus paths ("/app/gigs"), never "//evil.com" or absolute URLs. */
export const safeCampusPath = (value) => {
  const path = String(value || "").trim();
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : "";
};
