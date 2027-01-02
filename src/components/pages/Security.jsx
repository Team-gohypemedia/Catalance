// round 8 (W1): the text comes from Admin → Website content → Legal pages (Save, History, Restore);
// LegalPage renders it with the business details block. The SEO tags stay here.
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import LegalPage from "@/components/pages/legal/LegalPage";

const Security = () => {
  return (
    <LegalPage slug="security" icon={ShieldCheck}>
      <SeoMeta
        title={SEO_DATA.security.title}
        description={SEO_DATA.security.description}
        canonicalUrl="https://catalance.in/security"
      />
    </LegalPage>
  );
};

export default Security;
