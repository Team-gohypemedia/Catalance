// The public website details from Admin → Website content (round 8, W1): contact and business details
// and the page switches (GET /api/site-content/site-info). Fetched once per page load and shared by the
// menu, the footer, the help button, the contact page and the page switches. Until it arrives the
// defaults are used (loaded: false); if it fails the defaults stay (loaded: true), so a switched-off page
// never opens by mistake.
import { useEffect, useState } from "react";
import { request } from "@/shared/lib/api-client";
import { normalizePublicSiteInfo } from "@/shared/lib/site-info";

let pending = null;
let latest = null;

const loadSiteInfo = () => {
  if (!pending) {
    pending = request("/site-content/site-info", { method: "GET", timeout: 8000 })
      .then((data) => {
        latest = { info: normalizePublicSiteInfo(data), loaded: true };
        return latest;
      })
      .catch(() => {
        pending = null; // try again on the next page that asks
        return { info: normalizePublicSiteInfo(null), loaded: true };
      });
  }
  return pending;
};

export const useSiteInfo = () => {
  const [state, setState] = useState(() => latest || { info: normalizePublicSiteInfo(null), loaded: false });

  useEffect(() => {
    let active = true;
    loadSiteInfo().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  return state;
};

export default useSiteInfo;
