import { HomeHero } from "@/components/marketing/home/HomeHero";
import { FactsStrip } from "@/components/marketing/home/FactsStrip";
import { CourseExplorer } from "@/components/marketing/home/CourseExplorer";
import { Journey } from "@/components/marketing/home/Journey";
import { LanguageTutor } from "@/components/marketing/landing/LanguageTutor";
import { Mentors } from "@/components/marketing/landing/Mentors";
import { PayLater } from "@/components/marketing/landing/PayLater";
import { LandingFaq } from "@/components/marketing/landing/LandingFaq";
import { FinalCta } from "@/components/marketing/landing/FinalCta";
import { usePlatformConfig } from "@/lib/platform";

/**
 * Home page — "Learn & Earn" (one course per Catalance service, ₹1,999 + GST, dated batches).
 * hero (search + one learner photo) → light facts row → courses by group (tabs) → how it works (photo + steps)
 * → mentors → (AI tutor band, only while flags.aiTutor is on) → pricing card → FAQ → final CTA.
 */
export default function Landing() {
  const { flags } = usePlatformConfig();
  return (
    <>
      <HomeHero />
      <FactsStrip />
      <CourseExplorer />
      <Journey />
      <Mentors />
      {flags.aiTutor && <LanguageTutor />}
      <PayLater />
      <LandingFaq />
      <FinalCta />
    </>
  );
}
