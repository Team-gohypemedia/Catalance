// round 8 (W1): the text comes from Admin → Website content → Legal pages (Save, History, Restore);
// LegalPage renders it with the business details block. The SEO tags stay here.
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import LegalPage from "@/components/pages/legal/LegalPage";

const FeesPricing = () => {
  return (
    <LegalPage slug="fees" icon={IndianRupee}>
      <SeoMeta
        title={SEO_DATA.feesPricing.title}
        description={SEO_DATA.feesPricing.description}
        canonicalUrl="https://catalance.in/fees-pricing"
      />
    </LegalPage>
  );
};

export default FeesPricing;
