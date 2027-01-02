// round 8 (W1): the text comes from Admin → Website content → Legal pages (Save, History, Restore);
// LegalPage renders it with the business details block. The SEO tags stay here.
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import Shield from "lucide-react/dist/esm/icons/shield";
import LegalPage from "@/components/pages/legal/LegalPage";

const PrivacyPolicy = () => {
  return (
    <LegalPage slug="privacy" icon={Shield}>
      <SeoMeta
        title={SEO_DATA.privacy.title}
        description={SEO_DATA.privacy.description}
        canonicalUrl="https://catalance.in/privacy"
      />
    </LegalPage>
  );
};

export default PrivacyPolicy;
