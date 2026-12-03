import { ArrowRight, Eye, HeartHandshake, Languages, Scale, ShieldCheck, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InkCta, PageHero } from "@/components/marketing/primitives";
import { Band, FeatureGrid, SectionHead } from "@/components/marketing/discover/kit";
import { COURSE_PHOTOS, MENTOR_PHOTOS, PHOTOS, SECTION_PHOTOS, TRACK_THUMBS, photoSrc } from "@/components/marketing/photos";
import { Img, UNSPLASH_URL } from "@/components/marketing/Img";

/* Unsplash attribution for every photo used on the marketing pages. */
function PhotoCredits() {
  const seen = new Set();
  const photos = [...Object.values(PHOTOS), ...Object.values(TRACK_THUMBS), ...Object.values(MENTOR_PHOTOS), ...Object.values(COURSE_PHOTOS), ...Object.values(SECTION_PHOTOS)].filter((p) => p && !seen.has(p.id) && seen.add(p.id));
  return (
    <section id="photo-credits" aria-labelledby="photo-credits-title" className="border-t border-line py-14 sm:py-16">
      <div className="container-campus">
        <h2 id="photo-credits-title" className="font-display text-xl font-bold tracking-tight">
          Photography credits
        </h2>
        <p className="mt-2 text-sm text-muted">
          Photos on Campus are from{" "}
          <a href={UNSPLASH_URL} target="_blank" rel="noopener noreferrer" className="text-fg underline underline-offset-2 hover:text-primary">
            Unsplash
          </a>
          , used under the Unsplash License. Thank you to these photographers.
        </p>
        <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface p-2.5">
              <a href={p.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0" aria-label={`View "${p.alt}" on Unsplash`}>
                <img src={photoSrc(p, 96, { height: 96 })} alt="" width={48} height={48} loading="lazy" decoding="async" className="size-12 rounded-lg object-cover" style={{ backgroundColor: p.color }} />
              </a>
              <span className="min-w-0 text-sm">
                <span className="block truncate text-muted">{Object.values(MENTOR_PHOTOS).includes(p) ? `Portrait used for mentor ${p.alt}` : p.alt}</span>
                <span className="block truncate">
                  by{" "}
                  <a href={p.credit.url} target="_blank" rel="noopener noreferrer" className="font-medium underline-offset-2 hover:text-primary hover:underline">
                    {p.credit.name}
                  </a>{" "}
                  on{" "}
                  <a href={UNSPLASH_URL} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-primary hover:underline">
                    Unsplash
                  </a>
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const SectionHeader = ({ eyebrow, title, description, ...rest }) => <SectionHead kicker={eyebrow} title={title} description={description} {...rest} />;

const PROBLEM = [
  { n: "4 crore+", l: "students in Indian higher education. Most of them at colleges no recruiter has ever visited." },
  { n: "~20", l: "campuses get the bulk of top recruiter attention every placement season." },
  { n: "1", l: "final practical task is what it takes to prove a skill on Campus, whatever your college." },
];

const VALUES = [
  { icon: Scale, t: "Proof over pedigree", d: "We verify work, not surnames, cities or college fees." },
  { icon: Languages, t: "Your language is not a weakness", d: "Hinglish, Tamil, Bengali. Understanding comes first, English follows." },
  { icon: HeartHandshake, t: "Clear fees", d: "One fee per course, shown with GST before you pay. No hidden charges." },
  { icon: Sprout, t: "Practitioners teach", d: "Every mentor does real client work. No reading slides from 2015." },
  { icon: ShieldCheck, t: "Honest by default", d: "Verified means verified. No promised jobs, projects or earnings." },
  { icon: Eye, t: "Built for the next billion", d: "Works on a ₹9,000 phone on 4G. Light, fast and mobile-first." },
];

export default function About() {
  return (
    <>
      <PageHero
        eyebrow="About Campus"
        title="Talent is everywhere in India. Opportunity isn't."
        description="Catalance Campus is Learn & Earn: one course for each Catalance service, so you learn the work clients hire for, get verified and become eligible for real Catalance projects."
        actions={
          <>
            <Button to="/tracks" size="lg" rightIcon={ArrowRight}>
              Explore Courses
            </Button>
            <Button to="/how-it-works" size="lg" variant="outline">
              How It Works
            </Button>
          </>
        }
        aside={<Img photo="collegeFriends" alt="" ratio="4/3" priority position="50% 35%" sizes="(min-width:1024px) 45vw, 100vw" />}
      />

      <section className="container-campus py-14 sm:py-20">
        <SectionHeader
          align="left"
          eyebrow="The problem"
          title="The gap starts with a college name"
          description="A brilliant designer in Bikaner and an average one at a metro campus do not get the same chances. Tier-2 and tier-3 students rarely get working mentors or a fair way to prove what they can do."
        />
        <dl className="mt-10 grid gap-4 md:grid-cols-3">
          {PROBLEM.map((p) => (
            <div key={p.n} className="rounded-xl border border-line bg-surface p-5 sm:p-6">
              <dt className="font-display text-3xl font-bold tracking-tight">{p.n}</dt>
              <dd className="mt-2 text-[15px] leading-relaxed text-muted">{p.l}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-subtle">Figures are approximate and for context.</p>
      </section>

      <Band tone="soft">
        <div className="grid gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
          <Img photo="studyGroup" alt="" ratio="4/3" sizes="(min-width:1024px) 45vw, 100vw" />
          <div>
            <SectionHead align="left" kicker="Our mission" title="Make proof, not college brand, the thing that counts" />
            <div className="mt-6 space-y-4 text-base leading-relaxed text-muted">
              <p>Campus replaces “where did you study?” with “what can you do?”. Each course ends with one practical assessment, scored against a published rubric. Pass it and complete your profile, and that skill is verified.</p>
              <p>We teach in the languages students actually think in and show every fee upfront. Verified learners become eligible for suitable Catalance projects when client work is available. Projects and earnings are not guaranteed.</p>
            </div>
          </div>
        </div>
      </Band>

      <section className="container-campus py-14 sm:py-20">
        <SectionHeader eyebrow="What we believe" title="Our values" />
        <FeatureGrid className="mt-10" items={VALUES.map((v) => ({ icon: v.icon, title: v.t, body: v.d }))} />
      </section>

      <section className="border-y border-line bg-surface-2 py-14 sm:py-20">
        <div className="container-campus grid gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
          <div>
            <p className="text-sm font-semibold text-primary">Part of Catalance</p>
            <h2 className="font-display mt-2 text-2xl leading-tight font-bold tracking-tight text-balance sm:text-[2rem]">Built by the team behind Catalance, India's freelance marketplace</h2>
            <p className="mt-4 text-base leading-relaxed text-muted">
              Catalance connects businesses with freelancers. Campus is where future Catalance freelancers learn and get verified. Client work is managed by Catalance project managers.
            </p>
            <p className="mt-4 text-sm text-subtle">One account for both: sign in to Campus with your Catalance account.</p>
          </div>
          <Img photo="womanHome" alt="" ratio="16/10" sizes="(min-width:1024px) 45vw, 100vw" />
        </div>
      </section>

      <InkCta />
      <PhotoCredits />
    </>
  );
}
