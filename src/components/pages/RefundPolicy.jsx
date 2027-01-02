// round 8 (W1): the text comes from Admin → Website content → Legal pages (Save, History, Restore);
// LegalPage renders it with the business details block. The SEO tags stay here.
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import Wallet from "lucide-react/dist/esm/icons/wallet";
import LegalPage from "@/components/pages/legal/LegalPage";

const RefundPolicy = () => {
  return (
    <LegalPage slug="refund" icon={Wallet}>
      <SeoMeta
        title={SEO_DATA.refundPolicy.title}
        description={SEO_DATA.refundPolicy.description}
        canonicalUrl="https://catalance.in/refund-policy"
      />
    </LegalPage>
  );
};

export default RefundPolicy;
