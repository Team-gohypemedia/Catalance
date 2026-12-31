// The homepage content from Admin → Website content (GET /api/site-content), fetched once per page load
// and shared by the hero and the testimonials. Until it arrives (or if it fails) the hero shows the agreed
// texts and no badge, and the testimonials section stays hidden: nothing fake is ever shown.
import { useEffect, useState } from "react";
import { request } from "@/shared/lib/api-client";
import { normalizePublicSiteContent } from "@/shared/lib/site-content";

let pending = null;

const loadSiteContent = () => {
  if (!pending) {
    pending = request("/site-content", { method: "GET", timeout: 8000 })
      .then((data) => ({ content: normalizePublicSiteContent(data), loaded: true }))
      .catch(() => {
        pending = null; // try again on the next visit
        return { content: normalizePublicSiteContent(null), loaded: false };
      });
  }
  return pending;
};

export const useSiteContent = () => {
  const [state, setState] = useState(() => ({ content: normalizePublicSiteContent(null), loaded: false }));

  useEffect(() => {
    let active = true;
    loadSiteContent().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  return state;
};

export default useSiteContent;
