import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { isTrackingExcludedPath } from "@/shared/lib/meta-tracking";

const MetaPixelPageTracker = () => {
  const { pathname, search, hash } = useLocation();
  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.fbq !== "function") {
      return;
    }

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;

      if (window.__META_PIXEL_INITIAL_PAGEVIEW_SENT__) {
        return;
      }
    }

    // No PageViews from dashboards/admin (client, freelancer, PM, admin, agency),
    // even when the SPA navigated there from a public page with the pixel loaded.
    if (isTrackingExcludedPath(pathname)) {
      return;
    }

    window.fbq("track", "PageView");
  }, [pathname, search, hash]);

  return null;
};

export default MetaPixelPageTracker;
