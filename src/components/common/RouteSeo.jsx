// round 8 (W2): title, description, social tags, canonical and robots for every route change.
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { canonicalFor, resolvePageSeo } from "@/shared/lib/page-seo";
import { isHeadClaimed, usePageSeoOverrides } from "@/shared/lib/page-seo-store";
import { setCanonical, setMeta, setTitleAndDescription } from "./head-tags";

const RouteSeo = () => {
  const { pathname } = useLocation();
  const overrides = usePageSeoOverrides();

  useEffect(() => {
    if (isHeadClaimed(pathname)) return;
    const seo = resolvePageSeo(pathname, overrides);
    setCanonical(canonicalFor(pathname));
    if (!seo) {
      // A signed-in screen: no public title is left over from the page before.
      document.title = "Catalance";
      setMeta("robots", "noindex, nofollow");
      return;
    }
    setTitleAndDescription(seo.title, seo.description);
    setMeta("robots", seo.noIndex ? "noindex, nofollow" : "index, follow");
  }, [pathname, overrides]);

  return null;
};

export default RouteSeo;
