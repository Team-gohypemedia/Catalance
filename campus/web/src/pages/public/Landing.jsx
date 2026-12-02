import { Hero } from "@/components/marketing/landing/Hero";
import { StatsBand } from "@/components/marketing/landing/StatsBand";
import { ServiceCourses } from "@/components/marketing/landing/ServiceCourses";
import { HowCampusWorks } from "@/components/marketing/landing/HowCampusWorks";
import { LanguageTutor } from "@/components/marketing/landing/LanguageTutor";
import { Mentors } from "@/components/marketing/landing/Mentors";
import { PayLater } from "@/components/marketing/landing/PayLater";
import { LandingFaq } from "@/components/marketing/landing/LandingFaq";
import { FinalCta } from "@/components/marketing/landing/FinalCta";
import { usePlatformConfig } from "@/lib/platform";

/**
 * Landing page — "Learn & Earn" launch (one course per Catalance service, ₹1,999 + GST, dated batches).
 * Eight sections: hero → white stats band → courses by service → journey strip → (dark AI tutor band, only while
 * flags.aiTutor is on) → mentors → orange pricing band → white FAQ → final CTA.
 */
export default function Landing() {
  const { flags } = usePlatformConfig();
  return (
    <>
      <Hero />
      <StatsBand />
      <ServiceCourses />
      <HowCampusWorks />
      {flags.aiTutor && <LanguageTutor />}
      <Mentors />
      <PayLater />
      <LandingFaq />
      <FinalCta />
    </>
  );
}
