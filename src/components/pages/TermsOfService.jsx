// round 8 (W1): the text comes from Admin → Website content → Legal pages (Save, History, Restore);
// LegalPage renders it with the business details block. The SEO tags stay here.
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import FileText from "lucide-react/dist/esm/icons/file-text";
import LegalPage from "@/components/pages/legal/LegalPage";

const TermsOfService = () => {
  return (
    <LegalPage slug="terms" icon={FileText}>
      <SeoMeta
        title={SEO_DATA.terms.title}
        description={SEO_DATA.terms.description}
        canonicalUrl="https://catalance.in/terms"
      />
    </LegalPage>
  );
};

export default TermsOfService;
